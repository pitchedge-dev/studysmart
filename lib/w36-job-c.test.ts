/**
 * Tests for Wave 36 Job C — poll cross-account aggregation surface
 * + small leftovers.
 *
 * Dec 11 re-test: the poll's live totals incremented for the owner,
 * but a second account could not open the same (private) guide and
 * the poll existed only in the owner's inline generated-guide view,
 * so aggregated totals across accounts were unverifiable. The poll
 * now also renders on the shared guide page (/guide/[id] via
 * GuideView) with the IDENTICAL period key + topics, reachable by a
 * second signed-in account once the owner publishes the guide;
 * private guides stay owner-only. Minors pinned here too:
 *  - after joining a class, My Tasks must list it (no-store refetch,
 *    stale-load guard, just-joined merge — lib/joinedClasses.ts);
 *  - signed-out egg copy is a generic egg, never "Evolved!";
 *  - the bookmarklet returns to the origin it was copied from
 *    (preview stays preview), fallback only with no window.
 *
 * Run: npx tsx lib/w36-job-c.test.ts
 * (Plain node:assert.)
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import {
  guidePollPeriod,
  guidePollTopics,
  pollPeriodKey,
  pollStorageKey,
  pollVoteRequestBody,
} from "./classPoll";
import {
  joinedClassFromJoin,
  mergeJoinedClasses,
  type JoinedClass,
} from "./joinedClasses";
import { mascotDisplay } from "./mascot";
import {
  BOOKMARKLET_FALLBACK_ORIGIN,
  buildBookmarkletCode,
  resolveBookmarkletOrigin,
} from "./bookmarklet";

const read = (rel: string) =>
  readFileSync(new URL(rel, import.meta.url), "utf8");

// --- Poll: one identical period key on both surfaces ----------------------

// Title-based key, exactly the key the inline poll always used, so
// votes already cast keep counting (no orphaned rows).
assert.strictEqual(
  guidePollPeriod("Cell Division"),
  "guide-Cell Division",
);
assert.strictEqual(guidePollPeriod(null), "guide-study");
assert.strictEqual(guidePollPeriod(undefined), "guide-study");
assert.strictEqual(guidePollPeriod("   "), "guide-study");
// Owner inline and shared page derive from the same title, so the
// stored key (and the per-account voted-flag key) match exactly.
const ownerPeriod = guidePollPeriod("Photosynthesis Basics");
const sharedPeriod = guidePollPeriod("Photosynthesis Basics");
assert.strictEqual(pollPeriodKey(ownerPeriod), pollPeriodKey(sharedPeriod));
assert.notStrictEqual(
  pollStorageKey(ownerPeriod, "account-a"),
  pollStorageKey(sharedPeriod, "account-b"),
  "each account keeps its own one-vote flag on the shared poll",
);
// The vote body still carries period + topic only — no user id.
assert.deepStrictEqual(pollVoteRequestBody(ownerPeriod, "Light reactions"), {
  period: "guide-Photosynthesis Basics",
  topic: "Light reactions",
});

// Topics: module titles, normalised, de-duplicated, blanks dropped —
// the same list on both surfaces for the same guide.
assert.deepStrictEqual(
  guidePollTopics([
    { title: " Light  reactions " },
    { title: "Calvin cycle" },
    { title: "Light reactions" },
    { title: "" },
    { title: 42 },
    {},
  ]),
  ["Light reactions", "Calvin cycle"],
);
assert.deepStrictEqual(guidePollTopics(null), []);
assert.deepStrictEqual(guidePollTopics(undefined), []);

// Wiring: both surfaces render ConfessionsPoll via the shared
// helpers, and the shared page is the published-guide route (RLS
// keeps private guides owner-only — getGuideById unchanged).
{
  const guideView = read("../components/GuideView.tsx");
  assert.ok(guideView.includes('import ConfessionsPoll from "./ConfessionsPoll"'));
  assert.ok(guideView.includes("period={guidePollPeriod(result.guideTitle)}"));
  assert.ok(guideView.includes("topics={guidePollTopics(modules)}"));
  assert.ok(guideView.includes('id="class-confessions-poll"'));
  assert.ok(
    guideView.includes("This guide is private, so only you can open this page"),
    "owner of a private guide is told to publish for classmates to vote",
  );
  const home = read("../app/page.tsx");
  assert.ok(home.includes("period={guidePollPeriod(result.guideTitle)}"));
  assert.ok(home.includes("topics={guidePollTopics(result.modules)}"));
  assert.ok(
    !home.includes("period={`guide-${result.guideTitle"),
    "inline poll no longer derives its own divergent key",
  );
  const poll = read("../components/ConfessionsPoll.tsx");
  assert.ok(poll.includes('{ cache: "no-store" }'), "totals fetch is no-store");
  assert.ok(poll.includes("periodLabel ?? period"));
}

// --- Minor (a): joined class shows in My Tasks at once --------------------

const serverRow: JoinedClass = {
  id: "class-row-1",
  code: "RETEST35-1211",
  name: "Retest Class",
  schoolName: "Test School",
  joinedAt: "2026-12-11T13:00:00Z",
};
const justJoined = joinedClassFromJoin({
  className: "Retest Class",
  classCode: "RETEST35-1211",
});
// Honest unknowns until the refetch lands — nothing invented.
assert.strictEqual(justJoined.id, "");
assert.strictEqual(justJoined.schoolName, null);

// Refetch lags (still empty): the confirmed class is listed, never
// "haven't joined a class yet" right after a successful join.
assert.deepStrictEqual(mergeJoinedClasses([], [justJoined]), [justJoined]);
// Refetch catches up: the server row replaces the placeholder, once.
assert.deepStrictEqual(mergeJoinedClasses([serverRow], [justJoined]), [
  serverRow,
]);
// Other classes are untouched; a second join appends in order.
const other: JoinedClass = { ...serverRow, id: "class-row-2", code: "BIO-P2" };
assert.deepStrictEqual(mergeJoinedClasses([other], [justJoined]), [
  other,
  justJoined,
]);
assert.deepStrictEqual(mergeJoinedClasses([serverRow, other], []), [
  serverRow,
  other,
]);

{
  const join = read("../components/JoinClassButton.tsx");
  assert.ok(
    join.includes('authedFetch("/api/classes/mine", {\n        cache: "no-store",'),
    "joined-classes refetch is no-store",
  );
  assert.ok(join.includes("loadGenerationRef"), "stale loads are dropped");
  assert.ok(
    join.includes("mergeJoinedClasses(data.classes, justJoinedRef.current)"),
  );
  assert.ok(join.includes("joinedClassFromJoin({"));
}

// --- Minor (b): signed-out egg copy ---------------------------------------

{
  const guest = mascotDisplay(0, "guest");
  assert.strictEqual(guest.tier.tier, "Egg");
  assert.ok(guest.blurb.includes("A mascot egg."));
  assert.ok(!guest.blurb.includes("Evolved"));
  assert.ok(!guest.blurb.includes("brand-new"));
  assert.strictEqual(guest.next, null, "no XP-to-next-tier story for guests");
  // Device XP must not evolve a guest's generic egg.
  assert.strictEqual(mascotDisplay(5000, "guest").tier.tier, "Egg");
  // Signed-in phases are unchanged.
  assert.strictEqual(mascotDisplay(0, "unhatched").tier.tier, "Egg");
  assert.strictEqual(mascotDisplay(40, "hatched").tier.tier, "Rookie");

  const widget = read("../components/MascotWidget.tsx");
  assert.ok(widget.includes('? "guest"'), "signed-out widget uses guest phase");
  assert.ok(
    widget.includes("prevTierRef"),
    "Evolved celebration only on a real tier change, not on mount",
  );
  assert.ok(widget.includes("prev === null || prev === tierName || !userId"));
}

// --- Minor (c): bookmarklet returns to the origin it came from ------------

// Preview origin stays preview; production stays production.
assert.strictEqual(
  resolveBookmarkletOrigin("https://studysmart-git-preview.example.vercel.app"),
  "https://studysmart-git-preview.example.vercel.app",
);
assert.strictEqual(
  resolveBookmarkletOrigin("https://studysmart-tau.vercel.app"),
  "https://studysmart-tau.vercel.app",
);
// A full URL reduces to its origin; trailing slash is fine.
assert.strictEqual(
  resolveBookmarkletOrigin("http://localhost:3000/some/page?x=1"),
  "http://localhost:3000",
);
// No window / junk: the documented fallback, never a crash.
assert.strictEqual(resolveBookmarkletOrigin(null), BOOKMARKLET_FALLBACK_ORIGIN);
assert.strictEqual(
  resolveBookmarkletOrigin(undefined),
  BOOKMARKLET_FALLBACK_ORIGIN,
);
assert.strictEqual(resolveBookmarkletOrigin(""), BOOKMARKLET_FALLBACK_ORIGIN);
assert.strictEqual(
  resolveBookmarkletOrigin("javascript:alert(1)"),
  BOOKMARKLET_FALLBACK_ORIGIN,
);
assert.strictEqual(
  resolveBookmarkletOrigin("not a url"),
  BOOKMARKLET_FALLBACK_ORIGIN,
);
// The generated code embeds the resolved origin and nothing else.
{
  const code = buildBookmarkletCode(
    resolveBookmarkletOrigin("https://preview.example.vercel.app"),
  );
  assert.ok(code.includes("var origin='https://preview.example.vercel.app'"));
  assert.ok(!code.includes("studysmart-tau.vercel.app"));
}

{
  const panel = read("../components/BookmarkletPanel.tsx");
  // Hydration-safe: fallback first render, real origin in an effect —
  // reading window during render left the production href in place.
  assert.ok(panel.includes("useState(BOOKMARKLET_FALLBACK_ORIGIN)"));
  assert.ok(
    panel.includes("setOrigin(resolveBookmarkletOrigin(window.location.origin))"),
  );
  assert.ok(
    !panel.includes('typeof window !== "undefined" ? window.location.origin'),
    "origin is no longer read during render",
  );
  assert.ok(panel.includes("href={code}"), "pill href is the bookmarklet code");
  assert.ok(
    panel.includes("navigator.clipboard.writeText(code)"),
    "copied code is the same origin-resolved code",
  );
}

console.log("w36-job-c: all assertions passed");
