const months = new Intl.DateTimeFormat("ru-RU", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const monthName = new Intl.DateTimeFormat("ru-RU", { month: "long", timeZone: "UTC" });
const dateOf = (month: string) => new Date(month + "-01T12:00:00Z");
export const monthLabel = (month: string) => monthName.format(dateOf(month));

export function MonthPicker({
  month,
  onMonth,
}: {
  month: string;
  onMonth: (month: string) => void;
}) {
  function offsetMonth(offset: number) {
    const date = dateOf(month);
    date.setUTCMonth(date.getUTCMonth() + offset);
    const year = date.getUTCFullYear();
    if (year > 0 && year < 10000) onMonth(date.toISOString().slice(0, 7));
  }

  return (
    <div className="month-picker">
      <button
        type="button"
        className="icon-btn"
        aria-label="Предыдущий месяц"
        onClick={() => offsetMonth(-1)}
      >
        ‹
      </button>
      <span>{months.format(dateOf(month))}</span>
      <button
        type="button"
        className="icon-btn"
        aria-label="Следующий месяц"
        onClick={() => offsetMonth(1)}
      >
        ›
      </button>
    </div>
  );
}
