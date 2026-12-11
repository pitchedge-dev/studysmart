/**
 * End-to-end simulation tests for the "Send to StudySMART"
 * bookmarklet (Wave 34 Job C).
 *
 * The lib unit tests (lib/bookmarklet.test.ts) cover the pure
 * functions. This file covers the parts those tests cannot: the
 * GENERATED bookmarklet code string itself — executed for real in
 * a node:vm sandbox against fake source/popup windows — and the
 * /import receiver's handshake around it, plus the four
 * destination routes and the pill's presence on the Study Hub and
 * in Profile Settings.
 *
 * No browser, no network, no DB. Run: npx tsx lib/bookmarklet-e2e.test.ts
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import {
  acceptImportMessage,
  buildBookmarkletCode,
  buildImportHandoff,
  buildPostMessagePayload,
  consumeImportHandoff,
  IMPORT_ACK_TYPE,
  IMPORT_DESTINATIONS,
  IMPORT_MESSAGE_TYPE,
  IMPORT_READY_TYPE,
  parseCompactFallbackParams,
  parseImportDestination,
  saveImportedText,
  readImportedText,
  shouldResetLandingViewOnSessionLoss,
  writeImportHandoff,
  type CapturedImport,
} from "./bookmarklet";

const SITE_ORIGIN = "https://studysmart-tau.vercel.app";
const SOURCE_ORIGIN = "https://en.wikipedia.org";

// --- Fake clock: deterministic timers -------------------------------------

class Clock {
  now = 0;
  private timers = new Map<
    number,
    { at: number; every: number | null; fn: () => void }
  >();
  private nextId = 1;

  setTimeout(fn: () => void, ms: number): number {
    const id = this.nextId++;
    this.timers.set(id, { at: this.now + ms, every: null, fn });
    return id;
  }
  setInterval(fn: () => void, ms: number): number {
    const id = this.nextId++;
    this.timers.set(id, { at: this.now + ms, every: ms, fn });
    return id;
  }
  clear(id: number): void {
    this.timers.delete(id);
  }
  advance(ms: number): void {
    const end = this.now + ms;
    for (;;) {
      let bestId: number | null = null;
      let bestAt = Infinity;
      for (const [id, t] of this.timers) {
        if (t.at <= end && t.at < bestAt) {
          bestId = id;
          bestAt = t.at;
        }
      }
      if (bestId === null) break;
      const t = this.timers.get(bestId)!;
      this.now = t.at;
      if (t.every === null) {
        this.timers.delete(bestId);
      } else {
        t.at = this.now + t.every;
      }
      t.fn();
    }
    this.now = end;
  }
}

// --- Fake windows ----------------------------------------------------------
// Each window's postMessage delivers TO that window's listeners, with
// origin/source of the window that sent it. The two windows only ever
// message each other (popup <-> opener), which is exactly the
// bookmarklet flow.

interface FakeMessageEvent {
  origin: string;
  source: unknown;
  data: unknown;
}

function makeWindow(
  origin: string,
  clock: Clock,
  opts: { href?: string } = {},
): {
  win: Record<string, unknown> & {
    origin: string;
    opener: unknown;
    location: { href: string };
    postMessage: (data: unknown, targetOrigin: string) => void;
    addEventListener: (type: string, fn: (e: FakeMessageEvent) => void) => void;
    removeEventListener: (type: string, fn: (e: FakeMessageEvent) => void) => void;
    setInterval: (fn: () => void, ms: number) => number;
    setTimeout: (fn: () => void, ms: number) => number;
    clearInterval: (id: number) => void;
    clearTimeout: (id: number) => void;
    open: (url: string, target: string) => unknown;
    alert: (msg: string) => void;
    getSelection: () => { toString: () => string };
  };
  listeners: Map<string, Array<(e: FakeMessageEvent) => void>>;
  deliver: (event: FakeMessageEvent) => void;
  alerts: string[];
  opened: Array<{ url: string; target: string }>;
} {
  const listeners = new Map<string, Array<(e: FakeMessageEvent) => void>>();
  const alerts: string[] = [];
  const opened: Array<{ url: string; target: string }> = [];
  const win = {
    origin,
    opener: null as unknown,
    location: { href: opts.href ?? `${origin}/` },
    postMessage(_data: unknown, _targetOrigin: string) {
      // Replaced by wire() below — a window never posts to itself.
    },
    addEventListener(type: string, fn: (e: FakeMessageEvent) => void) {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    },
    removeEventListener(type: string, fn: (e: FakeMessageEvent) => void) {
      const list = listeners.get(type) ?? [];
      listeners.set(
        type,
        list.filter((f) => f !== fn),
      );
    },
    setInterval: (fn: () => void, ms: number) => clock.setInterval(fn, ms),
    setTimeout: (fn: () => void, ms: number) => clock.setTimeout(fn, ms),
    clearInterval: (id: number) => clock.clear(id),
    clearTimeout: (id: number) => clock.clear(id),
    open(_url: string, _target: string): unknown {
      return null;
    },
    alert(msg: string) {
      alerts.push(msg);
    },
    getSelection: () => ({ toString: () => "" }),
  } as ReturnType<typeof makeWindow>["win"];
  return {
    win,
    listeners,
    deliver(event: FakeMessageEvent) {
      for (const fn of [...(listeners.get("message") ?? [])]) fn(event);
    },
    alerts,
    opened,
  };
}

/** Wire two windows so each one's postMessage delivers to ITSELF,
 *  sent by the other window — exactly like the real postMessage:
 *  target.postMessage(data) fires on the target, with origin/source
 *  of the sender. */
