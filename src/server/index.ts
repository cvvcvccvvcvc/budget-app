import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { makeApp } from "./app.ts";

function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

const database = resolve(process.env.BUDGET_DATABASE ?? "data/budget.sqlite");
mkdirSync(dirname(database), { recursive: true, mode: 0o700 });
const app = await makeApp({
  origin: required("BUDGET_ORIGIN"),
  database,
  staticRoot: resolve("dist"),
  passwordHash: required("BUDGET_PASSWORD_HASH"),
  sessionSecret: required("BUDGET_SESSION_SECRET"),
  release: process.env.BUDGET_RELEASE ?? "local",
  proxy: process.env.BUDGET_PROXY === "1",
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void app.close();
  });
}
await app.listen({ host: process.env.HOST ?? "127.0.0.1", port: Number(process.env.PORT ?? 4173) });
