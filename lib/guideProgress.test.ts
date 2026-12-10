/**
 * Tests for per-guide progress persistence (Wave 22 Job B).
 *
 * Pins the storage contract both guide views share: one snapshot
 * per (account, guide copy), defensive loads, slice-wise
 * read-modify-write, and the canonical `module-<n>` / `final`
 * checkpoint keys. The React wiring (restore on mount, save on
 * change, child sync) is exercised by the live re-test; what is
 * pinned here is the part that must never regress silently — a
 * corrupted or cross-account snapshot must read as empty, and
 * two writers must never clobber each other.
 *
 * Run: npx tsx lib/guideProgress.test.ts
 * (Plain node:assert, no network, no live database. localStorage
 * is faked on globalThis for the test only.)
 */
import assert from "node:assert";
import {
  FINAL_REVIEW_CHECKPOINT_KEY,
  checkpointKeyForModule,
  clearGuideProgress,
  coerceGuideProgress,
  emptyGuideProgress,
  guideProgressKey,
  loadGuideProgress,
  saveGuideProgress,
  updateGuideProgress,
  type GuideProgressSnapshot,
} from "./guideProgress";

// --- Fake localStorage (node has no window) ------------------------------
const store = new Map<string, string>();
(globalThis as unknown as { window: unknown }).window = {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  },
};

let checks = 0;
function check(name: string, fn: () => void) {
  store.clear();
  fn();
  checks += 1;
  console.log(`ok - ${name}`);
}

const USER_A = "user-a-id";
const USER_B = "user-b-id";
const GUIDE = "guide:abc123";

function fullSnapshot(): GuideProgressSnapshot {
  return {
    version: 1,
    quizAnswers: { 0: "Paris", 2: "Mars" },
    practiceAnswers: {
      "0-0-0": { picked: "G-type star", correct: true },
      "0-0-1": { picked: "red giant", correct: false },
    },
    checkpointAnswers: {
      "module-1": { 0: "A", 1: "B" },
      final: { 0: "C" },
    },
    curveballAttempted: { 0: true, 1: true },
    bestScores: { 1: 5 },
    finalTestBest: { correct: 5, total: 5, passed: true, takenAt: "2026-12-10T09:00:00.000Z" },
    practiceProgress: { answered: 14, correct: 12 },
    checkpointProgress: {
      "module-1": { answered: 2, correct: 2 },
      "module-2": { answered: 2, correct: 1 },
    },
    finalReviewProgress: { answered: 5, correct: 5 },
  };
}

check("keys are per-account and per-guide", () => {
  assert.equal(guideProgressKey(USER_A, GUIDE), `studysmart-guide-progress:${USER_A}:${GUIDE}`);
  assert.notEqual(guideProgressKey(USER_A, GUIDE), guideProgressKey(USER_B, GUIDE));
  assert.notEqual(guideProgressKey(USER_A, GUIDE), guideProgressKey(USER_A, "guide:other"));
  assert.equal(guideProgressKey(null, GUIDE), `studysmart-guide-progress:guest:${GUIDE}`);
});

check("checkpoint keys are canonical (module-<n> / final)", () => {
  assert.equal(checkpointKeyForModule(1), "module-1");
  assert.equal(checkpointKeyForModule(3), "module-3");
  assert.equal(FINAL_REVIEW_CHECKPOINT_KEY, "final");
});

check("save + load round-trips a full snapshot", () => {
  const snap = fullSnapshot();
  saveGuideProgress(USER_A, GUIDE, snap);
  const loaded = loadGuideProgress(USER_A, GUIDE);
  assert.deepEqual(loaded, snap);
});

check("one account's progress never leaks to another account", () => {
  saveGuideProgress(USER_A, GUIDE, fullSnapshot());
  assert.equal(loadGuideProgress(USER_B, GUIDE), null);
  assert.equal(loadGuideProgress(null, GUIDE), null);
});

check("a different guide reads as no progress", () => {
  saveGuideProgress(USER_A, GUIDE, fullSnapshot());
  assert.equal(loadGuideProgress(USER_A, "guide:other"), null);
});

