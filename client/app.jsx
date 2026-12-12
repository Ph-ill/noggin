import React, {
  useState as state,
  useEffect as effect,
  useRef as ref,
  useContext,
  createContext,
} from "react";
import { createRoot } from "react-dom/client";
import {
  Sun,
  Inbox,
  Plus,
  ListChecks,
  Search,
  Settings,
  ArrowLeft,
  ChevronRight,
  Layers,
  Check,
  SkipForward,
  LifeBuoy,
  Clock3,
  Link2,
  Play,
  ShoppingBasket,
  CookingPot,
  ContactRound,
  SquareCheckBig,
  Sparkles,
  StickyNote,
  MessagesSquare,
  Pin,
  Archive,
  Copy,
  Trash2,
  X,
  Mic,
  ImagePlus,
  ArrowUp,
  AudioLines,
  Image,
  Send,
  ArrowUpRight,
  Phone,
  Mail,
  ChevronDown,
  Undo2,
  LogOut,
  Monitor,
  Moon,
  Bell,
  Globe,
  CheckCheck,
  PenLine,
  Shuffle,
  LoaderCircle,
} from "lucide-react";
import { Buddy, Scene, Mini } from "./art";
import {
  CategoryBadge,
  Manager,
  CategoryEditor,
  MovePicker,
} from "./categories";
import {
  ageLabel,
  archiveAges,
  archiveHint,
  archiveNote,
  archivedItems,
  sweepNotice,
} from "../shared/archive.js";
import { inbox, locationOf } from "../shared/inbox.js";
import {
  inTelegram,
  telegram,
  initTelegram,
  applyPalette,
  haptic,
} from "./telegram.js";
import "./style.css";
import { ArtifactView, ArtifactSheet, artifactType } from "./artifacts";
import { summary } from "../shared/artifacts.js";
const Ctx = createContext(null);
const useApp = () => useContext(Ctx);
const bot = "https://t.me/N0gginbot";
const types = {
  note: ["Note", StickyNote, "yellow"],
  task: ["Task", SquareCheckBig, "purple"],
  link: ["Link", Link2, "blue"],
  video: ["Video", Play, "pink"],
  recipe: ["Recipe", CookingPot, "peach"],
  contact: ["Contact", ContactRound, "mint"],
  shopping: ["Shopping", ShoppingBasket, "mint"],
  heard: ["Heard", MessagesSquare, "blue"],
  ai_snippet: ["AI snippet", Sparkles, "purple"],
};
const type = (x) =>
  x.artifact
    ? artifactType(x.artifact)
    : x.file && x.kind === "note"
      ? x.file.audio
        ? ["Voice note", AudioLines, "pink"]
        : ["Photo", Image, "blue"]
      : types[x.kind];
const endpoint = (x) => "/api/v1/items/" + x.id + "/attachment";
function captureNotice({ item, items, undo }, message) {
  return items
    ? { message: "✅ Added " + items.length + " tasks", tasks: items, undo }
    : { message, fix: item.id, undo };
}
const dateOf = (x, timezone) =>
  new Date(x).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: timezone,
  });
const params = new URLSearchParams(location.search);
const launchArtifact = params.get("artifact");