function wirePair(
  a: ReturnType<typeof makeWindow>,
  b: ReturnType<typeof makeWindow>,
): void {
  a.win.postMessage = (data: unknown) => {
    a.deliver({ origin: b.win.origin, source: b.win, data });
  };
  b.win.postMessage = (data: unknown) => {
    b.deliver({ origin: a.win.origin, source: a.win, data });
  };
}

function fakeStorage(): {
  store: Record<string, string>;
  getItem: (k: string) => string | null;
  setItem: (k: string, v: string) => void;
  removeItem: (k: string) => void;
} {
  const store: Record<string, string> = {};
  return {
    store,
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => {
      store[k] = v;
    },
    removeItem: (k) => {
      delete store[k];
    },
  };
}

// --- The /import receiver, as it runs in app/import/page.tsx --------------
// Mirrors the page's mount effect: title/url/text params first
// (Wave 37 Job C — with or without source=bookmarklet), then the
// session restore for a direct open, else the postMessage listener
// + 1s ready resends + ack on accept, writing the payload to the
// persistent session record (saveImportedText).

class ImportReceiver {
  received: CapturedImport | null = null;
  status: "waiting" | "received" | "timed-out" = "waiting";
  private popup: ReturnType<typeof makeWindow>;
  private clock: Clock;
  private storage: ReturnType<typeof fakeStorage>;
  private readyTimer: number | null = null;
  private mountedAt: number;

  constructor(
    popup: ReturnType<typeof makeWindow>,
    clock: Clock,
    storage: ReturnType<typeof fakeStorage>,
  ) {
    this.popup = popup;
    this.clock = clock;
    this.storage = storage;
    this.mountedAt = clock.now;
  }

