/**
 * Tests for the bookmarklet capture + transfer (Wave 15 Job 4).
 * Pure node:assert, no browser, no network, no DB.
 * Run: npx tsx lib/bookmarklet.test.ts
 */
import assert from "node:assert";
import {
  acceptImportMessage,
  buildBookmarkletCode,
  buildCompactImportUrl,
  buildImportHandoff,
  buildPostMessagePayload,
  capImportText,
  captureFromDocument,
  consumeImportHandoff,
  COMPACT_FALLBACK_MAX_CHARS,
  IMPORT_HANDOFF_KEY,
  IMPORT_MESSAGE_TYPE,
  IMPORT_RECEIVE_TIMEOUT_MS,
  importReceiveStatus,
  isImportPayload,
  MAX_IMPORT_TEXT_CHARS,
  parseCompactFallbackParams,
  parseImportDestination,
  shouldUseCompactFallback,
  writeImportHandoff,
  buildImportedTextRecord,
  clearImportedText,
  IMPORT_TEXT_KEY,
  importTextKey,
  readImportedText,
  saveImportedText,
  shouldResetLandingViewOnSessionLoss,
  snippetImportText,
  IMPORT_CONTEXT_SNIPPET_CHARS,
  updateImportedTextGuide,
  writeImportedText,
  type BookmarkletDocumentLike,
  type CapturedImport,
} from "./bookmarklet";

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

// --- Capture: selection wins over article/body ---------------------------

{
  const doc: BookmarkletDocumentLike = {
    title: "Photosynthesis",
    location: { href: "https://example.org/photo" },
    getSelection: () => ({ toString: () => "  highlighted bit  " }),
    querySelector: () => ({ innerText: "whole article" }),
    body: { innerText: "whole body" },
  };
  const got = captureFromDocument(doc);
  assert.equal(got.text, "highlighted bit");
  assert.equal(got.source, "selection");
  assert.equal(got.title, "Photosynthesis");
  assert.equal(got.url, "https://example.org/photo");
}

// --- Capture: nothing selected -> article, then body ----------------------

{
  const doc: BookmarkletDocumentLike = {
    title: "Article page",
    location: { href: "https://example.org/a" },
    getSelection: () => ({ toString: () => "   " }),
    querySelector: () => ({ innerText: "  article text  " }),
    body: { innerText: "body text" },
  };
  const got = captureFromDocument(doc);
  assert.equal(got.text, "article text");
  assert.equal(got.source, "article");
}

{
  const doc: BookmarkletDocumentLike = {
    title: "No article",
    location: { href: "https://example.org/b" },
    getSelection: () => ({ toString: () => "" }),
    querySelector: () => null,
    body: { innerText: "  body text  " },
  };
  const got = captureFromDocument(doc);
  assert.equal(got.text, "body text");
  assert.equal(got.source, "body");
}

// --- Capture: title + URL are always captured ----------------------------

{
  const got = captureFromDocument({});
  assert.equal(got.title, "");
  assert.equal(got.url, "");
  assert.equal(got.text, "");
  assert.equal(got.source, "body");
}

{
  const doc: BookmarkletDocumentLike = {
    title: "T",
    location: { href: "https://example.org/x" },
    getSelection: () => null,
  };
  const got = captureFromDocument(doc);
  assert.equal(got.title, "T");
  assert.equal(got.url, "https://example.org/x");
}

// --- Transfer: compact fallback only under 1,500 chars --------------------

assert.equal(COMPACT_FALLBACK_MAX_CHARS, 1500);
assert.equal(shouldUseCompactFallback(""), true);
assert.equal(shouldUseCompactFallback("x".repeat(1500)), true);
assert.equal(shouldUseCompactFallback("x".repeat(1501)), false);
assert.equal(shouldUseCompactFallback("x".repeat(100000)), false);

{
  const payload: CapturedImport = {
    title: "T",
    url: "https://example.org/x",
    text: "short selection",
    source: "selection",
  };
  const url = buildCompactImportUrl("https://studysmart.example/", payload);
  assert.ok(url.startsWith("https://studysmart.example/import?source=bookmarklet"));
  const roundTrip = parseCompactFallbackParams(new URL(url).search);
  assert.deepEqual(roundTrip, payload);
}

