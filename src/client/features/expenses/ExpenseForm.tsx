import { CalendarDays } from "lucide-react";
import { useRef, useState } from "react";
import type { FormEvent } from "react";
import {
  formatMoney,
  journalDate,
  futureExpenseMessage,
  parseExpenseAmount,
  descriptionSchema,
  dateSchema,
} from "../../../shared/model.ts";
import type { Expense, Snapshot } from "../../../shared/model.ts";
import { EditConflict, JournalError } from "../../data/journal.ts";
import type { Draft } from "../../data/journal.ts";
import { CategoryPicker } from "../categories/Categories.tsx";
import { DailySpending } from "../budgets/Budgets.tsx";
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
  inline = false,
  onDraft,
  onSave,
  onDelete,
  onCancel,
}: {
  draft: Draft;
  snapshot: Snapshot;
  original?: Expense;
  large: boolean;
  inline?: boolean;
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
  const descriptionRef = useRef<HTMLInputElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);
  const now = new Date();
  const today = journalDate(0, now);
  const selected =
    !original && draft.categoryId && snapshot.categories[draft.categoryId]?.archived
      ? null
      : draft.categoryId;
  const validDate = dateSchema.safeParse(draft.date);
  const amount = parseExpenseAmount(draft.amount);

  function addOperator(operator: "+" | "−") {
    const value = draft.amount.trimEnd().replace(/[+\-−]$/u, "");
    if (value.trim()) onDraft({ ...draft, amount: value + operator });
    setErrors({ ...errors, amount: undefined });
    amountRef.current?.focus();
  }

  function pickDate(date: string) {
    setErrors({ ...errors, date: undefined });
    onDraft({ ...draft, date });
  }

  async function save(event?: FormEvent, baseline?: Expense, restore = false) {
    event?.preventDefault();
    const title = descriptionSchema.safeParse(draft.title);
    const date = dateSchema.safeParse(draft.date);
    const inFuture = date.success && date.data > journalDate();
    const problems = {
      title: title.success ? undefined : "Описание должно быть не длиннее 200 символов",
      amount:
        amount === undefined
          ? "Введите сумму или выражение с + и −. Итог должен быть больше нуля."
          : undefined,
      date: inFuture ? futureExpenseMessage : date.success ? undefined : "Выберите дату покупки",
    };
    setErrors(problems);
    if (!title.success || amount === undefined || !date.success || inFuture) {
      if (!title.success) descriptionRef.current?.focus();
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
          categoryId: separate ? (original?.categoryId ?? null) : selected,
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
    <section
      className={inline ? "inline-expense" : undefined}
      aria-label={inline ? "Запись крупной траты" : undefined}
      aria-labelledby={inline ? undefined : "entry-title"}
    >
      {(!inline || original) && (
        <div className="line section-title">
          {inline ? (
            <h2>Изменить покупку</h2>
          ) : (
            <h1 id="entry-title">{original ? "Изменить покупку" : "Записать трату"}</h1>
          )}
          {original && (
            <button type="button" className="secondary" onClick={onCancel}>
              Отмена
            </button>
          )}
        </div>
      )}
      <div className="expense-layout">
        <form
          className="card entry expense-entry"
          onSubmit={(event) => void save(event, original)}
          noValidate
        >
          <div className="expense-fields">
            <label className="field expense-name">
              Описание
              <input
                ref={descriptionRef}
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
            <div className="expense-amount">
              <label className="field">
                Сумма<span className="visually-hidden">, ₽</span>
                <span className="money-field">
                  <input
                    ref={amountRef}
                    inputMode="decimal"
                    maxLength={80}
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
              <div className="amount-tools">
                <button
                  type="button"
                  aria-label="Прибавить"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => addOperator("+")}
                >
                  +
                </button>
                <button
                  type="button"
                  aria-label="Вычесть"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => addOperator("−")}
                >
                  −
                </button>
                {amount !== undefined && /[+\-−]/u.test(draft.amount) && (
                  <output>= {formatMoney(amount)}</output>
                )}
              </div>
            </div>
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
          {!separate && (
            <CategoryPicker
              categories={snapshot.categories}
              selected={selected}
              keepArchived={!!original}
              onSelect={(id) => onDraft({ ...draft, categoryId: id })}
            />
          )}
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
        {!separate && <DailySpending snapshot={snapshot} />}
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
            {original.title ||
              (original.large
                ? "Крупная трата"
                : (snapshot.categories[original.categoryId ?? ""]?.name ?? "Покупка"))}{" "}
            · {formatMoney(original.amountKopecks)}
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
              ? `В журнале сейчас «${conflict.expense.title || "Без описания"}», ${formatMoney(conflict.expense.amountKopecks)}, ${conflict.expense.spentOn}.`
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