  mount(url: string): void {
    const params = new URL(url).searchParams;
    const compact = parseCompactFallbackParams(params);
    if (compact) {
      this.accept(compact);
      return;
    }
    if (params.get("source") !== "bookmarklet") {
      // Direct open, nothing in the URL: restore the session's
      // import, else the honest paste-box state immediately.
      const record = readImportedText(this.storage);
      if (record && record.text.trim()) {
        this.accept({
          title: record.title,
          url: record.url,
          text: record.text,
          source: "selection",
        });
        return;
      }
      this.status = "timed-out";
      return;
    }
    const onMessage = (event: FakeMessageEvent) => {
      const { accepted, payload } = acceptImportMessage(
        { origin: event.origin, source: event.source, data: event.data },
        { siteOrigin: SITE_ORIGIN, opener: this.popup.win.opener },
      );
      if (!accepted || !payload) return;
      // Ack back to the sender (the opener).
      (event.source as ReturnType<typeof makeWindow>["win"]).postMessage(
        { type: IMPORT_ACK_TYPE },
        event.origin,
      );
      this.accept(payload);
    };
    this.popup.win.addEventListener("message", onMessage);
    const sendReady = () => {
      (this.popup.win.opener as ReturnType<typeof makeWindow>["win"])?.postMessage(
        { type: IMPORT_READY_TYPE },
        "*",
      );
    };
    sendReady();
    this.readyTimer = this.clock.setInterval(() => {
      if (this.received || this.clock.now - this.mountedAt > 30000) {
        if (this.readyTimer !== null) this.clock.clear(this.readyTimer);
        return;
      }
      sendReady();
    }, 1000);
    this.clock.setTimeout(() => {
      if (!this.received) this.status = "timed-out";
    }, 10000);
  }

  private accept(payload: CapturedImport): void {
    if (this.received) return;
    this.received = payload;
    this.status = "received";
    if (this.readyTimer !== null) this.clock.clear(this.readyTimer);
    saveImportedText(this.storage, payload);
  }
}

// --- Run the generated bookmarklet code in a vm sandbox -------------------

interface BookmarkletRun {
  source: ReturnType<typeof makeWindow>;
  popup: ReturnType<typeof makeWindow> | null;
  clock: Clock;
}

function runBookmarklet(opts: {
  selection: string;
  article: string | null;
  body: string;
  title: string;
  href: string;
  blockPopups: boolean;
}): BookmarkletRun {
  const clock = new Clock();
  const source = makeWindow(SOURCE_ORIGIN, clock, { href: opts.href });
  const popup = makeWindow(SITE_ORIGIN, clock);
  wirePair(source, popup);
  // The popup the bookmarklet opens is a fresh tab at /import.
  popup.win.opener = source.win;
  let popupOpened = false;
  source.win.open = (url: string, target: string) => {
    source.opened.push({ url, target });
    if (opts.blockPopups) return null;
    popupOpened = true;
    popup.win.location.href = url;
    return popup.win;
  };
  const documentLike = {
    title: opts.title,
    querySelector: (sel: string) =>
      sel === "article" && opts.article !== null
        ? { innerText: opts.article }
        : null,
    body: { innerText: opts.body },
  };
  source.win.getSelection = () => ({ toString: () => opts.selection });
  const sandbox: Record<string, unknown> = {
    window: source.win,
    document: documentLike,
    alert: (msg: string) => source.alerts.push(msg),
    console,
  };
  sandbox.window = source.win;
  vm.createContext(sandbox);
  const code = buildBookmarkletCode(SITE_ORIGIN).slice("javascript:".length);
  vm.runInContext(code, sandbox);
  return { source, popup: popupOpened ? popup : null, clock };
}

// --- 1. Short selection: compact URL, receiver pre-fills the card ---------

