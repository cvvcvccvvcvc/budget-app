import { mergeSnapshots } from "../../shared/merge.ts";
import {
  categoryColorHeader,
  emptySnapshot,
  hasNewFutureDate,
  headSchema,
  journalVersionHeader,
  restoreBlankDescriptions,
  pushSchema,
  upgradeSnapshot,
  missingCategoryHues,
  sameSnapshot,
  withCategoryHues,
} from "../../shared/model.ts";
import type { Conflict } from "../../shared/merge.ts";
import type { Head, Push } from "../../shared/model.ts";
import { change, isDirty, JournalError, read, wipeLocal } from "./journal.ts";

export type SyncStatus = "ready" | "local" | "login" | "attention";
export class SignInError extends Error {}
class SyncProtocolError extends Error {}

function request(path: string, options?: RequestInit) {
  const headers = new Headers(options?.headers);
  if (path === "/api/sync") {
    headers.set(categoryColorHeader, "1");
    headers.set(journalVersionHeader, "3");
  }
  return fetch(path, { ...options, headers, signal: AbortSignal.timeout(12_000) });
}

function acceptHead(journal: Awaited<ReturnType<typeof read>>, head: Head) {
  if (!journal.base || journal.base.generation !== head.generation) {
    const empty = emptySnapshot();
    if (sameSnapshot(journal.working, empty) || sameSnapshot(journal.working, head.snapshot)) {
      journal.working = structuredClone(head.snapshot);
      journal.base = head;
      journal.legacyBase = undefined;
    } else if (journal.base || !sameSnapshot(head.snapshot, empty)) {
      journal.reconcile = head;
    } else {
      journal.base = head;
      journal.legacyBase = undefined;
    }
    return;
  }
  if (
    head.revision < journal.base.revision ||
    (head.revision === journal.base.revision && !journal.legacyBase)
  )
    return;
  const base = journal.base.snapshot;
  const merged = journal.legacyBase
    ? mergeSnapshots(
        restoreBlankDescriptions(base, head.snapshot),
        restoreBlankDescriptions(journal.working, head.snapshot, base),
        head.snapshot,
      )
    : mergeSnapshots(base, journal.working, head.snapshot);
  journal.working = merged.snapshot;
  journal.conflicts = merged.conflicts;
  journal.base = head;
  journal.legacyBase = undefined;
}

async function decodeHead(response: Response) {
  const parsed = headSchema.safeParse(await response.json());
  if (!parsed.success)
    throw new SyncProtocolError("Версия журнала на сервере изменилась. Обновите приложение");
  return parsed.data;
}

async function syncOnce(): Promise<SyncStatus> {
  while (true) {
    const journal = await read();
    if (!journal.trusted) return "login";
    if (journal.reconcile || journal.conflicts.length) return "attention";
    if (journal.pending) {
      const { id, body } = journal.pending;
      const response = await request("/api/sync", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body,
      });
      if (response.status === 401) return "login";
      if (response.status === 422) {
        const problem = await response.json().catch(() => null);
        if (
          problem?.error !== "future-expense-date" &&
          problem?.error !== "hard-budget" &&
          problem?.error !== "upgrade-required"
        ) {
          throw new SyncProtocolError("Сервер отклонил снимок. Локальные записи сохранены");
        }
        await change((current) => {
          if (!current.trusted || current.pending?.id !== id) return false;
          current.pending = null;
          return true;
        });
        continue;
      }
      if (!response.ok && response.status !== 409) throw new Error("Сервер недоступен");
      const head = await decodeHead(response);
      await change((current) => {
        if (!current.trusted || current.pending?.id !== id) return false;
        current.pending = null;
        if (response.ok) {
          const wire = pushSchema.parse(JSON.parse(body)).snapshot;
          const sent = upgradeSnapshot(wire);
          const normalizedSent = withCategoryHues(sent, missingCategoryHues(sent, head.snapshot));
          const working = withCategoryHues(
            current.working,
            missingCategoryHues(current.working, head.snapshot),
          );
          const merged =
            wire.schemaVersion < 3
              ? mergeSnapshots(
                  restoreBlankDescriptions(normalizedSent, head.snapshot),
                  restoreBlankDescriptions(working, head.snapshot, sent),
                  head.snapshot,
                )
              : mergeSnapshots(normalizedSent, working, head.snapshot);
          current.working = merged.snapshot;
          current.conflicts = merged.conflicts;
          current.base = head;
          current.legacyBase = undefined;
        } else acceptHead(current, head);
        return true;
      });
      continue;
    }

    if (
      journal.base &&
      !journal.legacyBase &&
      !sameSnapshot(journal.base.snapshot, journal.working)
    ) {
      await change((current) => {
        if (
          !current.trusted ||
          current.pending ||
          current.reconcile ||
          current.conflicts.length ||
          !current.base ||
          current.legacyBase ||
          sameSnapshot(current.working, current.base.snapshot)
        )
          return false;
        if (hasNewFutureDate(current.working, current.base.snapshot)) {
          throw new SyncProtocolError(
            "Чтобы синхронизировать журнал, исправьте даты будущих покупок в обзоре",
          );
        }
        const id = crypto.randomUUID();
        const body: Push = {
          generation: current.base.generation,
          baseRevision: current.base.revision,
          requestId: id,
          snapshot: current.working,
        };
        current.pending = { id, body: JSON.stringify(body) };
        return true;
      });
      continue;
    }

    const response = await request("/api/sync", { cache: "no-store" });
    if (response.status === 401) return "login";
    if (!response.ok) throw new Error("Сервер недоступен");
    const head = await decodeHead(response);
    await change((current) => {
      if (
        !current.trusted ||
        current.pending ||
        current.reconcile ||
        current.conflicts.length ||
        (current.base?.generation === head.generation &&
          (current.base.revision > head.revision ||
            (current.base.revision === head.revision && !current.legacyBase)))
      )
        return false;
      // A response from a previous generation can arrive after another tab has advanced the base.
      if (
        current.base?.generation !== journal.base?.generation ||
        current.base?.revision !== journal.base?.revision
      )
        return false;
      acceptHead(current, head);
      return true;
    });
    const updated = await read();
    if (updated.reconcile || updated.conflicts.length) return "attention";
    if (!updated.trusted) return "login";
    if (!isDirty(updated)) return "ready";
  }
}

