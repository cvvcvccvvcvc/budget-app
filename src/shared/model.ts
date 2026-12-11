import { z } from "zod";

export const idSchema = z.uuid();
export const descriptionSchema = z.string().trim().max(200);
export const legacyExpenseTitle = "Без описания";
export const categoryNameSchema = z.string().trim().min(1).max(80);
export const dateSchema = z.iso.date();

const everydayExpenseSchema = z.strictObject({
  id: idSchema,
  title: descriptionSchema.min(1),
  amountKopecks: z.number().int().positive(),
  spentOn: dateSchema,
  categoryId: idSchema.nullable(),
  createdAt: z.iso.datetime(),
});

const versionTwoExpenseSchema = everydayExpenseSchema.extend({ large: z.literal(true).optional() });
export const expenseSchema = versionTwoExpenseSchema.extend({ title: descriptionSchema });

export const hueSchema = z.number().int().min(0).max(359);
export const categorySchema = z.strictObject({
  id: idSchema,
  name: categoryNameSchema,
  archived: z.boolean(),
  hue: hueSchema.optional(),
});

const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/u);
const budgetAmount = z.number().int().nonnegative();
const legacyBudgetSchema = z.strictObject({
  id: idSchema,
  name: categoryNameSchema,
  kind: z.enum(["soft", "hard"]),
  hue: hueSchema,
  defaults: z.record(monthSchema, budgetAmount.nullable()),
  months: z.record(monthSchema, budgetAmount),
});

export const budgetSchema = legacyBudgetSchema.omit({ kind: true });

const categoriesSchema = z.record(idSchema, categorySchema);
const legacySnapshotSchema = z.strictObject({
  schemaVersion: z.literal(1),
  expenses: z.record(idSchema, everydayExpenseSchema),
  categories: categoriesSchema,
});
const versionTwoSnapshotSchema = z.strictObject({
  schemaVersion: z.literal(2),
  expenses: z.record(idSchema, versionTwoExpenseSchema),
  categories: categoriesSchema,
  budgets: z.record(idSchema, legacyBudgetSchema),
});

const currentSnapshotSchema = versionTwoSnapshotSchema.extend({
  schemaVersion: z.literal(3),
  expenses: z.record(idSchema, expenseSchema),
  budgets: z.record(idSchema, budgetSchema),
});
const wireSnapshotSchema = z
  .discriminatedUnion("schemaVersion", [
    legacySnapshotSchema,
    versionTwoSnapshotSchema,
    currentSnapshotSchema,
  ])
  .refine(
    ({ expenses, categories, ...snapshot }) =>
      Object.entries(expenses).every(
        ([id, expense]) =>
          id === expense.id &&
          (expense.categoryId === null || Object.hasOwn(categories, expense.categoryId)),
      ) &&
      Object.entries(categories).every(([id, category]) => id === category.id) &&
      (snapshot.schemaVersion === 1 ||
        Object.entries(snapshot.budgets).every(([id, budget]) => id === budget.id)),
    "Неверная ссылка или идентификатор",
  );

export type Expense = z.infer<typeof expenseSchema>;
export type Category = z.infer<typeof categorySchema>;
export type Budget = z.infer<typeof budgetSchema>;
export type Snapshot = z.infer<typeof currentSnapshotSchema>;
export type WireSnapshot = z.infer<typeof wireSnapshotSchema>;

type LegacyBudget = z.infer<typeof legacyBudgetSchema>;

export function upgradeBudgets(
  budgets: Record<string, Budget | LegacyBudget>,
): Snapshot["budgets"] {
  return Object.fromEntries(
    Object.entries(budgets).map(([id, budget]) => [
      id,
      budgetSchema.parse({
        id,
        name: budget.name,
        hue: budget.hue,
        defaults: budget.defaults,
        months: budget.months,
      }),
    ]),
  );
}

export function upgradeSnapshot(snapshot: WireSnapshot): Snapshot {
  if (snapshot.schemaVersion === 3) return snapshot;
  return {
    ...snapshot,
    schemaVersion: 3,
    budgets: snapshot.schemaVersion === 2 ? upgradeBudgets(snapshot.budgets) : {},
  };
}

export const snapshotSchema = wireSnapshotSchema.transform(upgradeSnapshot);
const headFields = {
  generation: idSchema,
  revision: z.number().int().nonnegative(),
};
export const headSchema = z.strictObject({ ...headFields, snapshot: snapshotSchema });
export const pushSchema = z.strictObject({
  generation: idSchema,
  baseRevision: headFields.revision,
  requestId: idSchema,
  snapshot: wireSnapshotSchema,
});

export type Head = z.infer<typeof headSchema>;
export type Push = z.infer<typeof pushSchema>;
export const journalVersionHeader = "x-budget-journal-version";

export const emptySnapshot = (): Snapshot => ({
  schemaVersion: 3,
  expenses: {},
  categories: {},
  budgets: {},
});

export function parseMoney(input: string, allowZero = false): number | undefined {
  const match = input.trim().match(/^(\d+)(?:[,.](\d{1,2}))?$/u);
  if (!match) return;
  const rubles = match[1].replace(/^0+(?=\d)/u, "");
  if (rubles.length > 14) return;
  const kopecks = Number(rubles) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  if (Number.isSafeInteger(kopecks) && (kopecks > 0 || allowZero)) return kopecks;
}

export function parseExpenseAmount(input: string): number | undefined {
  const tokens = input.split(/([+\-−])/u);
  const first = parseMoney(tokens[0], true);
  if (first === undefined) return;
  let amount = BigInt(first);
  for (let index = 1; index < tokens.length; index += 2) {
    const operand = parseMoney(tokens[index + 1], true);
    if (operand === undefined) return;
    if (tokens[index] === "+") amount += BigInt(operand);
    else amount -= BigInt(operand);
  }
  if (amount > 0n && amount <= BigInt(Number.MAX_SAFE_INTEGER)) return Number(amount);
}