{
  const { source, popup, clock } = runBookmarklet({
    selection: "  highlighted bit  ",
    article: "whole article",
    body: "whole body",
    title: "Photosynthesis",
    href: "https://en.wikipedia.org/wiki/Photosynthesis",
    blockPopups: false,
  });
  assert.equal(source.opened.length, 1);
  const openedUrl = source.opened[0].url;
  assert.ok(openedUrl.startsWith(`${SITE_ORIGIN}/import?source=bookmarklet`));
  assert.ok(!openedUrl.includes("text=") || openedUrl.length < 2000);
  assert.ok(openedUrl.includes("text=highlighted%20bit"));
  assert.ok(openedUrl.includes("title=Photosynthesis"));
  assert.ok(popup !== null);

  const storage = fakeStorage();
  const receiver = new ImportReceiver(popup!, clock, storage);
  receiver.mount(openedUrl);
  assert.equal(receiver.status, "received");
  assert.equal(receiver.received?.text, "highlighted bit");
  assert.equal(receiver.received?.title, "Photosynthesis");
  assert.equal(
    receiver.received?.url,
    "https://en.wikipedia.org/wiki/Photosynthesis",
  );
  // The card's pre-fill is the persistent session record — the four
  // destinations all read it, so none of them needs a re-paste.
  const record = readImportedText(storage);
  assert.ok(record && record.text === "highlighted bit");

  // All four conversion actions are wired: each destination builds a
  // consume-once handoff the home page accepts, with the text intact.
  for (const destination of IMPORT_DESTINATIONS) {
    assert.equal(parseImportDestination(destination), destination);
    const handoff = buildImportHandoff(receiver.received!, destination);
    writeImportHandoff(storage, handoff);
    const got = consumeImportHandoff(storage);
    assert.ok(got);
    assert.equal(got.destination, destination);
    assert.equal(got.text, "highlighted bit");
    assert.equal(got.title, "Photosynthesis");
    assert.equal(consumeImportHandoff(storage), null); // consumed once
  }
  // The payload itself carries the full postMessage shape too.
  assert.deepEqual(
    buildPostMessagePayload(receiver.received!),
    {
      type: IMPORT_MESSAGE_TYPE,
      title: "Photosynthesis",
      url: "https://en.wikipedia.org/wiki/Photosynthesis",
      text: "highlighted bit",
    },
  );
}

// --- 1b. Direct title/url/text link, NO source marker (Wave 37 Job C) ----
// The Dec 11 re-test shape: /import?title=…&url=…&text=… showed
// "Nothing arrived… 0 characters" because both the page and the
// parser required source=bookmarklet. It must prefill the card and
// persist to the session record (so it survives sign-in / routing),
// and a fresh link must win over a stale stored import.

{
  const clock = new Clock();
  const popup = makeWindow(SITE_ORIGIN, clock);
  const storage = fakeStorage();
  saveImportedText(storage, {
    title: "Old import",
    url: "https://example.org/old",
    text: "stale stored text",
    source: "selection",
  });
  const receiver = new ImportReceiver(popup, clock, storage);
  receiver.mount(
    `${SITE_ORIGIN}/import?title=Photosynthesis%20Basics&url=https%3A%2F%2Fexample.org%2Fphoto&text=Plants%20convert%20sunlight%20into%20energy.`,
  );
  assert.equal(receiver.status, "received");
  assert.equal(receiver.received?.title, "Photosynthesis Basics");
  assert.equal(receiver.received?.url, "https://example.org/photo");
  assert.equal(
    receiver.received?.text,
    "Plants convert sunlight into energy.",
  );
  // Persisted for sign-in / destination routing, replacing the stale one.
  assert.equal(
    readImportedText(storage)?.text,
    "Plants convert sunlight into energy.",
  );
}

{
  // Empty params, no marker, nothing stored: honest paste-box state,
  // immediately — no waiting on a postMessage that will never come.
  const clock = new Clock();
  const popup = makeWindow(SITE_ORIGIN, clock);
  const receiver = new ImportReceiver(popup, clock, fakeStorage());
  receiver.mount(`${SITE_ORIGIN}/import`);
  assert.equal(receiver.status, "timed-out");
  assert.equal(receiver.received, null);
  // Empty params with a stored import: the session restore still works.
  const storage = fakeStorage();
  saveImportedText(storage, {
    title: "Kept",
    url: "",
    text: "kept across routes",
    source: "selection",
  });
  const restored = new ImportReceiver(
    makeWindow(SITE_ORIGIN, clock),
    clock,
    storage,
  );
  restored.mount(`${SITE_ORIGIN}/import`);
  assert.equal(restored.status, "received");
  assert.equal(restored.received?.text, "kept across routes");
}