// --- Transfer: a long payload never goes in a ?text= param ----------------

{
  const code = buildBookmarkletCode("https://studysmart.example");
  assert.ok(code.startsWith("javascript:"));
  // Capture order: selection, then article, then body.
  assert.ok(code.includes("getSelection"));
  assert.ok(code.includes("querySelector('article')"));
  assert.ok(code.includes("body.innerText"));
  // Long text goes via postMessage, guarded by the 1,500-char threshold.
  assert.ok(code.includes("postMessage"));
  assert.ok(code.includes(`t.length<=${COMPACT_FALLBACK_MAX_CHARS}`));
  // The only ?text= in the code sits inside the short-text branch.
  const textParamIndex = code.indexOf("text='+encodeURIComponent(t)");
  assert.ok(textParamIndex > -1);
  assert.ok(textParamIndex > code.indexOf(`t.length<=${COMPACT_FALLBACK_MAX_CHARS}`));
  // The postMessage payload carries title, URL, and text.
  assert.ok(code.includes(`type:'${IMPORT_MESSAGE_TYPE}'`));
  // The bookmarklet opens /import?source=bookmarklet, never /?send=.
  assert.ok(code.includes("/import?source=bookmarklet"));
  assert.ok(!code.includes("?send="));
}

// --- Receiver: both transfer paths parse ---------------------------------

{
  // Compact fallback path.
  const params = new URLSearchParams({
    source: "bookmarklet",
    title: "T",
    url: "https://example.org/x",
    text: "short text",
  });
  const got = parseCompactFallbackParams(params);
  assert.ok(got);
  assert.equal(got.text, "short text");
  assert.equal(got.title, "T");
  assert.equal(got.url, "https://example.org/x");
  // Wave 37 Job C — no source marker is still an import. The Dec 11
  // re-test opened exactly this shape and got "Nothing arrived… 0
  // characters"; the marker only gates the postMessage wait.
  const noSource = parseCompactFallbackParams(
    "?title=Photosynthesis%20Basics&url=https%3A%2F%2Fexample.org%2Fphoto&text=Plants%20convert%20sunlight%20into%20energy.",
  );
  assert.ok(noSource);
  assert.equal(noSource.title, "Photosynthesis Basics");
  assert.equal(noSource.url, "https://example.org/photo");
  assert.equal(noSource.text, "Plants convert sunlight into energy.");
  // Text alone (no title/url, no marker) prefills too.
  const textOnly = parseCompactFallbackParams(new URLSearchParams({ text: "x" }));
  assert.ok(textOnly);
  assert.equal(textOnly.text, "x");
  assert.equal(textOnly.title, "");
  assert.equal(textOnly.url, "");
  // Any other source value does not block the params either.
  assert.ok(
    parseCompactFallbackParams(
      new URLSearchParams({ source: "web", text: "shared link text" }),
    ),
  );
  // Empty params / empty text are not a payload — honest paste box.
  assert.equal(parseCompactFallbackParams(new URLSearchParams()), null);
  assert.equal(parseCompactFallbackParams(""), null);
  assert.equal(
    parseCompactFallbackParams(
      new URLSearchParams({ title: "T", url: "https://example.org/x" }),
    ),
    null,
  );
  assert.equal(
    parseCompactFallbackParams(
      new URLSearchParams({ source: "bookmarklet", text: "  " }),
    ),
    null,
  );
  assert.equal(
    parseCompactFallbackParams(new URLSearchParams({ text: "  " })),
    null,
  );
  // A crafted non-http(s) url is dropped, never rendered as a link;
  // title and text still prefill.
  const crafted = parseCompactFallbackParams(
    new URLSearchParams({
      title: "T",
      url: "javascript:alert(1)",
      text: "real text",
    }),
  );
  assert.ok(crafted);
  assert.equal(crafted.url, "");
  assert.equal(crafted.text, "real text");
  // Length is not gated at parse time (the receiver caps at
  // MAX_IMPORT_TEXT_CHARS) — a long direct link still prefills.
  const long = parseCompactFallbackParams(
    new URLSearchParams({ text: "y".repeat(COMPACT_FALLBACK_MAX_CHARS + 500) }),
  );
  assert.ok(long);
  assert.equal(long.text.length, COMPACT_FALLBACK_MAX_CHARS + 500);
}

