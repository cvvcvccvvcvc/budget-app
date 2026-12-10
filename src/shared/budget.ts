import { formatMoney } from "./model.ts";
import type { Budget, Snapshot } from "./model.ts";

export function recurringAmount(budget: Budget, month: string) {
  const start = Object.keys(budget.defaults)
    .filter((date) => date <= month)
    .sort()
    .at(-1);
  return start ? (budget.defaults[start] ?? undefined) : undefined;
}

export function budgetAmount(budget: Budget, month: string) {
  return budget.months[month] ?? recurringAmount(budget, month);
}

function totalsByMonth(snapshot: Snapshot) {
  const totals = new Map<string, bigint>();
  for (const expense of Object.values(snapshot.expenses)) {
    if (expense.large) continue;
    const month = expense.spentOn.slice(0, 7);
    totals.set(month, (totals.get(month) ?? 0n) + BigInt(expense.amountKopecks));
  }
  return totals;
}

export function ordinaryTotal(snapshot: Snapshot, month: string) {
  return totalsByMonth(snapshot).get(month) ?? 0n;
}

export function monthBudgets(snapshot: Snapshot, month: string) {
  return Object.values(snapshot.budgets)
    .flatMap((budget) => {
      const amount = budgetAmount(budget, month);
      return amount === undefined ? [] : [{ budget, amount: BigInt(amount) }];
    })
    .sort((a, b) => a.budget.name.localeCompare(b.budget.name, "ru"));
}

export function exceededHardBudget(proposed: Snapshot, previous: Snapshot) {
  if (!Object.values(proposed.budgets).some((budget) => budget.kind === "hard")) return;
  const before = totalsByMonth(previous);
  for (const [month, spent] of totalsByMonth(proposed)) {
    if (spent <= (before.get(month) ?? 0n)) continue;
    const limit = monthBudgets(proposed, month).find(
      ({ budget, amount }) => budget.kind === "hard" && spent > amount,
    );
    if (limit) return { ...limit, month, spent };
  }
}

export function hardBudgetMessage(limit: NonNullable<ReturnType<typeof exceededHardBudget>>) {
  return `Строгий лимит «${limit.budget.name}» превышен на ${formatMoney(limit.spent - limit.amount)}`;
}