{
  // Static guard: the page parses the params BEFORE the
  // direct-open branch, so the marker can never gate prefill again.
  const importPage = readFileSync(
    new URL("../app/import/page.tsx", import.meta.url),
    "utf8",
  );
  const parseAt = importPage.indexOf("parseCompactFallbackParams(searchParams)");
  const directAt = importPage.indexOf("if (!fromBookmarklet) {");
  assert.ok(parseAt > -1 && directAt > -1 && parseAt < directAt);
}

// --- 2. Long capture: postMessage handshake, ready -> payload -> ack ------

{
  const longText = `long article text `.repeat(500); // ~9,000 chars: never a ?text=
  const { source, popup, clock } = runBookmarklet({
    selection: "",
    article: longText,
    body: "whole body",
    title: "Long article",
    href: "https://example.org/long",
    blockPopups: false,
  });
  assert.equal(source.opened.length, 1);
  assert.ok(!source.opened[0].url.includes("text="));
  assert.ok(popup !== null);

  // Count payloads the popup receives: the bookmarklet re-sends every
  // 500ms until the ack, then must stop.
  let payloadPosts = 0;
  const countListener = (e: FakeMessageEvent) => {
    const data = e.data as Record<string, unknown>;
    if (data && data.type === IMPORT_MESSAGE_TYPE) payloadPosts++;
  };
  popup!.listeners.set("message", [
    ...(popup!.listeners.get("message") ?? []),
    countListener,
  ]);

  const storage = fakeStorage();
  const receiver = new ImportReceiver(popup!, clock, storage);
  receiver.mount(source.opened[0].url);
  assert.equal(receiver.status, "received");
  assert.equal(receiver.received?.text, longText.trim());
  assert.equal(payloadPosts, 1); // ready-triggered send, then the ack stopped it
  assert.equal(readImportedText(storage)?.text, longText.trim());
  // Advancing the clock 30s sends nothing more — the listener is gone.
  clock.advance(30000);
  assert.equal(payloadPosts, 1);
  assert.equal((source.listeners.get("message") ?? []).length, 0);
}

// --- 3. Slow first load: receiver mounts 12s late, payload still lands ---

{
  const longText = `slow load text `.repeat(300);
  const { source, popup, clock } = runBookmarklet({
    selection: "",
    article: longText,
    body: "body",
    title: "Slow",
    href: "https://example.org/slow",
    blockPopups: false,
  });
  assert.ok(popup !== null);
  // /import takes 12s to mount (cold first visit): the opener is
  // still re-sending every 500ms inside its 30s window.
  clock.advance(12000);
  const storage = fakeStorage();
  const receiver = new ImportReceiver(popup!, clock, storage);
  receiver.mount(source.opened[0].url);
  assert.equal(receiver.status, "received");
  assert.equal(receiver.received?.text, longText.trim());
}

// --- 4. Capture fallbacks: article, then body; no text -> bare /import ----

{
  const article = runBookmarklet({
    selection: "   ",
    article: "  article text  ",
    body: "body text",
    title: "A",
    href: "https://example.org/a",
    blockPopups: false,
  });
  assert.ok(article.source.opened[0].url.includes("text=article%20text"));

  const body = runBookmarklet({
    selection: "",
    article: null,
    body: "  body text  ",
    title: "B",
    href: "https://example.org/b",
    blockPopups: false,
  });
  assert.ok(body.source.opened[0].url.includes("text=body%20text"));

  const none = runBookmarklet({
    selection: "",
    article: null,
    body: "   ",
    title: "C",
    href: "https://example.org/c",
    blockPopups: false,
  });
  assert.equal(
    none.source.opened[0].url,
    `${SITE_ORIGIN}/import?source=bookmarklet`,
  );
  assert.equal(none.source.alerts.length, 0);
}

