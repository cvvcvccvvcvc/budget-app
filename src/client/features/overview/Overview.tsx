import { useState } from "react";
import type { ReactNode } from "react";
import type { CSSProperties } from "react";
import { formatMoney, summarize } from "../../../shared/model.ts";
import type { Expense, Snapshot } from "../../../shared/model.ts";
import { MonthPicker } from "../../app/MonthPicker.tsx";
import { MonthSummary } from "../budgets/Budgets.tsx";
import type { BudgetWrite } from "../budgets/Budgets.tsx";
import { categoryHue, hueColor } from "../categories/Categories.tsx";

const days = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "long",
  weekday: "long",
  timeZone: "UTC",
});
const dayLabel = (day: string) => days.format(new Date(day + "T12:00:00Z"));

const chartWidth = 112;
const centerX = 46;
const radius = 34;
const legendRow = 35;
const neutral = "#8c96a9";

function categoryLeader(angle: number, centerY: number, rowY: number) {
  const outer = radius + 11;
  const point = (r: number) => `${centerX + r * Math.cos(angle)} ${centerY + r * Math.sin(angle)}`;
  const clockwise = angle < 0 || angle > Math.PI;
  return `M ${point(radius + 8)} L ${point(outer)} A ${outer} ${outer} 0 0 ${Number(clockwise)} ${centerX + outer} ${centerY} L ${chartWidth - 4} ${rowY} H ${chartWidth}`;
}

function CategoryChart({
  categories,
  total,
  snapshot,
}: {
  categories: ReturnType<typeof summarize>["categories"];
  total: bigint;
  snapshot: Snapshot;
}) {
  const [selected, setSelected] = useState<string>();
  const rest = categories.length > 5 ? categories.slice(4) : [];
  const items = (rest.length ? categories.slice(0, 4) : categories).map((item) => ({
    ...item,
    key: item.id ?? "uncategorized",
    color: item.id === null ? neutral : hueColor(categoryHue(snapshot.categories[item.id])),
  }));
  if (rest.length) {
    items.push({
      id: null,
      key: "other",
      name: "Остальное",
      amount: rest.reduce((sum, item) => sum + item.amount, 0n),
      color: neutral,
    });
  }
  let cumulative = 0n;
  let start = 0;
  const segments = items.map((item) => {
    cumulative += item.amount;
    const end = Number((cumulative * 1_000_000n) / total) / 1_000_000;
    const segment = { ...item, start, end };
    start = end;
    return segment;
  });
  const activeIndex = Math.max(
    0,
    segments.findIndex(({ key }) => key === selected),
  );
  const active = segments[activeIndex];
  const height = Math.max(chartWidth, segments.length * legendRow);
  const centerY = height / 2;
  const rowY = centerY + (activeIndex - (segments.length - 1) / 2) * legendRow;
  const angle = Math.PI * (active.start + active.end - 0.5);

  return (
    <section className="report" aria-labelledby="report-title">
      <h2 id="report-title">Категории</h2>
      <div className="card category-report">
        <div
          className="category-chart"
          style={{ "--legend-row": `${legendRow}px` } as CSSProperties}
        >
          <svg width={chartWidth} height={height} aria-hidden="true">
            {segments.map(({ key, start, end, color }) => (
              <circle
                key={key}
                cx={centerX}
                cy={centerY}
                r={radius}
                pathLength={1}
                fill="none"
                stroke={color}
                strokeWidth={key === active.key ? 18 : 15}
                strokeDasharray={`${end - start} 1`}
                strokeDashoffset={-start}
                transform={`rotate(-90 ${centerX} ${centerY})`}
              />
            ))}
            <path d={categoryLeader(angle, centerY, rowY)} stroke={active.color} fill="none" />
          </svg>
          <ul className="chart-legend" aria-label="Суммы по категориям">
            {segments.map(({ key, name, amount, color, start, end }) => (
              <li key={key}>
                <button
                  type="button"
                  className="chart-key"
                  aria-pressed={key === active.key}
                  title={name}
                  onClick={() => setSelected(key)}
                >
                  <span className="chart-key-title">
                    <i
                      className="category-dot"
                      aria-hidden="true"
                      style={{ backgroundColor: color }}
                    />
                    <span>{name}</span>
                  </span>
                  <b>{Math.round((end - start) * 100)}%</b>
                  <small>{formatMoney(amount)}</small>
                </button>
              </li>
            ))}
          </ul>
        </div>
        {!!rest.length && (
          <details className="chart-rest">
            <summary>Что в «Остальном»</summary>
            <ul>
              {rest.map(({ id, name, amount }) => (
                <li className="line" key={id ?? "uncategorized"}>
                  <span>{name}</span>
                  <b>{formatMoney(amount)}</b>
                </li>
              ))}
            </ul>
          </details>
        )}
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
  onWriteBudget,
  large = false,
  entry,
}: {
  snapshot: Snapshot;
  month: string;
  onMonth: (month: string) => void;
  onEdit: (expense: Expense) => void;
  onRecord: () => void;
  onWriteBudget: BudgetWrite;
  large?: boolean;
  entry?: ReactNode;
}) {
  const { total, categories, days: purchases } = summarize(snapshot, month, large);

  return (
    <section className="overview" aria-labelledby="overview-title">
      <h1 id="overview-title">{large ? "Крупные траты" : "Обзор"}</h1>
      {entry}
      {large ? (
        <div className="card total-card">
          <MonthPicker month={month} onMonth={onMonth} />
          <p>Крупные траты за месяц</p>
          <strong className="total-amount">{formatMoney(total)}</strong>
        </div>
      ) : (
        <>
          <div className="overview-period">
            <MonthPicker month={month} onMonth={onMonth} />
          </div>
          <MonthSummary snapshot={snapshot} month={month} spent={total} onWrite={onWriteBudget} />
        </>
      )}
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
                    const category = expense.categoryId
                      ? snapshot.categories[expense.categoryId]
                      : undefined;
                    return (
                      <li key={expense.id}>
                        <button
                          type="button"
                          className="purchase"
                          style={
                            large
                              ? undefined
                              : ({
                                  "--purchase-color": category
                                    ? hueColor(categoryHue(category))
                                    : neutral,
                                } as CSSProperties)
                          }
                          onClick={() => onEdit(expense)}
                        >
                          <span>
                            <b>
                              {large
                                ? expense.title || "Крупная трата"
                                : category?.name || "Без категории"}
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
