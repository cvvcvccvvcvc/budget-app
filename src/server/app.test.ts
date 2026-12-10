import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { categoryColorHeader, headSchema, emptySnapshot, journalDate } from "../shared/model.ts";
import { makeApp } from "./app.ts";
import { hashPassword } from "./auth.ts";

test("session, origin, CAS and durable retry survive reopening the database", async () => {
  const root = await mkdtemp(join(tmpdir(), "budget-test-"));
  const origin = "https://budget.example.com";
  const config = {
    origin,
    database: join(root, "budget.sqlite"),
    passwordHash: await hashPassword("test-password-123"),
    sessionSecret: randomUUID(),
    release: "test",
  };
  let app = await makeApp(config);
  try {
    assert.equal((await app.inject("/api/sync")).statusCode, 401);
    const login = {
      method: "POST" as const,
      url: "/api/session",
      payload: { password: "test-password-123" },
    };
    assert.equal((await app.inject(login)).statusCode, 403);
    const response = await app.inject({ ...login, headers: { origin } });
    assert.equal(response.statusCode, 204);
    assert.match(
      String(response.headers["set-cookie"]),
      /^__Host-budget=.*; Secure; SameSite=Lax/u,
    );
    const cookie = String(response.headers["set-cookie"]).split(";")[0];
    const head = headSchema.parse(
      (await app.inject({ url: "/api/sync", headers: { cookie } })).json(),
    );
    const id = randomUUID();
    const body = {
      generation: head.generation,
      baseRevision: head.revision,
      requestId: randomUUID(),
      snapshot: {
        ...emptySnapshot(),
        expenses: {
          [id]: {
            id,
            title: "Кофе",
            spentOn: journalDate(2),
            amountKopecks: 18050,
            createdAt: "2026-12-01T10:00:00.000Z",
            categoryId: null,
          },
        },
      },
    };
    const push = (payload: unknown, colors = false) =>
      app.inject({
        method: "PUT",
        url: "/api/sync",
        payload: JSON.stringify(payload),
        headers: {
          cookie,
          origin,
          "content-type": "application/json",
          ...(colors ? { [categoryColorHeader]: "1" } : {}),
        },
      });

    assert.equal((await push({ ...body, generation: randomUUID() })).statusCode, 409);
    const future = await push({
      ...body,
      snapshot: {
        ...body.snapshot,
        expenses: { [id]: { ...body.snapshot.expenses[id], spentOn: journalDate(-1) } },
      },
    });
    assert.equal(future.statusCode, 422);
    assert.deepEqual(future.json(), { error: "future-expense-date" });

    const saved = await push(body);
    assert.equal(saved.statusCode, 200);
    assert.equal(headSchema.parse(saved.json()).revision, 1);
    const stale = await push({ ...body, requestId: randomUUID() });
    assert.equal(stale.statusCode, 409);
    assert.deepEqual(stale.json(), saved.json());
    const advanced = await push({ ...body, requestId: randomUUID(), baseRevision: 1 });
    assert.equal(headSchema.parse(advanced.json()).revision, 2);

    await app.close();
    app = await makeApp(config);
    assert.deepEqual((await push(body)).json(), saved.json());
    assert.equal((await push({ ...body, snapshot: emptySnapshot() })).statusCode, 422);
    const categoryId = randomUUID();
    const category = { id: categoryId, name: "Еда", archived: false };
    const colored = {
      ...body,
      requestId: randomUUID(),
      baseRevision: 2,
      snapshot: { ...body.snapshot, categories: { [categoryId]: { ...category, hue: 220 } } },
    };
    assert.equal(
      headSchema.parse((await push(colored, true)).json()).snapshot.categories[categoryId].hue,
      220,
    );
    const legacy = {
      ...colored,
      requestId: randomUUID(),
      baseRevision: 3,
      snapshot: {
        ...colored.snapshot,
        categories: { [categoryId]: { ...category, name: "Продукты" } },
      },
    };
    const legacyAcknowledgement = headSchema.parse((await push(legacy)).json());
    assert.equal(legacyAcknowledgement.snapshot.categories[categoryId].hue, undefined);
    assert.equal(legacyAcknowledgement.snapshot.categories[categoryId].name, "Продукты");
    const fresh = {
      ...colored,
      requestId: randomUUID(),
      baseRevision: 4,
      snapshot: {
        ...colored.snapshot,
        categories: { [categoryId]: { ...category, name: "Продукты", hue: 25 } },
      },
    };
    assert.equal((await push(fresh, true)).statusCode, 200);
    await app.close();
    app = await makeApp(config);
    assert.equal(
      headSchema.parse((await push(legacy, true)).json()).snapshot.categories[categoryId].hue,
      220,
    );
    const current = await app.inject({
      url: "/api/sync",
      headers: { cookie, [categoryColorHeader]: "1" },
    });
    assert.equal(headSchema.parse(current.json()).snapshot.categories[categoryId].hue, 25);
    const legacyHead = await app.inject({ url: "/api/sync", headers: { cookie } });
    assert.equal(
      headSchema.parse(legacyHead.json()).snapshot.categories[categoryId].hue,
      undefined,
    );
    assert.equal(
      (await app.inject({ url: "/api/session", method: "DELETE", headers: { cookie, origin } }))
        .statusCode,
      204,
    );
    assert.equal((await app.inject({ url: "/api/sync", headers: { cookie } })).statusCode, 401);
  } finally {
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});
