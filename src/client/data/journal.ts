import {
  emptySnapshot,
  futureExpenseMessage,
  journalDate,
  headSchema,
  sameBudget,
  snapshotSchema,
  sameCategory,
  sameExpense,
  sameSnapshot,
} from "../../shared/model.ts";
import type { Budget, Category, Expense, Head, Snapshot } from "../../shared/model.ts";
import type { Conflict } from "../../shared/merge.ts";

export interface Draft {
  id: string;
  title: string;
  amount: string;
  categoryId: string | null;
  date: string;
}

export interface BudgetDraft {
  id: string;
  month: string;
  original?: Budget;
  name: string;
  hue: number;
  monthly: string;
  recurring: string;
}

export interface Journal {
  version: 3;
  trusted: boolean;
  working: Snapshot;
  base: Head | null;
  legacyBase?: true;
  pending: { id: string; body: string } | null;
  reconcile: Head | null;
  conflicts: Conflict[];
}

const unlocked = () => ({
  version: 3 as const,
  trusted: false,
  working: emptySnapshot(),
  base: null,
  pending: null,
  reconcile: null,
  conflicts: [],
});
const channel = new BroadcastChannel("life-budget");
const storeName = "journal";
const journalKey = "current";
const draftPrefix = "draft:";
const checkpointPrefix = "budget-pending-draft:";
let connection: Promise<IDBDatabase> | undefined;

export function blankDraft(): Draft {
  return { id: crypto.randomUUID(), title: "", amount: "", categoryId: null, date: journalDate() };
}

function database() {
  return (connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("life-budget", 3);
    request.onupgradeneeded = (event) => {
      if (event.oldVersion === 0) request.result.createObjectStore(storeName);
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => {
        request.result.close();
        connection = undefined;
      };
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Закройте другую вкладку и обновите страницу"));
  }));
}

export class JournalError extends Error {}
export class EditConflict<T> extends Error {
  current?: T;
  constructor(current?: T) {
    super("Запись изменилась в другой вкладке или на другом устройстве");
    this.current = current;
  }
}

async function transaction<T>(
  mode: IDBTransactionMode,
  callback: (
    store: IDBObjectStore,
    result: (value: T) => void,
    fail: (error: unknown) => void,
  ) => void,
) {
  const db = await database();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(
      storeName,
      mode,
      mode === "readwrite" ? { durability: "strict" } : undefined,
    );
    let value: T;
    let failure: unknown;
    tx.oncomplete = () => resolve(value);
    tx.onabort = () => reject(failure ?? tx.error ?? new Error("Запись прервана"));
    callback(
      tx.objectStore(storeName),
      (result) => {
        value = result;
      },
      (error) => {
        failure = error;
        tx.abort();
      },
    );
  });
}

function readJournal(value: unknown): Journal {
  if (value === undefined) return unlocked();
  if (typeof value === "object" && value !== null && "version" in value) {
    if (value.version === 3) return value as Journal;
    if (value.version === 1 || value.version === 2) {
      const legacy = value as Omit<Journal, "version" | "working" | "base" | "reconcile"> & {
        version: 1 | 2;
        working: unknown;
        base: unknown;
        reconcile: unknown;
      };
      return {
        ...legacy,
        version: 3,
        working: snapshotSchema.parse(legacy.working),
        base: legacy.base ? headSchema.parse(legacy.base) : null,
        legacyBase: legacy.base ? true : undefined,
        reconcile: legacy.reconcile ? headSchema.parse(legacy.reconcile) : null,
      };
    }
  }
  throw new JournalError("Обновите приложение, чтобы открыть журнал этой версии");
}

async function journalTransaction<T>(
  mode: IDBTransactionMode,
  update: (journal: Journal, store: IDBObjectStore) => T,
) {
  return transaction<T>(mode, (store, result, fail) => {
    const request = store.get(journalKey);
    request.onsuccess = () => {
      try {
        result(update(readJournal(request.result), store));
      } catch (error) {
        fail(error);
      }
    };
  });
}

export const read = () => journalTransaction("readonly", (journal) => journal);

