import { useState } from "react";
import type { CSSProperties, FormEvent } from "react";
import {
  budgetAmount,
  monthBudgets,
  ordinaryTotal,
  recurringAmount,
} from "../../../shared/budget.ts";
import { categoryNameSchema, formatMoney, moneyInput, parseMoney } from "../../../shared/model.ts";
import type { Budget, Expense, Snapshot } from "../../../shared/model.ts";
import { MonthPicker, monthLabel } from "../../app/MonthPicker.tsx";
import { Dialog } from "../../app/Dialog.tsx";
import { CategoryDot, hueColor, Palette } from "../categories/Categories.tsx";

const labels = { soft: "Мягкий", hard: "Строгий" };
const hues = { soft: 210, hard: 8 };

function Remaining({ value }: { value: bigint }) {
  const exceeded = value < 0n;
  return (
    <span className={exceeded ? "budget-exceeded" : undefined}>
      {exceeded ? "Перерасход" : "Осталось"} <b>{formatMoney(exceeded ? -value : value)}</b>
    </span>
  );
}

export function BudgetRemaining({
  snapshot,
  month,
  amount,
  original,
  onBudget,
}: {
  snapshot: Snapshot;
  month: string;
  amount?: number;
  original?: Expense;
  onBudget: () => void;
}) {
  const limits = monthBudgets(snapshot, month);
  const spent = ordinaryTotal(snapshot, month);
  const current = original && snapshot.expenses[original.id];
  const replaced =
    current && !current.large && current.spentOn.startsWith(month)
      ? BigInt(current.amountKopecks)
      : 0n;
  const projected = amount === undefined ? spent : spent - replaced + BigInt(amount);

  return (
    <section className="budget-remaining" aria-label="Остаток бюджета">
      <div className="balance-heading">
        <h2>
          {limits.length ? (
            <button type="button" onClick={onBudget}>
              Остаток бюджета
            </button>
          ) : (
            "Остаток бюджета"
          )}
        </h2>
        <span>{monthLabel(month)}</span>
      </div>
      {!limits.length && (
        <button type="button" className="plain budget-link" onClick={onBudget}>
          Задать лимит
        </button>
      )}
      {!!limits.length && (
        <ul>
          {limits.map(({ budget, amount: limit }) => (
            <li key={budget.id}>
              <span className="balance-label">
                <CategoryDot hue={budget.hue} /> {budget.name}
              </span>
              <span className={spent > limit ? "balance-value budget-exceeded" : "balance-value"}>
                <b>{formatMoney(spent > limit ? spent - limit : limit - spent)}</b>
                <small>{spent > limit ? "перерасход" : "осталось"}</small>
              </span>
              {projected !== spent && (
                <small className={projected > limit ? "budget-exceeded" : undefined}>
                  {projected > limit && projected > spent && budget.kind === "hard" ? (
                    "Сохранение превысит строгий лимит"
                  ) : (
                    <>
                      После покупки · <Remaining value={limit - projected} />
                    </>
                  )}
                </small>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function BudgetEditor({
  budget,
  month,
  onWrite,
  onClose,
}: {
  budget?: Budget;
  month: string;
  onWrite: (budget: Budget | undefined, previous?: Budget) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(budget?.name ?? "");
  const [kind, setKind] = useState<Budget["kind"]>(budget?.kind ?? "soft");
  const [hue, setHue] = useState(budget?.hue);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const previousRecurring = budget && recurringAmount(budget, month);
  const previousMonthly = budget?.months[month];
  const [monthly, setMonthly] = useState(
    previousMonthly === undefined ? "" : moneyInput(previousMonthly),
  );
  const [recurring, setRecurring] = useState(
    previousRecurring === undefined ? "" : moneyInput(previousRecurring),
  );
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const selectedHue = hue ?? hues[kind];

  async function write(next?: Budget) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await onWrite(next, budget);
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось сохранить лимит");
      setConfirm(false);
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const validated = categoryNameSchema.safeParse(name.trim() || labels[kind]);
    const oneMonth = parseMoney(monthly, true);
    const repeated = parseMoney(recurring, true);
    if (
      !validated.success ||
      (monthly.trim() && oneMonth === undefined) ||
      (recurring.trim() && repeated === undefined)
    ) {
      setError("Проверьте название и суммы. Допускаются рубли и копейки.");
      return;
    }
    const defaults = { ...budget?.defaults };
    const months = { ...budget?.months };
    if (repeated !== previousRecurring) defaults[month] = repeated ?? null;
    if (oneMonth === undefined) delete months[month];
    else months[month] = oneMonth;
    if (!budget && oneMonth === undefined && repeated === undefined) {
      setError("Задайте сумму на этот месяц или постоянную сумму");
      return;
    }
    void write({
      id: budget?.id ?? crypto.randomUUID(),
      name: validated.data,
      kind,
      hue: selectedHue,
      defaults,
      months,
    });
  }

  return (
    <form className="card entry stack budget-editor" onSubmit={submit}>
      <div className="line">
        <h2>{budget ? "Изменить лимит" : "Новый лимит"}</h2>
        <button
          type="button"
          className="swatch-button"
          aria-label="Цвет лимита"
          aria-expanded={paletteOpen}
          onClick={() => setPaletteOpen(!paletteOpen)}
        >
          <CategoryDot hue={selectedHue} />
        </button>
      </div>
      {paletteOpen && <Palette hue={selectedHue} onHue={setHue} label="Оттенок лимита" />}
      <div className="budget-fields">
        <label className="field">
          Название
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={labels[kind]}
            maxLength={80}
          />
        </label>
        <label className="field">
          Тип лимита
          <select
            value={kind}
            onChange={(event) => setKind(event.target.value === "hard" ? "hard" : "soft")}
          >
            <option value="soft">Мягкий</option>
            <option value="hard">Строгий</option>
          </select>
        </label>
        <label className="field">
          На этот месяц, ₽
          <input
            value={monthly}
            onChange={(event) => setMonthly(event.target.value)}
            inputMode="decimal"
            maxLength={32}
            placeholder="По умолчанию"
          />
        </label>
        <label className="field">
          Каждый месяц, ₽
          <input
            value={recurring}
            onChange={(event) => setRecurring(event.target.value)}
            inputMode="decimal"
            maxLength={32}
            placeholder="Не задано"
          />
          <small>Начиная с выбранного месяца</small>
        </label>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="actions">
        {budget && (
          <button type="button" className="plain danger" onClick={() => setConfirm(true)}>
            Удалить лимит
          </button>
        )}
        <button type="button" className="secondary" onClick={onClose}>
          Отмена
        </button>
        <button type="submit" className="primary" disabled={busy}>
          Сохранить лимит
        </button>
      </div>
      {confirm && budget && (
        <Dialog title="Удалить лимит?" onClose={() => setConfirm(false)}>
          <p>«{budget.name}» исчезнет из бюджета за все месяцы.</p>
          <div className="actions">
            <button type="button" className="secondary" onClick={() => setConfirm(false)}>
              Отмена
            </button>
            <button
              type="button"
              className="primary destructive"
              disabled={busy}
              onClick={() => void write()}
            >
              Удалить
            </button>
          </div>
        </Dialog>
      )}
    </form>
  );
}

export function Budgets({
  snapshot,
  month,
  onMonth,
  onWrite,
}: {
  snapshot: Snapshot;
  month: string;
  onMonth: (month: string) => void;
  onWrite: (budget: Budget | undefined, previous?: Budget) => Promise<void>;
}) {
  const [editing, setEditing] = useState<Budget | "new">();
  const spent = ordinaryTotal(snapshot, month);
  const budgets = Object.values(snapshot.budgets).sort((a, b) =>
    a.name.localeCompare(b.name, "ru"),
  );
  return (
    <section className="overview" aria-labelledby="budget-title">
      <h1 id="budget-title">Бюджет</h1>
      <div className="card total-card">
        <MonthPicker
          month={month}
          onMonth={(next) => {
            setEditing(undefined);
            onMonth(next);
          }}
        />
        <p>Потрачено за месяц</p>
        <strong className="total-amount">{formatMoney(spent)}</strong>
      </div>
      <div className="budget-list">
        {budgets.map((budget) => {
          const amount = budgetAmount(budget, month);
          const limit = amount === undefined ? undefined : BigInt(amount);
          return (
            <article className="card budget-limit" key={budget.id}>
              <div className="line">
                <h2>
                  <CategoryDot hue={budget.hue} /> {budget.name}
                </h2>
                <button
                  type="button"
                  className="plain budget-link"
                  aria-label={`Изменить лимит «${budget.name}»`}
                  onClick={() => setEditing(budget)}
                >
                  Изменить
                </button>
              </div>
              <div className="line budget-limit-meta">
                <small>
                  {labels[budget.kind]}
                  {Object.hasOwn(budget.months, month) ? " · на этот месяц" : ""}
                </small>
                <b>{limit === undefined ? "Сумма не задана" : formatMoney(limit)}</b>
              </div>
              {limit !== undefined && (
                <>
                  <progress
                    max={1000}
                    value={
                      spent === 0n ? 0 : spent >= limit ? 1000 : Number((spent * 1000n) / limit)
                    }
                    aria-label={`Использовано по лимиту «${budget.name}»`}
                    style={{ "--category-progress": hueColor(budget.hue) } as CSSProperties}
                  />
                  <p>
                    <Remaining value={limit - spent} />
                  </p>
                </>
              )}
            </article>
          );
        })}
        {editing ? (
          <BudgetEditor
            key={editing === "new" ? "new" : editing.id}
            budget={editing === "new" ? undefined : editing}
            month={month}
            onWrite={onWrite}
            onClose={() => setEditing(undefined)}
          />
        ) : (
          <button
            type="button"
            className={budgets.length ? "secondary" : "primary"}
            onClick={() => setEditing("new")}
          >
            Добавить лимит
          </button>
        )}
        {!budgets.length && !editing && (
          <p className="muted">
            Установите лимит на {monthLabel(month)} или задайте сумму каждый месяц.
          </p>
        )}
      </div>
    </section>
  );
}
