import { CalendarDays } from "lucide-react";
import { useRef, useState } from "react";
import type { FormEvent, RefObject } from "react";
import {
  formatMoney,
  journalDate,
  futureExpenseMessage,
  parseMoney,
  titleSchema,
  dateSchema,
} from "../../../shared/model.ts";
import type { Expense, Snapshot } from "../../../shared/model.ts";
import { EditConflict, JournalError } from "../../data/journal.ts";
import type { Draft } from "../../data/journal.ts";
import { CategoryPicker } from "../categories/Categories.tsx";
import { BudgetRemaining } from "../budgets/Budgets.tsx";
import { Dialog } from "../../app/Dialog.tsx";

const dateDisplay = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "long",
  timeZone: "UTC",
});

export type EditIntent = { mode: "save" | "delete"; expense?: Expense };

export function ExpenseForm({
  draft,
  snapshot,
  original,
  large,
  onBudget,
  titleRef,
  onDraft,
  onSave,
  onDelete,
  onCancel,
}: {
  draft: Draft;
  snapshot: Snapshot;
  original?: Expense;
  large: boolean;
  onBudget: (month: string) => void;
  titleRef: RefObject<HTMLInputElement | null>;
  onDraft: (draft: Draft) => void;
  onSave: (expense: Expense, original?: Expense) => Promise<void>;
  onDelete: (expense: Expense) => Promise<void>;
  onCancel: () => void;
}) {
  const [separate, setSeparate] = useState(large);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [conflict, setConflict] = useState<EditIntent>();
  const [errors, setErrors] = useState<{
    title?: string;
    amount?: string;
    date?: string;
    storage?: string;
  }>({});
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const amountRef = useRef<HTMLInputElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);
  const now = new Date();
  const today = journalDate(0, now);
  const dateMonth = (dateSchema.safeParse(draft.date).success ? draft.date : today).slice(0, 7);
  const selected =
    !original && draft.categoryId && snapshot.categories[draft.categoryId]?.archived
      ? null
      : draft.categoryId;
  const validDate = dateSchema.safeParse(draft.date);

  function pickDate(date: string) {
    setErrors({ ...errors, date: undefined });
    onDraft({ ...draft, date });
  }

  async function save(event?: FormEvent, baseline?: Expense, restore = false) {
    event?.preventDefault();
    const title = titleSchema.safeParse(draft.title);
    const amount = parseMoney(draft.amount);
    const date = dateSchema.safeParse(draft.date);
    const inFuture = date.success && date.data > journalDate();
    const problems = {
      title: title.success ? undefined : "Введите название покупки",
      amount:
        amount === undefined
          ? "Введите положительную сумму, до двух знаков после запятой"
          : undefined,
      date: inFuture ? futureExpenseMessage : date.success ? undefined : "Выберите дату покупки",
    };
    setErrors(problems);
    if (!title.success || amount === undefined || !date.success || inFuture) {
      if (!title.success) titleRef.current?.focus();
      else if (amount === undefined) amountRef.current?.focus();
      else dateRef.current?.focus();
      return;
    }
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    try {
      await onSave(
        {
          id: restore ? crypto.randomUUID() : draft.id,
          title: title.data,
          amountKopecks: amount,
          spentOn: date.data,
          categoryId: selected,
          ...(separate ? { large: true as const } : {}),
          createdAt: original?.createdAt ?? new Date().toISOString(),
        },
        baseline,
      );
      setConflict(undefined);
    } catch (error) {
      if (error instanceof EditConflict)
        setConflict({ mode: "save", expense: error.current as Expense | undefined });
      else
        setErrors({
          storage:
            error instanceof JournalError
              ? error.message
              : "Не удалось записать покупку. Введённые данные сохранены в форме.",
        });
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  async function remove(baseline: Expense) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    try {
      await onDelete(baseline);
      setConfirmDelete(false);
      setConflict(undefined);
    } catch (error) {
      setConfirmDelete(false);
      if (error instanceof EditConflict)
        setConflict({ mode: "delete", expense: error.current as Expense | undefined });
      else setErrors({ storage: "Не удалось удалить покупку. Попробуйте ещё раз." });
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="entry-title">
      <div className="line section-title">
        <h1 id="entry-title">
          {original ? "Изменить покупку" : large ? "Записать крупную трату" : "Записать трату"}
        </h1>
        {(original || large) && (
          <button type="button" className="secondary" onClick={onCancel}>
            Отмена
          </button>
        )}
      </div>
      <div className="expense-layout">
        <form
          className="card entry expense-entry"
          onSubmit={(event) => void save(event, original)}
          noValidate
        >
          <div className="expense-fields">
            <label className="field expense-name">
              Что купили
              <input
                ref={titleRef}
                value={draft.title}
                maxLength={200}
                autoComplete="off"
                enterKeyHint="next"
                aria-invalid={!!errors.title}
                aria-describedby={errors.title ? "title-error" : undefined}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing && !draft.amount) {
                    event.preventDefault();
                    amountRef.current?.focus();
                  }
                }}
                onChange={(event) => {
                  setErrors({ ...errors, title: undefined });
                  onDraft({ ...draft, title: event.target.value });
                }}
              />
              {errors.title && (
                <span className="error" id="title-error">
                  {errors.title}
                </span>
              )}
            </label>
            <label className="field expense-amount">
              Сумма<span className="visually-hidden">, ₽</span>
              <span className="money-field">
                <input
                  ref={amountRef}
                  inputMode="decimal"
                  maxLength={32}
                  value={draft.amount}
                  aria-invalid={!!errors.amount}
                  aria-describedby={errors.amount ? "amount-error" : undefined}
                  onChange={(event) => {
                    setErrors({ ...errors, amount: undefined });
                    onDraft({ ...draft, amount: event.target.value });
                  }}
                />
                <span aria-hidden="true">₽</span>
              </span>
              {errors.amount && (
                <span className="error" id="amount-error">
                  {errors.amount}
                </span>
              )}
            </label>
            <fieldset className="date-field">
              <legend>Дата покупки</legend>
              <div className="date-line">
                <label className="date-display">
                  <span aria-hidden="true">
                    {validDate.success
                      ? dateDisplay.format(new Date(validDate.data + "T12:00:00Z"))
                      : "Выбрать"}
                  </span>
                  <CalendarDays size={16} aria-hidden="true" />
                  <input
                    ref={dateRef}
                    type="date"
                    aria-label="Дата покупки"
                    aria-invalid={!!errors.date}
                    aria-describedby={errors.date ? "date-error" : undefined}
                    max={today}
                    value={draft.date}
                    onChange={(event) => pickDate(event.target.value)}
                  />
                </label>
                <div className="date-shortcuts" aria-label="Быстрый выбор даты">
                  {["Сегодня", "Вчера", "Позавчера"].map((label, daysAgo) => {
                    const date = journalDate(daysAgo, now);
                    return (
                      <button
                        type="button"
                        key={label}
                        aria-pressed={draft.date === date}
                        onClick={() => pickDate(date)}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
              {errors.date && (
                <span className="error" id="date-error">
                  {errors.date}
                </span>
              )}
            </fieldset>
          </div>
          <CategoryPicker
            categories={snapshot.categories}
            selected={selected}
            keepArchived={!!original}
            onSelect={(id) => {
              onDraft({ ...draft, categoryId: id });
              if (!draft.amount) amountRef.current?.focus();
            }}
          />
          {original && (
            <label className="purchase-kind">
              <input
                type="checkbox"
                checked={separate}
                onChange={(event) => setSeparate(event.target.checked)}
              />
              Крупная трата
            </label>
          )}
          {separate && <p className="muted purchase-kind-note">Вне месячных лимитов</p>}
          <div className="entry-actions">
            <button className="primary save" disabled={busy} type="submit">
              Сохранить трату
            </button>
            {errors.storage && (
              <p className="error" role="alert">
                {errors.storage}
              </p>
            )}
          </div>
        </form>
        {!separate && (
          <BudgetRemaining
            snapshot={snapshot}
            month={dateMonth}
            amount={parseMoney(draft.amount)}
            original={original}
            onBudget={() => onBudget(dateMonth)}
          />
        )}
      </div>
      {original && (
        <button
          type="button"
          className="plain danger delete"
          onClick={() => setConfirmDelete(true)}
        >
          Удалить покупку
        </button>
      )}
      {confirmDelete && original && (
        <Dialog title="Удалить покупку?" onClose={() => setConfirmDelete(false)}>
          <p>
            {original.title} · {formatMoney(original.amountKopecks)}
          </p>
          <div className="actions">
            <button type="button" className="secondary" onClick={() => setConfirmDelete(false)}>
              Отмена
            </button>
            <button
              type="button"
              className="primary destructive"
              disabled={busy}
              onClick={() => void remove(original)}
            >
              Удалить
            </button>
          </div>
        </Dialog>
      )}
      {conflict && (
        <Dialog title="Покупка изменилась" onClose={() => setConflict(undefined)}>
          <p>
            {conflict.expense
              ? `В журнале сейчас «${conflict.expense.title}», ${formatMoney(conflict.expense.amountKopecks)}, ${conflict.expense.spentOn}.`
              : "Покупку удалили с другого устройства."}
          </p>
          <div className="actions">
            <button type="button" className="secondary" onClick={onCancel}>
              Оставить как в журнале
            </button>
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() => {
                if (conflict.mode === "delete" && conflict.expense) void remove(conflict.expense);
                else void save(undefined, conflict.expense, !conflict.expense);
              }}
            >
              {conflict.mode === "delete"
                ? "Удалить"
                : conflict.expense
                  ? "Сохранить мою правку"
                  : "Создать заново"}
            </button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
