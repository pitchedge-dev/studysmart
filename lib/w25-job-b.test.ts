/**
 * Wave 25 Job B — Arena fixes (Dec 9 re-test follow-ups):
 *  (1) Quiz showdown Q1 timer — the timer must not start before the
 *      question is displayed (trivia panel mount gate) and a game
 *      must never arrive with a sub-15s timer;
 *  (2) Matching duplicates + "which of these" — each answer appears
 *      exactly once per pair set, and "which of these" stems stay
 *      out of the matching pool;
 *  (3) Concept generation reliability + stale banner — a Pollinations
 *      rate limit rotates to the next provider (never breaks the
 *      chain after the first model) and a failed concept set tries
 *      the next provider; starting either idea path clears both
 *      idea errors so no stale banner survives;
 *  (4) Exact counts — the fill rotates past a rate-limited provider
 *      immediately, so a 15/20 or 18/20 first pass fills to 20/20
 *      in the mocked/happy path.
 *
 * Plain node:assert, no network, no DB, no browser — the same
 * convention as the other lib tests. Component/route wiring that
 * cannot run under node is pinned by source assertions (the
 * authModalHooks.test.ts idiom): the gate, the clears, and the
 * restructure are asserted against the real source text.
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  isOverloadedError,
  isRetryableProviderError,
} from "@/lib/providers";
import {
  classifyGameError,
  dedupeArenaCards,
  deriveCardsFromQuestions,
  fillWorkerCounts,
  isWhichOfTheseQuestion,
  matchingPairsFromCards,
  mergeGameBatches,
  planGameBatches,
  shortfallFor,
  shouldStartArenaTimer,
  type ArenaGameQuestion,
} from "@/lib/arenaGenerate";
import { validateConcepts } from "@/lib/arenaConcepts";

// ---------------------------------------------------------------------------
// (3) The Pollinations free-tier 429 — the exact live error text
// (Vercel logs 2026-11-27, request 92qtd; see lib/repairModel.ts).
// ---------------------------------------------------------------------------
const POLLINATIONS_429 = new Error(
  "Free limit reached: 1 reply every 45 seconds per IP. Retry after 33s"
);

assert.equal(
  isOverloadedError(POLLINATIONS_429),
  true,
  "Pollinations 'Free limit reached…' must classify as overloaded"
);
assert.equal(
  isRetryableProviderError(POLLINATIONS_429),
  true,
  "Pollinations 'Free limit reached…' must be retryable — the chain rotates to the next provider instead of breaking after the first model"
);
assert.equal(
  classifyGameError(POLLINATIONS_429),
  "overloaded",
  "a rate-limited chain must report kind 'overloaded', not a generic provider failure"
);
// The fix must not make everything retryable: a plain failure with
// no provider signal still stops the chain.
assert.equal(
  isRetryableProviderError(new Error("Something went wrong.")),
  false
);
assert.equal(
  isOverloadedError(new Error("Something went wrong.")),
  false
);
// The familiar shapes still classify as before.
assert.equal(
  isRetryableProviderError(new Error("429 Too Many Requests")),
  true
);
assert.equal(
  isRetryableProviderError(new Error("503 Service Unavailable")),
  true
);

// ---------------------------------------------------------------------------
// (3) Chain walk — the decision the route's model loops rely on:
// try each model in order; a retryable failure moves to the next
// model immediately (no waiting out a 45s cooldown); a
// non-retryable failure stops the chain. (Synchronous here: the
// decision is what is under test, not the await.)
// ---------------------------------------------------------------------------
function walkChain<T>(attempts: Array<() => T>): T {
  let lastErr: unknown = null;
  for (const attempt of attempts) {
    try {
      return attempt();
    } catch (err) {
      lastErr = err;
      if (!isRetryableProviderError(err)) break;
    }
  }
  throw lastErr;
}

{
  // Two Pollinations 429s in a row, then a provider that answers:
  // the walk reaches it (the Dec 9 concepts step died on the first
  // 429 instead).
  const reached = walkChain([
    () => {
      throw POLLINATIONS_429;
    },
    () => {
      throw POLLINATIONS_429;
    },
    () => "concepts-ok",
  ]);
  assert.equal(reached, "concepts-ok");
  // A non-retryable failure still stops the walk at the first model.
  assert.throws(
    () =>
      walkChain([
        () => {
          throw new Error("Something went wrong.");
        },
        () => "never-reached",
      ]),
    /Something went wrong/
  );
}

// A malformed concept set is a failure of ONE model's output, not
// of the request — the route now tries the next provider instead of
// breaking (validated here: the set is invalid, so the loop must
// continue past it; the route restructure is pinned by the source
// assertion below).
{
  const { concepts, problems } = validateConcepts({
    concepts: [
      {
        name: "Race",
        pitch: "p",
        mechanic: "race",
        howItPlays: "h",
        realmLook: "r",
        pointsAndPowerUps: "Earn points for correct answers.",
      },
      {
        name: "Race 2",
        pitch: "p",
        mechanic: "race",
        howItPlays: "h",
        realmLook: "r",
        pointsAndPowerUps: "Earn points for correct answers.",
      },
      {
        name: "Race 3",
        pitch: "p",
        mechanic: "race",
        howItPlays: "h",
        realmLook: "r",
        pointsAndPowerUps: "Earn points for correct answers.",
      },
    ],
  });
  assert.equal(concepts, null, "three 'race' concepts are not distinct");
  assert.ok(problems.length > 0);
}

// ---------------------------------------------------------------------------
// (1) Timer gate — shouldStartArenaTimer.
// ---------------------------------------------------------------------------
const TRIVIA_READY = {
  hasGame: true,
  playMode: "trivia",
  timedSeconds: 30,
  selected: null,
  finished: false,
  loading: false,
  arenaWorldMode: "3d",
  worldReady: false,
  triviaPanelReady: true,
  // Wave 26 Job B — trivia never waits on the Realm panel.
  realmPanelReady: false,
};
assert.equal(
  shouldStartArenaTimer(TRIVIA_READY),
  true,
  "trivia Q1 starts once its panel is displayed"
);
assert.equal(
  shouldStartArenaTimer({ ...TRIVIA_READY, triviaPanelReady: false }),
  false,
  "trivia Q1 must NOT start before its panel is displayed — the Dec 9 'Quiz showdown' timeout"
);
assert.equal(
  shouldStartArenaTimer({ ...TRIVIA_READY, loading: true }),
  false,
  "no timer while the game is still building/saving"
);
assert.equal(
  shouldStartArenaTimer({ ...TRIVIA_READY, selected: "Callisto" }),
  false,
  "no timer after the player has answered"
);
assert.equal(
  shouldStartArenaTimer({ ...TRIVIA_READY, timedSeconds: undefined }),
  false,
  "an untimed game has no timer"
);
assert.equal(
  shouldStartArenaTimer({ ...TRIVIA_READY, hasGame: false }),
  false
);
assert.equal(
  shouldStartArenaTimer({ ...TRIVIA_READY, finished: true }),
  false
);
assert.equal(
  shouldStartArenaTimer({ ...TRIVIA_READY, playMode: "matching" }),
  false,
  "matching has no per-question timer"
);
assert.equal(
  shouldStartArenaTimer({ ...TRIVIA_READY, playMode: "blitz" }),
  false
);
// Realm: the 3D world still waits for worldReady (Wave 23 Job C),
// and the 2D fallback still needs no wait. Wave 26 Job B — every
// Realm mode now also waits for its question panel (realmPanelReady).
const REALM_3D = {
  ...TRIVIA_READY,
  playMode: "realm",
  triviaPanelReady: false,
  realmPanelReady: true,
};
assert.equal(
  shouldStartArenaTimer(REALM_3D),
  false,
  "realm 3D waits for the world even though triviaPanelReady is irrelevant there"
);
assert.equal(
  shouldStartArenaTimer({ ...REALM_3D, worldReady: true }),
  true
);
assert.equal(
  shouldStartArenaTimer({ ...REALM_3D, arenaWorldMode: "2d-fallback" }),
  true,
  "realm 2D renders synchronously — no worldReady wait"
);

// ---------------------------------------------------------------------------
// (2) Matching — duplicates + "which of these".
// ---------------------------------------------------------------------------
function moonQuestion(
  question: string,
  correctAnswer: string
): ArenaGameQuestion {
  return {
    question,
    options: ["Io", "Europa", "Ganymede", "Callisto"],
    correctAnswer,
    explanation: "From the notes.",
    points: 100,
  };
}

{
  // The Dec 9 re-test's exact shape: two different questions with
  // the SAME correct answer (Callisto), plus Ganymede twice.
  const questions = [
    moonQuestion("Which moon is the largest?", "Ganymede"),
    moonQuestion("Which moon is heavily cratered?", "Callisto"),
    moonQuestion("Which moon has a magnetic field?", "Ganymede"),
    moonQuestion("Which moon is the most distant?", "Callisto"),
  ];
  const cards = deriveCardsFromQuestions(questions);
  const backs = cards.map((c) => c.back);
  assert.equal(
    new Set(backs).size,
    backs.length,
    "derived cards must never repeat an answer"
  );
  assert.equal(cards.length, 2, "one card per distinct answer");
  assert.deepEqual(
    backs.sort(),
    ["Callisto", "Ganymede"],
    "the first question per answer is kept"
  );
}

{
  // Model-provided cards are deduped the same way (they used to
  // bypass deriveCardsFromQuestions entirely).
  const cards = dedupeArenaCards([
    { front: "Largest moon", back: "Ganymede" },
    { front: "Heavily cratered moon", back: "Callisto" },
    { front: "Moon with a magnetic field", back: "Ganymede" },
    { front: "Most distant moon", back: "Callisto" },
    { front: "Largest moon", back: "Titan" },
    { front: "", back: "Io" },
    { front: "Volcanic moon", back: "" },
  ]);
  assert.deepEqual(
    cards.map((c) => c.back),
    ["Ganymede", "Callisto"],
    "duplicate backs, duplicate fronts, and empty cards are dropped"
  );
}

{
  // "Which of these" detection.
  assert.equal(
    isWhichOfTheseQuestion(
      "Which of these moons is known for being heavily cratered?"
    ),
    true,
    "the Dec 9 re-test's matching question"
  );
  assert.equal(
    isWhichOfTheseQuestion("Which of the following is a moon?"),
    true
  );
  assert.equal(
    isWhichOfTheseQuestion("  Which of these is a moon of Jupiter?"),
    true
  );
  assert.equal(isWhichOfTheseQuestion("Which moon is the largest?"), false);
  assert.equal(isWhichOfTheseQuestion("What is the largest moon?"), false);
  assert.equal(isWhichOfTheseQuestion(""), false);
  assert.equal(isWhichOfTheseQuestion(null), false);
}

{
  // The matching pool: no "which of these" front, no duplicate back.
  const pool = matchingPairsFromCards([
    { front: "Which moon is the largest?", back: "Ganymede" },
    {
      front: "Which of these moons is known for being heavily cratered?",
      back: "Callisto",
    },
    { front: "Which moon has a magnetic field?", back: "Ganymede" },
    { front: "Which moon is the most distant?", back: "Callisto" },
    { front: "Which moon is volcanic?", back: "Io" },
  ]);
  assert.deepEqual(
    pool.map((c) => c.back),
    ["Ganymede", "Callisto", "Io"],
    "the 'which of these' pair is out and each answer appears once"
  );
  assert.ok(
    pool.every((c) => !isWhichOfTheseQuestion(c.front)),
    "no 'which of these' front survives in the pool"
  );
  // Flashcards keep the full set — only Matching filters.
  assert.equal(
    dedupeArenaCards([
      {
        front: "Which of these moons is known for being heavily cratered?",
        back: "Callisto",
      },
    ]).length,
    1,
    "dedupe alone does not remove 'which of these' — only the matching pool does"
  );
}

// ---------------------------------------------------------------------------
// (4) Fill — mocked/happy path: a short first pass fills to the exact
// count when a rate-limited worker rotates to the next provider.
// ---------------------------------------------------------------------------
function makeQuestions(n: number, offset = 0): ArenaGameQuestion[] {
  return Array.from({ length: n }, (_, i) => ({
    question: `Question ${offset + i + 1}`,
    options: ["a", "b", "c", "d"],
    correctAnswer: "a",
    explanation: "From the notes.",
    points: 100,
  }));
}

/** One top-up worker: try each model in order, rotating past a
 *  retryable failure exactly like the route's runBatch. */