export async function change(
  update: (journal: Journal, store: IDBObjectStore) => boolean,
  notify = true,
) {
  const changed = await journalTransaction("readwrite", (journal, store) => {
    const changed = update(journal, store);
    if (changed) store.put(journal, journalKey);
    return changed;
  });
  if (changed && notify) channel.postMessage(null);
  return changed;
}

export function subscribe(callback: () => void) {
  channel.addEventListener("message", callback);
  return () => channel.removeEventListener("message", callback);
}

export function isDirty(journal: Journal) {
  return (
    journal.pending !== null ||
    journal.conflicts.length > 0 ||
    journal.reconcile !== null ||
    !sameSnapshot(journal.working, journal.base?.snapshot ?? emptySnapshot())
  );
}

function requireTrust(journal: Journal) {
  if (!journal.trusted) throw new JournalError("Войдите, чтобы продолжить");
}

function draftHasInput(draft: Draft) {
  return draft.title || draft.amount || draft.categoryId || draft.date !== journalDate();
}

export async function saveDraft(draft: Draft, slot: string) {
  const entry = { slot, draft, updated: Date.now() };
  const key = checkpointPrefix + slot;
  const checkpoint = JSON.stringify(entry);
  // The page can unload between an input event and the IndexedDB commit.
  updateCheckpoint(key, checkpoint);
  await change((journal, store) => {
    requireTrust(journal);
    if (draftHasInput(draft)) {
      store.put(entry, draftPrefix + slot);
    } else {
      store.delete(draftPrefix + slot);
    }
    return false;
  });
  updateCheckpoint(key, null, checkpoint);
}

type DraftEntry = { slot: string; draft: Draft; updated: number };

function updateCheckpoint(key: string, value: string | null, expected?: string) {
  try {
    if (expected !== undefined && localStorage.getItem(key) !== expected) return;
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // IndexedDB is still available when a browser blocks localStorage.
  }
}

function checkpoints(): DraftEntry[] {
  try {
    return Object.keys(localStorage)
      .filter((key) => key.startsWith(checkpointPrefix))
      .map((key) => JSON.parse(localStorage.getItem(key)!) as DraftEntry);
  } catch {
    return [];
  }
}

async function savedDrafts() {
  return transaction<DraftEntry[]>("readonly", (store, result) => {
    const items: DraftEntry[] = [];
    const cursor = store.openCursor(IDBKeyRange.bound(draftPrefix, "draft;"));
    cursor.onsuccess = () => {
      const row = cursor.result;
      if (!row) {
        result(items);
        return;
      }
      items.push({ slot: String(row.key).slice(draftPrefix.length), ...row.value });
      row.continue();
    };
  });
}

function claimDraft(slot: string) {
  return new Promise<(() => void) | null>((resolve, reject) => {
    if (!navigator.locks) {
      resolve(() => {});
      return;
    }
    void navigator.locks
      .request(draftPrefix + slot, { ifAvailable: true }, (lock) => {
        if (!lock) return resolve(null);
        return new Promise<void>((release) => resolve(release));
      })
      .catch(reject);
  });
}

async function openDraft(large = false) {
  const storageKey = large ? "budget-draft-slot-large" : "budget-draft-slot";
  const preferred = sessionStorage.getItem(storageKey);
  const sameScope = (slot: string) => slot.startsWith("large/") === large;
  const items = new Map(
    (await savedDrafts())
      .filter((entry) => sameScope(entry.slot))
      .map((entry) => [entry.slot, entry]),
  );
  const { working } = await read();
  for (const entry of checkpoints().filter((entry) => sameScope(entry.slot))) {
    if (working.expenses[entry.draft.id]) {
      updateCheckpoint(checkpointPrefix + entry.slot, null, JSON.stringify(entry));
    } else if (entry.updated >= (items.get(entry.slot)?.updated ?? 0)) {
      items.set(entry.slot, entry);
    }
  }
  const recent = [...items.values()].sort((a, b) => b.updated - a.updated);
  const slots = new Set([
    preferred,
    ...recent.map((entry) => entry.slot),
    (large ? "large/" : "") + crypto.randomUUID(),
  ]);
  for (const slot of slots) {
    if (!slot) continue;
    const release = await claimDraft(slot);
    if (!release) continue;
    sessionStorage.setItem(storageKey, slot);
    const saved = items.get(slot)?.draft;
    return {
      slot,
      release,
      draft: saved ?? blankDraft(),
      started: !!saved && !!draftHasInput(saved),
    };
  }
  throw new JournalError("Не удалось открыть форму записи");
}