check("slice writes never clobber each other's slices", () => {
  // Parent writes its slices, then a child writes its map, then
  // the parent writes again — every slice must survive.
  updateGuideProgress(USER_A, GUIDE, {
    quizAnswers: { 0: "Paris" },
    practiceProgress: { answered: 14, correct: 12 },
  });
  updateGuideProgress(USER_A, GUIDE, {
    practiceAnswers: { "0-0-0": { picked: "G-type star", correct: true } },
  });
  updateGuideProgress(USER_A, GUIDE, {
    checkpointAnswers: { "module-1": { 0: "A" } },
    finalReviewProgress: { answered: 5, correct: 5 },
  });
  const loaded = loadGuideProgress(USER_A, GUIDE);
  assert.deepEqual(loaded?.quizAnswers, { 0: "Paris" });
  assert.deepEqual(loaded?.practiceProgress, { answered: 14, correct: 12 });
  assert.deepEqual(loaded?.practiceAnswers, { "0-0-0": { picked: "G-type star", correct: true } });
  assert.deepEqual(loaded?.checkpointAnswers, { "module-1": { 0: "A" } });
  assert.deepEqual(loaded?.finalReviewProgress, { answered: 5, correct: 5 });
});

check("clear removes only that account's snapshot for that guide", () => {
  saveGuideProgress(USER_A, GUIDE, fullSnapshot());
  saveGuideProgress(USER_B, GUIDE, fullSnapshot());
  clearGuideProgress(USER_A, GUIDE);
  assert.equal(loadGuideProgress(USER_A, GUIDE), null);
  assert.notEqual(loadGuideProgress(USER_B, GUIDE), null);
});

check("missing key reads as no progress", () => {
  assert.equal(loadGuideProgress(USER_A, GUIDE), null);
});

check("corrupt JSON reads as no progress", () => {
  store.set(guideProgressKey(USER_A, GUIDE), "{not json");
  assert.equal(loadGuideProgress(USER_A, GUIDE), null);
});

check("wrong version reads as no progress", () => {
  const snap = { ...fullSnapshot(), version: 2 };
  store.set(guideProgressKey(USER_A, GUIDE), JSON.stringify(snap));
  assert.equal(loadGuideProgress(USER_A, GUIDE), null);
});

check("wrong-typed fields coerce to empty instead of crashing", () => {
  const coerced = coerceGuideProgress({
    version: 1,
    quizAnswers: "not-a-map",
    practiceAnswers: { "0-0-0": { picked: 42, correct: "yes" } },
    checkpointAnswers: { "module-1": { 0: "A", nope: 7 } },
    curveballAttempted: { 0: "yes" },
    bestScores: { 1: "five" },
    finalTestBest: { correct: "five", total: 5, passed: true, takenAt: "2026-12-10T09:00:00.000Z" },
    practiceProgress: { answered: "14", correct: -3 },
    checkpointProgress: null,
    finalReviewProgress: undefined,
  });
  assert.notEqual(coerced, null);
  assert.deepEqual(coerced?.quizAnswers, {});
  assert.deepEqual(coerced?.practiceAnswers, {});
  assert.deepEqual(coerced?.checkpointAnswers, { "module-1": { 0: "A" } });
  assert.deepEqual(coerced?.curveballAttempted, {});
  assert.deepEqual(coerced?.bestScores, {});
  assert.equal(coerced?.finalTestBest, null);
  assert.deepEqual(coerced?.practiceProgress, { answered: 0, correct: 0 });
  assert.deepEqual(coerced?.checkpointProgress, {});
  assert.deepEqual(coerced?.finalReviewProgress, { answered: 0, correct: 0 });
});

check("a valid final-test best survives coercion", () => {
  const coerced = coerceGuideProgress({
    version: 1,
    finalTestBest: { correct: 4, total: 5, passed: true, takenAt: "2026-12-10T09:00:00.000Z" },
  });
  assert.deepEqual(coerced?.finalTestBest, { correct: 4, total: 5, passed: true, takenAt: "2026-12-10T09:00:00.000Z" });
  // Pre-Wave-31 snapshots have no finalTestBest field at all —
  // they read as "test never taken", never as a crash.
  assert.equal(coerceGuideProgress({ version: 1 })?.finalTestBest, null);
});

check("a non-object value reads as no progress", () => {
  assert.equal(coerceGuideProgress(null), null);
  assert.equal(coerceGuideProgress("hello"), null);
  assert.equal(coerceGuideProgress([1, 2, 3]), null);
});

check("empty snapshot has every slice empty", () => {
  const empty = emptyGuideProgress();
  assert.equal(empty.version, 1);
  assert.deepEqual(empty.quizAnswers, {});
  assert.deepEqual(empty.practiceAnswers, {});
  assert.deepEqual(empty.checkpointAnswers, {});
  assert.deepEqual(empty.curveballAttempted, {});
  assert.deepEqual(empty.bestScores, {});
  assert.equal(empty.finalTestBest, null);
  assert.deepEqual(empty.practiceProgress, { answered: 0, correct: 0 });
  assert.deepEqual(empty.checkpointProgress, {});
  assert.deepEqual(empty.finalReviewProgress, { answered: 0, correct: 0 });
});

console.log(`\n${checks} checks passed.`);
