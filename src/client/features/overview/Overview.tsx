import type { ReactNode } from "react";
import { formatMoney, summarize } from "../../../shared/model.ts";
import type { Expense, Snapshot } from "../../../shared/model.ts";
import { MonthPicker } from "../../app/MonthPicker.tsx";
import { DailySpending, MonthRemaining } from "../budgets/Budgets.tsx";
import { CategoryDot, categoryHue, hueColor } from "../categories/Categories.tsx";

const days = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "long",
  weekday: "long",
  timeZone: "UTC",
});
const dayLabel = (day: string) => days.format(new Date(day + "T12:00:00Z"));

function CategoryChart({
  categories,
  total,
  snapshot,
}: {
  categories: ReturnType<typeof summarize>["categories"];
  total: bigint;
  snapshot: Snapshot;
}) {
  let cumulative = 0n;
  let start = 0;
  const segments = categories.map((item) => {
    const color =
      item.id === null ? "#8c96a9" : hueColor(categoryHue(snapshot.categories[item.id]));
    cumulative += item.amount;
    const end = Number((cumulative * 1_000_000n) / total) / 10_000;
    const stop = `${color} ${start}% ${end}%`;
    start = end;
    return { ...item, color, stop };
  });

  return (
    <section className="report" aria-labelledby="report-title">
      <h2 id="report-title">Категории</h2>
      <div className="card category-chart">
        <div
          className="category-pie"
          aria-hidden="true"
          style={{
            backgroundImage: `conic-gradient(${segments.map(({ stop }) => stop).join(",")})`,
          }}
        />
        <ul aria-label="Суммы по категориям">
          {segments.map(({ id, name, amount, color }) => (
            <li className="line" key={id ?? "none"}>
              <span>
                <i className="category-dot" aria-hidden="true" style={{ backgroundColor: color }} />{" "}
                {name}
              </span>
              <b>{formatMoney(amount)}</b>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export function Overview({
  snapshot,
  month,
  onMonth,
  onEdit,
  onRecord,
  onBudget,
  large = false,
  entry,
}: {
  snapshot: Snapshot;
  month: string;
  onMonth: (month: string) => void;
  onEdit: (expense: Expense) => void;
  onRecord: () => void;
  onBudget: () => void;
  large?: boolean;
  entry?: ReactNode;
}) {
  const { total, categories, days: purchases } = summarize(snapshot, month, large);

  return (
    <section className="overview" aria-labelledby="overview-title">
      <h1 id="overview-title">{large ? "Крупные траты" : "Обзор"}</h1>
      {entry}
      {!large && <DailySpending snapshot={snapshot} />}
      <div className="card total-card">
        <MonthPicker month={month} onMonth={onMonth} />
        <p>{large ? "Крупные траты за месяц" : "Потрачено за месяц"}</p>
        <strong className="total-amount">{formatMoney(total)}</strong>
      </div>
      {!large && <MonthRemaining snapshot={snapshot} month={month} onBudget={onBudget} />}
      {!purchases.size ? (
        <div className="card empty-month">
          <p>
            {large ? "В этом месяце пока нет крупных трат." : "В этом месяце пока нет покупок."}
          </p>
          {!large && (
            <button type="button" className="secondary" onClick={onRecord}>
              Записать трату
            </button>
          )}
        </div>
      ) : (
        <>
          {!large && <CategoryChart categories={categories} total={total} snapshot={snapshot} />}
          <section className="report" aria-labelledby="purchases-title">
            <h2 id="purchases-title">Покупки</h2>
            {Array.from(purchases, ([day, expenses]) => (
              <div className="day" key={day}>
                <h3>{dayLabel(day)}</h3>
                <ul className="card list">
                  {expenses.map((expense) => {
                    const category = expense.categoryId && snapshot.categories[expense.categoryId];
                    return (
                      <li key={expense.id}>
                        <button type="button" className="purchase" onClick={() => onEdit(expense)}>
                          <span>
                            <b>
                              {large ? (
                                expense.title || "Крупная трата"
                              ) : (
                                <>
                                  {category && <CategoryDot hue={categoryHue(category)} />}{" "}
                                  {category ? category.name : "Без категории"}
                                </>
                              )}
                            </b>
                            {!large && expense.title && <small>{expense.title}</small>}
                          </span>
                          <strong>{formatMoney(expense.amountKopecks)}</strong>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </section>
        </>
      )}
    </section>
  );
}