function runTopUpWorker<T>(tries: Array<() => T>): T {
  let lastErr: unknown = null;
  for (const t of tries) {
    try {
      return t();
    } catch (err) {
      lastErr = err;
      if (!isRetryableProviderError(err)) break;
    }
  }
  throw lastErr;
}

{
  // The Dec 9 re-test's 15/20: four slices planned, three land (5
  // each), the fourth dies on its models. The fill asks for the
  // missing 5; its worker hits Pollinations' 429 first, rotates to
  // the next provider immediately, and lands all 5 — 20/20.
  const plans = planGameBatches(20);
  assert.equal(plans.length, 4, "20 questions plan as four 5-question slices");
  assert.equal(
    plans.reduce((sum, p) => sum + p.wanted, 0),
    20
  );
  const firstPass = mergeGameBatches([
    makeQuestions(5, 0),
    makeQuestions(5, 5),
    makeQuestions(5, 10),
    [], // slice 4 failed
  ]);
  assert.equal(firstPass.length, 15, "first pass lands 15/20");
  const missing = 20 - firstPass.length;
  const asks = fillWorkerCounts(missing, 3, 5);
  assert.deepEqual(asks, [5], "one worker asks for the missing 5");
  const toppedUp = runTopUpWorker([
    () => {
      throw POLLINATIONS_429;
    },
    () => makeQuestions(5, 15),
  ]);
  const filled = mergeGameBatches([firstPass, toppedUp]);
  assert.equal(filled.length, 20, "the fill reaches the exact count");
  assert.equal(
    shortfallFor({ title: "t", questions: filled }, 20),
    0,
    "no shortfall remains"
  );
}