const route = () => location.hash.slice(1) || "now";
function go(path) {
  location.hash = path;
}
function parentView(path) {
  const [page, id, ...parent] = path.split("/");
  if (page === "item") return parent.join("/") || "inbox";
  if (page === "archive") return [id, ...parent].join("/") || "inbox";
  if (page === "categories") return [id, ...parent].join("/") || "settings";
  if (page === "settings") return [id, ...parent].join("/") || "now";
  if (page === "pile") return "now";
  if (page === "inbox" && id) return parent.length ? "inbox/" + id : "inbox";
  if (page === "todo" || page === "shopping") return "lists";
}
async function api(path, method = "GET", data, revision) {
  const form = data instanceof FormData;
  const res = await fetch("/api/v1/" + path, {
    method,
    headers: form
      ? {}
      : {
          "Content-Type": "application/json",
          ...(revision && { "If-Match": revision }),
        },
    body: form ? data : JSON.stringify(data),
  });
  const json = await res.json();
  if (!res.ok) throw Error(json.error);
  return json;
}
function useDelay(fn, deps, ms = 300) {
  effect(() => {
    const timer = setTimeout(fn, ms);
    return () => clearTimeout(timer);
  }, deps);
}
function App() {
  const [user, setUser] = state(),
    [items, setItems] = state([]),
    [tree, setTree] = state([]),
    [path, setPath] = state(route),
    [sheet, open] = state(null),
    [toast, notify] = state(null),
    [yay, celebrate] = state(false),
    [welcome, landing] = state(!inTelegram && params.has("welcome")),
    [loginError, signInError] = state(
      "Close Noggin and reopen it from the bot to sign in.",
    ),
    [share, shared] = state(null);
  const generation = ref(0);
  const telegramId = ref();
  const system = matchMedia("(prefers-color-scheme: dark)");
  const [dark, theme] = state(
    telegram ? telegram.colorScheme === "dark" : system.matches,
  );
  const [palette, setPalette] = state(telegram?.themeParams);
  const preference =
    user?.settings.theme || (!inTelegram && localStorage.theme) || "system";
  effect(() => {
    if (telegram) {
      const update = () => {
        theme(telegram.colorScheme === "dark");
        setPalette({ ...telegram.themeParams });
      };
      telegram.onEvent?.("themeChanged", update);
      return () => telegram.offEvent?.("themeChanged", update);
    }
    const update = () => theme(system.matches);
    system.addEventListener("change", update);
    return () => system.removeEventListener("change", update);
  }, []);
  const night = preference === "system" ? dark : preference === "dark";
  effect(() => {
    document.documentElement.dataset.theme = night ? "dark" : "light";
    if (telegram) applyPalette(preference === "system" ? palette : null);
    document.querySelector("meta[name=theme-color]").content = getComputedStyle(
      document.documentElement,
    )
      .getPropertyValue("--bg")
      .trim();
    if (user && !inTelegram) localStorage.theme = user.settings.theme;
  }, [night, preference, user, palette]);
  const refresh = async () => {
    const n = ++generation.current;
    try {
      const me = await api("me");
      if (inTelegram && me.id !== telegramId.current) throw Error();
      const [all, folders] = await Promise.all([
        api("items?includeArchived=true"),
        api("categories"),
      ]);
      if (generation.current === n) {
        setUser(me);
        setItems(all);
        setTree(folders);
      }
    } catch (e) {
      if (n === generation.current) {
        setUser(null);
        setItems([]);
        open(null);
      }
    }
  };
  effect(() => {
    if (inTelegram) {
      if (!telegram?.initData) setUser(null);
      else
        api("auth/telegram", "POST", { initData: telegram.initData })
          .then((me) => {
            telegramId.current = me.id;
            return refresh();
          })
          .catch((e) => {
            signInError(e.message);
            setUser(null);
          });
    } else if (params.has("dev"))
      api("dev/login", "POST", { name: "Demo" }).then(refresh, refresh);
    else refresh();
    function change() {
      setPath(route());
      window.scrollTo(0, 0);
      open(null);
    }
    window.addEventListener("hashchange", change);
    if (!inTelegram && "serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
      if (params.has("share")) {
        navigator.serviceWorker.addEventListener(
          "message",
          (e) => {
            shared(e.data);
            open("capture");
          },
          { once: true },
        );
        navigator.serviceWorker.ready.then((r) =>
          r.active.postMessage({ share: params.get("share") }),
        );
      }
    }
    if (location.search) history.replaceState(null, "", "/" + location.hash);
    return () => window.removeEventListener("hashchange", change);
  }, []);
  effect(() => {
    if (!user) return;
    const stream = new EventSource("/api/v1/events");
    stream.onmessage = refresh;
    stream.onerror = () => {
      if (stream.readyState === EventSource.CLOSED) refresh();
    };
    window.addEventListener("focus", refresh);
    return () => {
      stream.close();
      window.removeEventListener("focus", refresh);
    };
  }, [user?.id]);
  effect(() => {
    const button = telegram?.BackButton;
    if (!button) return;
    const back = parentView(path);
    if (!user || (!sheet && !back)) {
      button.hide();
      return;
    }
    const handleBack = () => (sheet ? open(null) : go(back));
    button.onClick(handleBack);
    button.show();
    return () => button.offClick(handleBack);
  }, [user?.id, path, sheet]);
  useDelay(() => notify(null), [toast], toast?.tasks ? 15000 : 6500);
  useDelay(() => celebrate(false), [yay], 1750);
  async function run(path, method, data, message, done, revision) {
    try {
      const result = await api(path, method, data, revision);
      if (done) {
        celebrate(true);
        if (telegram) haptic(true);
        else navigator.vibrate?.([35, 40, 65]);
      } else if (
        path.endsWith("/actions") ||
        data?.entry ||
        data?.step !== undefined ||
        data?.action === "toggle" ||
        data?.pinned !== undefined
      )
        haptic();
      if (result.items) notify(captureNotice(result));
      else if (message && (result.undo || path.startsWith("undo/")))
        notify({
          message: typeof message === "function" ? message(result) : message,
          undo: result.undo,
        });
      await refresh();
      return result;
    } catch (e) {
      notify({ message: e.message, error: true });
    }
  }
  const patch = (x, data, message) =>
    run(
      "items/" + x.id,
      "PATCH",
      data,
      message,
      data.action === "done" ||
        (data.action === "toggle" && x.state !== "done"),
    );
  const [page, id] = path.split("/");
  const value = {
    user,
    items,
    tree,
    refresh,
    open,
    notify,
    run,
    patch,
    path,
    share,
    shared,
    close: () => {
      open(null);
      shared(null);
    },
  };
  if (user === undefined)
    return (
      <div className="loading">
        <Mini />
      </div>
    );
  if (!user || welcome)
    return (
      <Login
        welcome={user && welcome}
        enter={() => landing(false)}
        loginError={loginError}
      />
    );
  const active =
    page === "todo" || page === "shopping"
      ? "lists"
      : page === "item" || page === "archive"
        ? "inbox"
        : page === "pile"
          ? "now"
          : page;
  return (
    <Ctx.Provider value={value}>
      <div className="shell">
        <main key={page} className={page}>
          {page === "now" ? (
            <Now />
          ) : page === "archive" || path === "inbox/archived" ? (
            <ArchivePage />
          ) : page === "inbox" ? (
            <InboxPage category={id} subcategory={path.split("/")[2]} />
          ) : page === "categories" ? (
            <>
              <Top back={parentView(path)} label="Settings" />
              <Title mode="book">Categories</Title>
              <Manager app={value} />
            </>
          ) : page === "find" ? (
            <Find />
          ) : page === "settings" ? (
            <Preferences />
          ) : page === "item" ? (
            <Detail x={items.find((i) => i.id === id)} />
          ) : page === "pile" ? (
            <Pile />
          ) : (
            <Lists shopping={page !== "todo"} />
          )}
        </main>
        <nav aria-label="Main navigation">
          {[
            [Sun, "Now", "now"],
            [Inbox, "Inbox", "inbox"],
            [Plus, "Capture"],
            [ListChecks, "Lists", "lists"],
            [Search, "Find", "find"],
          ].map(([Icon, label, key]) => (
            <button
              key={label}
              aria-current={active === key && key ? "page" : undefined}
              aria-label={label}
              className={key ? "navitem" : "add"}
              onClick={() => (key ? go(key) : open("capture"))}
            >
              <span>
                <Icon size={key ? 23 : 32} />
              </span>
              {key && label}
            </button>
          ))}
        </nav>
        {sheet && (
          <Sheet>
            {sheet === "restore" ? (
              <RestoreAll />
            ) : sheet.artifactLocation || sheet.artifactEdit ? (
              <ArtifactEditor
                id={sheet.artifactEdit}
                location={sheet.artifactLocation}
              />
            ) : sheet === "capture" ? (
              <Capture />
            ) : sheet.edit ? (
              <CategoryEditor
                key={sheet.edit.id || "new:" + (sheet.edit.parentId || "")}
                initial={sheet.edit}
                app={value}
              />
            ) : sheet.move ? (
              <MovePicker
                item={items.find((x) => x.id === sheet.move)}
                app={value}
              />
            ) : (
              <Kinds item={items.find((x) => x.id === sheet)} />
            )}
            {(sheet.edit || sheet.move || sheet === "restore") &&
              toast?.error && (
                <p className="dialog-error" role="alert">
                  {toast.message}
                </p>
              )}
          </Sheet>
        )}
        {toast && !sheet && (
          <div className="toast" role="status">
            {toast.tasks ? (
              <div className="added-tasks">
                <strong>{toast.message}</strong>
                <ul>
                  {toast.tasks.map((x) => (
                    <li key={x.id}>{x.title}</li>
                  ))}
                </ul>
              </div>
            ) : (
              <span>{toast.message}</span>
            )}
            {toast.fix && (
              <>
                <button onClick={() => open({ move: toast.fix })}>Move</button>
                <button onClick={() => open(toast.fix)}>Fix</button>
              </>
            )}
            {toast.undo && (
              <button
                onClick={() => run("undo/" + toast.undo, "POST", {}, "Undone")}
              >
                <Undo2 size={17} />
                Undo
              </button>
            )}
          </div>
        )}
        {yay && (
          <div className="yay" aria-live="polite">
            {Array.from({ length: 25 }, (_, i) => (
              <i
                key={i}
                style={{
                  "--angle": i * 14 + "deg",
                  "--distance": 80 + ((i * 71) % 148) + "px",
                  background: ["#ffa573", "#9673ed", "#72c2a1", "#f7cc63"][
                    i % 4
                  ],
                }}
              />
            ))}
            <div>
              <Mini size={138} />
              <h2>You did it!</h2>
            </div>
          </div>
        )}
      </div>
    </Ctx.Provider>
  );
}
function Wordmark() {
  return (
    <div className="wordmark">
      <svg viewBox="0 0 160 158" width="37" aria-hidden="true">
        <Buddy mode="head" />
      </svg>
      Noggin
    </div>
  );
}
function Login({ welcome, enter, loginError }) {
  return (
    <div className="shell login">
      <Scene mode="happy" />
      <section>
        <Wordmark />
        <h1>
          {inTelegram
            ? "Let’s get you in"
            : welcome
              ? "You’re in!"
              : params.has("expired")
                ? "Let’s try again"
                : "Give your head a little more space."}
        </h1>
        <p>
          {inTelegram ? (
            loginError
          ) : welcome ? (
            "Your thoughts are all in one place."
          ) : params.has("expired") ? (
            "That link has expired or was already used. Ask Noggin for a fresh one."
          ) : (
            <>
              Open <b>@N0gginbot</b> on Telegram and send <b>/login</b> for a
              private sign-in link.
            </>
          )}
        </p>
        {inTelegram && telegram?.close ? (
          <button className="primary" onClick={() => telegram.close()}>
            Back to chat
          </button>
        ) : welcome ? (
          <button className="primary" onClick={enter}>
            Open Noggin <ChevronRight />
          </button>
        ) : (
          <a className="primary" href={bot + "?start=login"}>
            <Send size={20} />
            Open Telegram
          </a>
        )}
      </section>
    </div>
  );
}
function Top({ back, label, children }) {
  return (
    <header>
      {back ? (
        <button className="back" onClick={() => go(back)}>
          <ArrowLeft size={21} />
          {label || "Back"}
        </button>
      ) : (
        <Wordmark />
      )}
      {children ||
        (!back && (
          <button
            className="round"
            aria-label="Settings"
            onClick={() => go(inTelegram ? "settings/" + route() : "settings")}
          >
            <Settings size={22} />
          </button>
        ))}
    </header>
  );
}
function Title({ children, mode }) {
  return (
    <div className="title">
      <h1>{children}</h1>
      <Mini mode={mode} size={89} />
    </div>
  );
}
function Now() {
  const { items, patch, open } = useApp();
  const all = items.filter(
      (x) => x.kind === "task" && !x.archived && x.state !== "done",
    ),
    x = all.find((x) => x.state === "now");
  const [time, set] = state(Date.now());
  effect(() => {
    let t = setInterval(() => set(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const duration = (x?.short ? 5 : x?.minutes) * 60000,
    remaining = Math.max(0, duration - (time - x?.started));
  return (
    <>
      <Scene />
      <Top />
      <section
        className={"card focus" + (x?.tiny ? " breaking" : "")}
        key={x?.id}
      >
        <div className="eyebrow">
          <Sparkles size={17} fill="currentColor" />
          One Thing
        </div>
        {x ? (
          <>
            <h1>
              <button onClick={() => go("item/" + x.id + "/now")}>
                {x.title}
              </button>
            </h1>
            <div className="time">
              <Clock3 size={17} />
              {remaining
                ? x.short
                  ? "Just start · " +
                    Math.floor(remaining / 60000) +
                    ":" +
                    String(Math.floor(remaining / 1000) % 60).padStart(2, "0")
                  : Math.ceil(remaining / 60000) + " min"
                : "Keep going?"}
              <div className="track">
                <div
                  style={{
                    width: Math.min(100, (remaining / duration) * 100) + "%",
                  }}
                />
              </div>
            </div>
            {x.tiny && (
              <div className="steps">
                {x.tiny.map((e, i) => (
                  <Tick
                    key={e.id}
                    checked={e.checked}
                    text={e.text}
                    onClick={() => patch(x, { step: i }, "Step updated")}
                  />
                ))}
              </div>
            )}
            {!remaining && (
              <button
                className="soft full"
                onClick={() =>
                  patch(x, { action: "resume" }, "Timer restarted")
                }
              >
                Keep going
              </button>
            )}
            <button
              className="primary"
              onClick={() => patch(x, { action: "done" }, "Nicely done!")}
            >
              <Check size={23} strokeWidth={3} />
              Done
            </button>
            <div className="pair">
              <button
                className="soft"
                onClick={() =>
                  patch(x, { action: "stuck" }, "Let’s start small")
                }
              >
                <LifeBuoy />
                Stuck
              </button>
              <button
                className="soft"
                onClick={() => patch(x, { action: "skip" }, "Back in the pile")}
              >
                <SkipForward />
                Not now
              </button>
            </div>
          </>
        ) : (
          <>
            <h1>{all.length ? "Take your pick" : "A clear moment"}</h1>
            <p>
              {all.length
                ? "Your tasks are here when you want them."
                : "Add a task whenever you’re ready."}
            </p>
            <button
              className="primary"
              onClick={() => (all.length ? go("pile") : open("capture"))}
            >
              <Plus />
              {all.length ? "Pick a task" : "Capture something"}
            </button>
          </>
        )}
      </section>
      <button className="pilelink" onClick={() => go("pile")}>
        <Layers size={21} />
        Task pile{" "}
        <span className="count">{all.filter((i) => i !== x).length}</span>
        <ChevronRight size={20} />
      </button>
    </>
  );
}
function Pile() {
  const { items, run, patch } = useApp();
  const tasks = items.filter(
    (x) => x.kind === "task" && !x.archived && x.state !== "done",
  );
  return (
    <>
      <Top back="now" label="Now" />
      <Title>Task pile</Title>
      {tasks.length ? (
        <button
          className="primary"
          onClick={async () => {
            if (await run("choose", "POST", {}, "Picked for you")) go("now");
          }}
        >
          <Shuffle />
          You choose
        </button>
      ) : (
        <Empty />
      )}
      {["next", "later", "now"].map((key) => (
        <React.Fragment key={key}>
          {tasks.some((t) => t.state === key) && <h3>{key}</h3>}
          {tasks
            .filter((t) => t.state === key)
            .map((t) => (
              <div className="card row" key={t.id}>
                <button
                  className="fill"
                  onClick={async () => {
                    if (await patch(t, { action: "now" }, "Ready to go"))
                      go("now");
                  }}
                >
                  {t.title}
                  <small>{t.minutes} min</small>
                </button>
                <button
                  className="accent"
                  onClick={() =>
                    patch(
                      t,
                      { action: key === "later" ? "next" : "later" },
                      "Moved",
                    )
                  }
                >
                  {key === "later" ? "Next" : "Later"}
                </button>
              </div>
            ))}
        </React.Fragment>
      ))}
    </>
  );
}
function Badge({ item }) {
  const [label, Icon, color] = type(item);
  return (
    <span aria-label={label} className={"badge " + color}>
      <Icon size={22} />
    </span>
  );
}
function Card({ x, groupedByDay }) {
  const { user, path, tree } = useApp();
  const folder = locationOf(tree, x);
  const sub = x.artifact
    ? summary(x.artifact, x.progress)
    : x.url
      ? new URL(x.url).hostname.replace(/^www\./, "")
      : x.kind === "contact"
        ? x.phone || x.email
        : x.kind === "recipe"
          ? x.ingredients.length + " ingredients"
          : x.kind === "shopping"
            ? x.entries.length + " items"
            : x.kind === "task"
              ? x.state === "done"
                ? "Done"
                : x.minutes + " min"
              : null;
  return (
    <button
      className="card itemrow"
      onClick={() => go("item/" + x.id + "/" + path)}
    >
      {folder.category &&
      !(x.file && x.kind === "note" && folder.category.builtIn) ? (
        <CategoryBadge category={folder.category} />
      ) : (
        <Badge item={x} />
      )}
      <span className="fill">
        <strong>{x.title}</strong>
        <small>
          {x.pinned && <Pin size={13} />}
          {folder.path || type(x)[0]}
          {sub && " · " + sub}
        </small>
      </span>
      {x.artifact && path.split("/")[1] === x.categoryId ? (
        <ChevronRight size={18} aria-hidden="true" />
      ) : (
        <time>
          {groupedByDay ||
          dateOf(x.created, user.settings.timezone) ===
            dateOf(Date.now(), user.settings.timezone)
            ? new Date(x.created)
                .toLocaleTimeString("en-US", {
                  timeZone: user.settings.timezone,
                  hour: "numeric",
                  minute: "2-digit",
                })
                .toLowerCase()
            : dateOf(x.created, user.settings.timezone)}
        </time>
      )}
    </button>
  );
}
function Empty({ children = "A little room to breathe." }) {
  return (
    <div className="empty">
      <Mini mode="book" size={120} />
      <p>{children}</p>
    </div>
  );
}
const inboxViews = {
  all: ["All", Layers, "purple"],
  pinned: ["Pinned", Pin, "purple"],
  archived: ["Archived", Archive, ""],
};
function InboxPage({ category, subcategory }) {
  const { items, user, tree, open } = useApp();
  const { all, groups } = inbox(items, tree);
  const filters = new Map([
    ["all", all],
    ...groups,
    ["pinned", all.filter((x) => x.pinned)],
    ["archived", items.filter((x) => x.archived)],
  ]);
  const filter = filters.has(category) ? category : "all";
  const parent = tree.find((c) => c.id === filter);
  const children = parent?.subcategories.filter((c) => !c.archived) || [];
  const child = children.find((c) => c.id === subcategory);
  const selected = ref();
  const selectedChild = ref();
  effect(() => {
    // On return from detail, bring offscreen chips back into their own scroll area.
    for (const button of [selected.current, selectedChild.current]) {
      if (!button) continue;
      const group = button.parentElement;
      const row = button.getBoundingClientRect();
      const area = group.getBoundingClientRect();
      if (row.top < area.top) group.scrollTop += row.top - area.top;
      else if (row.bottom > area.bottom)
        group.scrollTop += row.bottom - area.bottom;
    }
  }, [filter, child?.id]);
  const captures = filters.get(filter);
  const results = child
    ? captures.filter((x) => x.subcategoryId === child.id)
    : captures;
  const day = new Intl.DateTimeFormat("en-US", {
    timeZone: user.settings.timezone,
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format;
  const today = day(Date.now());
  const subchips = !!children.length && (
    <div
      className="chips subchips"
      style={{ "--accent": parent.color }}
      role="group"
      aria-label="Filter subcategories"
    >
      {children.map((c) => (
        <button
          key={c.id}
          ref={c === child ? selectedChild : null}
          aria-pressed={c === child}
          onClick={() =>
            go("inbox/" + filter + (c === child ? "" : "/" + c.id))
          }
        >
          <i aria-hidden="true" style={{ "--accent": c.color }}>
            {c.emoji}
          </i>
          {c.name}
          <span>{captures.filter((x) => x.subcategoryId === c.id).length}</span>
        </button>
      ))}
    </div>
  );
  if (parent?.kind === "artifact")
    return (
      <div className="artifactlist">
        <Top back="inbox" label="Inbox" />
        <Title mode="happy">{parent.name}</Title>
        {subchips}
        <button
          className="primary"
          onClick={() =>
            open({
              artifactLocation: {
                categoryId: parent.id,
                subcategoryId: child?.id,
              },
            })
          }
        >
          <Plus size={21} />
          New artifact
        </button>
        <div className="stack">
          {results.map((x) => (
            <Card x={x} key={x.id} />
          ))}
        </div>
        {!results.length && (
          <Empty>Try a packing list, a routine or a little poll.</Empty>
        )}
      </div>
    );
  return (
    <>
      <Top />
      <Title mode="book">Inbox</Title>
      <div className="chips" role="group" aria-label="Filter inbox">
        {Array.from(filters, ([key, captures]) => {
          const folder = tree.find((c) => c.id === key);
          const [name, Icon, color] = inboxViews[key] || [];
          return (
            <button
              key={key}
              ref={key === filter ? selected : null}
              className={color}
              aria-pressed={key === filter}
              onClick={() =>
                go(
                  key === "archived"
                    ? "archive/inbox"
                    : key === "all"
                      ? "inbox"
                      : "inbox/" + key,
                )
              }
            >
              {folder ? (
                <i aria-hidden="true" style={{ "--accent": folder.color }}>
                  {folder.emoji}
                </i>
              ) : (
                <Icon size={16} />
              )}
              {folder?.name || name}
              <span>{captures.length}</span>
            </button>
          );
        })}
      </div>
      {subchips}
      <div className="stack">
        {results.map((x, i) => (
          <React.Fragment key={x.id}>
            {(!i || day(x.created) !== day(results[i - 1].created)) && (
              <div className="sectionhead">
                <h3>{day(x.created) === today ? "Today" : day(x.created)}</h3>
                {!i && <small>Newest first</small>}
              </div>
            )}
            <Card x={x} groupedByDay />
          </React.Fragment>
        ))}
      </div>
      {!results.length && (
        <Empty>
          {parent
            ? "Nothing in " +
              (child || parent).name +
              " yet. Tap Move on a saved item to put it here."
            : "Nothing here yet. Tap + to save something."}
        </Empty>
      )}
    </>
  );
}
function ArchivedRow({ x, result = false }) {
  const { path, patch } = useApp();
  return (
    <div className="card row archived-row">
      <button
        className="archived-detail"
        onClick={() => go("item/" + x.id + "/" + path)}
      >
        <Badge item={x} />
        <span className="fill">
          <strong>{x.title}</strong>
          {result ? (
            <small className="archive-chip">
              <Archive size={14} />
              Archived
            </small>
          ) : (
            <small>{archiveNote(x)}</small>
          )}
        </span>
      </button>
      <button
        className="restore"
        aria-label={"Restore " + x.title}
        onClick={() => patch(x, { archived: false }, "Restored")}
      >
        Restore
      </button>
    </div>
  );
}
function ArchivePage() {
  const { items, path, open } = useApp();
  const archived = archivedItems(items);
  const back = parentView(path);
  return (
    <>
      <Top
        back={back}
        label={back.startsWith("settings") ? "Settings" : "Inbox"}
      />
      <Title mode="book">Archive</Title>
      {archived.length ? (
        <>
          <div className="sectionhead">
            <h3>
              {archived.length} {archived.length === 1 ? "item" : "items"}
            </h3>
            <button className="accent" onClick={() => open("restore")}>
              <Undo2 size={17} /> Restore all
            </button>
          </div>
          <div className="stack">
            {archived.map((x) => (
              <ArchivedRow key={x.id} x={x} />
            ))}
          </div>
        </>
      ) : (
        <Empty>Things you archive will be here whenever you want them.</Empty>
      )}
    </>
  );
}
function RestoreAll() {
  const { items, run, close } = useApp();
  const [busy, saving] = state(false);
  const auto = items.filter(
    (x) => x.archived && x.archivedBy === "auto",
  ).length;
  async function restore(scope) {
    saving(true);
    if (await run("archive/restore", "POST", { scope }, "Restored")) close();
    else saving(false);
  }
  return (
    <div className="restore-confirm">
      <h2>Restore all?</h2>
      <p>
        Everything in Archive will go back to its place, including things you
        archived yourself and cleared lists.
      </p>
      <button
        className="primary"
        disabled={busy}
        onClick={() => restore("all")}
      >
        Restore all
      </button>
      {auto > 0 && (
        <button
          className="soft full"
          disabled={busy}
          onClick={() => restore("auto")}
        >
          Restore all auto-archived ({auto})
        </button>
      )}
      <button className="full" onClick={close}>
        Cancel
      </button>
    </div>
  );
}
function Find() {
  const [value, set] = state(""),
    [results, show] = state([]),
    [error, warn] = state(""),
    { items } = useApp();
  effect(() => {
    let live = true;
    const t = setTimeout(async () => {
      if (!value.trim()) return;
      try {
        const data = await api("items?q=" + encodeURIComponent(value));
        if (live) {
          show(data);
          warn("");
        }
      } catch (e) {
        if (live) warn(e.message);
      }
    }, 380);
    return () => {
      clearTimeout(t);
      live = false;
    };
  }, [value, items]);
  return (
    <>
      <Top />
      <Title>Find</Title>
      <label className="card search">
        <Search />
        <input
          aria-label="Search"
          type="search"
          placeholder="What’s on your mind?"
          value={value}
          onChange={(e) => set(e.target.value)}
          maxLength={500}
        />
      </label>
      {value.trim() ? (
        <>
          <h3>Results</h3>
          {error ? (
            <p>{error}</p>
          ) : results.length ? (
            <div className="stack">
              {results.map((x) =>
                x.archived ? (
                  <ArchivedRow x={x} key={x.id} result />
                ) : (
                  <Card x={x} key={x.id} />
                ),
              )}
            </div>
          ) : (
            <Empty>Try another word or two.</Empty>
          )}
        </>
      ) : (
        <>
          <h3>Try asking</h3>
          <section className="card rows">
            {[
              "Sam’s number",
              "That pasta recipe",
              "Links from this week",
              "What’s on my shopping list?",
            ].map((q, i) => (
              <button key={i} onClick={() => set(q)}>
                <Badge
                  item={{ kind: ["contact", "recipe", "link", "shopping"][i] }}
                />
                {q}
                <ArrowUpRight size={18} />
              </button>
            ))}
          </section>
        </>
      )}
    </>
  );
}
function Tick({ checked, text, onClick }) {
  return (
    <button
      className="tick"
      role="checkbox"
      aria-checked={checked}
      onClick={onClick}
    >
      <span>{checked && <Check size={17} strokeWidth={3} />}</span>
      <span>{text}</span>
    </button>
  );
}
function Lists({ shopping }) {
  const { items, patch, run } = useApp();
  const [draft, set] = state(""),
    [busy, saving] = state(false);
  const list = shopping ? "shopping" : "todo";
  const all = items
    .filter((x) => !x.archived && x.kind === (shopping ? "shopping" : "task"))
    .reverse()
    .flatMap((x) =>
      shopping
        ? x.entries.map((e) => ({ ...e, x }))
        : [{ id: x.id, checked: x.state === "done", text: x.title, x }],
    );
  const done = all.filter((e) => e.checked);
  async function add(e) {
    e.preventDefault();
    if (!draft.trim()) return;
    saving(true);
    const r = await run(
      "items",
      "POST",
      { body: draft, kind: shopping ? "shopping" : "task" },
      "Added",
    );
    if (r) set("");
    saving(false);
  }
  return (
    <>
      <Top />
      <Title mode={shopping ? "basket" : "book"}>Lists</Title>
      <div className="segment">
        <button aria-pressed={shopping} onClick={() => go("shopping")}>
          <ShoppingBasket />
          Shopping
        </button>
        <button aria-pressed={!shopping} onClick={() => go("todo")}>
          <ListChecks />
          To-do
        </button>
      </div>
      <form className="card search" onSubmit={add}>
        <Plus />
        <input
          value={draft}
          onChange={(e) => set(e.target.value)}
          placeholder={shopping ? "Add an item…" : "Add a task…"}
          aria-label="Add to list"
        />
        {draft && (
          <button disabled={busy} aria-label="Add">
            <ArrowUp />
          </button>
        )}
      </form>
      {[false, true].map((checked) => {
        const rows = all.filter((x) => x.checked === checked);
        return rows.length ? (
          <React.Fragment key={String(checked)}>
            <div className="sectionhead">
              <h3>
                {checked ? "Ticked" : shopping ? "To pick up" : "To do"} ·{" "}
                {rows.length}
              </h3>
              {checked && (
                <button
                  onClick={() =>
                    run(
                      "lists/" + list + "/clear",
                      "POST",
                      {},
                      "Ticked items cleared",
                    )
                  }
                >
                  Clear ticked
                </button>
              )}
            </div>
            <div className="card rows">
              {rows.map((e) => (
                <div key={e.id} className="listrow">
                  <Tick
                    {...e}
                    onClick={() =>
                      patch(
                        e.x,
                        shopping ? { entry: e.id } : { action: "toggle" },
                        e.checked ? "Back on the list" : "Ticked",
                      )
                    }
                  />
                  {!shopping && (
                    <button
                      aria-label="View task"
                      onClick={() => go("item/" + e.id + "/todo")}
                    >
                      {e.x.minutes} min
                      <ChevronRight size={16} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </React.Fragment>
        ) : null;
      })}
      {!all.length && <Empty />}
    </>
  );
}
function Sheet({ children }) {
  const { close } = useApp();
  const dialog = ref();
  effect(() => {
    const el = dialog.current;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      onCancel={close}
      onClick={(e) => {
        if (e.target === dialog.current) close();
      }}
    >
      <section>
        <button className="round dismiss" aria-label="Close" onClick={close}>
          <X />
        </button>
        {children}
      </section>
    </dialog>
  );
}
function ArtifactEditor({ id, location }) {
  const { items, close, refresh, notify, path } = useApp();
  const x = items.find((item) => item.id === id);
  if (id && !x) return <p>That artifact is no longer here.</p>;
  return (
    <ArtifactSheet
      x={x}
      save={async (data) => {
        const r = await api(
          id ? "items/" + id + "/actions" : "artifacts",
          "POST",
          { ...data, ...location },
          x?.revision,
        );
        haptic(true);
        close();
        notify({
          message: r.fallback
            ? "I made a simple checklist locally."
            : id
              ? "Changes saved"
              : "Artifact saved",
          undo: r.undo,
        });
        await refresh();
        if (!id) go("item/" + r.item.id + "/" + path);
      }}
    />
  );
}
function Capture() {
  const { share, close, notify, refresh, tree } = useApp();
  const [text, set] = state(share?.body || ""),
    [file, attach] = state(share?.file),
    [error, warn] = state(""),
    [busy, saving] = state(false),
    [recording, record] = state(false);
  const input = ref(),
    rec = ref(),
    field = ref(),
    live = ref(true);
  effect(() => {
    field.current.focus();
    return () => {
      live.current = false;
      rec.current?.stream.getTracks().forEach((t) => t.stop());
    };
  }, []);
  async function voice() {
    if (recording) {
      rec.current.stop();
      record(false);
      return;
    }
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!live.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const r = (rec.current = new MediaRecorder(stream)),
        buffers = [];
      r.ondataavailable = (e) => buffers.push(e.data);
      r.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        attach(new File(buffers, "Voice note", { type: r.mimeType }));
        record(false);
      };
      r.start();
      record(true);
      warn("");
    } catch {
      stream?.getTracks().forEach((t) => t.stop());
      warn(
        "Recording needs microphone access and HTTPS. You can also upload audio.",
      );
    }
  }
  async function save() {
    const data = new FormData();
    if (file) data.set("file", file);
    if (text.trim()) data.set("body", text);
    saving(true);
    try {
      const r = await api("items", "POST", data);
      haptic(true);
      const x = r.item;
      notify(
        captureNotice(
          r,
          r.fallback
            ? "I made a simple checklist locally."
            : "Saved in " + (locationOf(tree, x).path || type(x)[0]),
        ),
      );
      close();
      await refresh();
      if (x.artifact) go("item/" + x.id + "/inbox/artifact");
    } catch (e) {
      saving(false);
      warn(e.message);
    }
  }
  return (
    <>
      <div className="grip" />
      <div className="capturetitle">
        <h2>Quick capture</h2>
        <Mini size={72} />
      </div>
      <p>Drop it here. I’ll sort it for you.</p>
      <div className="writing">
        <textarea
          ref={field}
          placeholder="A thought, a link, a little thing…"
          maxLength={20000}
          value={text}
          aria-label="Capture text"
          onPaste={(e) => {
            if (e.clipboardData.files.length) attach(e.clipboardData.files[0]);
          }}
          onChange={(e) => {
            set(e.target.value);
            warn("");
          }}
          onKeyDown={(e) => {
            if (
              e.key === "Enter" &&
              (e.ctrlKey || e.metaKey) &&
              !busy &&
              (text.trim() || file)
            )
              save();
          }}
        />
        {file && (
          <button className="filename" onClick={() => attach(null)}>
            {file.name || "Attachment"}
            <X size={18} />
          </button>
        )}
        <div className="tools">
          <input
            hidden
            ref={input}
            type="file"
            accept="image/*,audio/*"
            onChange={(e) => attach(e.target.files[0])}
          />
          <button onClick={() => input.current.click()}>
            <ImagePlus />
            Photo
          </button>
          <button aria-pressed={recording} onClick={voice}>
            <Mic />
            {recording ? "Stop" : "Voice"}
          </button>
        </div>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button
        disabled={recording || busy || (!text.trim() && !file)}
        className="primary"
        onClick={save}
      >
        {busy ? (
          <>
            <LoaderCircle className="spin" />
            Saving…
          </>
        ) : (
          <>
            Save <ArrowUp size={20} />
          </>
        )}
      </button>
    </>
  );
}
function Kinds({ item }) {
  const { patch, close } = useApp();
  return (
    <>
      <h2>Change type</h2>
      <div className="kinds">
        {Object.entries(types).map(([kind, [name]]) => (
          <button
            key={kind}
            aria-pressed={item?.kind === kind}
            onClick={async () => {
              await patch(item, { kind }, "Type updated");
              close();
            }}
          >
            <Badge item={{ kind }} />
            {name}
          </button>
        ))}
      </div>
    </>
  );
}
function Editor({ x }) {
  const { notify } = useApp();
  const [body, set] = state(x.body),
    [status, info] = state("Saved"),
    field = ref(),
    pending = ref(),
    modified = ref(false),
    queue = ref(Promise.resolve());
  function flush() {
    if (!modified.current) return;
    const value = field.current.value;
    modified.current = false;
    clearTimeout(pending.current);
    queue.current = queue.current.then(async () => {
      try {
        const { undo } = await api("items/" + x.id, "PATCH", { body: value });
        info("Saved");
        if (undo) notify({ message: "Changes saved", undo });
      } catch (e) {
        info(e.message);
      }
    });
  }
  effect(() => {
    if (!modified.current && status === "Saved") set(x.body);
  }, [x.body]);
  effect(() => {
    const el = field.current;
    el.style.height = "0px";
    el.style.height = el.scrollHeight + "px";
  }, [body]);
  effect(() => {
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      clearTimeout(pending.current);
    };
  }, []);
  return (
    <>
      <textarea
        className="editor"
        aria-label="Edit text"
        ref={field}
        value={body}
        maxLength={20000}
        onBlur={flush}
        onChange={(e) => {
          set(e.target.value);
          modified.current = true;
          info("Editing…");
          clearTimeout(pending.current);
          pending.current = setTimeout(flush, 900);
        }}
      />
      <small className="saved" role="status">
        {status === "Saved" && <CheckCheck size={16} />}
        {status}
      </small>
    </>
  );
}
function Detail({ x }) {
  const { items, notify, user, patch, run, open, path, tree } = useApp();
  const [edit, toggle] = state(false);
  const back = parentView(path);
  const parent = back.split("/")[0];
  async function copy(value) {
    try {
      await navigator.clipboard.writeText(value);
      notify({ message: "Copied" });
    } catch {
      notify({ message: "Select the text to copy it." });
    }
  }
  if (!x)
    return (
      <>
        <Top back={back} />
        <Empty>That item is no longer here.</Empty>
      </>
    );
  const folder = locationOf(tree, x);
  const note = ["note", "heard", "ai_snippet"].includes(x.kind);
  return (
    <>
      <Top
        back={back}
        label={
          tree.find((c) => c.id === back.split("/")[1] && c.kind === "artifact")
            ?.name ?? parent[0].toUpperCase() + parent.slice(1)
        }
      >
        <div className="actions">
          <button
            aria-label="Pin"
            aria-pressed={!!x.pinned}
            onClick={() =>
              patch(x, { pinned: !x.pinned }, x.pinned ? "Unpinned" : "Pinned")
            }
          >
            <Pin />
          </button>
          <button aria-label="Copy" onClick={() => copy(x.body)}>
            <Copy />
          </button>
        </div>
      </Top>
      {x.artifact ? (
        <ArtifactView key={x.id} x={x} run={run} Tick={Tick} />
      ) : (
        <div className="detailhead">
          <button onClick={() => open(x.id)}>
            <Badge item={x} />
            {type(x)[0]}
            <ChevronDown size={17} />
          </button>
          <time>{dateOf(x.created, user.settings.timezone)}</time>
        </div>
      )}
      <button className="move-trigger" onClick={() => open({ move: x.id })}>
        {folder.category && <CategoryBadge category={folder.category} />}
        <span className="fill">{folder.path}</span> Move{" "}
        <ChevronDown size={17} />
      </button>
      {x.kind === "contact" && (
        <div className="initials">
          {x.title
            .split(/\s+/)
            .slice(0, 2)
            .map((w) => w[0]?.toUpperCase())}
        </div>
      )}
      {!note && !x.artifact && (
        <h1>
          {x.kind === "shopping"
            ? x.entries.length === 1
              ? x.entries[0].text
              : "Shopping list"
            : x.title}
        </h1>
      )}
      {x.file &&
        (x.file.audio ? (
          <audio controls src={endpoint(x)} />
        ) : x.kind === "video" && x.url ? (
          <a className="videolink" href={x.url} aria-label="Play video">
            <img className="preview" alt={x.title} src={endpoint(x)} />
            <span>
              <Play size={26} fill="currentColor" />
            </span>
          </a>
        ) : (
          <img className="preview" alt={x.title} src={endpoint(x)} />
        ))}
      {note || edit ? (
        <div className={"card textcard " + (note && !x.file ? "paper" : "")}>
          <Editor key={x.id} x={x} />
        </div>
      ) : (
        <>
          {x.kind === "recipe" && (
            <>
              <h3>Ingredients · {x.ingredients.length}</h3>
              <section className="card recipe">
                {x.ingredients.map((s, i) => (
                  <div key={i}>{s}</div>
                ))}
              </section>
              <button
                className="primary"
                disabled={!x.ingredients.length}
                onClick={() =>
                  patch(x, { action: "ingredients" }, "Added to Shopping")
                }
              >
                <ShoppingBasket size={21} />
                Add to shopping list
              </button>
              <h3>Steps</h3>
              {x.steps.map((s, i) => (
                <div className="step" key={i}>
                  <span>{i + 1}</span>
                  {s}
                </div>
              ))}
            </>
          )}
          {x.kind === "contact" && (
            <div className="card rows contact">
              {[x.phone, x.email].map(
                (s, i) =>
                  s && (
                    <div className="listrow" key={i}>
                      <a href={(i ? "mailto:" : "tel:") + s}>
                        {i ? <Mail /> : <Phone />}
                        {s}
                      </a>
                      <button aria-label="Copy contact" onClick={() => copy(s)}>
                        <Copy />
                      </button>
                    </div>
                  ),
              )}
            </div>
          )}
          {!edit &&
            ["contact", "task", "link", "video"].includes(x.kind) &&
            x.body.includes("\n") && (
              <p className="extra">
                {x.body
                  .split("\n")
                  .filter(
                    (l) =>
                      l !== x.title &&
                      !x.url?.includes(l) &&
                      !l.includes(x.phone || "\0") &&
                      !l.includes(x.email || "\0"),
                  )
                  .join("\n")}
              </p>
            )}
          {x.kind === "task" && (
            <>
              <label className="card row">
                Estimate
                <select
                  aria-label="Estimate"
                  value={x.minutes}
                  onChange={(e) =>
                    patch(x, { minutes: +e.target.value }, "Estimate saved")
                  }
                >
                  {[...new Set([5, 10, 15, 20, 30, 45, 60, x.minutes])]
                    .sort((a, b) => a - b)
                    .map((n) => (
                      <option key={n} value={n}>
                        {n} min
                      </option>
                    ))}
                </select>
              </label>
              <button
                className="primary"
                onClick={async () => {
                  if (await patch(x, { action: "now" }, "Ready")) go("now");
                }}
              >
                <Sun />
                Focus now
              </button>
              <div className="pair">
                <button
                  className="soft"
                  onClick={() => patch(x, { action: "toggle" }, "Task updated")}
                >
                  {x.state === "done" ? "Reopen" : "Done"}
                </button>
                <button
                  className="soft"
                  onClick={() =>
                    patch(x, { action: "later" }, "Moved to Later")
                  }
                >
                  Later
                </button>
              </div>
            </>
          )}
          {x.kind === "shopping" && (
            <section className="card rows">
              {x.entries.map((e) => (
                <Tick
                  key={e.id}
                  {...e}
                  onClick={() => patch(x, { entry: e.id }, "Updated")}
                />
              ))}
            </section>
          )}
          {x.url && (
            <>
              {x.kind === "video" && !x.file && (
                <a className="videotile" href={x.url}>
                  <Play size={50} />
                </a>
              )}
              <p>{x.description}</p>
              <a
                className="primary"
                href={x.url}
                target="_blank"
                rel="noreferrer"
              >
                {x.kind === "video" ? "Watch on " : "Open "}
                {new URL(x.url).hostname}
                <ArrowUpRight />
              </a>
            </>
          )}
        </>
      )}
      <div className="footactions">
        {!note && (
          <button
            onClick={() =>
              x.artifact ? open({ artifactEdit: x.id }) : toggle(!edit)
            }
          >
            <PenLine />
            {edit ? "View" : "Edit"}
          </button>
        )}
        <button onClick={() => patch(x, { archived: !x.archived }, "Updated")}>
          <Archive />
          {x.archived ? "Restore" : "Archive"}
        </button>
        <button
          onClick={async () => {
            if (await run("items/" + x.id, "DELETE", {}, "Removed")) go(back);
          }}
        >
          <Trash2 />
          Delete
        </button>
      </div>
    </>
  );
}
function AutoArchive() {
  const { user, items, run, path } = useApp();
  const age = user.settings.autoArchive;
  const count = items.filter((x) => x.archived).length;
  const [notice, report] = state(null);
  const [busy, saving] = state(false);
  async function change(e) {
    saving(true);
    const autoArchive = archiveAges.find(
      (age) => String(age) === e.target.value,
    );
    const result = await run("me", "PATCH", { autoArchive });
    if (result) report(result.sweep);
    saving(false);
  }
  async function undoBatch() {
    saving(true);
    if (
      await run(
        "archive/restore",
        "POST",
        { scope: "batch", batchId: notice.batchId },
        "Restored",
      )
    )
      report(null);
    saving(false);
  }
  return (
    <>
      <h3>Auto-archive</h3>
      <section className="card rows auto-archive">
        <label>
          <Clock3 size={20} />
          {age === "never" ? "Archive older items" : "If untouched for"}
          <select
            aria-label="Auto-archive"
            aria-describedby="archive-hint"
            value={age}
            disabled={busy}
            onChange={change}
          >
            {archiveAges.map((n) => (
              <option key={n} value={n}>
                {ageLabel(n)}
              </option>
            ))}
          </select>
        </label>
        <p id="archive-hint">
          {archiveHint} Unfinished lists and running routines stay too.
        </p>
        {notice && (
          <div className="archive-notice" role="status">
            {sweepNotice(notice.count)}
            {notice.batchId && (
              <button disabled={busy} onClick={undoBatch}>
                <Undo2 size={17} />
                Undo
              </button>
            )}
          </div>
        )}
        <button onClick={() => go("archive/" + path)}>
          <Archive size={20} />
          <span className="fill">View archive</span>
          <span className="count">{count}</span>
          <ChevronRight size={19} />
        </button>
      </section>
    </>
  );
}
function Preferences() {
  const { user, run, path } = useApp();
  const g = user.settings;
  function change(key, value) {
    run("me", "PATCH", { [key]: value });
  }
  return (
    <>
      <Top back={parentView(path)} />
      <h1>Settings</h1>
      <h3>Appearance</h3>
      <div className="segment">
        {[
          ["system", Monitor],
          ["light", Sun],
          ["dark", Moon],
        ].map(([name, Icon]) => (
          <button
            key={name}
            aria-pressed={g.theme === name}
            onClick={() => change("theme", name)}
          >
            <Icon />
            {inTelegram && name === "system" ? "Telegram" : name}
          </button>
        ))}
      </div>
      <button
        className="card row manage-link"
        onClick={() => go("categories/" + path)}
      >
        <span className="badge peach">
          <Layers size={22} />
        </span>
        <span className="fill">
          Categories<small>Add, arrange or hide</small>
        </span>
        <ChevronRight />
      </button>
      <AutoArchive />
      <h3>Gentle nudges</h3>
      <section className="card rows prefs">
        <div>
          <Bell size={20} />
          Per day
          <div className="choices">
            {[0, 1, 3, 5].map((n) => (
              <button
                key={n}
                aria-pressed={g.nudges === n}
                onClick={() => change("nudges", n)}
              >
                {n || "Off"}
              </button>
            ))}
          </div>
        </div>
        {["quietStart", "quietEnd"].map((k, i) => (
          <label key={k}>
            <Moon size={20} />
            {i ? "Quiet until" : "Quiet from"}
            <input
              aria-label={k}
              type="time"
              value={g[k]}
              onChange={(e) => e.target.value && change(k, e.target.value)}
            />
          </label>
        ))}
        <label>
          <Globe size={20} />
          Timezone
          <select
            aria-label="Timezone"
            value={g.timezone}
            onChange={(e) => change("timezone", e.target.value)}
          >
            {[
              ...new Set([
                g.timezone,
                "UTC",
                ...Intl.supportedValuesOf("timeZone"),
              ]),
            ].map((z) => (
              <option key={z}>{z}</option>
            ))}
          </select>
        </label>
      </section>
      <h3>Telegram</h3>
      <a className="card row" href={bot}>
        <span className="badge blue">
          <Send size={20} />
        </span>
        <span className="fill">
          @N0gginbot
          <small>
            {user.id.startsWith("dev-")
              ? "Local demo"
              : "Connected as " + user.name}
          </small>
        </span>
        <ArrowUpRight />
      </a>
      <button className="logout" onClick={() => run("session", "DELETE")}>
        <LogOut size={19} />
        Log out
      </button>
    </>
  );
}
initTelegram().then(() => {
  if (/^[\w-]{12}$/.test(launchArtifact || ""))
    history.replaceState(
      null,
      "",
      "/#item/" + launchArtifact + "/inbox/artifact",
    );
  createRoot(document.getElementById("root")).render(<App />);
});
