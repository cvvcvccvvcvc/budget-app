import { useEffect, useState } from "react";
import type { CSSProperties, FormEvent } from "react";
import {
  budgetAmount,
  dailySpending,
  monthBudgets,
  ordinaryTotal,
  recurringAmount,
} from "../../../shared/budget.ts";
import {
  categoryNameSchema,
  formatMoney,
  journalDate,
  moneyInput,
  parseMoney,
} from "../../../shared/model.ts";
import type { Budget, Snapshot } from "../../../shared/model.ts";
import { MonthPicker, monthLabel } from "../../app/MonthPicker.tsx";
import { clearBudgetDraft, readBudgetDraft, saveBudgetDraft } from "../../data/journal.ts";
import type { BudgetDraft } from "../../data/journal.ts";
import { Dialog } from "../../app/Dialog.tsx";
import { CategoryDot, hueColor, Palette } from "../categories/Categories.tsx";

const defaultHue = 225;
const unnamedBudget = "Без названия";

function Remaining({ value }: { value: bigint }) {
  const exceeded = value < 0n;
  return (
    <span className={exceeded ? "budget-exceeded" : undefined}>
      {exceeded ? "Перерасход" : "Осталось"} <b>{formatMoney(exceeded ? -value : value)}</b>
    </span>
  );
}

export function DailySpending({ snapshot }: { snapshot: Snapshot }) {
  const { spent, guides } = dailySpending(snapshot, journalDate());
  return (
    <SpendingSummary
      period="day"
      spent={spent}
      limits={guides.map(({ budget, guide }) => ({ budget, amount: guide }))}
    />
  );
}

export function MonthSummary({
  snapshot,
  month,
  spent,
  onBudget,
}: {
  snapshot: Snapshot;
  month: string;
  spent: bigint;
  onBudget: () => void;
}) {
  return (
    <SpendingSummary
      period="month"
      spent={spent}
      limits={monthBudgets(snapshot, month)}
      onBudget={onBudget}
    />
  );
}

