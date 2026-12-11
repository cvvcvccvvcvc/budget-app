import { Check, Pencil } from "lucide-react";
import { useRef, useState } from "react";
import { categoryNameSchema } from "../../../shared/model.ts";
import type { Category } from "../../../shared/model.ts";

const palette = [
  { hue: 225, color: "#4b66c7", label: "Синий" },
  { hue: 23, color: "#b86c38", label: "Терракотовый" },
  { hue: 266, color: "#8260af", label: "Лиловый" },
  { hue: 347, color: "#bc596f", label: "Коралловый" },
  { hue: 40, color: "#9e7a39", label: "Охра" },
  { hue: 218, color: "#6f798c", label: "Серый" },
];

export function categoryHue(category: Category) {
  return category.hue ?? palette[parseInt(category.id.slice(-4), 16) % palette.length].hue;
}

export function hueColor(hue: number) {
  return palette.find((item) => item.hue === hue)?.color ?? `hsl(${hue} 40% 42%)`;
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
    <div className="category-palette">
      <div className="palette-swatches" role="group" aria-label="Палитра">
        {palette.map((color) => (
          <button
            type="button"
            className="swatch-button"
            aria-label={color.label}
            key={color.hue}
            aria-pressed={hue === color.hue}
            onClick={() => onHue(color.hue)}
          >
            <CategoryDot hue={color.hue} />
          </button>
        ))}
      </div>
      <details className="palette-detail">
        <summary>Точный оттенок</summary>
        <input
          type="range"
          min="0"
          max="359"
          aria-label={label}
          value={hue}
          onChange={(event) => onHue(event.target.valueAsNumber)}
        />
      </details>
    </div>
  );
}

function sortCategories(categories: Record<string, Category>) {
  return Object.values(categories).sort((a, b) => a.name.localeCompare(b.name, "ru"));
}

export function CategoryPicker({
  categories,
  selected,
  keepArchived,
  onSelect,
}: {
  categories: Record<string, Category>;
  selected: string | null;
  keepArchived: boolean;
  onSelect: (id: string | null) => void;
}) {
  const available = sortCategories(categories).filter(
    (category) => !category.archived || (keepArchived && category.id === selected),
  );
  return (
    <fieldset className="category-field">
      <legend>Категория</legend>
      {available.length ? (
        <div className="category-choices">
          {available.map((category) => (
            <button
              type="button"
              className="category-choice"
              key={category.id}
              aria-pressed={category.id === selected}
              onClick={() => onSelect(category.id === selected ? null : category.id)}
            >
              <CategoryDot hue={categoryHue(category)} />
              <span>{category.name}</span>
              {category.id === selected && <Check size={14} aria-hidden="true" />}
            </button>
          ))}
        </div>
      ) : (
        <p className="muted category-empty">Пока нет категорий</p>
      )}
    </fieldset>
  );
}

export function CategoryManager({
  categories,
  onChange,
}: {
  categories: Record<string, Category>;
  onChange: (category: Category, previous?: Category) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [hue, setHue] = useState<number>();
  const [showPalette, setShowPalette] = useState(false);
  const [editor, setEditor] = useState<{ original: Category; draft: Category }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const pressingInsideAdd = useRef(false);
  const sorted = sortCategories(categories);
  const active = sorted.filter((category) => !category.archived);
  const archived = sorted.filter((category) => category.archived);
  const newHue = hue ?? palette[sorted.length % palette.length].hue;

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
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось сохранить категорию");
      return false;
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  async function add() {
    if (!name.trim()) return;
    if (!(await commit({ id: crypto.randomUUID(), name, archived: false, hue: newHue }))) return;
    setName("");
    setHue(undefined);
    setShowPalette(false);
  }

  async function edit(category: Category, previous: Category) {
    if (await commit(category, previous)) setEditor(undefined);
  }

  return (
    <section className="category-manager" aria-labelledby="categories-title">
      <h1 id="categories-title">Категории</h1>
      <div className="card entry">
        <form
          className="category-add"
          onSubmit={(event) => {
            event.preventDefault();
            void add();
          }}
          onPointerDownCapture={() => {
            pressingInsideAdd.current = true;
            requestAnimationFrame(() => {
              pressingInsideAdd.current = false;
            });
          }}
          onClickCapture={() => {
            pressingInsideAdd.current = false;
          }}
          onBlur={(event) => {
            if (pressingInsideAdd.current || event.currentTarget.contains(event.relatedTarget))
              return;
            void add();
          }}
        >
          <div className="category-row">
            <button
              type="button"
              className="swatch-button"
              aria-label="Цвет новой категории"
              aria-expanded={showPalette}
              onClick={() => setShowPalette(!showPalette)}
            >
              <CategoryDot hue={newHue} />
            </button>
            <input
              aria-label="Новая категория"
              placeholder="Новая категория"
              maxLength={80}
              value={name}
              enterKeyHint="done"
              readOnly={busy}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          {showPalette && <Palette hue={newHue} onHue={setHue} />}
        </form>
        <ul className="category-list">
          {active.map((category) => (
            <li key={category.id}>
              <div className="category-row directory-row">
                <span>
                  <CategoryDot hue={categoryHue(category)} /> {category.name}
                </span>
                <button
                  type="button"
                  className="swatch-button"
                  aria-label={`Настроить категорию «${category.name}»`}
                  aria-expanded={editor?.original.id === category.id}
                  onClick={() => {
                    setError("");
                    setEditor(
                      editor?.original.id === category.id
                        ? undefined
                        : { original: category, draft: category },
                    );
                  }}
                >
                  <Pencil size={16} aria-hidden="true" />
                </button>
              </div>
              {editor?.original.id === category.id && (
                <form
                  className="category-editor"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void edit(editor.draft, editor.original);
                  }}
                >
                  <input
                    aria-label="Название категории"
                    maxLength={80}
                    value={editor.draft.name}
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
                      onClick={() => void edit({ ...category, archived: true }, editor.original)}
                    >
                      В архив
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
                    <button type="submit" className="primary" disabled={busy}>
                      Готово
                    </button>
                  </div>
                </form>
              )}
            </li>
          ))}
        </ul>
        <details className="category-archive">
          <summary>Архив</summary>
          {archived.length ? (
            <ul className="category-list">
              {archived.map((category) => (
                <li className="category-row directory-row" key={category.id}>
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
          ) : (
            <p className="muted category-empty">Архив пуст.</p>
          )}
        </details>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}