export function createSync(
  report: (status: SyncStatus, error?: string) => void,
  refresh: () => Promise<void>,
) {
  let running: Promise<void> | undefined;
  let wakeAgain = false;
  let timer: ReturnType<typeof setTimeout>;
  let retry = 2_000;
  let active = true;

  function schedule(delay: number) {
    clearTimeout(timer);
    if (active && !document.hidden)
      timer = setTimeout(() => {
        void wake();
      }, delay);
  }

  async function run() {
    do {
      wakeAgain = false;
      clearTimeout(timer);
      try {
        const status = await syncOnce();
        retry = 2_000;
        report(status);
        if (status === "ready") schedule(30_000);
      } catch (error) {
        const fatal = error instanceof SyncProtocolError;
        report("local", fatal ? error.message : undefined);
        if (!fatal) {
          schedule(retry);
          retry = Math.min(retry * 2, 60_000);
        }
      }
      await refresh();
    } while (active && wakeAgain);
  }

  function wake() {
    if (!active) return Promise.resolve();
    if (running) {
      wakeAgain = true;
      return running;
    }
    running = run().finally(() => {
      running = undefined;
    });
    return running;
  }

  return {
    wake,
    stop: () => {
      active = false;
      clearTimeout(timer);
    },
  };
}

export async function signIn(password: string) {
  const response = await request("/api/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password }),
  });
  if (response.status === 401) throw new SignInError("Неверный пароль");
  if (response.status === 429)
    throw new SignInError("Слишком много попыток. Попробуйте через 15 минут");
  if (!response.ok) throw new SignInError("Не удалось войти. Попробуйте ещё раз");
  if ((await read()).trusted) return;
  const initial = await request("/api/sync", { cache: "no-store" });
  if (!initial.ok) throw new SignInError("Не удалось загрузить журнал. Попробуйте войти ещё раз");
  const head = await decodeHead(initial);
  await change((current) => {
    if (current.trusted) return false;
    acceptHead(current, head);
    current.trusted = true;
    return true;
  });
}

export async function signOut(allowDiscard: boolean) {
  const journal = await read();
  if (!allowDiscard && isDirty(journal)) {
    throw new JournalError("На устройстве есть неотправленные изменения");
  }
  const response = await request("/api/session", { method: "DELETE" });
  if (!response.ok) throw new SignInError("Не удалось завершить сеанс");
  await wipeLocal(journal);
}

export function reconcileGenerations() {
  return change((journal) => {
    if (!journal.trusted || !journal.reconcile) return false;
    const head = journal.reconcile;
    // Without a common base, keep entries from either copy until the owner reviews collisions.
    const merged = mergeSnapshots(emptySnapshot(), journal.working, head.snapshot);
    journal.base = head;
    journal.legacyBase = undefined;
    journal.reconcile = null;
    journal.working = merged.snapshot;
    journal.conflicts = merged.conflicts;
    return true;
  });
}

export function resolveConflict(kind: Conflict["kind"], id: string, takeRemote: boolean) {
  return change((journal) => {
    if (!journal.trusted) return false;
    const index = journal.conflicts.findIndex(
      (conflict) => conflict.kind === kind && conflict.id === id,
    );
    if (index < 0) return false;
    const [conflict] = journal.conflicts.splice(index, 1);
    if (takeRemote && conflict.kind === "expenses") {
      if (conflict.remote) journal.working.expenses[id] = conflict.remote;
      else delete journal.working.expenses[id];
    }
    if (takeRemote && conflict.kind === "budgets") {
      if (conflict.remote) journal.working.budgets[id] = conflict.remote;
      else delete journal.working.budgets[id];
    }
    if (takeRemote && conflict.kind === "categories")
      journal.working.categories[id] = conflict.remote;
    return true;
  });
}