function SpendingSummary({
  period,
  spent,
  limits,
  onBudget,
}: {
  period: "day" | "month";
  spent: bigint;
  limits: ReturnType<typeof monthBudgets>;
  onBudget?: () => void;
}) {
  const daily = period === "day";
  return (
    <section
      className={daily ? "card spending-summary daily-spending" : "card spending-summary"}
      aria-label={daily ? "Расходы сегодня" : "Итоги месяца"}
    >
      <div className="line spending-total">
        <span>{daily ? "Сегодня потрачено" : "За месяц потрачено"}</span>
        <b>{formatMoney(spent)}</b>
      </div>
      {!!limits.length && (
        <ul>
          {limits.map(({ budget, amount }, index) => {
            const name = budget.name === unnamedBudget ? `лимит ${index + 1}` : budget.name;
            return (
              <li key={budget.id}>
                <BudgetProgress
                  spent={spent}
                  limit={amount}
                  hue={budget.hue}
                  label={`${daily ? "Ориентир на день" : "Бюджет на месяц"}: ${name}`}
                />
                <div className="line spending-values">
                  <Remaining value={amount - spent} />
                  <span>из {formatMoney(amount)}</span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {onBudget && (
        <button type="button" className="plain budget-link" onClick={onBudget}>
          {limits.length ? "Настроить бюджет" : "Задать бюджет"}
        </button>
      )}
    </section>
  );
}

function BudgetProgress({
  spent,
  limit,
  hue,
  label,
}: {
  spent: bigint;
  limit: bigint;
  hue: number;
  label: string;
}) {
  return (
    <progress
      max={1000}
      value={spent === 0n ? 0 : spent >= limit ? 1000 : Number((spent * 1000n) / limit)}
      aria-label={label}
      aria-valuetext={`${formatMoney(spent)} из ${formatMoney(limit)}`}
      style={{ "--category-progress": hueColor(hue) } as CSSProperties}
    />
  );
}

function newBudgetDraft(month: string, original?: Budget): BudgetDraft {
  const monthly = original?.months[month];
  const recurring = original && recurringAmount(original, month);
  return {
    id: crypto.randomUUID(),
    month,
    original,
    name: original && original.name !== unnamedBudget ? original.name : "",
    hue: original?.hue ?? defaultHue,
    monthly: monthly === undefined ? "" : moneyInput(monthly),
    recurring: recurring === undefined ? "" : moneyInput(recurring),
  };
}

function BudgetEditor({
  draft,
  onDraft,
  onWrite,
  onClose,
  onCancel,
}: {
  draft: BudgetDraft;
  onDraft: (draft: BudgetDraft) => void;
  onWrite: (
    budget: Budget | undefined,
    previous: Budget | undefined,
    draft: BudgetDraft,
  ) => Promise<void>;
  onClose: () => void;
  onCancel: () => void;
}) {
  const { original: budget, month, name, hue, monthly, recurring } = draft;
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const previousRecurring = budget && recurringAmount(budget, month);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function write(next?: Budget) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await onWrite(next, budget, draft);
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
    const validated = categoryNameSchema.safeParse(name.trim() || unnamedBudget);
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
      id: budget?.id ?? draft.id,
      name: validated.data,
      hue,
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
          <CategoryDot hue={hue} />
        </button>
      </div>
      {paletteOpen && (
        <Palette
          hue={hue}
          onHue={(value) => onDraft({ ...draft, hue: value })}
          label="Оттенок лимита"
        />
      )}
      <div className="budget-fields">
        <label className="field">
          <span>
            Название <small>необязательно</small>
          </span>
          <input
            value={name}
            disabled={busy}
            onChange={(event) => onDraft({ ...draft, name: event.target.value })}
            maxLength={80}
          />
        </label>
        <label className="field">
          На этот месяц, ₽
          <input
            value={monthly}
            disabled={busy}
            onChange={(event) => onDraft({ ...draft, monthly: event.target.value })}
            inputMode="decimal"
            maxLength={32}
            placeholder="По умолчанию"
          />
        </label>
        <label className="field">
          Каждый месяц, ₽
          <input
            value={recurring}
            disabled={busy}
            onChange={(event) => onDraft({ ...draft, recurring: event.target.value })}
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
        <button type="button" className="secondary" onClick={onCancel}>
          Отмена
        </button>
        <button type="submit" className="primary" disabled={busy}>
          Сохранить лимит
        </button>
      </div>
      {confirm && budget && (
        <Dialog title="Удалить лимит?" onClose={() => setConfirm(false)}>
          <p>
            {budget.name === unnamedBudget ? "Этот лимит" : `«${budget.name}»`} исчезнет из бюджета
            за все месяцы.
          </p>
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
  onBack,
}: {
  snapshot: Snapshot;
  month: string;
  onMonth: (month: string) => void;
  onBack: () => void;
  onWrite: (
    budget: Budget | undefined,
    previous: Budget | undefined,
    draft: BudgetDraft,
  ) => Promise<void>;
}) {
  const [draft, setDraft] = useState<BudgetDraft>();
  const [loaded, setLoaded] = useState(false);
  const [draftError, setDraftError] = useState("");

  useEffect(() => {
    let active = true;
    void readBudgetDraft(month)
      .then((value) => {
        if (active) setDraft(value);
      })
      .catch(() => {
        if (active) setDraftError("Не удалось открыть черновик бюджета");
      })
      .finally(() => {
        if (active) setLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [month]);

  function updateDraft(value: BudgetDraft) {
    setDraft(value);
    setDraftError("");
    void saveBudgetDraft(value).catch(() => setDraftError("Не удалось сохранить черновик бюджета"));
  }

  async function cancelDraft(value: BudgetDraft) {
    try {
      await clearBudgetDraft(value);
      setDraft(undefined);
    } catch {
      setDraftError("Не удалось удалить черновик бюджета");
    }
  }
  const spent = ordinaryTotal(snapshot, month);
  const budgets = Object.values(snapshot.budgets).sort((a, b) =>
    a.name.localeCompare(b.name, "ru"),
  );
  return (
    <section className="overview" aria-labelledby="budget-title">
      <div className="line section-title">
        <h1 id="budget-title">Бюджет</h1>
        <button type="button" className="secondary" onClick={onBack}>
          К обзору
        </button>
      </div>
      <div className="card total-card">
        <MonthPicker month={month} onMonth={onMonth} />
        <p>Потрачено за месяц</p>
        <strong className="total-amount">{formatMoney(spent)}</strong>
      </div>
      <div className="budget-list">
        {budgets.map((budget, index) => {
          const amount = budgetAmount(budget, month);
          const limit = amount === undefined ? undefined : BigInt(amount);
          const label = budget.name === unnamedBudget ? `Лимит ${index + 1}` : budget.name;
          return (
            <article className="card budget-limit" key={budget.id}>
              <div className="line">
                <h2>
                  <CategoryDot hue={budget.hue} /> {label}
                </h2>
                <button
                  type="button"
                  className="plain budget-link"
                  aria-label={`Изменить лимит «${label}»`}
                  disabled={!loaded || !!draft}
                  onClick={() => updateDraft(newBudgetDraft(month, budget))}
                >
                  Изменить
                </button>
              </div>
              <div className="line budget-limit-meta">
                <small>
                  {Object.hasOwn(budget.months, month) ? "На этот месяц" : "По умолчанию"}
                </small>
                <b>{limit === undefined ? "Сумма не задана" : formatMoney(limit)}</b>
              </div>
              {limit !== undefined && (
                <>
                  <BudgetProgress
                    spent={spent}
                    limit={limit}
                    hue={budget.hue}
                    label={`Использовано по лимиту «${label}»`}
                  />
                  <p>
                    <Remaining value={limit - spent} />
                  </p>
                </>
              )}
            </article>
          );
        })}
        {draft ? (
          <BudgetEditor
            key={draft.id}
            draft={draft}
            onDraft={updateDraft}
            onWrite={onWrite}
            onClose={() => setDraft(undefined)}
            onCancel={() => void cancelDraft(draft)}
          />
        ) : (
          <button
            type="button"
            className={budgets.length ? "secondary" : "primary"}
            disabled={!loaded}
            onClick={() => updateDraft(newBudgetDraft(month))}
          >
            Добавить лимит
          </button>
        )}
        {draftError && (
          <p className="error" role="alert">
            {draftError}
          </p>
        )}
        {!budgets.length && !draft && (
          <p className="muted">
            Установите лимит на {monthLabel(month)} или задайте сумму каждый месяц.
          </p>
        )}
      </div>
    </section>
  );
}