// --- 5. Blocked pop-ups: every branch says so, none fails silently --------

{
  const blocked = "StudySMART could not open a new tab";
  // Short selection (compact branch).
  const short = runBookmarklet({
    selection: "short",
    article: null,
    body: "body",
    title: "T",
    href: "https://example.org/x",
    blockPopups: true,
  });
  assert.equal(short.source.opened.length, 1);
  assert.equal(short.source.alerts.length, 1);
  assert.ok(short.source.alerts[0].includes(blocked));
  // No text at all (bare /import branch).
  const empty = runBookmarklet({
    selection: "",
    article: null,
    body: "",
    title: "T",
    href: "https://example.org/x",
    blockPopups: true,
  });
  assert.equal(empty.source.alerts.length, 1);
  assert.ok(empty.source.alerts[0].includes(blocked));
  // Long text (postMessage branch — already alerted before this wave).
  const long = runBookmarklet({
    selection: "",
    article: "x".repeat(5000),
    body: "body",
    title: "T",
    href: "https://example.org/x",
    blockPopups: true,
  });
  assert.equal(long.source.alerts.length, 1);
  assert.ok(long.source.alerts[0].includes(blocked));
}

// --- 6. Receiver rejects foreign senders and wrong types ------------------

{
  const opener = {};
  const payload = buildPostMessagePayload({
    title: "T",
    url: "https://example.org/x",
    text: "real text",
    source: "selection",
  });
  // A foreign tab/frame that did not open this page: rejected.
  assert.equal(
    acceptImportMessage(
      { origin: "https://evil.example", source: {}, data: payload },
      { siteOrigin: SITE_ORIGIN, opener },
    ).accepted,
    false,
  );
  // Wrong type from the opener: rejected.
  assert.equal(
    acceptImportMessage(
      { origin: SOURCE_ORIGIN, source: opener, data: { type: "nope" } },
      { siteOrigin: SITE_ORIGIN, opener },
    ).accepted,
    false,
  );
  // The real opener with the real payload: accepted.
  assert.equal(
    acceptImportMessage(
      { origin: SOURCE_ORIGIN, source: opener, data: payload },
      { siteOrigin: SITE_ORIGIN, opener },
    ).accepted,
    true,
  );
}

// --- 7. The session-loss race: a duplicate no-session clear must not -----
// wipe a just-consumed handoff's prefill (Wave 34 Job C root cause).
// The home page mounts with two concurrent refreshAuth runs (mount
// effect + INITIAL_SESSION echo); the handoff effect runs after the
// first settle, and the second clear landing after it used to null
// videoImport / importedHomeworkText unconditionally — the section
// survived (gated since Wave 31 Job E) but Video Studio / Homework
// Help opened EMPTY. The reset now runs only on a genuine sign-out.