const rubles = new Intl.NumberFormat("ru-RU");

export function moneyInput(amount: number | bigint) {
  const kopecks = BigInt(amount);
  const fraction = kopecks % 100n;
  return String(kopecks / 100n) + (fraction ? `,${String(fraction).padStart(2, "0")}` : "");
}

export function formatMoney(amount: number | bigint) {
  const [whole, fraction] = moneyInput(amount).split(",");
  return rubles.format(BigInt(whole)) + (fraction ? `,${fraction}` : "") + "\u00a0₽";
}

const journalCalendar = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Yekaterinburg",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function journalDate(daysAgo = 0, now = new Date()) {
  const today = journalCalendar.format(now);
  if (!daysAgo) return today;
  const date = new Date(today + "T12:00:00Z");
  date.setUTCDate(date.getUTCDate() - daysAgo);
  return date.toISOString().slice(0, 10);
}

export const futureExpenseMessage = "Дата покупки не может быть позже сегодня";

export function hasNewFutureDate(snapshot: Snapshot, previous: Snapshot, today = journalDate()) {
  return Object.values(snapshot.expenses).some(
    (expense) =>
      expense.spentOn > today && expense.spentOn !== previous.expenses[expense.id]?.spentOn,
  );
}

export function sameExpense(a?: Expense, b?: Expense) {
  return (
    a === b ||
    (!!a &&
      !!b &&
      a.id === b.id &&
      a.title === b.title &&
      a.amountKopecks === b.amountKopecks &&
      a.spentOn === b.spentOn &&
      a.categoryId === b.categoryId &&
      a.createdAt === b.createdAt &&
      a.large === b.large)
  );
}

export function sameCategory(a?: Category, b?: Category) {
  return (
    a === b ||
    (!!a &&
      !!b &&
      a.id === b.id &&
      a.name === b.name &&
      a.archived === b.archived &&
      a.hue === b.hue)
  );
}

function sameCollection<T>(
  a: Record<string, T>,
  b: Record<string, T>,
  equals: (a?: T, b?: T) => boolean,
) {
  const ids = Object.keys(a);
  return ids.length === Object.keys(b).length && ids.every((id) => equals(a[id], b[id]));
}

export function sameBudget(a?: Budget, b?: Budget) {
  return (
    a === b ||
    (!!a &&
      !!b &&
      a.id === b.id &&
      a.name === b.name &&
      a.hue === b.hue &&
      sameCollection(a.defaults, b.defaults, Object.is) &&
      sameCollection(a.months, b.months, Object.is))
  );
}

export function sameSnapshot(a: Snapshot, b: Snapshot) {
  return (
    sameCollection(a.expenses, b.expenses, sameExpense) &&
    sameCollection(a.categories, b.categories, sameCategory) &&
    sameCollection(a.budgets, b.budgets, sameBudget)
  );
}

export const categoryColorHeader = "x-budget-category-colors";

export function missingCategoryHues(snapshot: Snapshot, source: Snapshot) {
  const hues: Record<string, number> = {};
  for (const [id, category] of Object.entries(snapshot.categories)) {
    const previousHue = source.categories[id]?.hue;
    if (category.hue === undefined && previousHue !== undefined) hues[id] = previousHue;
  }
  return hues;
}

export function withCategoryHues(snapshot: Snapshot, hues: Record<string, number>): Snapshot {
  if (!Object.keys(hues).length) return snapshot;
  const categories = { ...snapshot.categories };
  for (const [id, hue] of Object.entries(hues)) {
    if (categories[id]?.hue === undefined && categories[id])
      categories[id] = { ...categories[id], hue };
  }
  return { ...snapshot, categories };
}

export function restoreBlankDescriptions(
  snapshot: Snapshot,
  source: Snapshot,
  projection = snapshot,
) {
  const expenses = { ...snapshot.expenses };
  for (const [id, expense] of Object.entries(expenses)) {
    if (
      expense.title === legacyExpenseTitle &&
      projection.expenses[id]?.title === legacyExpenseTitle &&
      source.expenses[id]?.title === ""
    ) {
      expenses[id] = { ...expense, title: "" };
    }
  }
  return { ...snapshot, expenses };
}

export function summarize(snapshot: Snapshot, month: string, large = false) {
  const days = new Map<string, Expense[]>();
  const totals = new Map<string | null, bigint>();
  let total = 0n;
  const expenses = Object.values(snapshot.expenses)
    .filter((expense) => expense.spentOn.slice(0, 7) === month && !!expense.large === large)
    .sort(
      (a, b) =>
        b.spentOn.localeCompare(a.spentOn) ||
        b.createdAt.localeCompare(a.createdAt) ||
        b.id.localeCompare(a.id),
    );
  for (const expense of expenses) {
    const day = days.get(expense.spentOn) ?? [];
    day.push(expense);
    days.set(expense.spentOn, day);
    const amount = BigInt(expense.amountKopecks);
    totals.set(expense.categoryId, (totals.get(expense.categoryId) ?? 0n) + amount);
    total += amount;
  }
  const categories = Array.from(totals, ([id, amount]) => ({
    id,
    amount,
    name: id === null ? "Без категории" : snapshot.categories[id].name,
  })).sort((a, b) =>
    a.amount > b.amount ? -1 : a.amount < b.amount ? 1 : a.name.localeCompare(b.name, "ru"),
  );
  return { total, categories, days };
}
