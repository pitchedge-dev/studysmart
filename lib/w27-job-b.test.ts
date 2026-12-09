/**
 * Wave 27 Job B — Arena fixes (Dec 9 re-test follow-ups at 218f79d):
 *  (1) Fresh-build Q1 timer: the freshly built "Calvin Cycle
 *      Showdown" Q1 arrived dead ("0s left", "Time ran out", "A life
 *      is lost") — the timer expired during the ~60s build, while
 *      the saved-game Q1 passed. The Wave 26 realmPanelReady gate
 *      could not hold it: the panel-ready flags were never reset
 *      when a new game started (only worldReady was), so a flag
 *      left true by a previous game — trivia and realm keep
 *      separate flags, and a game in one mode never touches the
 *      other's — could satisfy the gate the instant the fresh
 *      build's loading flipped false, before the new game's panel
 *      had mounted (3D chunk still loading behind the "Building
 *      your 3D world…" fallback). The flags now reset at every
 *      play-through start (runFullGame, restart, backToTemplates,
 *      saved-game load), AND the timer effect checks the live
 *      panel node (isConnected) before starting — the node ref is
 *      nulled on unmount and set only when the CURRENT panel
 *      mounts, so the countdown cannot start until the freshly
 *      built question is actually shown.
 *  (2) "Your saved games" list: it said "No saved games yet" for
 *      an account whose arena games were all listed in Your Study
 *      Guides, and once hung on "Loading your saved games…" for
 *      60s+. Three causes, all fixed: the read went through
 *      listMyGuides, which swallows EVERY error as [] — a refused
 *      read (expired token at Arena mount, RLS 401: the same
 *      stale-token failure Wave 21 proved on writes) read exactly
 *      like "no games", so the error + Retry UI could never fire;
 *      the read had no timeout; and the load effect depended on
 *      onOpenSavedGame, which app/page re-creates on every render,
 *      so the load re-fired constantly and overlapping loads could
 *      resolve out of order. The load now ensures a live session
 *      first, reads through listMyGuidesDetailed (which reports
 *      its error), races a 15s timeout, and only the newest load
 *      may write state.
 *
 * Plain node:assert, no network, no DB, no browser — the same
 * convention as the other lib tests. Component wiring that cannot
 * run under node is pinned by source assertions (the
 * authModalHooks.test.ts idiom).
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { shouldStartArenaTimer } from "@/lib/arenaGenerate";
import {
  SAVED_GAMES_LOAD_TIMEOUT_MS,
  isSavedArenaGameRow,
  selectSavedArenaGames,
  withLoadTimeout,
} from "@/lib/arenaSavedGames";

// ---------------------------------------------------------------------------
// (2) Which rows count as a saved arena game.
// ---------------------------------------------------------------------------
const GAME_PAYLOAD = { title: "Calvin Cycle Showdown", questions: [] };
const gameRow = (overrides: Record<string, unknown> = {}) => ({
  kind: "game",
  game: GAME_PAYLOAD,
  topic: "Calvin Cycle",
  ...overrides,
});

assert.equal(
  isSavedArenaGameRow(gameRow()),
  true,
  "a kind='game' row with a game payload is a saved arena game — the exact shape saveGameToAccount writes"
);
assert.equal(
  isSavedArenaGameRow({ kind: "guide", game: GAME_PAYLOAD }),
  false,
  "a study guide is never listed as a saved game, even with a stray game payload"
);
assert.equal(
  isSavedArenaGameRow(gameRow({ game: null })),
  false,
  "a kind='game' row whose game column is null is not openable and must not be listed"
);
assert.equal(
  isSavedArenaGameRow(gameRow({ game: undefined })),
  false,
  "a kind='game' row with no game payload must not be listed"
);
assert.equal(
  isSavedArenaGameRow(gameRow({ game: "Calvin Cycle Showdown" })),
  false,
  "a non-object game payload must not be listed — its Open button would open nothing"
);
assert.equal(isSavedArenaGameRow(null), false, "null rows are not games");
assert.equal(
  isSavedArenaGameRow(undefined),
  false,
  "undefined rows are not games"
);

{
  const rows = [
    gameRow({ topic: "Moon Match Sprint" }),
    { kind: "guide", game: null, topic: "Photosynthesis Study Guide" },
    gameRow({ topic: "Calvin Cycle Showdown" }),
    gameRow({ game: null, topic: "Broken save" }),
    { kind: "guide", game: null, topic: "Water Cycle Study Guide" },
  ];
  const selected = selectSavedArenaGames(rows);
  assert.deepEqual(
    selected.map((r) => r.topic),
    ["Moon Match Sprint", "Calvin Cycle Showdown"],
    "the list keeps the account's saved arena games and drops guides and unopenable rows, in arrival order (newest first — selection never reorders)"
  );
}
assert.deepEqual(
  selectSavedArenaGames([]),
  [],
  "no rows is an empty list, not an error"
);
assert.deepEqual(
  selectSavedArenaGames(null),
  [],
  "a null read is an empty list, never a crash"
);
assert.deepEqual(
  selectSavedArenaGames(undefined),
  [],
  "an undefined read is an empty list, never a crash"
);

// ---------------------------------------------------------------------------
// (2) The load timeout race.
// ---------------------------------------------------------------------------
assert.equal(
  SAVED_GAMES_LOAD_TIMEOUT_MS,
  15_000,
  "a load that has not answered in 15s is a failed load, not a slow one — the Dec 9 60s+ hang must surface as error + Retry instead"
);
async function main(): Promise<void> {
  assert.equal(
    await withLoadTimeout(Promise.resolve("rows"), 1000),
    "rows",
    "a load that answers in time resolves with its own value"
  );
  await assert.rejects(
    withLoadTimeout(Promise.reject(new Error("RLS refused")), 1000),
    /RLS refused/,
    "a load that fails in time rejects with its own error, not the timeout"
  );
  await assert.rejects(
    withLoadTimeout(new Promise(() => {}), 10, "Loading your saved games"),
    /Loading your saved games timed out after 10ms/,
    "a load that never answers rejects with a timeout error — the spinner can never hang forever"
  );
  // A promise that answers AFTER the timeout lost must not surface
  // as an unhandled rejection: the race already settled.
  let unhandled = false;
  const onUnhandled = () => {
    unhandled = true;
  };
  process.on("unhandledRejection", onUnhandled);
  const late = new Promise<string>((resolve) =>
    setTimeout(() => resolve("too late"), 30)
  );
  await assert.rejects(withLoadTimeout(late, 10, "load"), /timed out/);
  await late;
  await new Promise((r) => setTimeout(r, 10));
  process.off("unhandledRejection", onUnhandled);
  assert.equal(
    unhandled,
    false,
    "a late answer after the timeout must not raise an unhandled rejection"
  );
}

void main();

// ---------------------------------------------------------------------------
// (1) The timer gate on the fresh-build path — the flag timeline of
//     a concept-pick build (chooseConcept -> runFullGame).
// ---------------------------------------------------------------------------
const FRESH_REALM_BUILD = {
  hasGame: false,
  playMode: "realm",
  timedSeconds: 20,
  selected: null,
  finished: false,
  loading: true,
  arenaWorldMode: "3d",
  worldReady: false,
  triviaPanelReady: false,
  realmPanelReady: false,
};
assert.equal(
  shouldStartArenaTimer(FRESH_REALM_BUILD),
  false,
  "fresh build, fetching: no game yet, still loading — no timer"
);
assert.equal(
  shouldStartArenaTimer({
    ...FRESH_REALM_BUILD,
    hasGame: true,
  }),
  false,
  "fresh build, game landed but still saving (loading): the game renders under the spinner — no timer"
);
assert.equal(
  shouldStartArenaTimer({
    ...FRESH_REALM_BUILD,
    hasGame: true,
    loading: false,
  }),
  false,
  "fresh build, save done but the new panel has NOT mounted yet (3D chunk still loading) — THE Dec 9 regression: the timer must not start here, even though loading is false"
);
assert.equal(
  shouldStartArenaTimer({
    ...FRESH_REALM_BUILD,
    hasGame: true,
    loading: false,
    realmPanelReady: true,
  }),
  false,
  "fresh build, panel mounted but the 3D world has not rendered its first frame — still no timer"
);
assert.equal(
  shouldStartArenaTimer({
    ...FRESH_REALM_BUILD,
    hasGame: true,
    loading: false,
    realmPanelReady: true,
    worldReady: true,
  }),
  true,
  "fresh build, panel mounted AND world ready: Q1 is actually shown — the timer may start, with the full 20s"
);
// The same timeline in trivia mode (a saved game reopened, or a
// classic build): the panel flag is what holds the timer.
const FRESH_TRIVIA_BUILD = {
  ...FRESH_REALM_BUILD,
  playMode: "trivia",
  arenaWorldMode: "2d-fallback",
};
assert.equal(
  shouldStartArenaTimer({
    ...FRESH_TRIVIA_BUILD,
    hasGame: true,
    loading: false,
  }),
  false,
  "trivia fresh build, save done but the new panel has not mounted yet — no timer"
);
assert.equal(
  shouldStartArenaTimer({
    ...FRESH_TRIVIA_BUILD,
    hasGame: true,
    loading: false,
    triviaPanelReady: true,
  }),
  true,
  "trivia fresh build, panel mounted — the timer may start"
);

// ---------------------------------------------------------------------------
// Source assertions — wiring no node test can execute.
// ---------------------------------------------------------------------------
const arenaSource = readFileSync(
  join(process.cwd(), "components", "BattleArena.tsx"),
  "utf8"
);
const supabaseSource = readFileSync(
  join(process.cwd(), "lib", "supabase.ts"),
  "utf8"
);

function fnBody(source: string, startMarker: string, endMarker: string): string {
  const start = source.indexOf(startMarker);
  assert.ok(start >= 0, `expected to find ${startMarker}`);
  const end = source.indexOf(endMarker, start + startMarker.length);
  assert.ok(end > start, `expected to find ${endMarker} after ${startMarker}`);
  return source.slice(start, end);
}

{
  // (1) Every play-through start resets BOTH panel flags — the
  // reset is what makes the gate per-game instead of per-mode.
  // runFullGame is the choke point for every build path
  // (classic, template, concept).
  const runFullGame = fnBody(
    arenaSource,
    "  async function runFullGame(",
    "  async function generateFullGame("
  );
  assert.ok(
    runFullGame.includes("setTriviaPanelReady(false)"),
    "runFullGame must reset the trivia panel flag at build start"
  );
  assert.ok(
    runFullGame.includes("setRealmPanelReady(false)"),
    "runFullGame must reset the realm panel flag at build start"
  );
  const restart = fnBody(
    arenaSource,
    "  function restart() {",
    "  function pickMatch("
  );
  assert.ok(
    restart.includes("setTriviaPanelReady(false)"),
    "restart must reset the trivia panel flag"
  );
  assert.ok(
    restart.includes("setRealmPanelReady(false)"),
    "restart must reset the realm panel flag"
  );
  const backToTemplates = fnBody(
    arenaSource,
    "  function backToTemplates() {",
    "  // Open a leaderboard"
  );
  assert.ok(
    backToTemplates.includes("setTriviaPanelReady(false)"),
    "backToTemplates must reset the trivia panel flag"
  );
  assert.ok(
    backToTemplates.includes("setRealmPanelReady(false)"),
    "backToTemplates must reset the realm panel flag"
  );
  const loadEffect = fnBody(
    arenaSource,
    "  // Load a saved / published game passed in from Your Study Guides or Browse.",
    "  // Nav deep-link setup (Wave 5)"
  );
  assert.ok(
    loadEffect.includes("setTriviaPanelReady(false)"),
    "loading a saved game must reset the trivia panel flag"
  );
  assert.ok(
    loadEffect.includes("setRealmPanelReady(false)"),
    "loading a saved game must reset the realm panel flag"
  );
}

{
  // (1) The timer effect checks the LIVE panel node before
  // starting — a boolean flag alone is not "actually shown".
  const timerEffect = fnBody(
    arenaSource,
    "  // Timer for timed games (trivia mode only)",
    "  // Time ran out on this question"
  );
  assert.ok(
    timerEffect.includes("isConnected"),
    "the timer effect must check the question panel node is in the document before starting"
  );
  assert.ok(
    timerEffect.includes("triviaPanelNodeRef.current"),
    "the timer effect must check the trivia panel node"
  );
  assert.ok(
    timerEffect.includes("realmPanelNodeRef.current"),
    "the timer effect must check the realm panel node"
  );
  assert.ok(
    timerEffect.includes("realmPanelReady"),
    "the realm panel gate must survive the rewire"
  );
  assert.ok(
    timerEffect.includes("triviaPanelReady"),
    "the trivia panel gate must survive the rewire"
  );
  assert.ok(
    timerEffect.includes("worldReady"),
    "the Realm worldReady gate must survive the rewire"
  );
  assert.ok(
    timerEffect.includes("scrollIntoView"),
    "the Q1 scroll-into-view must survive the rewire"
  );
}

{
  // (2) The saved-games load: live session first, error-reporting
  // read, timeout race, newest-load-wins — and a failed load shows
  // the honest error, never a false empty list.
  const loadFn = fnBody(
    arenaSource,
    "  async function loadSavedGames(): Promise<void> {",
    "  useEffect(() => {\n    if (!user || game || !onOpenSavedGameRef.current) return;"
  );
  assert.ok(
    loadFn.includes("ensureSessionForSave"),
    "the saved-games load must ensure a live session before reading — an expired token is refused by RLS, which used to read as 'no games'"
  );
  assert.ok(
    loadFn.includes("listMyGuidesDetailed"),
    "the saved-games load must read through the error-reporting listMyGuidesDetailed, not the swallowing listMyGuides"
  );
  assert.ok(
    loadFn.includes("withLoadTimeout"),
    "the saved-games load must race a timeout so it can never hang on 'Loading…'"
  );
  assert.ok(
    loadFn.includes("SAVED_GAMES_LOAD_TIMEOUT_MS"),
    "the saved-games load must use the shared timeout"
  );
  assert.ok(
    loadFn.includes("selectSavedArenaGames"),
    "the saved-games list must select through the tested selector"
  );
  assert.ok(
    loadFn.includes("savedGamesLoadSeqRef"),
    "the saved-games load must guard against stale resolutions overwriting a fresh list"
  );
  assert.ok(
    loadFn.includes('setSavedGamesError("Couldn\'t load your saved games.")'),
    "a failed saved-games load must show the honest error, never a silent empty list"
  );
  assert.ok(
    !loadFn.includes("listMyGuides(user.id)"),
    "the saved-games load must not use the swallowing listMyGuides any more"
  );
  // The effect no longer depends on the open handler's identity
  // (app/page re-creates it every render, which re-fired the load
  // on every render) — it reads the handler through a ref.
  assert.ok(
    arenaSource.includes("const onOpenSavedGameRef = useRef(onOpenSavedGame)"),
    "the load effect must read onOpenSavedGame through a ref, not depend on its identity"
  );
  assert.ok(
    arenaSource.includes("if (!user || game || !onOpenSavedGameRef.current) return;"),
    "the load effect must guard on the ref'd open handler"
  );
  assert.ok(
    arenaSource.includes("}, [user?.id, game === null]);"),
    "the load effect must fire on user change and on return to the setup screen only"
  );
  // The section still renders its error + Retry (the UI the fix
  // finally lets fire) and each game still opens with an Open button.
  assert.ok(
    arenaSource.includes("Couldn't load your saved games."),
    "the section must still show the honest error"
  );
  assert.ok(
    arenaSource.includes("onOpenSavedGame("),
    "a saved game must still open through onOpenSavedGame"
  );
}

{
  // (2) lib/supabase.ts: the error-reporting read exists, and the
  // old swallowing read delegates to it (identical behaviour for
  // Your Study Guides and every other existing caller).
  assert.ok(
    supabaseSource.includes("export async function listMyGuidesDetailed"),
    "lib/supabase must export the error-reporting listMyGuidesDetailed"
  );
  const detailed = fnBody(
    supabaseSource,
    "export async function listMyGuidesDetailed(",
    "export async function listMyGuides("
  );
  assert.ok(
    detailed.includes("error: string | null"),
    "listMyGuidesDetailed must report its error to the caller"
  );
  assert.ok(
    detailed.includes('"Couldn\'t load your saved games."'),
    "a refused listMyGuidesDetailed read must report the honest error"
  );
  const legacy = fnBody(
    supabaseSource,
    "export async function listMyGuides(userId: string): Promise<StudyGuideRow[]> {",
    "export async function deleteGuide("
  );
  assert.ok(
    legacy.includes("listMyGuidesDetailed(userId)"),
    "listMyGuides must delegate to listMyGuidesDetailed so existing callers behave identically"
  );
  assert.ok(
    !legacy.includes(".from("),
    "listMyGuides must not keep its own copy of the query"
  );
}