{
  // State object (not closure-assigned lets) so TS does not narrow
  // the fields to never across the helper calls below.
  const state: {
    videoImport: { topic: string; notes: string } | null;
    homeworkText: string | null;
    homeworkMeta: { title: string; url: string } | null;
  } = { videoImport: null, homeworkText: null, homeworkMeta: null };
  const applyHandoff = () => {
    state.videoImport = { topic: "The Moon", notes: "Moon phases text" };
    state.homeworkText = "Moon phases text";
    state.homeworkMeta = { title: "The Moon", url: "https://example.org/moon" };
  };
  const clearOnSessionLoss = (hadSignedInUser: boolean | undefined) => {
    if (shouldResetLandingViewOnSessionLoss(hadSignedInUser)) {
      state.videoImport = null;
      state.homeworkText = null;
      state.homeworkMeta = null;
    }
  };
  // Fresh signed-out load, duplicate refreshAuth after the handoff:
  applyHandoff();
  clearOnSessionLoss(false);
  assert.ok(
    state.videoImport && state.videoImport.notes === "Moon phases text",
  );
  assert.equal(state.homeworkText, "Moon phases text");
  assert.ok(state.homeworkMeta && state.homeworkMeta.title === "The Moon");
  clearOnSessionLoss(undefined);
  assert.ok(state.videoImport !== null);
  assert.equal(state.homeworkText, "Moon phases text");
  // A genuine sign-out still clears, so nothing leaks to the next account.
  clearOnSessionLoss(true);
  assert.equal(state.videoImport, null);
  assert.equal(state.homeworkText, null);
  assert.equal(state.homeworkMeta, null);

  // And the component itself gates those exact lines (static guard
  // against re-introducing the ungated reset).
  const homePage = readFileSync(
    new URL("../app/page.tsx", import.meta.url),
    "utf8",
  );
  assert.ok(
    homePage.includes(
      "if (shouldResetLandingViewOnSessionLoss(opts?.hadSignedInUser)) {\n" +
        "      setVideoImport(null);\n" +
        "      setImportedHomeworkText(null);\n" +
        "      setImportedHomeworkMeta(null);\n" +
        "    }",
    ),
    "app/page.tsx must gate the import-prefill resets on a genuine sign-out",
  );
}

// --- 8. Pill, setup guide, and copy-code fallback are present -------------
// Static render-tree checks (no browser here): the draggable pill
// must be mounted on the Study Hub (app/page.tsx) and in Profile
// Settings (components/AuthModal.tsx), and the panel itself must
// carry the 10-second guide and the copy fallback.

{
  const homePage = readFileSync(
    new URL("../app/page.tsx", import.meta.url),
    "utf8",
  );
  const authModal = readFileSync(
    new URL("../components/AuthModal.tsx", import.meta.url),
    "utf8",
  );
  const panel = readFileSync(
    new URL("../components/BookmarkletPanel.tsx", import.meta.url),
    "utf8",
  );
  assert.ok(homePage.includes('import BookmarkletPanel from "@/components/BookmarkletPanel"'));
  assert.ok(homePage.includes('<div id="bookmarklet">'));
  assert.ok(homePage.includes("<BookmarkletPanel />"));
  assert.ok(authModal.includes('import BookmarkletPanel from "@/components/BookmarkletPanel"'));
  assert.ok(authModal.includes('<div id="account-bookmarklet">'));
  assert.ok(authModal.includes("<BookmarkletPanel />"));
  // Draggable pill: an anchor whose href IS the bookmarklet code.
  assert.ok(panel.includes("href={code}"));
  assert.ok(panel.includes("cursor-grab"));
  assert.ok(panel.includes("Drag me to your bookmarks bar"));
  // 10-second setup guide.
  assert.ok(panel.includes("Show me how to drag it"));
  assert.ok(panel.includes("setTimeout(() => setShowGuide(false), 10000)"));
  assert.ok(panel.includes("animate-bookmarklet-progress"));
  // Copy-code fallback for restricted Chromebooks.
  assert.ok(panel.includes("Copy bookmarklet code"));
  assert.ok(panel.includes("navigator.clipboard.writeText(code)"));
  assert.ok(panel.includes("make a new bookmark, paste the code as the URL"));
  // The /import receiver shows the pre-filled "Imported from Web"
  // card with all four one-click conversions.
  const importPage = readFileSync(
    new URL("../app/import/page.tsx", import.meta.url),
    "utf8",
  );
  assert.ok(importPage.includes("Imported from Web"));
  assert.ok(importPage.includes('id="guide"') || importPage.includes('label: "Full Study Guide"'));
  assert.ok(importPage.includes('label: "Flashcard Deck"'));
  assert.ok(importPage.includes('label: "Narrated Explainer Video"'));
  assert.ok(importPage.includes('label: "Hint-Only Homework Helper"'));
}

console.log("bookmarklet-e2e: all tests passed");
