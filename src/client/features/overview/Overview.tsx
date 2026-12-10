import type { CSSProperties } from "react";
import { formatMoney, summarize } from "../../../shared/model.ts";
import type { Expense, Snapshot } from "../../../shared/model.ts";
import { CategoryDot, categoryHue, hueColor } from "../categories/Categories.tsx";

const months = new Intl.DateTimeFormat("ru-RU", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const days = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "long",
  weekday: "long",
  timeZone: "UTC",
});
const dayLabel = (day: string) => days.format(new Date(day + "T12:00:00Z"));

export function Overview({
  snapshot,
  month,
  onMonth,
  onEdit,
  onRecord,
}: {
  snapshot: Snapshot;
  month: string;
  onMonth: (month: string) => void;
  onEdit: (expense: Expense) => void;
  onRecord: () => void;
}) {
  const { total, categories, days: purchases } = summarize(snapshot, month);
  function offsetMonth(offset: number) {
    const date = new Date(month + "-01T12:00:00Z");
    date.setUTCMonth(date.getUTCMonth() + offset);
    const year = date.getUTCFullYear();
    if (year > 0 && year < 10000) onMonth(date.toISOString().slice(0, 7));
  }

  return (
    <section className="overview" aria-labelledby="overview-title">
      <h1 id="overview-title">Обзор</h1>
      <div className="card total-card">
        <div className="month-picker">
          <button
            type="button"
            className="icon-btn"
            aria-label="Предыдущий месяц"
            onClick={() => offsetMonth(-1)}
          >
            ‹
          </button>
          <span>{months.format(new Date(month + "-01T12:00:00Z"))}</span>
          <button
            type="button"
            className="icon-btn"
            aria-label="Следующий месяц"
            onClick={() => offsetMonth(1)}
          >
            ›
          </button>
        </div>
        <p>Потрачено за месяц</p>
        <strong className="total-amount">{formatMoney(total)}</strong>
      </div>
      {!purchases.size ? (
        <div className="card empty-month">
          <p>В этом месяце пока нет покупок.</p>
          <button type="button" className="secondary" onClick={onRecord}>
            Записать трату
          </button>
        </div>
      ) : (
        <>
          <section className="report" aria-labelledby="report-title">
            <h2 id="report-title">Категории</h2>
            <ul className="card break-down">
              {categories.map(({ id, name, amount }) => {
                const hue = id === null ? undefined : categoryHue(snapshot.categories[id]);
                return (
                  <li key={id ?? "none"}>
                    <div className="line">
                      <span>
                        {hue !== undefined && (
                          <>
                            <CategoryDot hue={hue} />{" "}
                          </>
                        )}
                        {name}
                      </span>
                      <b>{formatMoney(amount)}</b>
                    </div>
                    <progress
                      value={Number((amount * 10_000n) / total)}
                      max={10_000}
                      aria-label={name}
                      style={
                        hue === undefined
                          ? undefined
                          : ({ "--category-progress": hueColor(hue) } as CSSProperties)
                      }
                    />
                  </li>
                );
              })}
            </ul>
          </section>
          <section className="report" aria-labelledby="purchases-title">
            <h2 id="purchases-title">Покупки</h2>
            {Array.from(purchases, ([day, expenses]) => (
              <div className="day" key={day}>
                <h3>{dayLabel(day)}</h3>
                <ul className="card list">
                  {expenses.map((expense) => (
                    <li key={expense.id}>
                      <button type="button" className="purchase" onClick={() => onEdit(expense)}>
                        <span>
                          <b>{expense.title}</b>
                          <small>
                            {expense.categoryId ? (
                              <>
                                <CategoryDot
                                  hue={categoryHue(snapshot.categories[expense.categoryId])}
                                />{" "}
                                {snapshot.categories[expense.categoryId].name}
                              </>
                            ) : (
                              "Без категории"
                            )}
                          </small>
                        </span>
                        <strong>{formatMoney(expense.amountKopecks)}</strong>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </section>
        </>
      )}
    </section>
  );
}