{
  // postMessage path.
  const payload = buildPostMessagePayload({
    title: "T",
    url: "https://example.org/x",
    text: "long text ".repeat(500),
    source: "article",
  });
  assert.equal(payload.type, IMPORT_MESSAGE_TYPE);
  assert.equal(payload.text.length, "long text ".repeat(500).length);
  assert.ok(isImportPayload(payload));
  assert.equal(isImportPayload({ type: "other", title: "", url: "", text: "x" }), false);
  assert.equal(isImportPayload({ type: IMPORT_MESSAGE_TYPE, title: "", url: "", text: "  " }), false);
  assert.equal(isImportPayload(null), false);

  const opener = {};
  const accepted = acceptImportMessage(
    { origin: "https://example.org", source: opener, data: payload },
    { siteOrigin: "https://studysmart.example", opener },
  );
  assert.equal(accepted.accepted, true);
  assert.equal(accepted.payload?.text, payload.text);
  // Same-origin sender (bookmarklet used on StudySMART itself).
  assert.equal(
    acceptImportMessage(
      { origin: "https://studysmart.example", source: {}, data: payload },
      { siteOrigin: "https://studysmart.example", opener: null },
    ).accepted,
    true,
  );
  // Wrong type is rejected even from the opener.
  assert.equal(
    acceptImportMessage(
      { origin: "https://example.org", source: opener, data: { type: "nope" } },
      { siteOrigin: "https://studysmart.example", opener },
    ).accepted,
    false,
  );
  // A foreign tab/frame that did not open this page is rejected.
  assert.equal(
    acceptImportMessage(
      { origin: "https://evil.example", source: {}, data: payload },
      { siteOrigin: "https://studysmart.example", opener },
    ).accepted,
    false,
  );
}

// --- Receiver: timeout shows the paste fallback ---------------------------

assert.equal(IMPORT_RECEIVE_TIMEOUT_MS, 10000);
assert.equal(importReceiveStatus(0, false), "waiting");
assert.equal(importReceiveStatus(9999, false), "waiting");
assert.equal(importReceiveStatus(10000, false), "timed-out");
assert.equal(importReceiveStatus(60000, false), "timed-out");
assert.equal(importReceiveStatus(60000, true), "received");
assert.equal(importReceiveStatus(0, true), "received");

// --- Oversized text is capped, never crashed on ---------------------------

{
  const capped = capImportText("x".repeat(MAX_IMPORT_TEXT_CHARS + 5000));
  assert.equal(capped.text.length, MAX_IMPORT_TEXT_CHARS);
  assert.equal(capped.truncated, true);
  const small = capImportText("short");
  assert.equal(small.text, "short");
  assert.equal(small.truncated, false);
}

// --- Destinations ----------------------------------------------------------

assert.equal(parseImportDestination("guide"), "guide");
assert.equal(parseImportDestination("flashcards"), "flashcards");
assert.equal(parseImportDestination("video"), "video");
assert.equal(parseImportDestination("homework"), "homework");
assert.equal(parseImportDestination("GUIDE"), "guide");
assert.equal(parseImportDestination("arena"), null);
assert.equal(parseImportDestination(null), null);
assert.equal(parseImportDestination(undefined), null);

// --- Handoff: consumed once, invalid payloads rejected --------------------

{
  const storage = fakeStorage();
  assert.equal(consumeImportHandoff(storage), null);
  const handoff = buildImportHandoff(
    { title: "T", url: "https://example.org/x", text: "some text", source: "article" },
    "video",
  );
  writeImportHandoff(storage, handoff);
  assert.ok(IMPORT_HANDOFF_KEY in storage.store);
  const got = consumeImportHandoff(storage);
  assert.deepEqual(got, handoff);
  // Consumed once — a reload does not re-generate.
  assert.equal(consumeImportHandoff(storage), null);
  assert.ok(!(IMPORT_HANDOFF_KEY in storage.store));
}

