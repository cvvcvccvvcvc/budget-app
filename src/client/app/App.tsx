import { ChartNoAxesColumn, CloudCheck, CloudOff, Layers2, SquarePen, Tags } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { formatMoney, journalDate, moneyInput } from "../../shared/model.ts";
import type { Budget, Category, Expense } from "../../shared/model.ts";
import { Budgets } from "../features/budgets/Budgets.tsx";
import { CategoryDot, categoryHue, CategoryManager } from "../features/categories/Categories.tsx";
import {
  blankDraft,
  deleteExpense,
  isDirty,
  JournalError,
  openDrafts,
  read,
  saveDraft,
  subscribe,
  writeBudget,
  writeCategory,
  writeExpense,
} from "../data/journal.ts";
import type { BudgetDraft, Draft, Journal } from "../data/journal.ts";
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
        {expense.title || "Без описания"} · {formatMoney(expense.amountKopecks)}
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

type Page = "record" | "overview" | "budget" | "large" | "categories";
type OpenedDrafts = Awaited<ReturnType<typeof openDrafts>>;
type Drafts = { record: Draft; large: Draft };

export function App() {
  const [journal, setJournal] = useState<Journal>();
  const [drafts, setDrafts] = useState<Drafts>();
  const [editing, setEditing] = useState<{ original: Expense; draft: Draft }>();
  const [page, setPage] = useState<Page>("record");
  const [month, setMonth] = useState(() => journalDate().slice(0, 7));
  const [notice, setNotice] = useState("");
  const [storageError, setStorageError] = useState("");
  const [offlineError, setOfflineError] = useState(false);
  const [updateReady, setUpdateReady] = useState(false);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>("local");
  const [syncError, setSyncError] = useState("");
  const [account, setAccount] = useState(false);
  const [accountError, setAccountError] = useState("");
  const [accountBusy, setAccountBusy] = useState(false);
  const [discard, setDiscard] = useState(false);
  const layoutRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLElement>(null);
  const slots = useRef<OpenedDrafts | null>(null);
  const loadingDraft = useRef<Promise<void> | null>(null);
  const sync = useRef<ReturnType<typeof createSync> | null>(null);

  const refresh = useCallback(async () => {
    try {
      const current = await read();
      setJournal(current);
      if (!current.trusted) {
        slots.current?.record.release();
        slots.current?.large.release();
        slots.current = null;
        setDrafts(undefined);
        setEditing(undefined);
        setPage("record");
      } else if (!slots.current && !loadingDraft.current) {
        loadingDraft.current = openDrafts()
          .then(async (opened) => {
            if (!(await read()).trusted) {
              opened.record.release();
              opened.large.release();
              return;
            }
            slots.current = opened;
            setDrafts({ record: opened.record.draft, large: opened.large.draft });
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
      setDrafts(
        (current) =>
          current && {
            record: !slots.current?.record.started
              ? { ...current.record, date: today }
              : current.record,
            large: !slots.current?.large.started
              ? { ...current.large, date: today }
              : current.large,
          },
      );
      void refresh().then(() => engine.wake());
    }
    function offline() {
      setSyncStatus("local");
    }
    function offlineSetupFailed() {
      setOfflineError(true);
    }
    function updateAvailable() {
      setUpdateReady(true);
    }
    window.addEventListener("online", resume);
    window.addEventListener("offline", offline);
    window.addEventListener("budget-offline-error", offlineSetupFailed);
    window.addEventListener("budget-update-ready", updateAvailable);
    window.addEventListener("focus", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      engine.stop();
      unsubscribe();
      window.removeEventListener("online", resume);
      window.removeEventListener("offline", offline);
      window.removeEventListener("budget-offline-error", offlineSetupFailed);
      window.removeEventListener("budget-update-ready", updateAvailable);
      window.removeEventListener("focus", resume);
      document.removeEventListener("visibilitychange", resume);
      slots.current?.record.release();
      slots.current?.large.release();
    };
  }, [refresh]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 3800);
    return () => clearTimeout(timer);
  }, [notice]);

  function navigate(next: Page) {
    setEditing(undefined);
    setPage(next);
    if (contentRef.current) contentRef.current.scrollTop = 0;
  }

  function record() {
    navigate("record");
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
  }

  const scope = page === "large" ? "large" : "record";

  function updateDraft(next: Draft) {
    if (editing) {
      setEditing({ ...editing, draft: next });
      return;
    }
    const slot = slots.current?.[scope];
    if (!slot) return;
    slot.started = true;
    setDrafts((current) => current && { ...current, [scope]: next });
    void saveDraft(next, slot.slot).catch(() => {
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
    const slot = slots.current?.[scope];
    await writeExpense(expense, original, editing ? undefined : slot?.slot);
    setStorageError("");
    if (editing) {
      setEditing(undefined);
      setPage(expense.large ? "large" : "overview");
    } else {
      if (slot) slot.started = false;
      setDrafts((current) => current && { ...current, [scope]: blankDraft() });
      if (expense.large) {
        setMonth(expense.spentOn.slice(0, 7));
      }
    }
    setNotice(`Сохранено · ${formatMoney(expense.amountKopecks)}`);
    await refresh();
    syncAfterWrite();
  }

  async function remove(expense: Expense) {
    await deleteExpense(expense.id, expense);
    setEditing(undefined);
    setNotice("Покупка удалена");
    await refresh();
    syncAfterWrite();
  }

  async function categoryChange(category: Category, previous?: Category) {
    await writeCategory(category, previous);
    await refresh();
    syncAfterWrite();
  }

  async function budgetChange(
    budget: Budget | undefined,
    previous: Budget | undefined,
    draft: BudgetDraft,
  ) {
    await writeBudget(budget, previous, draft);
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

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    function resize() {
      const element = layoutRef.current;
      if (!element || !window.visualViewport) return;
      const view = window.visualViewport;
      const editingField = document.activeElement?.matches("input, textarea, select");
      const keyboard =
        innerWidth <= 680 && !!editingField && view.scale === 1 && innerHeight - view.height > 125;
      element.classList.toggle("keyboard-open", keyboard);
      if (keyboard) element.style.setProperty("--mobile-viewport", view.height + "px");
      else element.style.removeProperty("--mobile-viewport");
    }
    viewport.addEventListener("resize", resize);
    window.addEventListener("focusin", resize);
    window.addEventListener("focusout", resize);
    return () => {
      viewport.removeEventListener("resize", resize);
      window.removeEventListener("focusin", resize);
      window.removeEventListener("focusout", resize);
    };
  }, []);

  function openAccount() {
    setDiscard(false);
    setAccountError("");
    setAccount(true);
  }

  const statusLabel =
    journal?.reconcile || journal?.conflicts.length
      ? "Выбрать версию"
      : syncStatus === "login"
        ? "Войти для синхронизации"
        : syncStatus === "ready" && journal && !isDirty(journal)
          ? "Синхронизировано"
          : "На устройстве";

  if (!journal?.trusted || !drafts) {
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

  const expenseForm = (inline = false) => (
    <ExpenseForm
      key={editing?.original.id ?? scope}
      draft={editing?.draft ?? drafts[scope]}
      large={editing ? !!editing.original.large : inline}
      inline={inline}
      original={editing?.original}
      snapshot={journal.working}
      onDraft={updateDraft}
      onSave={save}
      onDelete={remove}
      onCancel={() => setEditing(undefined)}
    />
  );

  return (
    <div className="layout" ref={layoutRef}>
      <aside className="sidebar">
        <Brand />
        <nav aria-label="Разделы журнала">
          <button
            type="button"
            aria-current={page === "record" ? "page" : undefined}
            onClick={record}
          >
            <SquarePen aria-hidden="true" />
            Записать
          </button>
          <button
            type="button"
            aria-current={page === "overview" ? "page" : undefined}
            onClick={() => navigate("overview")}
          >
            <ChartNoAxesColumn aria-hidden="true" />
            Обзор
          </button>
        </nav>
        <div className="sidebar-secondary">
          <button
            type="button"
            aria-current={page === "large" ? "page" : undefined}
            onClick={() => navigate("large")}
          >
            <Layers2 aria-hidden="true" />
            Крупные траты
          </button>
          <button
            type="button"
            aria-current={page === "categories" ? "page" : undefined}
            onClick={() => navigate("categories")}
          >
            <Tags aria-hidden="true" />
            Категории
          </button>
        </div>
      </aside>

      <div className="workspace">
        <header className="utility">
          <div className="mobile-brand">
            <Brand />
          </div>
          <button type="button" className="status" onClick={openAccount}>
            {statusLabel === "Синхронизировано" ? (
              <CloudCheck aria-hidden="true" />
            ) : (
              <CloudOff aria-hidden="true" />
            )}
            {statusLabel}
          </button>
          <div className="mobile-actions">
            <button
              type="button"
              aria-label="Крупные траты"
              aria-current={page === "large" ? "page" : undefined}
              onClick={() => navigate("large")}
            >
              Крупные
            </button>
            <button
              type="button"
              aria-current={page === "categories" ? "page" : undefined}
              onClick={() => navigate("categories")}
            >
              Категории
            </button>
            <button
              type="button"
              className="mobile-sync"
              aria-label={statusLabel}
              onClick={openAccount}
            >
              {statusLabel === "Синхронизировано" ? (
                <CloudCheck aria-hidden="true" />
              ) : (
                <CloudOff aria-hidden="true" />
              )}
            </button>
          </div>
        </header>
        <main className="content" ref={contentRef}>
          {updateReady && !editing && (
            <div className="card entry line">
              <span role="status">Доступно обновление</span>
              <button type="button" className="secondary" onClick={() => location.reload()}>
                Обновить
              </button>
            </div>
          )}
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
          {syncError && (
            <p className="error" role="alert">
              {syncError}
            </p>
          )}
          {page === "categories" ? (
            <CategoryManager categories={journal.working.categories} onChange={categoryChange} />
          ) : page === "budget" ? (
            <Budgets
              key={month}
              snapshot={journal.working}
              month={month}
              onMonth={setMonth}
              onWrite={budgetChange}
              onBack={() => navigate("overview")}
            />
          ) : page === "record" || (page === "overview" && editing) ? (
            expenseForm()
          ) : (
            <Overview
              snapshot={journal.working}
              month={month}
              onMonth={setMonth}
              onEdit={edit}
              large={page === "large"}
              onRecord={record}
              onBudget={() => navigate("budget")}
              entry={page === "large" ? expenseForm(true) : undefined}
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
