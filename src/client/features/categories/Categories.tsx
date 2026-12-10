import { useState } from "react";
import type { FormEvent } from "react";
import { Dialog } from "../../app/Dialog.tsx";
import { categoryNameSchema } from "../../../shared/model.ts";
import type { Category } from "../../../shared/model.ts";

export function Categories({
  categories,
  selected,
  initial,
  onSelect,
  onChange,
  onClose,
}: {
  categories: Record<string, Category>;
  selected: string | null;
  initial: "pick" | "new";
  onSelect: (id: string | null) => void;
  onChange: (category: Category, previous?: Category) => Promise<void>;
  onClose: () => void;
}) {
  const [view, setView] = useState<"pick" | "manage" | "new" | "rename">(initial);
  const [returnTo, setReturnTo] = useState<"pick" | "manage">("pick");
  const [editing, setEditing] = useState<Category>();
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const sorted = Object.values(categories).sort((a, b) => a.name.localeCompare(b.name, "ru"));
  const active = sorted.filter((category) => !category.archived);
  const archived = sorted.filter((category) => category.archived);

  function chooseView(next: typeof view) {
    setError("");
    setView(next);
  }

  function edit(category?: Category) {
    setEditing(category);
    setReturnTo(view === "manage" ? "manage" : "pick");
    setName(category?.name ?? "");
    chooseView(category ? "rename" : "new");
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const valid = categoryNameSchema.safeParse(name);
    if (!valid.success) return setError("Введите название до 80 символов");
    setBusy(true);
    try {
      const category = {
        id: editing?.id ?? crypto.randomUUID(),
        name: valid.data,
        archived: editing?.archived ?? false,
      };
      await onChange(category, editing);
      if (view === "new" && returnTo === "pick") onSelect(category.id);
      else chooseView(returnTo);
    } catch {
      setError("Не удалось сохранить категорию. Переоткройте список и попробуйте ещё раз.");
    } finally {
      setBusy(false);
    }
  }

  async function archive(category: Category) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await onChange({ ...category, archived: !category.archived }, category);
    } catch {
      setError("Не удалось изменить категорию. Попробуйте ещё раз.");
    } finally {
      setBusy(false);
    }
  }

  const titles = {
    pick: "Категория",
    manage: "Управление категориями",
    new: "Новая категория",
    rename: "Переименовать",
  };
  return (
    <Dialog title={titles[view]} onClose={onClose}>
      {view === "pick" && (
        <>
          <ul className="list pick-list">
            <li>
              <button type="button" aria-pressed={selected === null} onClick={() => onSelect(null)}>
                Без категории
              </button>
            </li>
            {active.map((category) => (
              <li key={category.id}>
                <button
                  type="button"
                  aria-pressed={selected === category.id}
                  onClick={() => onSelect(category.id)}
                >
                  {category.name}
                </button>
              </li>
            ))}
          </ul>
          <div className="actions">
            <button type="button" className="secondary" onClick={() => edit()}>
              Создать
            </button>
            <button type="button" className="secondary" onClick={() => chooseView("manage")}>
              Управлять
            </button>
          </div>
        </>
      )}
      {view === "manage" && (
        <>
          <p className="muted">Прошлые покупки сохранят категорию.</p>
          <ul className="list manage-list">
            {active.map((category) => (
              <li className="line" key={category.id}>
                <button type="button" className="plain" onClick={() => edit(category)}>
                  {category.name}
                </button>
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  onClick={() => void archive(category)}
                >
                  Убрать
                </button>
              </li>
            ))}
          </ul>
          {!!archived.length && <h3>Архив</h3>}
          <ul className="list manage-list">
            {archived.map((category) => (
              <li className="line" key={category.id}>
                <button type="button" className="plain" onClick={() => edit(category)}>
                  {category.name}
                </button>
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  onClick={() => void archive(category)}
                >
                  Вернуть
                </button>
              </li>
            ))}
          </ul>
          <div className="actions">
            <button type="button" className="secondary" onClick={() => chooseView("pick")}>
              Назад
            </button>
            <button type="button" className="secondary" onClick={() => edit()}>
              Создать
            </button>
          </div>
        </>
      )}
      {(view === "new" || view === "rename") && (
        <form className="stack" onSubmit={(event) => void save(event)}>
          <label className="field">
            Название
            <input
              autoFocus
              maxLength={80}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <div className="actions">
            <button type="button" className="secondary" onClick={() => chooseView(returnTo)}>
              Назад
            </button>
            <button type="submit" className="primary" disabled={busy}>
              Сохранить
            </button>
          </div>
        </form>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}
