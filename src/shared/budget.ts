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

export function dailySpending(snapshot: Snapshot, day: string) {
  const month = day.slice(0, 7);
  let spent = 0n;
  let beforeToday = 0n;
  for (const expense of Object.values(snapshot.expenses)) {
    if (expense.large || expense.spentOn.slice(0, 7) !== month) continue;
    if (expense.spentOn === day) spent += BigInt(expense.amountKopecks);
    if (expense.spentOn < day) beforeToday += BigInt(expense.amountKopecks);
  }
  const limits = monthBudgets(snapshot, month);
  const end = new Date(day + "T12:00:00Z");
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  const daysLeft = BigInt(end.getUTCDate() - Number(day.slice(-2)) + 1);
  const guides = limits.map(({ budget, amount }) => ({
    budget,
    guide: (amount > beforeToday ? amount - beforeToday : 0n) / daysLeft,
  }));
  return { spent, guides };
}
