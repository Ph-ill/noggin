import React, { useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  Eye,
  EyeOff,
  Plus,
  Trash2,
} from "lucide-react";
import { canMove, categories, palette, locationOf } from "../shared/inbox";
import "./categories.css";

const emojis = [
  "🎁",
  "🎂",
  "💡",
  "🌱",
  "📚",
  "✈️",
  "🍲",
  "🥐",
  "🏠",
  "🎧",
  "⭐",
  "📁",
];
const colors = ["Violet", "Mint", "Honey", "Blue", "Peach", "Rose"];

export function CategoryBadge({ category }) {
  return (
    <span
      className="folder-badge"
      aria-hidden="true"
      style={{ "--accent": category.color }}
    >
      {category.emoji}
    </span>
  );
}

export function Manager({ app }) {
  const { tree, run, open } = app;
  function row(c, index, siblings) {
    const move = (position) =>
      run("categories/" + c.id, "PATCH", { position }, "Order updated");
    return (
      <div key={c.id} className={"folder-row" + (c.parentId ? " child" : "")}>
        <button onClick={() => open({ edit: c })} aria-label={"Edit " + c.name}>
          <CategoryBadge category={c} />
          <span className="fill">
            <strong>{c.name}</strong>
            <small>
              {c.archived
                ? "Hidden · tap to restore"
                : c.builtIn
                  ? "Built-in · can hide"
                  : c.parentId
                    ? "Subcategory"
                    : categories[c.kind][0]}
            </small>
          </span>
        </button>
        <button
          disabled={!index}
          aria-label={"Move " + c.name + " up"}
          onClick={() => move(index - 1)}
        >
          <ArrowUp size={19} />
        </button>
        <button
          disabled={index === siblings.length - 1}
          aria-label={"Move " + c.name + " down"}
          onClick={() => move(index + 1)}
        >
          <ArrowDown size={19} />
        </button>
      </div>
    );
  }
  return (
    <>
      <button className="primary add-folder" onClick={() => open({ edit: {} })}>
        <Plus size={21} /> Add category
      </button>
      <div className="folder-list">
        {tree.map((c, i) => (
          <div className="card" key={c.id}>
            {row(c, i, tree)}
            {c.subcategories.map(row)}
          </div>
        ))}
      </div>
    </>
  );
}

