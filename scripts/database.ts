import { existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { backup, DatabaseSync } from "node:sqlite";
import { openStore } from "../src/server/store.ts";

const [command, source, destination] = process.argv.slice(2);
if (!source || !existsSync(source)) throw new Error("Укажите существующий файл SQLite");

function verify(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    if (db.prepare("PRAGMA integrity_check").get()?.integrity_check !== "ok") {
      throw new Error("SQLite integrity check failed");
    }
    const row = db.prepare("SELECT generation, revision FROM sync_state WHERE singleton = 1").get();
    if (!row) throw new Error("Журнал отсутствует");
    console.log(JSON.stringify(row));
  } finally {
    db.close();
  }
}

if (command === "backup" && destination && !existsSync(destination)) {
  const db = new DatabaseSync(source, { readOnly: true });
  try {
    await backup(db, destination);
    verify(destination);
  } finally {
    db.close();
  }
} else if (command === "reseed") {
  const store = openStore(source);
  try {
    store.db.exec("BEGIN IMMEDIATE");
    store.db.prepare("UPDATE sync_state SET generation = ? WHERE singleton = 1").run(randomUUID());
    store.db.exec("DELETE FROM accepted_requests; DELETE FROM sessions; COMMIT");
  } finally {
    store.close();
  }
  verify(source);
} else if (command === "verify") {
  verify(source);
} else {
  throw new Error("Используйте backup <база> <новая копия>, verify <копия> или reseed <копия>");
}
