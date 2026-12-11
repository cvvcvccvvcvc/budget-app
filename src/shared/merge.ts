import { sameBudget, sameCategory, sameExpense } from "./model.ts";
import type { Budget, Category, Expense, Snapshot } from "./model.ts";

export type Conflict =
  | { kind: "expenses"; id: string; remote?: Expense }
  | { kind: "categories"; id: string; remote: Category }
  | { kind: "budgets"; id: string; remote?: Budget };

function mergeCollection<T>(
  base: Record<string, T>,
  local: Record<string, T>,
  remote: Record<string, T>,
  same: (a?: T, b?: T) => boolean,
  onConflict: (id: string, remote?: T) => void,
) {
  const result: Record<string, T> = {};
  for (const id of new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)])) {
    const before = base[id];
    const left = local[id];
    const right = remote[id];
    const unchangedLocally = same(left, before);
    if (!unchangedLocally && !same(right, before) && !same(left, right)) onConflict(id, right);
    const chosen = unchangedLocally ? right : left;
    if (chosen) result[id] = chosen;
  }
  return result;
}

export function mergeSnapshots(base: Snapshot, local: Snapshot, remote: Snapshot) {
  const conflicts: Conflict[] = [];
  const expenses = mergeCollection(
    base.expenses,
    local.expenses,
    remote.expenses,
    sameExpense,
    (id, value) => conflicts.push({ kind: "expenses", id, remote: value }),
  );
  // Categories can be archived but are never deleted.
  const categories = {
    ...base.categories,
    ...mergeCollection(
      base.categories,
      local.categories,
      remote.categories,
      sameCategory,
      (id, value) => {
        if (value) conflicts.push({ kind: "categories", id, remote: value });
      },
    ),
  };
  const budgets = mergeCollection(
    base.budgets,
    local.budgets,
    remote.budgets,
    sameBudget,
    (id, value) => conflicts.push({ kind: "budgets", id, remote: value }),
  );
  return { snapshot: { schemaVersion: 3 as const, expenses, categories, budgets }, conflicts };
}
