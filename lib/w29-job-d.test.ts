/**
 * Wave 29 Job D tests: the Wave 27 re-test leftovers.
 *
 * (1) "New ideas" — the SECOND click returned the same four names
 *     the first click had just produced. Click 1 worked: the
 *     original set (Thylakoid Turbo Race, Calvin Cycle Collector,
 *     RuBisCO Defense, Stroma Stash Duel) was replaced by a fresh
 *     set (Chloroplast Climb, Carbon Vault Heist, Enzyme Outpost
 *     Fortress, Stroma Showdown). Click 2 returned that fresh set
 *     again. Wave 27 Job D's three layers trusted the client's
 *     avoid list alone: the client names the set it is replacing
 *     and the route refuses any returned set containing a rejected
 *     name — which can only reject names it was told about. If
 *     the second click's list still named the ORIGINAL set, the
 *     model could hand the just-shown set straight back and the
 *     refusal waved it through.
 *
 *     The fix has two layers, both pinned here:
 *       (a) Client: the picker passes the names it is DISPLAYING
 *           on the click (button and cards render from the same
 *           `concepts` prop in the same render), so the second
 *           click avoids the NEW set's names by construction.
 *       (b) Route: the set the server last wrote under this
 *           request's cache key IS the set on screen, so its
 *           names join the client's list (cached first). A second
 *           click refreshes even with a STALE client list — the
 *           replay below proves a returned copy of the just-shown
 *           set is refused when the client still names the
 *           original set. The refusal comparison is normalized
 *           (case / punctuation / leading article), so a repeat
 *           under new punctuation cannot slip through either.
 *     The cached set is never SERVED on a regenerate — its names
 *     only join the avoid list (pinned by source assertion).
 *
 * (2) Saved games — the second Arena visit briefly showed the
 *     honest "Couldn't load your saved games. Retry" error, and
 *     the manual Retry recovered the identical 17-game list: the
 *     load had failed exactly once, transiently (expired token
 *     racing the client's background refresh, or a network blip
 *     on the single select). The load now retries ONCE
 *     automatically — whole attempt, fresh session ensure — before
 *     the error is shown. The honest error + manual Retry stay as
 *     the fallback after the automatic retry (pinned by source
 *     assertion). Tests: transient failure then success renders
 *     the list with no error; persistent failure still shows the
 *     error; a first-try success runs exactly one attempt.
 *
 * Run: npx tsx lib/w29-job-d.test.ts
 * (Plain node:assert, no network, no live database.)
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  MAX_AVOID_CONCEPT_NAMES,
  avoidNamesForRegenerate,
  cachedConceptNames,
  conceptSetRepeatsRejected,
  mergeAvoidConceptNames,
  normalizeConceptName,
} from "./arenaConcepts";
import { buildConceptsRequest } from "./arenaGenerate";
import { loadSavedGamesWithRetry } from "./arenaSavedGames";

let checks = 0;
function check(name: string, fn: () => void | Promise<void>): void | Promise<void> {
  checks += 1;
  const out = fn();
  if (out && typeof (out as Promise<void>).then === "function") {
    return (out as Promise<void>).then(() => {
      console.log(`ok ${checks} - ${name}`);
    });
  }
  console.log(`ok ${checks} - ${name}`);
}

// --- The exact re-test sets -----------------------------------------------
// S0: the original set. S1: the fresh set click 1 produced.
// S2: a genuinely fresh set click 2 must be able to return.
const S0_NAMES = [
  "Thylakoid Turbo Race",
  "Calvin Cycle Collector",
  "RuBisCO Defense",
  "Stroma Stash Duel",
];
const S1_NAMES = [
  "Chloroplast Climb",
  "Carbon Vault Heist",
  "Enzyme Outpost Fortress",
  "Stroma Showdown",
];
const S2_NAMES = [
  "Light Reaction Relay",
  "ATP Synthase Sprint",
  "Granum Guardian",
  "Photosystem Pursuit",
];
const conceptsNamed = (names: string[]) =>
  names.map((name) => ({ name }));

// --- (1a) Client derivation: click 1 → click 2 ---------------------------

check("click 1 avoids the ORIGINAL set's names", () => {
  assert.deepEqual(avoidNamesForRegenerate(S0_NAMES), S0_NAMES);
});

check("click 2 avoids the NEW set's names, never the original set's", () => {
  // After click 1 the displayed set IS S1, so the second click's
  // avoid list is S1's names — the replay of the re-test failure.
  const avoid2 = avoidNamesForRegenerate(S1_NAMES);
  assert.deepEqual(avoid2, S1_NAMES);
  for (const old of S0_NAMES) assert.ok(!avoid2.includes(old));
});

check("blank / whitespace-only displayed names are dropped, never sent", () => {
  assert.deepEqual(
    avoidNamesForRegenerate(["  ", "Chloroplast Climb", ""]),
    ["Chloroplast Climb"]
  );
  assert.deepEqual(avoidNamesForRegenerate(null), []);
});

check("the click-2 request carries regenerate + the NEW set's names", () => {
  const body = buildConceptsRequest({
    source: "Photosynthesis",
    regenerate: true,
    avoidConcepts: avoidNamesForRegenerate(S1_NAMES),
  });
  assert.equal(body.step, "concepts");
  assert.equal(body.regenerate, true);
  assert.deepEqual(body.avoidConcepts, S1_NAMES);
});

// --- (1b) Route refusal: a repeat is refused, a fresh set passes ----------

check("a returned copy of the just-shown set is refused", () => {
  assert.equal(
    conceptSetRepeatsRejected(conceptsNamed(S1_NAMES), S1_NAMES),
    true
  );
});

check("a genuinely fresh set passes the refusal", () => {
  assert.equal(
    conceptSetRepeatsRejected(conceptsNamed(S2_NAMES), S1_NAMES),
    false
  );
});

check("a repeat under new punctuation / case / article still counts", () => {
  assert.equal(normalizeConceptName("Chloroplast Climb"), "chloroplast climb");
  assert.equal(normalizeConceptName("chloroplast-climb"), "chloroplast climb");
  assert.equal(normalizeConceptName("Chloroplast Climb!"), "chloroplast climb");
  assert.equal(
    normalizeConceptName("The Chloroplast Climb"),
    "chloroplast climb"
  );
  assert.equal(
    conceptSetRepeatsRejected(
      conceptsNamed(["Chloroplast Climb!", "Carbon Vault Heist"]),
      S1_NAMES
    ),
    true
  );
});

check("an empty rejected list rejects nothing (plain first load)", () => {
  assert.equal(conceptSetRepeatsRejected(conceptsNamed(S1_NAMES), []), false);
});

// --- (1c) Route backstop: the cached set's names join the avoid list -----

check("cachedConceptNames reads the names out of a cached concepts record", () => {
  assert.deepEqual(
    cachedConceptNames({ concepts: conceptsNamed(S1_NAMES) }),
    S1_NAMES
  );
});

check("cachedConceptNames is [] for a miss, a full game, or junk", () => {
  assert.deepEqual(cachedConceptNames(null), []);
  assert.deepEqual(cachedConceptNames(undefined), []);
  assert.deepEqual(cachedConceptNames({ questions: [{ q: 1 }] }), []);
  assert.deepEqual(cachedConceptNames({ concepts: "not an array" }), []);
  assert.deepEqual(
    cachedConceptNames({
      concepts: [{ name: "  " }, { name: 42 }, null, { name: "Stroma Showdown" }],
    }),
    ["Stroma Showdown"]
  );
});

check("merge puts the cached (on-screen) names first, then the client's", () => {
  const merged = mergeAvoidConceptNames(S0_NAMES, S1_NAMES);
  assert.deepEqual(merged.slice(0, 4), S1_NAMES);
  assert.deepEqual(merged.slice(4), S0_NAMES);
  assert.equal(merged.length, 8);
  assert.equal(merged.length, MAX_AVOID_CONCEPT_NAMES);
});

check("merge dedupes by normalized name across the two lists", () => {
  const merged = mergeAvoidConceptNames(
    ["Chloroplast Climb", "Calvin Cycle Collector"],
    ["chloroplast-climb", "Carbon Vault Heist"]
  );
  assert.deepEqual(merged, [
    "chloroplast-climb",
    "Carbon Vault Heist",
    "Calvin Cycle Collector",
  ]);
});

check("merge caps at 8 with the cached names surviving the cap", () => {
  const manyClient = Array.from({ length: 8 }, (_, i) => `Client Game ${i + 1}`);
  const merged = mergeAvoidConceptNames(manyClient, S1_NAMES);
  assert.equal(merged.length, 8);
  assert.deepEqual(merged.slice(0, 4), S1_NAMES);
});

check("REPLAY — stale client list + cached set: the just-shown set is still refused", () => {
  // The re-test failure, replayed: click 2's client list still
  // names the ORIGINAL set S0, but the server wrote S1 under this
  // request's cache key on click 1. The merged list carries S1,
  // so a model that hands S1 straight back is refused — and a
  // fresh S2 still passes.
  const merged = mergeAvoidConceptNames(S0_NAMES, S1_NAMES);
  assert.ok(S1_NAMES.every((n) => merged.includes(n)));
  assert.equal(
    conceptSetRepeatsRejected(conceptsNamed(S1_NAMES), merged),
    true
  );
  assert.equal(
    conceptSetRepeatsRejected(conceptsNamed(S2_NAMES), merged),
    false
  );
});

// --- (2) Saved-games auto-retry -------------------------------------------

type AttemptResult = { rows: { kind: string }[]; error: string | null };

async function runAsyncChecks(): Promise<void> {
  await check("transient failure then success: list renders, no error, 2 attempts", async () => {
  let calls = 0;
  const attempt = async (): Promise<AttemptResult> => {
    calls += 1;
    if (calls === 1) return { rows: [], error: "Couldn't load your saved games." };
    return { rows: [{ kind: "game" }], error: null };
  };
  const got = await loadSavedGamesWithRetry(attempt);
  assert.equal(got.attempts, 2);
  assert.equal(calls, 2);
  assert.equal(got.error, null);
  assert.deepEqual(got.rows, [{ kind: "game" }]);
});

  await check("first-attempt success runs exactly one attempt", async () => {
  let calls = 0;
  const got = await loadSavedGamesWithRetry(async (): Promise<AttemptResult> => {
    calls += 1;
    return { rows: [{ kind: "game" }], error: null };
  });
  assert.equal(got.attempts, 1);
  assert.equal(calls, 1);
  assert.equal(got.error, null);
});

  await check("persistent failure: error still reported after the retry (Retry fallback)", async () => {
  let calls = 0;
  const got = await loadSavedGamesWithRetry(async (): Promise<AttemptResult> => {
    calls += 1;
    return { rows: [], error: "Couldn't load your saved games." };
  });
  assert.equal(got.attempts, 2);
  assert.equal(calls, 2);
  assert.equal(got.error, "Couldn't load your saved games.");
  assert.deepEqual(got.rows, []);
});

  await check("a thrown first attempt is retried, not surfaced", async () => {
  let calls = 0;
  const attempt = async (): Promise<AttemptResult> => {
    calls += 1;
    if (calls === 1) throw new Error("network blip");
    return { rows: [{ kind: "game" }], error: null };
  };
  const got = await loadSavedGamesWithRetry(attempt);
  assert.equal(got.attempts, 2);
  assert.equal(got.error, null);
  assert.deepEqual(got.rows, [{ kind: "game" }]);
});
}

// --- Source assertions — wiring no node test can execute ------------------

const routeSource = readFileSync(
  join(process.cwd(), "app", "api", "generate-game", "route.ts"),
  "utf8"
);
const arenaSource = readFileSync(
  join(process.cwd(), "components", "BattleArena.tsx"),
  "utf8"
);
const pickerSource = readFileSync(
  join(process.cwd(), "components", "ArenaConceptPicker.tsx"),
  "utf8"
);

check("route: the regenerate's avoid list merges the cached set's names", () => {
  assert.ok(
    routeSource.includes("mergeAvoidConceptNames("),
    "route must merge the client's avoid list with the cached set's names"
  );
  assert.ok(
    routeSource.includes("cachedConceptNames("),
    "route must read the cached set's names for the avoid list"
  );
  // The merge sits AFTER the cache block (cachedGame stays null on
  // a regenerate — the cached set is never served, only avoided).
  const cacheBlockAt = routeSource.indexOf("const cachedGame = isConceptsRegenerate");
  const mergeAt = routeSource.indexOf("mergeAvoidConceptNames(");
  assert.ok(cacheBlockAt >= 0 && mergeAt > cacheBlockAt);
  assert.ok(
    routeSource.includes("conceptSetRepeatsRejected(concepts, avoidConceptNames)"),
    "route refusal must use the normalized repeat check on the merged list"
  );
});

check("client: the picker passes the DISPLAYED set's names to the regenerate", () => {
  assert.ok(
    pickerSource.includes("onRegenerate(concepts.map((c) => c.name))"),
    "picker must pass the displayed set's names on every New ideas click"
  );
  assert.ok(
    pickerSource.includes("onRegenerate: (currentNames: string[]) => void"),
    "picker prop must carry the displayed names"
  );
  assert.ok(
    arenaSource.includes("onRegenerate={(names) =>"),
    "BattleArena must thread the picker's names into generateConcepts"
  );
  assert.ok(
    arenaSource.includes("avoidNamesForRegenerate("),
    "generateConcepts must derive avoidConcepts through avoidNamesForRegenerate"
  );
});

check("saved games: the load auto-retries, and the honest error + Retry stay", () => {
  assert.ok(
    arenaSource.includes("loadSavedGamesWithRetry(async () => {"),
    "loadSavedGames must run its attempt through the auto-retry helper"
  );
  assert.ok(
    arenaSource.includes('setSavedGamesError("Couldn\'t load your saved games.")'),
    "a persistent failure must still show the honest error"
  );
  assert.ok(
    arenaSource.includes("onClick={() => void loadSavedGames()}"),
    "the manual Retry button must still call loadSavedGames"
  );
  // The retry stays inside the 15s race — it never buys a second
  // 15s, so the section still cannot hang past the timeout.
  const loadFnAt = arenaSource.indexOf("async function loadSavedGames()");
  const retryAt = arenaSource.indexOf("loadSavedGamesWithRetry(async () => {");
  const timeoutAt = arenaSource.indexOf(
    "SAVED_GAMES_LOAD_TIMEOUT_MS",
    retryAt
  );
  assert.ok(loadFnAt >= 0 && retryAt > loadFnAt && timeoutAt > retryAt);
});

// The async checks run after the top-level sync checks above; the
// final line prints only once every check has run.
runAsyncChecks().then(() => {
  console.log(`w29-job-d.test.ts: all ${checks} checks passed`);
});