{
  // The Dec 9 re-test's 18/20: first pass lands 18, the fill asks
  // for 2 and lands them — 20/20.
  const firstPass = mergeGameBatches([
    makeQuestions(5, 0),
    makeQuestions(5, 5),
    makeQuestions(5, 10),
    makeQuestions(3, 15),
  ]);
  assert.equal(firstPass.length, 18);
  assert.deepEqual(fillWorkerCounts(20 - firstPass.length, 3, 5), [2]);
  const toppedUp = runTopUpWorker([
    () => {
      throw POLLINATIONS_429;
    },
    () => makeQuestions(2, 18),
  ]);
  const filled = mergeGameBatches([firstPass, toppedUp]);
  assert.equal(filled.length, 20);
  assert.equal(shortfallFor({ title: "t", questions: filled }, 20), 0);
}

{
  // With the OLD classifier behaviour (a Pollinations 429 stopping
  // the worker) the fill would land short — pin the contrast at the
  // decision level: the worker only contributes when the 429 is
  // recognised as retryable.
  assert.equal(isRetryableProviderError(POLLINATIONS_429), true);
  assert.throws(
    () =>
      runTopUpWorker([
        () => {
          throw POLLINATIONS_429;
        },
        () => {
          throw new Error("Something went wrong.");
        },
      ]),
    /Something went wrong/,
    "a non-retryable second failure still fails the worker — rotation is not blind retry"
  );
}

