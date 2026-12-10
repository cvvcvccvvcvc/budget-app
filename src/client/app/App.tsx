import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { flushSync } from "react-dom";
import { formatMoney, journalDate, moneyInput } from "../../shared/model.ts";
import type { Budget, Category, Expense } from "../../shared/model.ts";
import { CategoryDot, categoryHue } from "../features/categories/Categories.tsx";
import {
  blankDraft,
  deleteExpense,
  isDirty,
  JournalError,
  openDraft,
  read,
  saveDraft,
  subscribe,
  writeCategory,
  writeExpense,
} from "../data/journal.ts";
import type { Draft, Journal } from "../data/journal.ts";
import {
  createSync,
  reconcileGenerations,
  resolveConflict,
  signIn,
  SignInError,
  signOut,
} from "../data/sync.ts";
import type { SyncStatus } from "../data/sync.ts";
import { ExpenseForm } from "../features/expenses/ExpenseForm.tsx";
import { Overview } from "../features/overview/Overview.tsx";
import { Dialog } from "./Dialog.tsx";

function Login({ onLogin }: { onLogin: (password: string) => Promise<void> }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!password) return setError("Введите пароль");
    setBusy(true);
    setError("");
    try {
      await onLogin(password);
    } catch (reason) {
      setError(
        reason instanceof SignInError || reason instanceof JournalError
          ? reason.message
          : "Не удалось войти. Проверьте подключение и повторите.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card entry stack" onSubmit={(event) => void submit(event)}>
      <label className="field">
        Пароль
        <input
          type="password"
          autoComplete="current-password"
          maxLength={256}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
      </label>
      <button className="primary" type="submit" disabled={busy}>
        {busy ? "Входим…" : "Войти"}
      </button>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

function ExpenseValue({
  expense,
  categories,
}: {
  expense?: Expense;
  categories: Journal["working"]["categories"];
}) {
  if (!expense) return <p>Покупка удалена</p>;
  return (
    <p>
      <b>
        {expense.title} · {formatMoney(expense.amountKopecks)}
      </b>
      <small>
        {expense.spentOn} ·{" "}
        {expense.categoryId ? categories[expense.categoryId]?.name : "Без категории"}
        {expense.large && " · Крупная трата"}
      </small>
    </p>
  );
}

function CategoryValue({ category }: { category?: Category }) {
  if (!category) return null;
  const hue = categoryHue(category);
  return (
    <p>
      <CategoryDot hue={hue} /> {category.name}
      {category.archived ? " · архив" : ""}
      <small> · {hue}°</small>
    </p>
  );
}

function BudgetValue({ budget }: { budget?: Budget }) {
  if (!budget) return <p>Лимит удалён</p>;
  return (
    <div>
      <p>
        <CategoryDot hue={budget.hue} /> {budget.name} ·{" "}
        {budget.kind === "hard" ? "строгий" : "мягкий"}
      </p>
      {Object.entries(budget.defaults)
        .sort()
        .map(([month, amount]) => (
          <small key={month}>
            С {month} · {amount === null ? "без суммы по умолчанию" : formatMoney(amount)}
          </small>
        ))}
      {Object.entries(budget.months)
        .sort()
        .map(([month, amount]) => (
          <small key={month}>
            На {month} · {formatMoney(amount)}
          </small>
        ))}
    </div>
  );
}

function Brand() {
  return (
    <div className="brand">
      <span className="brand-mark" aria-hidden="true">
        ₽
      </span>
      <span>Расходы</span>
    </div>
  );
}

export function App() {
  const [journal, setJournal] = useState<Journal>();
  const [draft, setDraft] = useState<Draft>();
  const [editing, setEditing] = useState<{ original: Expense; draft: Draft }>();
  const [page, setPage] = useState<"record" | "overview">("record");
  const [month, setMonth] = useState(() => journalDate().slice(0, 7));
  const [notice, setNotice] = useState("");
  const [storageError, setStorageError] = useState("");
  const [offlineError, setOfflineError] = useState(false);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>("local");
  const [syncError, setSyncError] = useState("");
  const [account, setAccount] = useState(false);
  const [accountError, setAccountError] = useState("");
  const [accountBusy, setAccountBusy] = useState(false);
  const [discard, setDiscard] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);
  const slot = useRef<Awaited<ReturnType<typeof openDraft>> | null>(null);
  const loadingDraft = useRef<Promise<void> | null>(null);
  const sync = useRef<ReturnType<typeof createSync> | null>(null);

  const refresh = useCallback(async () => {
    try {
      const current = await read();
      setJournal(current);
      if (!current.trusted) {
        slot.current?.release();
        slot.current = null;
        setDraft(undefined);
        setEditing(undefined);
        setPage("record");
      } else if (!slot.current && !loadingDraft.current) {
        loadingDraft.current = openDraft()
          .then(async (opened) => {
            if (!(await read()).trusted) {
              opened.release();
              return;
            }
            slot.current = opened;
            setDraft(opened.draft);
          })
          .finally(() => {
            loadingDraft.current = null;
          });
      }
      await loadingDraft.current;
    } catch (error) {
      setStorageError(
        error instanceof JournalError
          ? error.message
          : "Не удалось открыть журнал на устройстве. Обновите страницу и проверьте настройки хранения браузера.",
      );
    }
  }, []);

  useEffect(() => {
    const engine = createSync((status, error) => {
      setSyncStatus(status);
      setSyncError(error ?? "");
    }, refresh);
    sync.current = engine;
    void refresh().then(() => engine.wake());
    const unsubscribe = subscribe(() => {
      void refresh();
    });
    function resume() {
      if (document.hidden) return;
      const today = journalDate();
      setDraft((current) =>
        current && !slot.current?.started ? { ...current, date: today } : current,
      );
      void refresh().then(() => engine.wake());
    }
    function offline() {
      setSyncStatus("local");
    }
    function offlineSetupFailed() {
      setOfflineError(true);
    }
    window.addEventListener("online", resume);
    window.addEventListener("offline", offline);
    window.addEventListener("budget-offline-error", offlineSetupFailed);
    window.addEventListener("focus", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      engine.stop();
      unsubscribe();
      window.removeEventListener("online", resume);
      window.removeEventListener("offline", offline);
      window.removeEventListener("budget-offline-error", offlineSetupFailed);
      window.removeEventListener("focus", resume);
      document.removeEventListener("visibilitychange", resume);
      slot.current?.release();
    };
  }, [refresh]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 3800);
    return () => clearTimeout(timer);
  }, [notice]);

  function record() {
    flushSync(() => {
      setEditing(undefined);
      setPage("record");
    });
    titleRef.current?.focus();
  }

  function edit(expense: Expense) {
    setEditing({
      original: expense,
      draft: {
        id: expense.id,
        title: expense.title,
        amount: moneyInput(expense.amountKopecks),
        categoryId: expense.categoryId,
        date: expense.spentOn,
      },
    });
    setPage("record");
  }

  function updateDraft(next: Draft) {
    if (editing) {
      setEditing({ ...editing, draft: next });
      return;
    }
    if (!slot.current) return;
    slot.current.started = true;
    setDraft(next);
    void saveDraft(next, slot.current.slot).catch(() => {
      setStorageError(
        "Не удалось сохранить черновик. Оставьте форму открытой до сохранения покупки.",
      );
    });
  }

  function syncAfterWrite() {
    setSyncStatus("local");
    void sync.current?.wake();
  }

  async function save(expense: Expense, original?: Expense) {
    await writeExpense(expense, original, editing ? undefined : slot.current?.slot);
    setStorageError("");
    if (editing) {
      setEditing(undefined);
      setPage("overview");
    } else {
      const next = blankDraft();
      if (slot.current) slot.current.started = false;
      setDraft(next);
    }
    setNotice(`Сохранено · ${formatMoney(expense.amountKopecks)}`);
    await refresh();
    syncAfterWrite();
  }

  async function remove(expense: Expense) {
    await deleteExpense(expense.id, expense);
    setEditing(undefined);
    setPage("overview");
    setNotice("Покупка удалена");
    await refresh();
    syncAfterWrite();
  }

  async function categoryChange(category: Category, previous?: Category) {
    await writeCategory(category, previous);
    await refresh();
    syncAfterWrite();
  }

  async function login(password: string) {
    await signIn(password);
    setStorageError("");
    await refresh();
    setAccount(false);
    await sync.current?.wake();
  }

  async function accountAction(action: () => Promise<unknown>) {
    if (accountBusy) return;
    setAccountBusy(true);
    setAccountError("");
    try {
      await action();
      await refresh();
    } catch (error) {
      setAccountError(
        error instanceof JournalError || error instanceof SignInError
          ? error.message
          : "Не удалось выполнить действие. Проверьте подключение и повторите.",
      );
    } finally {
      setAccountBusy(false);
    }
  }

  const statusLabel =
    journal?.reconcile || journal?.conflicts.length
      ? "Выбрать версию"
      : syncStatus === "login"
        ? "Войти для синхронизации"
        : syncStatus === "ready" && journal && !isDirty(journal)
          ? "Синхронизировано"
          : "На устройстве";

  if (!journal?.trusted || !draft) {
    return (
      <main className="login-page">
        <Brand />
        <h1>{journal && !journal.trusted ? "Вход в журнал" : "Открываем журнал…"}</h1>
        {journal && !journal.trusted && <Login onLogin={login} />}
        {storageError && (
          <p className="error" role="alert">
            {storageError}
          </p>
        )}
      </main>
    );
  }

  return (
    <div className="layout">
      <aside className="sidebar">
        <Brand />
        <nav aria-label="Разделы журнала">
          <button
            type="button"
            aria-current={page === "record" ? "page" : undefined}
            onClick={record}
          >
            <span className="nav-icon record-icon" aria-hidden="true">
              +
            </span>
            Записать
          </button>
          <button
            type="button"
            aria-current={page === "overview" ? "page" : undefined}
            onClick={() => {
              setEditing(undefined);
              setPage("overview");
            }}
          >
            <span className="nav-icon overview-icon" aria-hidden="true" />
            Обзор
          </button>
        </nav>
      </aside>

      <div className="workspace">
        <header className="utility">
          <div className="mobile-brand">
            <Brand />
          </div>
          <button
            type="button"
            className="status"
            onClick={() => {
              setDiscard(false);
              setAccountError("");
              setAccount(true);
            }}
          >
            <span className={statusLabel === "Синхронизировано" ? "dot online" : "dot"} />
            {statusLabel}
          </button>
        </header>
        <main className="content">
          {storageError && (
            <p className="error" role="alert">
              {storageError}
            </p>
          )}
          {offlineError && (
            <p className="error" role="alert">
              Офлайн-запуск не подготовлен. Обновите страницу при подключении к сети.
            </p>
          )}
          {page === "record" ? (
            <ExpenseForm
              key={editing?.original.id ?? "new"}
              draft={editing?.draft ?? draft}
              original={editing?.original}
              snapshot={journal.working}
              titleRef={titleRef}
              onDraft={updateDraft}
              onSave={save}
              onDelete={remove}
              onCategory={categoryChange}
              onCancel={() => {
                setEditing(undefined);
                setPage("overview");
              }}
            />
          ) : (
            <Overview
              snapshot={journal.working}
              month={month}
              onMonth={setMonth}
              onEdit={edit}
              onRecord={record}
            />
          )}
          <div className={notice ? "notice" : ""} role="status">
            {notice}
          </div>
        </main>
      </div>

      {account && (
        <Dialog title="Синхронизация" onClose={() => setAccount(false)}>
          {syncError && (
            <p className="error" role="alert">
              {syncError}
            </p>
          )}
          {syncStatus === "login" ? (
            <Login onLogin={login} />
          ) : (
            <p className="muted">{statusLabel}</p>
          )}
          {journal.reconcile && (
            <div className="review">
              <p>
                На устройстве и сервере разные копии журнала. После объединения покупки из обеих
                копий будут в журнале. Для совпадающих записей с разными правками можно будет
                выбрать версию.
              </p>
              <div className="versions">
                <p>
                  Устройство <b>{Object.keys(journal.working.expenses).length}</b>
                </p>
                <p>
                  Сервер <b>{Object.keys(journal.reconcile.snapshot.expenses).length}</b>
                </p>
              </div>
              <button
                type="button"
                className="primary"
                disabled={accountBusy}
                onClick={() =>
                  void accountAction(async () => {
                    await reconcileGenerations();
                    syncAfterWrite();
                  })
                }
              >
                Объединить копии
              </button>
            </div>
          )}
          {journal.conflicts.map((conflict) => (
            <section className="review" key={conflict.id}>
              <h3>
                {
                  {
                    expenses: "Разные версии покупки",
                    categories: "Разные версии категории",
                    budgets: "Разные версии лимита",
                  }[conflict.kind]
                }
              </h3>
              <div className="versions">
                <div>
                  <small>На устройстве</small>
                  {conflict.kind === "expenses" ? (
                    <ExpenseValue
                      expense={journal.working.expenses[conflict.id]}
                      categories={journal.working.categories}
                    />
                  ) : conflict.kind === "categories" ? (
                    <CategoryValue category={journal.working.categories[conflict.id]} />
                  ) : (
                    <BudgetValue budget={journal.working.budgets[conflict.id]} />
                  )}
                </div>
                <div>
                  <small>На сервере</small>
                  {conflict.kind === "expenses" ? (
                    <ExpenseValue
                      expense={conflict.remote}
                      categories={journal.base?.snapshot.categories ?? journal.working.categories}
                    />
                  ) : conflict.kind === "categories" ? (
                    <CategoryValue category={conflict.remote} />
                  ) : (
                    <BudgetValue budget={conflict.remote} />
                  )}
                </div>
              </div>
              <div className="actions">
                {[false, true].map((remote) => (
                  <button
                    key={String(remote)}
                    type="button"
                    className="secondary"
                    disabled={accountBusy}
                    onClick={() =>
                      void accountAction(async () => {
                        await resolveConflict(conflict.kind, conflict.id, remote);
                        syncAfterWrite();
                      })
                    }
                  >
                    {remote ? "Версия сервера" : "Моя версия"}
                  </button>
                ))}
              </div>
            </section>
          ))}
          <div className="actions">
            <button
              type="button"
              className="secondary"
              disabled={accountBusy}
              onClick={() => {
                void accountAction(async () => {
                  await sync.current?.wake();
                });
              }}
            >
              Синхронизировать
            </button>
            <button
              type="button"
              className="plain danger"
              disabled={accountBusy}
              onClick={() => {
                void accountAction(async () => {
                  await sync.current?.wake();
                  const current = await read();
                  if (isDirty(current) && !discard) return setDiscard(true);
                  await signOut(discard);
                  setAccount(false);
                });
              }}
            >
              {discard ? "Выйти и удалить с устройства" : "Выйти"}
            </button>
          </div>
          {discard && (
            <p className="error" role="alert">
              Есть неотправленные изменения. При выходе они исчезнут с устройства.
            </p>
          )}
          {accountError && (
            <p className="error" role="alert">
              {accountError}
            </p>
          )}
        </Dialog>
      )}
    </div>
  );
}
