import { useRef, useState } from "react";
import type { FormEvent, RefObject } from "react";
import { flushSync } from "react-dom";
import {
  formatMoney,
  journalDate,
  futureExpenseMessage,
  parseMoney,
  recentCategories,
  titleSchema,
  dateSchema,
} from "../../../shared/model.ts";
import type { Expense, Snapshot } from "../../../shared/model.ts";
import { EditConflict, JournalError } from "../../data/journal.ts";
import type { Draft } from "../../data/journal.ts";
import { Categories } from "../categories/Categories.tsx";
import { Dialog } from "../../app/Dialog.tsx";

export type EditIntent = { mode: "save" | "delete"; expense?: Expense };

export function ExpenseForm({
  draft,
  snapshot,
  original,
  titleRef,
  onDraft,
  onSave,
  onDelete,
  onCancel,
  onCategory,
}: {
  draft: Draft;
  snapshot: Snapshot;
  original?: Expense;
  titleRef: RefObject<HTMLInputElement | null>;
  onDraft: (draft: Draft) => void;
  onSave: (expense: Expense, original?: Expense) => Promise<void>;
  onDelete: (expense: Expense) => Promise<void>;
  onCancel: () => void;
  onCategory: Parameters<typeof Categories>[0]["onChange"];
}) {
  const [picker, setPicker] = useState<"pick" | "new">();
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
  const latest = recentCategories(snapshot);
  const category = draft.categoryId ? snapshot.categories[draft.categoryId] : undefined;

  function select(id: string | null) {
    onDraft({ ...draft, categoryId: id });
    if (picker) flushSync(() => setPicker(undefined));
    if (!draft.amount) amountRef.current?.focus();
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
          categoryId: draft.categoryId,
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
        <h1 id="entry-title">{original ? "Изменить покупку" : "Записать трату"}</h1>
        {original && (
          <button type="button" className="secondary" onClick={onCancel}>
            Отмена
          </button>
        )}
      </div>
      <form
        className="card entry stack"
        onSubmit={(event) => void save(event, original)}
        noValidate
      >
        <label className="field">
          Что купили
          <input
            ref={titleRef}
            value={draft.title}
            maxLength={200}
            placeholder="Например, кофе"
            aria-invalid={!!errors.title}
            aria-describedby={errors.title ? "title-error" : undefined}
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
        <fieldset className="category-field">
          <legend>
            Категория <span className="muted">по желанию</span>
          </legend>
          <div className="chips">
            {latest.map(({ id, name }) => (
              <button
                type="button"
                className="chip"
                key={id}
                aria-pressed={draft.categoryId === id}
                onClick={() => select(draft.categoryId === id ? null : id)}
              >
                {name}
              </button>
            ))}
            {category && !latest.some(({ id }) => id === category.id) && (
              <button
                type="button"
                className="chip"
                aria-pressed="true"
                onClick={() => select(null)}
              >
                {category.name}
                {category.archived ? " · архив" : ""} ×
              </button>
            )}
            <button
              type="button"
              className="chip all"
              onClick={() => setPicker(Object.keys(snapshot.categories).length ? "pick" : "new")}
            >
              {Object.keys(snapshot.categories).length ? "Все" : "+ Создать категорию"}
            </button>
          </div>
        </fieldset>
        <label className="field">
          Сумма, ₽
          <input
            ref={amountRef}
            className="amount-input"
            inputMode="decimal"
            maxLength={32}
            placeholder="0,00"
            value={draft.amount}
            aria-invalid={!!errors.amount}
            aria-describedby={errors.amount ? "amount-error" : undefined}
            onChange={(event) => {
              setErrors({ ...errors, amount: undefined });
              onDraft({ ...draft, amount: event.target.value });
            }}
          />
          {errors.amount && (
            <span className="error" id="amount-error">
              {errors.amount}
            </span>
          )}
        </label>
        <fieldset className="date-field">
          <legend>Дата покупки</legend>
          <input
            ref={dateRef}
            type="date"
            aria-label="Дата покупки"
            aria-invalid={!!errors.date}
            aria-describedby={errors.date ? "date-error" : undefined}
            max={today}
            value={draft.date}
            onChange={(event) => {
              setErrors({ ...errors, date: undefined });
              onDraft({ ...draft, date: event.target.value });
            }}
          />
          <div className="date-shortcuts">
            {["Сегодня", "Вчера", "Позавчера"].map((label, daysAgo) => {
              const date = journalDate(daysAgo, now);
              return (
                <button
                  type="button"
                  className="chip"
                  key={label}
                  aria-pressed={draft.date === date}
                  onClick={() => {
                    setErrors({ ...errors, date: undefined });
                    onDraft({ ...draft, date });
                  }}
                >
                  {label}
                </button>
              );
            })}
          </div>
          {errors.date && (
            <span className="error" id="date-error">
              {errors.date}
            </span>
          )}
        </fieldset>
        <button className="primary save" disabled={busy} type="submit">
          Сохранить
        </button>
        {errors.storage && (
          <p className="error" role="alert">
            {errors.storage}
          </p>
        )}
      </form>
      {original && (
        <button
          type="button"
          className="plain danger delete"
          onClick={() => setConfirmDelete(true)}
        >
          Удалить покупку
        </button>
      )}
      {picker && (
        <Categories
          initial={picker}
          selected={draft.categoryId}
          categories={snapshot.categories}
          onSelect={select}
          onChange={onCategory}
          onClose={() => setPicker(undefined)}
        />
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