// ---------------------------------------------------------------------------
// Source assertions — wiring no node test can execute.
// ---------------------------------------------------------------------------
const arenaSource = readFileSync(
  join(process.cwd(), "components", "BattleArena.tsx"),
  "utf8"
);
const routeSource = readFileSync(
  join(process.cwd(), "app", "api", "generate-game", "route.ts"),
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
  // (1) The trivia panel carries the mount ref, and the timer effect
  // waits on it.
  const panelLine = arenaSource
    .split("\n")
    .find((l) => l.includes('key={current}') && l.includes("arena-slide-in"));
  assert.ok(
    panelLine && panelLine.includes("ref={triviaPanelRef}"),
    "the trivia question panel must carry ref={triviaPanelRef} so the timer waits for its mount"
  );
  const timerEffect = fnBody(
    arenaSource,
    "  // Timer for timed games (trivia mode only)",
    "  // Time ran out on this question"
  );
  assert.ok(
    timerEffect.includes("shouldStartArenaTimer({"),
    "the timer effect must gate on shouldStartArenaTimer"
  );
  assert.ok(
    timerEffect.includes("triviaPanelReady"),
    "the timer effect must depend on triviaPanelReady"
  );
  assert.ok(
    timerEffect.includes("worldReady"),
    "the Realm worldReady gate must survive the rewire"
  );
}

