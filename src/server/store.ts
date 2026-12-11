import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import {
  emptySnapshot,
  hasNewFutureDate,
  headSchema,
  missingCategoryHues,
  withCategoryHues,
  upgradeSnapshot,
  upgradeBudgets,
  snapshotSchema,
  legacyExpenseTitle,
} from "../shared/model.ts";
import type { Head, Push, Snapshot } from "../shared/model.ts";

function transaction<T>(db: DatabaseSync, run: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = run();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function openStore(path: string) {
  const db = new DatabaseSync(path);
  try {
    db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000");
    transaction(db, () => {
      const currentVersion = db.prepare("PRAGMA user_version").get()?.user_version;
      if (currentVersion === 4) return;
      if (
        currentVersion !== 0 &&
        currentVersion !== 1 &&
        currentVersion !== 2 &&
        currentVersion !== 3
      )
        throw new Error("Unsupported SQLite schema");
      if (currentVersion === 0) {
        db.exec(readFileSync(new URL("../../migrations/001_initial.sql", import.meta.url), "utf8"));
        db.prepare("INSERT INTO sync_state VALUES (1, ?, 0, ?)").run(
          randomUUID(),
          JSON.stringify(emptySnapshot()),
        );
      }
      if (currentVersion < 2)
        db.exec(
          readFileSync(new URL("../../migrations/002_category_hues.sql", import.meta.url), "utf8"),
        );
      if (currentVersion < 3)
        db.exec(
          readFileSync(
            new URL("../../migrations/003_preserved_journal.sql", import.meta.url),
            "utf8",
          ),
        );
      if (currentVersion !== 0) {
        const row = db.prepare("SELECT snapshot FROM sync_state WHERE singleton = 1").get();
        if (typeof row?.snapshot !== "string") throw new Error("Missing journal");
        const snapshot = snapshotSchema.parse(JSON.parse(row.snapshot));
        db.prepare(
          "UPDATE sync_state SET revision = revision + 1, snapshot = ? WHERE singleton = 1",
        ).run(JSON.stringify(snapshot));
      }
      db.exec(
        readFileSync(
          new URL("../../migrations/004_optional_descriptions.sql", import.meta.url),
          "utf8",
        ),
      );
    });
  } catch (error) {
    db.close();
    throw error;
  }

  function head(): Head {
    const row = db
      .prepare("SELECT generation, revision, snapshot FROM sync_state WHERE singleton = 1")
      .get();
    if (!row || typeof row.snapshot !== "string") throw new Error("Missing journal");
    return headSchema.parse({ ...row, snapshot: JSON.parse(row.snapshot) });
  }

  type Extensions = { expenses: Snapshot["expenses"]; budgets?: Snapshot["budgets"] };
  function extend(snapshot: Snapshot, extra: Extensions | null): Snapshot {
    return extra
      ? {
          ...snapshot,
          expenses: { ...snapshot.expenses, ...extra.expenses },
          budgets: extra.budgets ? upgradeBudgets(extra.budgets) : snapshot.budgets,
        }
      : snapshot;
  }

  function push(request: Push, rawBodyDigest: string) {
    return transaction(db, () => {
      const current = head();
      const submitted = upgradeSnapshot(request.snapshot);
      if (request.generation !== current.generation) return { status: 409 as const, body: current };
      const previous = db
        .prepare(
          "SELECT digest, revision, preserved_category_hues, preserved_journal FROM accepted_requests WHERE id = ?",
        )
        .get(request.requestId);
      if (previous) {
        if (previous.digest !== rawBodyDigest) return { status: 422 as const };
        if (typeof previous.revision !== "number") throw new Error("Invalid request revision");
        return {
          status: 200 as const,
          body: {
            generation: request.generation,
            revision: previous.revision,
            snapshot: withCategoryHues(
              extend(
                submitted,
                typeof previous.preserved_journal === "string"
                  ? JSON.parse(previous.preserved_journal)
                  : null,
              ),
              typeof previous.preserved_category_hues === "string"
                ? JSON.parse(previous.preserved_category_hues)
                : {},
            ),
          },
        };
      }
      if (request.baseRevision !== current.revision) return { status: 409 as const, body: current };
      if (
        Object.keys(current.snapshot.categories).some(
          (id) => !Object.hasOwn(request.snapshot.categories, id),
        )
      ) {
        return { status: 422 as const };
      }
      let extra: Extensions | null = null;
      if (request.snapshot.schemaVersion === 1) {
        const expenses = Object.fromEntries(
          Object.entries(current.snapshot.expenses).filter(([, expense]) => expense.large),
        );
        if (Object.keys(expenses).some((id) => Object.hasOwn(submitted.expenses, id))) {
          return { status: 422 as const, body: { error: "upgrade-required" } };
        }
        if (Object.keys(expenses).length || Object.keys(current.snapshot.budgets).length) {
          extra = { expenses, budgets: current.snapshot.budgets };
        }
      }
      if (request.snapshot.schemaVersion < 3) {
        for (const [id, expense] of Object.entries(submitted.expenses)) {
          if (expense.title === legacyExpenseTitle && current.snapshot.expenses[id]?.title === "") {
            extra ??= { expenses: {} };
            extra.expenses[id] = { ...expense, title: "" };
          }
        }
      }
      const candidate = extend(submitted, extra);
      if (hasNewFutureDate(candidate, current.snapshot)) {
        return { status: 422 as const, body: { error: "future-expense-date" } };
      }
      const revision = current.revision + 1;
      const preservedHues = missingCategoryHues(candidate, current.snapshot);
      const snapshot = withCategoryHues(candidate, preservedHues);
      db.prepare("UPDATE sync_state SET revision = ?, snapshot = ? WHERE singleton = 1").run(
        revision,
        JSON.stringify(snapshot),
      );
      db.prepare(
        "INSERT INTO accepted_requests (id, digest, revision, preserved_category_hues, preserved_journal) VALUES (?, ?, ?, ?, ?)",
      ).run(
        request.requestId,
        rawBodyDigest,
        revision,
        Object.keys(preservedHues).length ? JSON.stringify(preservedHues) : null,
        extra ? JSON.stringify(extra) : null,
      );
      return { status: 200 as const, body: { generation: request.generation, revision, snapshot } };
    });
  }

  function addSession(id: string, expiresAt: number, now: number) {
    db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(now);
    db.prepare("INSERT INTO sessions VALUES (?, ?)").run(id, expiresAt);
  }

  function sessionExists(id: string, now: number) {
    return !!db.prepare("SELECT 1 FROM sessions WHERE id = ? AND expires_at > ?").get(id, now);
  }

  function removeSession(id: string) {
    db.prepare("DELETE FROM sessions WHERE id = ?").run(id);
  }

  return { db, close: () => db.close(), head, push, addSession, sessionExists, removeSession };
}

export function digest(data: string) {
  return createHash("sha256").update(data).digest("hex");
}