export async function openDrafts() {
  const record = await openDraft();
  try {
    return { record, large: await openDraft(true) };
  } catch (error) {
    record.release();
    throw error;
  }
}

export async function writeExpense(expense: Expense, original?: Expense, slot?: string) {
  await change((journal, store) => {
    requireTrust(journal);
    if (expense.spentOn > journalDate()) throw new JournalError(futureExpenseMessage);
    const current = journal.working.expenses[expense.id];
    if (!original && current) return false;
    if (original && current && !sameExpense(original, current)) throw new EditConflict(current);
    if (original && !current) throw new EditConflict<Expense>();
    const proposed = {
      ...journal.working,
      expenses: { ...journal.working.expenses, [expense.id]: expense },
    };
    journal.working = proposed;
    if (slot) store.delete(draftPrefix + slot);
    return true;
  });
  if (slot) updateCheckpoint(checkpointPrefix + slot, null);
}

export function deleteExpense(id: string, original: Expense) {
  return change((journal) => {
    requireTrust(journal);
    const current = journal.working.expenses[id];
    if (current && !sameExpense(original, current)) throw new EditConflict(current);
    delete journal.working.expenses[id];
    return !!current;
  });
}

export function writeCategory(category: Category, original?: Category) {
  return change((journal) => {
    requireTrust(journal);
    const current = journal.working.categories[category.id];
    if (!sameCategory(original, current)) throw new EditConflict(current);
    journal.working.categories[category.id] = category;
    return true;
  });
}

const budgetDraftKey = (month: string) => "budget-editor:" + month;

export function readBudgetDraft(month: string) {
  return transaction<BudgetDraft | undefined>("readonly", (store, result) => {
    const request = store.get(budgetDraftKey(month));
    request.onsuccess = () => result(request.result as BudgetDraft | undefined);
  });
}

export function saveBudgetDraft(draft: BudgetDraft) {
  return change((journal, store) => {
    requireTrust(journal);
    store.put(draft, budgetDraftKey(draft.month));
    return false;
  });
}

function deleteBudgetDraft(store: IDBObjectStore, draft: BudgetDraft) {
  const key = budgetDraftKey(draft.month);
  const request = store.get(key);
  request.onsuccess = () => {
    if (request.result?.id === draft.id) store.delete(key);
  };
}

export function clearBudgetDraft(draft: BudgetDraft) {
  return change((journal, store) => {
    requireTrust(journal);
    deleteBudgetDraft(store, draft);
    return false;
  });
}

export function writeBudget(
  budget: Budget | undefined,
  previous: Budget | undefined,
  draft: BudgetDraft,
) {
  const id = (budget ?? previous)?.id;
  if (!id) throw new Error("Missing budget ID");
  return change((journal, store) => {
    requireTrust(journal);
    if (!sameBudget(previous, journal.working.budgets[id]))
      throw new EditConflict(journal.working.budgets[id]);
    if (budget) journal.working.budgets[id] = budget;
    else delete journal.working.budgets[id];
    deleteBudgetDraft(store, draft);
    return true;
  });
}

export async function wipeLocal(expected: Journal) {
  await change((journal, store) => {
    if (
      !sameSnapshot(journal.working, expected.working) ||
      journal.pending?.id !== expected.pending?.id ||
      journal.conflicts.length !== expected.conflicts.length ||
      journal.reconcile?.generation !== expected.reconcile?.generation ||
      journal.reconcile?.revision !== expected.reconcile?.revision
    ) {
      throw new JournalError("Журнал изменился. Проверьте записи и повторите выход");
    }
    store.clear();
    Object.assign(journal, unlocked(), { legacyBase: undefined });
    return true;
  });
  for (const entry of checkpoints()) updateCheckpoint(checkpointPrefix + entry.slot, null);
}