export function CategoryEditor({ initial, app }) {
  const { tree, run, close, open } = app;
  const parent = tree.find((c) => c.id === initial.parentId);
  const isChild = !!initial.parentId;
  const [draft, set] = useState({
    name: initial.name ?? "",
    emoji: initial.emoji ?? "📁",
    color: initial.color ?? parent?.color ?? palette[0],
    description: initial.description ?? "",
  });
  const [kind, choose] = useState("note");
  const [confirm, ask] = useState(false);
  const [busy, working] = useState(false);
  const field = (key) => ({
    value: draft[key],
    onChange: (e) => set({ ...draft, [key]: e.target.value }),
  });
  const editing = !!initial.id;
  const changes = Object.fromEntries(
    Object.entries(draft).filter(([key, value]) => initial[key] !== value),
  );
  const dirty = Object.keys(changes).length > 0;
  if (
    (isChild && !parent) ||
    (editing &&
      !(parent?.subcategories || tree).some((c) => c.id === initial.id))
  )
    return <p>That category is no longer here.</p>;

  async function submit(action) {
    working(true);
    const removing = action === "delete";
    const hiding = action === "hide";
    const result = await run(
      editing ? "categories/" + initial.id : "categories",
      removing ? "DELETE" : editing ? "PATCH" : "POST",
      removing
        ? undefined
        : hiding
          ? { archived: !initial.archived }
          : editing
            ? changes
            : {
                ...draft,
                ...(isChild ? { parentId: initial.parentId } : { kind }),
              },
      removing
        ? "Category deleted"
        : hiding
          ? initial.archived
            ? "Restored"
            : "Hidden"
          : "Category saved",
    );
    working(false);
    if (!result) return;
    if (action === "child") open({ edit: { parentId: initial.id } });
    else close();
  }
  if (confirm)
    return (
      <div className="folder-form">
        <div className="grip" />
        <h2>Delete {initial.name}?</h2>
        <p>
          {initial.subcategories?.length
            ? "Its subcategories will go too. "
            : ""}
          Everything you saved will move to{" "}
          {parent?.name ?? tree.find((c) => c.id === initial.kind).name}.
        </p>
        <div className="pair">
          <button className="soft" onClick={() => ask(false)}>
            Cancel
          </button>
          <button
            className="primary"
            disabled={busy}
            onClick={() => submit("delete")}
          >
            Delete
          </button>
        </div>
      </div>
    );
  return (
    <form
      className="folder-form"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div className="grip" />
      <h2>
        {editing ? "Edit" : "Add"} {parent ? "subcategory" : "category"}
      </h2>
      <small>
        {parent
          ? "Inside " + parent.name
          : initial.builtIn
            ? "Built-in · can hide"
            : editing
              ? "Type · " + categories[initial.kind][0]
              : "Choose a name and the type of things you’ll keep here."}
      </small>
      <div className="folder-name">
        <label>
          Emoji
          <input
            aria-label="Emoji"
            className="emoji-input"
            style={{ "--accent": draft.color }}
            maxLength={32}
            required
            {...field("emoji")}
            onFocus={(e) => e.target.select()}
          />
        </label>
        <label>
          Name
          <input
            required
            maxLength={40}
            placeholder="Gift ideas"
            {...field("name")}
          />
        </label>
      </div>
      <div className="swatches">
        {emojis.map((emoji) => (
          <button
            type="button"
            key={emoji}
            aria-pressed={draft.emoji === emoji}
            onClick={() => set({ ...draft, emoji })}
          >
            {emoji}
          </button>
        ))}
      </div>
      <h3>Colour</h3>
      <div className="swatches">
        {palette.map((color, i) => (
          <button
            type="button"
            key={color}
            aria-label={colors[i]}
            aria-pressed={draft.color === color}
            onClick={() => set({ ...draft, color })}
          >
            <i style={{ background: color }}>
              {draft.color === color && <Check size={19} />}
            </i>
          </button>
        ))}
      </div>
      {!editing && !parent && (
        <label className="row">
          Type
          <select value={kind} onChange={(e) => choose(e.target.value)}>
            {Object.entries(categories).map(([key, [name]]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        Examples for sorting <span>Optional</span>
        <textarea
          rows={2}
          maxLength={160}
          placeholder="Birthday gifts, presents, wish lists…"
          {...field("description")}
        />
      </label>
      <button className="primary" disabled={busy || !dirty}>
        {editing ? "Save changes" : parent ? "Add subcategory" : "Add category"}
      </button>
      {editing && (
        <>
          {!parent && (
            <button
              type="button"
              className="full"
              disabled={busy}
              onClick={() =>
                dirty
                  ? submit("child")
                  : open({ edit: { parentId: initial.id } })
              }
            >
              <Plus size={18} />{" "}
              {dirty ? "Save and add subcategory" : "Add subcategory"}
            </button>
          )}
          <div className="folder-actions">
            <button
              type="button"
              disabled={busy}
              onClick={() => submit("hide")}
            >
              {initial.archived ? (
                <>
                  <Eye size={18} /> Restore
                </>
              ) : (
                <>
                  <EyeOff size={18} /> Hide
                </>
              )}
            </button>
            {!initial.builtIn && (
              <button type="button" disabled={busy} onClick={() => ask(true)}>
                <Trash2 size={18} /> Delete
              </button>
            )}
          </div>
        </>
      )}
    </form>
  );
}

export function MovePicker({ item, app }) {
  const { tree, close, patch } = app;
  const [busy, working] = useState(false);
  if (!item) return <p>That item is no longer here.</p>;
  const { category } = locationOf(tree, item);
  const visible = tree.filter((c) => !c.archived && canMove(item, c));
  function option(c) {
    const selected = c.id === category?.id;
    async function move() {
      if (selected) return close();
      working(true);
      if (
        await patch(
          item,
          {
            categoryId: c.parentId || c.id,
            subcategoryId: c.parentId ? c.id : null,
          },
          "Moved to " + c.name,
        )
      )
        close();
      else working(false);
    }
    return (
      <button
        key={c.id}
        disabled={busy}
        aria-pressed={selected}
        onClick={move}
        className={c.parentId ? "child" : ""}
      >
        <CategoryBadge category={c} />
        <span className="fill">{c.name}</span>
        {selected ? (
          <Check size={19} />
        ) : (
          !c.parentId &&
          categories[c.kind][0] !== c.name && (
            <small>{categories[c.kind][0]}</small>
          )
        )}
      </button>
    );
  }
  return (
    <>
      <div className="grip" />
      <h2>Move to…</h2>
      <p className="move-hint">
        {item.artifact
          ? "Moving keeps your artifact and its progress."
          : "A new type rebuilds details from the text. You can undo the move."}
      </p>
      <div className="move-options">
        {visible.map((c) => (
          <React.Fragment key={c.id}>
            {option(c)}
            {c.subcategories.filter((x) => !x.archived).map(option)}
          </React.Fragment>
        ))}
        {!visible.length && (
          <p>Restore a category in Settings to move this item.</p>
        )}
      </div>
    </>
  );
}