{
  // (3) Stale banner — starting either idea path clears BOTH idea
  // errors, and a full-game build clears them too.
  const templatesBody = fnBody(
    arenaSource,
    "async function generateTemplates(",
    "async function generateConcepts("
  );
  assert.ok(
    templatesBody.includes("setConceptsError(null)"),
    "generateTemplates must clear the stale concepts error"
  );
  assert.ok(
    templatesBody.includes("setTemplatesError(null)"),
    "generateTemplates must clear its own error"
  );
  const conceptsBody = fnBody(
    arenaSource,
    "async function generateConcepts(",
    "async function runFullGame("
  );
  assert.ok(
    conceptsBody.includes("setTemplatesError(null)"),
    "generateConcepts must clear the stale templates error"
  );
  assert.ok(
    conceptsBody.includes("setConceptsError(null)"),
    "generateConcepts must clear its own error"
  );
  const fullGameBody = fnBody(
    arenaSource,
    "async function runFullGame(",
    "async function generateFullGame("
  );
  assert.ok(
    fullGameBody.includes("setConceptsError(null)") &&
      fullGameBody.includes("setTemplatesError(null)"),
    "runFullGame must clear both idea errors — the banners are not gated on !game"
  );
}

{
  // (3) Concepts restructure — validation runs AFTER the provider
  // try/catch, so a malformed set tries the next provider.
  const conceptsStart = routeSource.indexOf('if (step === "concepts") {');
  assert.ok(conceptsStart >= 0, "expected the concepts step");
  const conceptsBlock = routeSource.slice(conceptsStart, conceptsStart + 6000);
  const catchAt = conceptsBlock.indexOf("} catch (err) {");
  const validateAt = conceptsBlock.indexOf(
    "const { concepts, problems } = validateConcepts(object, { requireBlueprint: true });"
  );
  assert.ok(catchAt > 0 && validateAt > 0, "expected the concepts try/catch + validation");
  assert.ok(
    validateAt > catchAt,
    "validateConcepts must run AFTER the provider try/catch — a malformed set must try the next provider, not break the chain"
  );
  assert.ok(
    conceptsBlock.includes("trying the next provider"),
    "a validation failure must continue to the next provider"
  );
}

{
  // (1) The cached serve re-clamps the timer (a stale cached game
  // must not arrive with a sub-15s timer).
  const cacheServe = fnBody(
    routeSource,
    "if (!cachedShort && !cachedSpecStale && !cachedConceptsStale) {",
    "slot = await acquireServiceSlot"
  );
  assert.ok(
    cacheServe.includes("timedSecondsPerQuestion: clampArenaSeconds("),
    "the cached serve must re-clamp timedSecondsPerQuestion"
  );
  // (2) The served cards are deduped.
  assert.ok(
    routeSource.includes("dedupeArenaCards(object.cards)"),
    "model-provided cards must be deduped before serving"
  );
  // (2) The matching view plays from the filtered pool.
  assert.ok(
    arenaSource.includes("{matchingCards.map((c, i) => ("),
    "the matching view must render matchingCards, not the raw card set"
  );
  assert.ok(
    arenaSource.includes(
      "matchingProgressLabel(matched.size, matchingCards.length)"
    ),
    "matching progress must count the filtered pool"
  );
}

console.log("w25-job-b.test.ts: all assertions passed");