{
  const storage = fakeStorage();
  storage.setItem(IMPORT_HANDOFF_KEY, "{not json");
  assert.equal(consumeImportHandoff(storage), null);
  storage.setItem(
    IMPORT_HANDOFF_KEY,
    JSON.stringify({ title: "T", url: "", text: "  ", destination: "guide" }),
  );
  assert.equal(consumeImportHandoff(storage), null);
  storage.setItem(
    IMPORT_HANDOFF_KEY,
    JSON.stringify({ title: "T", url: "", text: "x", destination: "arena" }),
  );
  assert.equal(consumeImportHandoff(storage), null);
}

// --- Persistent imported text: Wave 19 Job D --------------------------
// The consume-once handoff fed one destination; the persistent
// record is what lets all four destinations share one import —
// and lets a second import of the same text reuse the guide the
// first one already created.
{
  // The key ignores case, punctuation, and whitespace — the same
  // article pasted twice hashes the same.
  assert.equal(importTextKey("The French Revolution!"), importTextKey("  the   french  revolution "));
  assert.notEqual(importTextKey("The French Revolution"), importTextKey("The Russian Revolution"));
  assert.equal(importTextKey(""), importTextKey(""));

  const storage = fakeStorage();
  assert.equal(readImportedText(storage), null);
  const record = buildImportedTextRecord(
    { title: "T", url: "https://example.test", text: "Some article text.", source: "article" },
  );
  assert.equal(record.key, importTextKey("Some article text."));
  assert.equal(record.savedGuideId, null);
  writeImportedText(storage, record);
  // The record survives reads (unlike the consume-once handoff) —
  // that is the point: every destination reads the same text.
  const first = readImportedText(storage);
  assert.ok(first && first.text === "Some article text.");
  assert.ok(readImportedText(storage) !== null);
  assert.ok(IMPORT_TEXT_KEY in storage.store);
  // Recording the created guide lets the next import reuse it.
  updateImportedTextGuide(storage, "guide-row-1");
  assert.equal(readImportedText(storage)?.savedGuideId, "guide-row-1");
  // A corrupt record, an empty text, or a key that does not match
  // its text reads as no import — never as a different text.
  storage.setItem(IMPORT_TEXT_KEY, "{not json");
  assert.equal(readImportedText(storage), null);
  storage.setItem(IMPORT_TEXT_KEY, JSON.stringify({ ...record, text: "  " }));
  assert.equal(readImportedText(storage), null);
  storage.setItem(IMPORT_TEXT_KEY, JSON.stringify({ ...record, key: "deadbeef" }));
  assert.equal(readImportedText(storage), null);
  // Clearing removes it.
  writeImportedText(storage, record);
  clearImportedText(storage);
  assert.equal(readImportedText(storage), null);
  assert.ok(!(IMPORT_TEXT_KEY in storage.store));
  // Updating with no record stored is a no-op, not a throw.
  updateImportedTextGuide(storage, "guide-row-1");
  assert.equal(readImportedText(storage), null);
}

// --- saveImportedText: Wave 20 Job C ----------------------------------
// The /import page's write path — the piece Wave 19 never wired in:
// pasted/typed text must be written to the persistent record the
// moment it lands, so a return to /import restores it instead of
// showing an empty box.
{
  const storage = fakeStorage();
  const payload: CapturedImport = {
    title: "T",
    url: "https://example.test",
    text: "  Some article text.  ",
    source: "selection",
  };
  // Write + read lifecycle: the record survives reads, so all four
  // destinations share the one import.
  const saved = saveImportedText(storage, payload);
  assert.ok(saved && saved.text === "Some article text.");
  assert.equal(saved.key, importTextKey("Some article text."));
  assert.equal(saved.savedGuideId, null);
  assert.equal(readImportedText(storage)?.text, "Some article text.");
  assert.ok(readImportedText(storage) !== null);
  // Same-text edit keeps the dedupe memory: record the created
  // guide, then re-save the same text (case/whitespace changed) —
  // the guide id carries forward.
  updateImportedTextGuide(storage, "guide-row-1");
  saveImportedText(storage, { ...payload, text: "some ARTICLE text." });
  assert.equal(readImportedText(storage)?.savedGuideId, "guide-row-1");
  // Different text drops the guide id — an edited import is a fresh
  // import, never a stale guide reuse.
  saveImportedText(storage, { ...payload, text: "A whole other article." });
  assert.equal(readImportedText(storage)?.savedGuideId, null);
  assert.equal(readImportedText(storage)?.text, "A whole other article.");
  // Empty text clears the record — the student deleted the import.
  assert.equal(saveImportedText(storage, { ...payload, text: "   " }), null);
  assert.equal(readImportedText(storage), null);
  assert.ok(!(IMPORT_TEXT_KEY in storage.store));
}

