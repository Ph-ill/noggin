import React, { useEffect, useRef, useState } from "react";
import {
  ListChecks,
  ChartNoAxesColumn,
  Table2,
  Timer,
  Luggage,
  NotebookPen,
  Vote,
  Check,
  Plus,
  Minus,
  RotateCcw,
  ArrowRight,
  ChevronLeft,
  Dice5,
  Star,
  Play,
  Pause,
  Sparkles,
  LoaderCircle,
} from "lucide-react";
import { Mini } from "./art";
import {
  artifactTypes,
  summary,
  clock,
  remaining,
  listText,
} from "../shared/artifacts.js";
import "./artifacts.css";

const styles = {
  checklist: [ListChecks, "purple"],
  tracker: [ChartNoAxesColumn, "mint"],
  table: [Table2, "blue"],
  routine: [Timer, "peach"],
  packing: [Luggage, "yellow"],
  card: [NotebookPen, "pink"],
  poll: [Vote, "purple"],
};
export function artifactType(a) {
  return [artifactTypes[a.type], ...styles[a.type]];
}
const samples = {
  checklist: "Boxes, book van, change address",
  packing: "Sunglasses, towel, sun cream",
  tracker: "Water 8 cups, stretch 5 min, reading",
  routine: "Drink water, stretch 2 min, breathe 30 sec",
  card: "Name: Jo, Loves: Lemon cake",
  table: "Model | Price | Size\nMini | $50 | Small\nPro | $90 | Large",
  poll: "Pizza, tacos, soup",
};

export function ArtifactSheet({ x, save }) {
  const [type, choose] = useState("checklist"),
    [describe, setMode] = useState(false),
    [title, setTitle] = useState(""),
    [entries, setEntries] = useState(""),
    [description, setDescription] = useState(""),
    [error, warn] = useState(""),
    [busy, setBusy] = useState(false);
  const freeform = describe || !!x;
  const items = freeform ? description : entries;
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    warn("");
    try {
      await save(
        x
          ? { instruction: items }
          : describe
            ? { description: items }
            : { type, title, items },
      );
    } catch (e) {
      warn(e.message);
      setBusy(false);
    }
  }
  return (
    <form className="maker" onSubmit={submit}>
      <div className="grip" />
      <h2>{x ? "Edit artifact" : "New artifact"}</h2>
      {!x && (
        <>
          <div className="segment">
            <button
              type="button"
              aria-pressed={!describe}
              onClick={() => setMode(false)}
            >
              Pick a type
            </button>
            <button
              type="button"
              aria-pressed={describe}
              onClick={() => setMode(true)}
            >
              <Sparkles />
              Describe it
            </button>
          </div>
          {!describe && (
            <>
              <div className="widgettypes">
                {Object.entries(artifactTypes).map(([key, label]) => {
                  const [Icon] = styles[key];
                  return (
                    <button
                      type="button"
                      key={key}
                      aria-pressed={type === key}
                      onClick={() => choose(key)}
                    >
                      <Icon size={18} />
                      {label}
                    </button>
                  );
                })}
              </div>
              <label>
                {type === "poll" ? "Question" : "Title"}
                <input
                  required
                  value={title}
                  maxLength={100}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </label>
            </>
          )}
        </>
      )}
      <label>
        {x
          ? "What would you like to change?"
          : describe
            ? "What would you like to make?"
            : "Items (optional)"}
        <textarea
          rows={freeform ? 5 : 3}
          placeholder={
            x
              ? "Try “rename to Big Move” or “add book van”"
              : describe
                ? "Make a morning routine with timers…"
                : samples[type]
          }
          value={items}
          maxLength={x ? 2000 : 10000}
          onChange={(e) =>
            (freeform ? setDescription : setEntries)(e.target.value)
          }
        />
      </label>
      <small>
        {freeform
          ? "Noggin can use AI when available. Simple requests work locally too."
          : type === "table"
            ? "One row per line. Separate columns with |."
            : "One per line or separated by commas."}
      </small>
      {error && <p role="alert">{error}</p>}
      <button
        className="primary"
        disabled={busy || !(freeform ? items : title).trim()}
      >
        {busy ? <LoaderCircle className="spin" /> : x ? <Check /> : <Plus />}
        {x ? "Save changes" : "Make artifact"}
      </button>
    </form>
  );
}

