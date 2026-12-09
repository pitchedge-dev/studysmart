/**
 * Wave 26 Job B — Arena fixes (Dec 9 re-test follow-ups at 10b5245):
 *  (1) Quiz showdown Q1 timer, fresh-build path: a concept pick
 *      opens in the Realm, and the Wave 25 gate only waited for the
 *      question panel in trivia mode (and only for worldReady in
 *      3D). In the 2D fallback — and while WebGL support was still
 *      being probed ("loading" mode, when the Realm shows
 *      "Checking for 3D support…" and no question is on screen at
 *      all) — the timer started with no panel check, so the
 *      freshly built "Quiz showdown" arrived at "0s left". The
 *      Realm now waits for realmPanelReady (its question panel's
 *      mount ref, in ArenaWorld3D and ArenaRealm) in EVERY world
 *      mode, still waits for worldReady in 3D on top of it, and
 *      Q1 is scrolled into view the moment its countdown starts
 *      (the panel sits below a tall board / 3D canvas and can sit
 *      below the fold while the timer runs).
 *  (2) Quiz showdown Q1 timer, saved-game path: loading a saved
 *      game set timeLeft to the full seconds the moment the game
 *      object landed, before its panel mounted. It now clears
 *      timeLeft like a fresh build does, and only the timer effect
 *      sets the countdown once the gate passes.
 *  (3) "Saved games" list: there was no such list in the Arena at
 *      all — the only openable saved games lived in Your Study
 *      Guides, and the re-test's list (seen on the first visit,
 *      gone on later visits, across an account switch to fresh
 *      test accounts) could not be re-opened from the Arena. The
 *      Arena setup screen now lists the signed-in player's saved
 *      arena games, loaded fresh on every Arena visit, each with
 *      an Open button back into the Arena.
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

// ---------------------------------------------------------------------------
// (1) The Realm panel gate — shouldStartArenaTimer.
// ---------------------------------------------------------------------------
const REALM_READY = {
  hasGame: true,
  playMode: "realm",
  timedSeconds: 20,
  selected: null,
  finished: false,
  loading: false,
  arenaWorldMode: "3d",
  worldReady: true,
  triviaPanelReady: false,
  realmPanelReady: true,
};
assert.equal(
  shouldStartArenaTimer(REALM_READY),
  true,
  "realm 3D starts once the world AND its question panel are ready"
);
assert.equal(
  shouldStartArenaTimer({ ...REALM_READY, realmPanelReady: false }),
  false,
  "realm 3D must NOT start before its question panel is displayed, even with the world ready — the Dec 9 'Quiz showdown' Q1 timeout"
);
assert.equal(
  shouldStartArenaTimer({ ...REALM_READY, worldReady: false }),
  false,
  "realm 3D still waits for the world on top of the panel"
);
assert.equal(
  shouldStartArenaTimer({
    ...REALM_READY,
    arenaWorldMode: "2d-fallback",
    worldReady: false,
  }),
  true,
  "realm 2D still needs no worldReady wait — but it does need its panel"
);
assert.equal(
  shouldStartArenaTimer({
    ...REALM_READY,
    arenaWorldMode: "2d-fallback",
    worldReady: false,
    realmPanelReady: false,
  }),
  false,
  "realm 2D must NOT start before its question panel is displayed — the 2D fallback used to start with no panel check at all"
);
assert.equal(
  shouldStartArenaTimer({
    ...REALM_READY,
    arenaWorldMode: "loading",
    worldReady: false,
    realmPanelReady: false,
  }),
  false,
  "realm must NOT start while WebGL support is still being probed ('loading' mode shows 'Checking for 3D support…' and no question is on screen)"
);
assert.equal(
  shouldStartArenaTimer({
    ...REALM_READY,
    arenaWorldMode: "loading",
    worldReady: false,
    realmPanelReady: true,
  }),
  true,
  "realm 'loading' mode starts once the panel is displayed (the panel can only mount once the mode resolves)"
);
// Trivia is untouched by the Realm panel.
assert.equal(
  shouldStartArenaTimer({
    ...REALM_READY,
    playMode: "trivia",
    triviaPanelReady: true,
    realmPanelReady: false,
  }),
  true,
  "trivia never waits on the Realm panel"
);
assert.equal(
  shouldStartArenaTimer({
    ...REALM_READY,
    playMode: "trivia",
    triviaPanelReady: false,
    realmPanelReady: true,
  }),
  false,
  "trivia still waits on its own panel"
);

// ---------------------------------------------------------------------------
// Source assertions — wiring no node test can execute.
// ---------------------------------------------------------------------------
const arenaSource = readFileSync(
  join(process.cwd(), "components", "BattleArena.tsx"),
  "utf8"
);
const world3DSource = readFileSync(
  join(process.cwd(), "components", "ArenaWorld3D.tsx"),
  "utf8"
);
const realm2DSource = readFileSync(
  join(process.cwd(), "components", "ArenaRealm.tsx"),
  "utf8"
);
const pageSource = readFileSync(
  join(process.cwd(), "app", "page.tsx"),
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
  // (1) The timer effect gates on realmPanelReady, in the call and
  // in the dependency array, and scrolls Q1 into view once per
  // play-through when its countdown starts.
  const timerEffect = fnBody(
    arenaSource,
    "  // Timer for timed games (trivia mode only)",
    "  // Time ran out on this question"
  );
  assert.ok(
    timerEffect.includes("realmPanelReady"),
    "the timer effect must gate on realmPanelReady"
  );
  assert.ok(
    timerEffect.includes("scrollIntoView"),
    "the timer effect must scroll Q1 into view when its countdown starts"
  );
  assert.ok(
    timerEffect.includes('block: "nearest"'),
    "the Q1 scroll must only move the page when the panel is off-screen"
  );
  assert.ok(
    timerEffect.includes("q1ScrolledPlayIdRef"),
    "the Q1 scroll must be guarded to once per play-through"
  );
  assert.ok(
    timerEffect.includes("triviaPanelReady"),
    "the trivia panel gate must survive the rewire"
  );
  assert.ok(
    timerEffect.includes("worldReady"),
    "the Realm worldReady gate must survive the rewire"
  );
}

{
  // (1) Both realm renderers report their question panel up.
  assert.ok(
    arenaSource.includes("onQuestionPanelReady={handleRealmPanelReady}"),
    "BattleArena must pass onQuestionPanelReady to the realm renderers"
  );
  for (const [name, source] of [
    ["ArenaWorld3D", world3DSource],
    ["ArenaRealm", realm2DSource],
  ] as const) {
    assert.ok(
      source.includes("onQuestionPanelReady"),
      `${name} must accept onQuestionPanelReady`
    );
    assert.ok(
      source.includes("ref={questionPanelRef}"),
      `${name} must attach a mount ref to its question panel wrapper`
    );
    assert.ok(
      source.includes("onQuestionPanelReadyRef.current?.(node)"),
      `${name} must report its panel node up through the ref`
    );
  }
}

{
  // (2) The saved-game load effect clears the countdown instead of
  // setting it eagerly — only the timer effect sets it, once the
  // gate passes.
  const loadEffect = fnBody(
    arenaSource,
    "  // Load a saved / published game passed in from Your Study Guides or Browse.",
    "  // Nav deep-link setup (Wave 5)"
  );
  assert.ok(
    loadEffect.includes("setTimeLeft(null)"),
    "loading a saved game must clear timeLeft, like a fresh build does"
  );
  assert.ok(
    !loadEffect.includes("setTimeLeft(g.timedSecondsPerQuestion"),
    "loading a saved game must NOT set timeLeft from the game before its panel mounts"
  );
}

{
  // (3) The setup screen lists the signed-in player's saved arena
  // games, loaded fresh on every visit, each openable into the
  // Arena — and the parent wires the open handler.
  assert.ok(
    arenaSource.includes("Your saved games"),
    "the Arena setup screen must list the player's saved games"
  );
  assert.ok(
    arenaSource.includes("listMyGuidesDetailed(user.id)"),
    "the saved-games list must load from the account, fresh per visit (Wave 27 Job B: the error-reporting listMyGuidesDetailed — the swallowing listMyGuides read a refused load as 'no games')"
  );
  assert.ok(
    arenaSource.includes("selectSavedArenaGames"),
    "the saved-games list must show arena games, not study guides (Wave 27 Job B: the kind='game' filter lives in the tested selectSavedArenaGames selector)"
  );
  assert.ok(
    arenaSource.includes("onOpenSavedGame("),
    "a saved game must open through onOpenSavedGame"
  );
  assert.ok(
    pageSource.includes("onOpenSavedGame={openGame}"),
    "the home page must wire the Arena's saved-game open to openGame"
  );
}
