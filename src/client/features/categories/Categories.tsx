import { useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { categoryNameSchema } from "../../../shared/model.ts";
import type { Category } from "../../../shared/model.ts";

const palette = [148, 32, 211, 340, 266, 49, 178, 8];

export function categoryHue(category: Category) {
  return category.hue ?? palette[parseInt(category.id.slice(-4), 16) % palette.length];
}

export function hueColor(hue: number) {
  return `hsl(${hue} 40% 42%)`;
}

export function CategoryDot({ hue }: { hue: number }) {
  return (
    <span className="category-dot" aria-hidden="true" style={{ backgroundColor: hueColor(hue) }} />
  );
}

export function Palette({
  hue,
  onHue,
  label = "Оттенок категории",
}: {
  hue: number;
  onHue: (hue: number) => void;
  label?: string;
}) {
  return (
    <label className="category-palette">
      <CategoryDot hue={hue} />
      <input
        type="range"
        min="0"
        max="359"
        aria-label={label}
        value={hue}
        onChange={(event) => onHue(event.target.valueAsNumber)}
      />
    </label>
  );
}

export function Categories({
  categories,
  selected,
  onSelect,
  onChange,
}: {
  categories: Record<string, Category>;
  selected: string | null;
  onSelect: (id: string | null, focusAmount?: boolean) => void;
  onChange: (category: Category, previous?: Category) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [hue, setHue] = useState<number>();
  const [showPalette, setShowPalette] = useState(false);
  const [editor, setEditor] = useState<{ original: Category; draft: Category }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const newNameRef = useRef<HTMLInputElement>(null);
  const sorted = Object.values(categories).sort((a, b) => a.name.localeCompare(b.name, "ru"));
  const active = sorted.filter((category) => !category.archived || category.id === selected);
  const archived = sorted.filter((category) => category.archived && category.id !== selected);
  const nextHue = hue ?? palette[sorted.length % palette.length];

  async function commit(category: Category, previous?: Category) {
    if (locked.current) return false;
    const valid = categoryNameSchema.safeParse(category.name);
    if (!valid.success) {
      setError("Введите название категории");
      return false;
    }
    locked.current = true;
    setBusy(true);
    setError("");
    try {
      await onChange({ ...category, name: valid.data }, previous);
      return true;
    } catch {
      setError("Не удалось сохранить категорию. Попробуйте ещё раз.");
      return false;
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  async function add() {
    if (!name.trim()) return;
    const category = { id: crypto.randomUUID(), name, archived: false, hue: nextHue };
    if (!(await commit(category))) return;
    onSelect(category.id, false);
    setName("");
    setHue(undefined);
    setShowPalette(false);
    newNameRef.current?.focus();
  }

  async function edit(category: Category, previous: Category) {
    if (!(await commit(category, previous))) return;
    if (category.archived && selected === category.id) onSelect(null, false);
    setEditor(undefined);
  }

  function onEnter(event: KeyboardEvent<HTMLInputElement>, action: () => void) {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    action();
  }

  return (
    <fieldset className="category-field">
      <legend>Категория</legend>
      {!!active.length && (
        <ul className="category-list">
          {active.map((category) => (
            <li key={category.id}>
              <div className="category-row">
                <button
                  type="button"
                  className="category-choice"
                  aria-pressed={selected === category.id}
                  onClick={() => onSelect(selected === category.id ? null : category.id)}
                >
                  {category.name}
                  {category.archived ? " · архив" : ""}
                </button>
                <button
                  type="button"
                  className="swatch-button"
                  aria-label={`Настроить категорию «${category.name}»`}
                  title="Цвет и название"
                  aria-expanded={editor?.original.id === category.id}
                  onClick={() => {
                    setError("");
                    setShowPalette(false);
                    setEditor(
                      editor?.original.id === category.id
                        ? undefined
                        : { original: category, draft: category },
                    );
                  }}
                >
                  <CategoryDot hue={categoryHue(category)} />
                </button>
              </div>
              {editor?.original.id === category.id && (
                <div className="category-editor">
                  <input
                    aria-label="Название категории"
                    maxLength={80}
                    value={editor.draft.name}
                    onKeyDown={(event) =>
                      onEnter(event, () => void edit(editor.draft, editor.original))
                    }
                    onChange={(event) =>
                      setEditor({ ...editor, draft: { ...editor.draft, name: event.target.value } })
                    }
                  />
                  <Palette
                    hue={categoryHue(editor.draft)}
                    onHue={(value) =>
                      setEditor({ ...editor, draft: { ...editor.draft, hue: value } })
                    }
                  />
                  <div className="category-actions">
                    <button
                      type="button"
                      className="plain"
                      disabled={busy}
                      onClick={() =>
                        void edit({ ...category, archived: !category.archived }, editor.original)
                      }
                    >
                      {category.archived ? "Вернуть" : "В архив"}
                    </button>
                    <button
                      type="button"
                      className="plain"
                      onClick={() => {
                        setError("");
                        setEditor(undefined);
                      }}
                    >
                      Отмена
                    </button>
                    <button
                      type="button"
                      className="plain category-confirm"
                      disabled={busy}
                      onClick={() => void edit(editor.draft, editor.original)}
                    >
                      Готово
                    </button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="category-row category-new">
        <button
          type="button"
          className="swatch-button"
          aria-label="Цвет новой категории"
          aria-expanded={showPalette}
          onClick={() => {
            setEditor(undefined);
            setError("");
            setShowPalette(!showPalette);
          }}
        >
          <CategoryDot hue={nextHue} />
        </button>
        <input
          ref={newNameRef}
          className="category-name"
          placeholder="Новая категория"
          aria-label="Новая категория"
          maxLength={80}
          value={name}
          readOnly={busy}
          enterKeyHint="done"
          onKeyDown={(event) => onEnter(event, () => void add())}
          onChange={(event) => {
            setName(event.target.value);
            setError("");
          }}
        />
        {name.trim() && (
          <button
            type="button"
            className="swatch-button category-confirm"
            aria-label="Добавить категорию"
            title="Добавить категорию"
            disabled={busy}
            onClick={() => void add()}
          >
            +
          </button>
        )}
      </div>
      {showPalette && <Palette hue={nextHue} onHue={setHue} />}
      {!!archived.length && (
        <details className="category-archive">
          <summary>Архив</summary>
          <ul className="category-list">
            {archived.map((category) => (
              <li className="category-row" key={category.id}>
                <span>
                  <CategoryDot hue={categoryHue(category)} /> {category.name}
                </span>
                <button
                  type="button"
                  className="plain"
                  disabled={busy}
                  onClick={() => void edit({ ...category, archived: false }, category)}
                >
                  Вернуть
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </fieldset>
  );
}