// --- Handoff: the homework destination rides the same path -------
// Wave 31 Job E — the Dec 10 re-test's homework route dropped the
// text while guide / flashcards / video carried it, so pin the
// homework handoff end to end: the /import page writes it the
// same way for every destination, and the home page consumes it
// once with the destination and text intact. (The live failure
// was downstream — the home page's session-loss clear wiping the
// handoff's navigation after it ran — not this write/consume
// path; see shouldResetLandingViewOnSessionLoss below.)
{
  const storage = fakeStorage();
  const handoff = buildImportHandoff(
    {
      title: "The Moon's phases",
      url: "https://example.org/moon",
      text: "The Moon's phases are caused by sunlight hitting the Moon at different angles.",
      source: "article",
    },
    "homework",
  );
  writeImportHandoff(storage, handoff);
  const got = consumeImportHandoff(storage);
  assert.ok(got);
  assert.equal(got.destination, "homework");
  assert.equal(got.title, "The Moon's phases");
  assert.equal(got.url, "https://example.org/moon");
  assert.equal(
    got.text,
    "The Moon's phases are caused by sunlight hitting the Moon at different angles.",
  );
  // Consumed once — a reload does not re-navigate.
  assert.equal(consumeImportHandoff(storage), null);
}

// --- Landing-view reset: genuine sign-out only -----------------------
// Wave 31 Job E — the home page's clearSignedInClientState runs
// on every no-session auth settle (mount refreshAuth + the
// INITIAL_SESSION echo + a possible init-time SIGNED_OUT echo),
// not just on a genuine sign-out. Resetting the section + the
// generator draft there wipes a just-consumed /?imported=
// handoff's navigation and prefill with no recovery, so the
// reset runs only when this tab actually saw a session user.
{
  assert.equal(shouldResetLandingViewOnSessionLoss(true), true);
  assert.equal(shouldResetLandingViewOnSessionLoss(false), false);
  assert.equal(shouldResetLandingViewOnSessionLoss(undefined), false);
}

// --- Imported-context snippet: Wave 31 Job E ------------------------
// The Homework Help banner shows a collapsed preview of the
// imported text (expandable to the full text).
{
  assert.equal(IMPORT_CONTEXT_SNIPPET_CHARS, 300);
  // Short text comes back whole, no toggle.
  assert.deepEqual(snippetImportText("short text"), {
    snippet: "short text",
    truncated: false,
  });
  assert.deepEqual(snippetImportText(""), { snippet: "", truncated: false });
  assert.deepEqual(snippetImportText("   "), {
    snippet: "",
    truncated: false,
  });
  // Exactly at the limit is not truncated.
  const atLimit = "x".repeat(IMPORT_CONTEXT_SNIPPET_CHARS);
  assert.deepEqual(snippetImportText(atLimit), {
    snippet: atLimit,
    truncated: false,
  });
  // Long text cuts at a word boundary with an ellipsis.
  const long = `${"word ".repeat(80)}tail`;
  const cut = snippetImportText(long);
  assert.equal(cut.truncated, true);
  assert.ok(cut.snippet.endsWith("…"));
  assert.ok(cut.snippet.length <= IMPORT_CONTEXT_SNIPPET_CHARS + 1);
  assert.ok(!cut.snippet.endsWith(" …"));
  // No word boundary nearby: a hard cut, still with an ellipsis.
  const solid = "x".repeat(500);
  const solidCut = snippetImportText(solid);
  assert.equal(solidCut.truncated, true);
  assert.equal(solidCut.snippet, `${"x".repeat(IMPORT_CONTEXT_SNIPPET_CHARS)}…`);
  // A custom limit is honoured.
  const custom = snippetImportText("one two three four five", 9);
  assert.equal(custom.truncated, true);
  assert.equal(custom.snippet, "one two…");
}

console.log("bookmarklet: all tests passed");