function Checklist({ a, p, act, Tick }) {
  const all = a.sections.flatMap((s) => s.items);
  const done = all.filter((i) => i.done).length;
  let index = 0;
  return (
    <>
      <div className="time">
        {summary(a, p)}
        <div className="track">
          <div style={{ width: (100 * done) / (all.length || 1) + "%" }} />
        </div>
      </div>
      {a.sections.map((s, k) => (
        <React.Fragment key={k}>
          {s.title && <h3>{s.title}</h3>}
          <div className="card rows">
            {s.items.map((i) => {
              const n = index++;
              return (
                <Tick
                  key={n}
                  text={listText(i)}
                  checked={i.done}
                  onClick={() =>
                    act(
                      { op: "tick", index: n },
                      i.done ? "Back on the list" : "Ticked",
                    )
                  }
                />
              );
            })}
            <AddItem section={k} act={act} />
          </div>
        </React.Fragment>
      ))}
    </>
  );
}
function AddItem({ section, act }) {
  const [text, set] = useState(""),
    [busy, saving] = useState(false);
  return (
    <form
      className="search"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!text.trim() || busy) return;
        saving(true);
        if (await act({ op: "add_item", text, section }, "Added")) set("");
        saving(false);
      }}
    >
      <Plus size={20} />
      <input
        aria-label="Add an item"
        placeholder="Add an item…"
        maxLength={160}
        value={text}
        onChange={(e) => set(e.target.value)}
      />
      {text && (
        <button aria-label="Add" disabled={busy}>
          <ArrowRight size={20} />
        </button>
      )}
    </form>
  );
}
function Tracker({ a, act }) {
  return (
    <div className="stack">
      {a.counters.map((c, i) => (
        <section className="card counter" key={i}>
          <div className="row">
            <div className="fill">
              {c.label}
              <div className="tally">
                <b key={c.count}>{c.count}</b>
                {c.target ? " / " + c.target : ""} {c.unit}
              </div>
            </div>
            {[
              ["decrement", Minus],
              ["increment", Plus],
            ].map(([op, Icon]) => (
              <button
                key={op}
                className="round"
                disabled={op === "decrement" && !c.count}
                aria-label={
                  (op === "increment" ? "Add to " : "Take from ") + c.label
                }
                onClick={() => act({ op, index: i }, "Count updated")}
              >
                <Icon size={21} />
              </button>
            ))}
          </div>
          {c.target && (
            <div className="track">
              <div
                style={{
                  width: Math.min(100, (c.count / c.target) * 100) + "%",
                }}
              />
            </div>
          )}
        </section>
      ))}
      <button
        className="accent"
        onClick={() => act({ op: "reset" }, "Counts reset")}
      >
        <RotateCcw size={18} />
        Reset counts
      </button>
    </div>
  );
}
function Comparison({ a, p, act }) {
  return (
    <>
      <div className="card gridscroll" tabIndex={0}>
        <table aria-label={a.title}>
          <thead>
            <tr>
              <th aria-label="Pick" />
              {a.columns.map((c, i) => (
                <th scope="col" key={i}>
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {a.rows.map((r, i) => (
              <tr key={i} className={p.pick === i ? "winner" : ""}>
                <td>
                  <button
                    aria-pressed={p.pick === i}
                    aria-label={"Star " + r[0]}
                    onClick={() =>
                      act(
                        { op: "star", index: i },
                        p.pick === i ? "Star removed" : "Starred",
                      )
                    }
                  >
                    <Star
                      size={20}
                      fill={p.pick === i ? "currentColor" : "none"}
                    />
                  </button>
                </td>
                {r.map((v, j) => (
                  <td key={j}>{v}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="choice">
        <Mini size={78} />
        <div>
          {p.pick == null ? (
            "Star a row to mark your pick."
          ) : (
            <>
              <small>Your pick</small>
              {a.rows[p.pick][0]}
            </>
          )}
        </div>
      </div>
    </>
  );
}
function Routine({ a, p, act }) {
  const [now, tick] = useState(Date.now);
  const step = a.steps[p.current],
    running = p.started_at != null;
  useEffect(() => {
    if (!running) return;
    tick(Date.now());
    const timer = setInterval(() => tick(Date.now()), 250);
    return () => clearInterval(timer);
  }, [p.started_at]);
  const left = remaining(step, p, now);
  return (
    <>
      <section className="card ritual">
        <div className="eyebrow">{summary(a, p)}</div>
        {step?.seconds ? (
          <div className="dial">
            <svg viewBox="0 0 120 120" aria-hidden="true">
              <circle cx="60" cy="60" r="54" />
              <circle
                pathLength="100"
                cx="60"
                cy="60"
                r="54"
                strokeDasharray="100"
                strokeDashoffset={100 - (100 * left) / step.seconds}
              />
            </svg>
            <div role="timer" className={left >= 3600 ? "hours" : undefined}>
              {clock(left)}
              <small>
                {!left
                  ? "Take your time"
                  : running
                    ? "remaining"
                    : p.elapsed
                      ? "paused"
                      : "ready"}
              </small>
            </div>
          </div>
        ) : (
          <Mini size={140} />
        )}
        <h2>{step?.text || "Nicely done!"}</h2>
        {step && (
          <div className="pair">
            <button
              className="soft"
              onClick={() =>
                act(
                  { op: running ? "pause" : "start" },
                  running ? "Paused" : "Started",
                )
              }
            >
              {running ? <Pause /> : <Play />}
              {running ? "Pause" : p.elapsed ? "Resume" : "Start"}
            </button>
            <button
              className="primary"
              onClick={() => act({ op: "next" }, "Step complete")}
            >
              {p.current === a.steps.length - 1 ? "Finish" : "Next"}
              <ArrowRight size={20} />
            </button>
          </div>
        )}
      </section>
      <div className="row ritualtools">
        <button
          disabled={!p.current}
          onClick={() => act({ op: "back" }, "Stepped back")}
        >
          <ChevronLeft size={20} />
          Back
        </button>
        <button onClick={() => act({ op: "reset" }, "Ready to start")}>
          <RotateCcw size={17} />
          Reset
        </button>
      </div>
      {a.steps[p.current + 1] && (
        <div className="upnext">
          <small>Up next</small>
          {a.steps[p.current + 1].text}
        </div>
      )}
    </>
  );
}
function Field({ field, index, act }) {
  const [draft, set] = useState(null);
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (await act({ op: "set_field", index, value: draft }, "Saved"))
          set(null);
      }}
    >
      <label>
        {field.label}
        <textarea
          rows={2}
          maxLength={500}
          value={draft ?? field.value}
          placeholder="Add a little detail…"
          onChange={(e) => set(e.target.value)}
        />
      </label>
      {draft != null && (
        <button className="accent">
          <Check size={18} />
          Save
        </button>
      )}
    </form>
  );
}
function Poll({ a, p, act, revision }) {
  return (
    <>
      <div className="stack">
        {a.options.map((v, i) => (
          <button
            key={i}
            className="card row"
            aria-pressed={p.vote === i}
            onClick={() =>
              act(
                { op: "vote", index: i },
                p.vote === i ? "Vote cleared" : "Vote saved",
              )
            }
          >
            <span className="fill">{v}</span>
            {p.vote === i && <Check />}
          </button>
        ))}
      </div>
      <button
        className="primary"
        onClick={() => act({ op: "pick" }, "Picked for you")}
      >
        <Dice5 />
        Pick for me
      </button>
      {p.pick != null && (
        <div className="choice reveal" key={revision} role="status">
          <Mini size={98} />
          <div>
            <small>How about…</small>
            {a.options[p.pick]}
          </div>
        </div>
      )}
    </>
  );
}

export function ArtifactView({ x, run, Tick }) {
  const a = x.artifact;
  const [name, Icon, color] = artifactType(a);
  // Rapid taps can arrive before the preceding save has refreshed the view.
  // Chain only our own revisions. A change from another client still conflicts.
  const pending = useRef(null);
  function act(data, message) {
    const previous = pending.current;
    const save = async () => {
      const result = await previous;
      if (previous && !result) return;
      return run(
        "items/" + x.id + "/actions",
        "POST",
        data,
        message,
        false,
        result?.item.revision ?? x.revision,
      );
    };
    const job = save();
    pending.current = job;
    return job.finally(() => {
      if (pending.current === job) pending.current = null;
    });
  }
  const props = { a, p: x.progress, act };
  return (
    <article className={"widget widget-" + a.type}>
      <div className="widgethead">
        <span className={"badge " + color}>
          <Icon size={21} />
        </span>
        {name}
      </div>
      <h1>{x.title}</h1>
      {a.sections && <Checklist {...props} Tick={Tick} />}
      {a.counters && <Tracker {...props} />}
      {a.rows && <Comparison {...props} />}
      {a.steps && <Routine {...props} />}
      {a.fields && (
        <div className="card rows fields">
          {a.fields.map((field, i) => (
            <Field key={i + ":" + field.label} {...{ field, index: i, act }} />
          ))}
        </div>
      )}
      {a.options && <Poll {...props} revision={x.revision} />}
    </article>
  );
}
