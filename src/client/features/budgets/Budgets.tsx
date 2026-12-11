import { Pencil } from "lucide-react";
import { useEffect, useId, useState } from "react";
import type { CSSProperties, FormEvent, ReactNode } from "react";
import {
  budgetAmount,
  dailySpending,
  monthBudgets,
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
import { clearBudgetDraft, readBudgetDraft, saveBudgetDraft } from "../../data/journal.ts";
import type { BudgetDraft } from "../../data/journal.ts";
import { Dialog } from "../../app/Dialog.tsx";
import { CategoryDot, hueColor, Palette } from "../categories/Categories.tsx";

const defaultHue = 225;
const unnamedBudget = "Без названия";

export type BudgetWrite = (
  budget: Budget | undefined,
  previous: Budget | undefined,
  draft: BudgetDraft,
) => Promise<void>;

function limitName(budget: Budget, index: number) {
  return budget.name === unnamedBudget ? `Лимит ${index + 1}` : budget.name;
}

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
    <SpendingSummary daily spent={spent}>
      <SpendingBars
        spent={spent}
        limits={guides.map(({ budget, guide }) => ({ budget, amount: guide }))}
        periodLabel="Ориентир на день"
      />
    </SpendingSummary>
  );
}

export function MonthSummary({
  snapshot,
  month,
  spent,
  onWrite,
}: {
  snapshot: Snapshot;
  month: string;
  spent: bigint;
  onWrite: BudgetWrite;
}) {
  const [expanded, setExpanded] = useState(false);
  const controlsId = useId();
  const limits = monthBudgets(snapshot, month);
  return (
    <SpendingSummary
      spent={spent}
      action={
        <button
          type="button"
          className="plain budget-toggle"
          aria-expanded={expanded}
          aria-controls={controlsId}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "Свернуть настройки" : limits.length ? "Настроить бюджет" : "Задать бюджет"}
        </button>
      }
    >
      <div id={controlsId} hidden={!expanded && !limits.length}>
        {expanded ? (
          <BudgetSettings
            key={month}
            snapshot={snapshot}
            month={month}
            spent={spent}
            onWrite={onWrite}
          />
        ) : (
          <SpendingBars spent={spent} limits={limits} periodLabel="Бюджет на месяц" />
        )}
      </div>
    </SpendingSummary>
  );
}

function SpendingSummary({
  daily = false,
  spent,
  action,
  children,
}: {
  daily?: boolean;
  spent: bigint;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      className={daily ? "card spending-summary daily-spending" : "card spending-summary"}
      aria-label={daily ? "Расходы сегодня" : "Итоги месяца"}
    >
      <div className="line spending-total">
        <span>{daily ? "Сегодня потрачено" : "За месяц потрачено"}</span>
        <b>{formatMoney(spent)}</b>
        {action}
      </div>
      {children}
    </section>
  );
}

function SpendingBars({
  spent,
  limits,
  periodLabel,
}: {
  spent: bigint;
  limits: ReturnType<typeof monthBudgets>;
  periodLabel: string;
}) {
  if (!limits.length) return null;
  return (
    <ul>
      {limits.map(({ budget, amount }, index) => (
        <li key={budget.id}>
          <SpendingBar
            spent={spent}
            amount={amount}
            hue={budget.hue}
            label={`${periodLabel}: ${limitName(budget, index)}`}
          />
        </li>
      ))}
    </ul>
  );
}

function SpendingBar({
  spent,
  amount,
  hue,
  label,
  control,
}: {
  spent: bigint;
  amount: bigint;
  hue: number;
  label: string;
  control?: ReactNode;
}) {
  return (
    <>
      <progress
        max={1000}
        value={spent === 0n ? 0 : spent >= amount ? 1000 : Number((spent * 1000n) / amount)}
        aria-label={label}
        aria-valuetext={`${formatMoney(spent)} из ${formatMoney(amount)}`}
        style={{ "--category-progress": hueColor(hue) } as CSSProperties}
      />
      <div className="line spending-values">
        <Remaining value={amount - spent} />
        {control ?? <span>из {formatMoney(amount)}</span>}
      </div>
    </>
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
  onWrite: BudgetWrite;
  onClose: () => void;
  onCancel: () => void;
}) {
  const { original: budget, month, name, hue, monthly, recurring } = draft;
  const titleId = useId();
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
    <form className="entry stack budget-editor" aria-labelledby={titleId} onSubmit={submit}>
      <div className="line">
        <h2 id={titleId}>{budget ? "Изменить лимит" : "Новый лимит"}</h2>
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

function BudgetSettings({
  snapshot,
  month,
  spent,
  onWrite,
}: {
  snapshot: Snapshot;
  month: string;
  spent: bigint;
  onWrite: BudgetWrite;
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
  const budgets = Object.values(snapshot.budgets).sort((a, b) =>
    a.name.localeCompare(b.name, "ru"),
  );
  const editor = draft && (
    <BudgetEditor
      key={draft.id}
      draft={draft}
      onDraft={updateDraft}
      onWrite={onWrite}
      onClose={() => setDraft(undefined)}
      onCancel={() => void cancelDraft(draft)}
    />
  );
  return (
    <div className="budget-settings">
      {!!budgets.length && (
        <ul>
          {budgets.map((budget, index) => {
            const amount = budgetAmount(budget, month);
            const label = limitName(budget, index);
            const editAmount = (
              <button
                type="button"
                className="budget-amount"
                aria-label={`Изменить сумму: ${label}`}
                aria-expanded={draft?.original?.id === budget.id}
                disabled={!loaded || !!draft}
                onClick={() => updateDraft(newBudgetDraft(month, budget))}
              >
                {amount === undefined ? "Задать сумму" : `из ${formatMoney(amount)}`}
                <Pencil size={12} aria-hidden="true" />
              </button>
            );
            return (
              <li key={budget.id}>
                {amount === undefined ? (
                  <div className="line spending-values">
                    <span>
                      <CategoryDot hue={budget.hue} /> {label}
                    </span>
                    {editAmount}
                  </div>
                ) : (
                  <SpendingBar
                    spent={spent}
                    amount={BigInt(amount)}
                    hue={budget.hue}
                    label={`Бюджет на месяц: ${label}`}
                    control={editAmount}
                  />
                )}
                {draft?.original?.id === budget.id && editor}
              </li>
            );
          })}
        </ul>
      )}
      {draft && (!draft.original || !Object.hasOwn(snapshot.budgets, draft.original.id)) && editor}
      {!draft && (
        <button
          type="button"
          className="secondary"
          disabled={!loaded}
          onClick={() => updateDraft(newBudgetDraft(month))}
        >
          Добавить бюджет
        </button>
      )}
      {draftError && (
        <p className="error" role="alert">
          {draftError}
        </p>
      )}
    </div>
  );
}
