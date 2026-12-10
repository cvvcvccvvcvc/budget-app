import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import {
  emptySnapshot,
  journalDate,
  formatMoney,
  parseMoney,
  snapshotSchema,
  summarize,
} from "./model.ts";
import type { Expense } from "./model.ts";
import { budgetAmount, exceededHardBudget, ordinaryTotal } from "./budget.ts";
import { mergeSnapshots } from "./merge.ts";

function purchase(title: string, amountKopecks: number, spentOn = "2026-11-30"): Expense {
  return {
    id: randomUUID(),
    title,
    amountKopecks,
    spentOn,
    createdAt: "2026-11-30T12:00:00.000Z",
    categoryId: null,
  };
}

test("money is parsed and summed exactly in kopecks", () => {
  for (const [value, expected] of [
    ["180", 18000],
    ["180.50", 18050],
    [" 180,5 ", 18050],
    ["90071992547409,91", Number.MAX_SAFE_INTEGER],
  ]) {
    assert.equal(parseMoney(String(value)), expected);
  }
  for (const value of ["", "0", "-1", "1,002", "2e5", "90071992547409.92"])
    assert.equal(parseMoney(value), undefined);
  const a = purchase("Кофе", 18050);
  const b = purchase("Обед", 32000);
  const c = purchase("Поездка", 9950);
  const snapshot = { ...emptySnapshot(), expenses: { [a.id]: a, [b.id]: b, [c.id]: c } };
  assert.equal(formatMoney(summarize(snapshot, "2026-11").total), "600\u00a0₽");
  a.spentOn = "2026-12-01";
  assert.equal(summarize(snapshot, "2026-11").total, 41950n);
  assert.equal(summarize(snapshot, "2026-12").total, 18050n);
});

test("independent expenses merge and deletion versus edit remains a conflict", () => {
  const shared = purchase("Кофе", 18050);
  const local = purchase("Обед", 32000);
  const remote = purchase("Поездка", 9950);
  const category = { id: randomUUID(), name: "Еда", archived: false };
  local.categoryId = category.id;
  const base = {
    ...emptySnapshot(),
    categories: { [category.id]: category },
    expenses: { [shared.id]: shared },
  };
  const changed = { ...shared, amountKopecks: 25000 };
  const left = { ...base, expenses: { [local.id]: local } };
  const right = {
    ...base,
    categories: { [category.id]: { ...category, archived: true } },
    expenses: { [shared.id]: changed, [remote.id]: remote },
  };
  const result = mergeSnapshots(base, left, right);
  assert.deepEqual(result.conflicts, [{ kind: "expenses", id: shared.id, remote: changed }]);
  assert.deepEqual(Object.keys(result.snapshot.expenses).sort(), [local.id, remote.id].sort());
  assert.equal(result.snapshot.categories[category.id].archived, true);
  assert.equal(snapshotSchema.safeParse(result.snapshot).success, true);
});

test("journal shortcuts follow the owner calendar across midnight and year boundaries", () => {
  const before = new Date("2026-12-31T18:59:59Z");
  const after = new Date("2026-12-31T19:00:00Z");
  assert.equal(journalDate(0, before), "2026-12-31");
  assert.equal(journalDate(0, after), "2027-01-01");
  assert.equal(journalDate(1, after), "2026-12-31");
  assert.equal(journalDate(2, after), "2026-12-30");
});

test("per-month limits, recurring amounts and large expenses stay independent", () => {
  const ordinary = purchase("Обычная", 60_000, "2026-12-10");
  const large = { ...purchase("Крупная", 20_000_000, "2026-12-10"), large: true as const };
  const id = randomUUID();
  const budget = {
    id,
    name: "Лимит",
    kind: "hard" as const,
    hue: 8,
    months: { "2026-12": 60_000 },
    defaults: { "2027-01": 90_000, "2027-03": null },
  };
  const snapshot = {
    ...emptySnapshot(),
    budgets: { [id]: budget },
    expenses: { [ordinary.id]: ordinary, [large.id]: large },
  };
  assert.equal(budgetAmount(budget, "2026-11"), undefined);
  assert.equal(budgetAmount(budget, "2026-12"), 60_000);
  assert.equal(budgetAmount(budget, "2027-02"), 90_000);
  assert.equal(budgetAmount(budget, "2027-03"), undefined);
  assert.equal(ordinaryTotal(snapshot, "2026-12"), 60_000n);
  assert.equal(summarize(snapshot, "2026-12", true).total, 20_000_000n);
  assert.equal(exceededHardBudget(snapshot, emptySnapshot()), undefined);
  const extra = { ...ordinary, amountKopecks: 60_001 };
  const increase = { ...snapshot, expenses: { ...snapshot.expenses, [extra.id]: extra } };
  assert.equal(exceededHardBudget(increase, snapshot)?.month, "2026-12");
  assert.equal(exceededHardBudget(snapshot, increase), undefined);
  assert.equal(
    exceededHardBudget({ ...increase, budgets: { [id]: { ...budget, kind: "soft" } } }, snapshot),
    undefined,
  );
});
