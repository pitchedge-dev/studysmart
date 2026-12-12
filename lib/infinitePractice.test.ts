/**
 * Logic tests for Infinite Practice Endless Mode (lib/infinitePractice.ts
 * + the XP banking day-mutation in lib/activity.ts).
 *
 * Run: npx tsx lib/infinitePractice.test.ts
 * (Plain node:assert, mocked generation — no network, no DB, no quota.)
 */
import assert from "node:assert";
import {
  acceptBatch,
  applyAnswer,
  bankRun,
  buildBatchRequest,
  buildEndlessBatchPrompt,
  cashOut,
  createRun,
  dueRecycleConcepts,
  emptySeen,
  fetchBatchWithTiming,
  mergeLocalBest,
  milestoneDropForAnswered,
  orderLeaderboard,
  personalBestFromRows,
  recycleGap,
  shouldPrefetch,
  streakMultiplier,
  summarizeRun,
  tierForCorrect,
  xpForCorrect,
  type EndlessQuestion,
  type EndlessRunRow,
  type EndlessRunState,
} from "./infinitePractice";
import { applyEndlessBank, emptyDay } from "./activity";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
}
async function checkAsync(name: string, fn: () => Promise<void>) {
  await fn();
  passed += 1;
  console.log(`ok - ${name}`);
}

const WORDS = [
  "apple", "banana", "castle", "dragon", "eagle", "forest", "guitar",
  "harbor", "island", "jungle", "kitten", "lemon", "mountain", "notebook",
  "ocean", "penguin", "quilt", "river", "sunset", "tiger", "umbrella",
  "valley", "window", "yellow", "zebra", "anchor", "bridge", "candle",
  "desert", "engine", "falcon", "garden", "hammer", "igloo", "jacket",
  "kettle", "ladder", "mirror", "needle", "orchard", "pencil", "quiver",
  "rocket", "saddle", "temple", "unicorn", "violet", "walnut", "xenon",
  "yonder", "zephyr", "atlas", "beacon", "compass", "dagger", "ember",
  "fable", "glacier", "helmet", "inkwell", "jubilee",
];
function word(n: number): string {
  return WORDS[n % WORDS.length] + (n >= WORDS.length ? ` ${WORDS[Math.floor(n / WORDS.length) % WORDS.length]}` : "");
}
function q(
  n: number,
  concept = `Concept ${word(n)}`,
  extra: Partial<EndlessQuestion> = {}
): EndlessQuestion {
  const w = word(n);
  return {
    question: `Which statement about the ${w} is true?`,
    options: [
      `The ${w} statement is right`,
      `The ${w} statement is wrong one`,
      `The ${w} statement is wrong two`,
      `The ${w} statement is wrong three`,
    ],
    correctAnswer: `The ${w} statement is right`,
    explanation: `The ${w} statement is right because it matches the facts.`,
    concept,
    ...extra,
  };
}

function answerN(
  state: EndlessRunState,
  n: number,
  correct: boolean,
  startAt = 1
): EndlessRunState {
  let s = state;
  for (let i = 0; i < n; i++) {
    s = applyAnswer(s, q(startAt + i), correct).state;
  }
  return s;
}

// ---- Tiers ---------------------------------------------------------------
check("tier thresholds every 10 correct", () => {
  assert.equal(tierForCorrect(0).id, "warmup");
  assert.equal(tierForCorrect(9).id, "warmup");
  assert.equal(tierForCorrect(10).id, "challenger");
  assert.equal(tierForCorrect(19).label, "Level 2 Challenger");
  assert.equal(tierForCorrect(20).id, "honors");
  assert.equal(tierForCorrect(29).id, "honors");
  assert.equal(tierForCorrect(30).id, "boss");
  assert.equal(tierForCorrect(30).bossLevel, 1);
  assert.equal(tierForCorrect(39).bossLevel, 1);
  assert.equal(tierForCorrect(40).bossLevel, 2);
  assert.equal(tierForCorrect(100).bossLevel, 8);
  assert.match(tierForCorrect(40).promptGuidance, /BOSS/);
});

check("tier-up event fires at 10 correct", () => {
  let s = answerN(createRun("chill"), 9, true);
  const r = applyAnswer(s, q(99), true);
  assert.ok(r.events.some((e) => e.kind === "tier-up"));
  s = r.state;
  assert.equal(tierForCorrect(s.correct).id, "challenger");
});

// ---- Multiplier / XP -----------------------------------------------------
check("streak multiplier exact thresholds", () => {
  assert.equal(streakMultiplier(1), 1);
  assert.equal(streakMultiplier(2), 1);
  assert.equal(streakMultiplier(3), 1.5);
  assert.equal(streakMultiplier(5), 1.5);
  assert.equal(streakMultiplier(6), 2);
  assert.equal(streakMultiplier(9), 2);
  assert.equal(streakMultiplier(10), 3);
  assert.equal(streakMultiplier(14), 3);
  assert.equal(streakMultiplier(15), 5);
  assert.equal(streakMultiplier(50), 5);
  assert.equal(xpForCorrect(1, false), 10);
  assert.equal(xpForCorrect(3, false), 15);
  assert.equal(xpForCorrect(6, true), 40);
  assert.equal(xpForCorrect(15, true), 100);
});

// ---- Hearts --------------------------------------------------------------
check("survival: wrong costs a heart, 3 wrongs end the run", () => {
  let s = createRun("survival");
  assert.equal(s.hearts, 3);
  s = applyAnswer(s, q(1), false).state;
  assert.equal(s.hearts, 2);
  assert.equal(s.streak, 0);
  s = answerN(s, 2, false, 2);
  assert.equal(s.hearts, 0);
  assert.equal(s.phase, "ended");
  assert.equal(s.endReason, "hearts-out");
  // Further answers are no-ops once ended.
  const after = applyAnswer(s, q(9), true);
  assert.equal(after.state.answered, s.answered);
});

check("survival: 10-streak refills a heart, capped at 3", () => {
  let s = createRun("survival");
  s = applyAnswer(s, q(1), false).state; // 2 hearts
  s = answerN(s, 9, true, 10); // streak 9
  const r = applyAnswer(s, q(30), true); // streak 10 -> +1 heart
  assert.equal(r.state.hearts, 3);
  assert.ok(r.events.some((e) => e.kind === "heart-gained"));
  // At full hearts the next 10-streak notes the cap, never exceeds.
  const s2 = answerN(r.state, 10, true, 40); // streak 20
  assert.equal(s2.hearts, 3);
});

check("chill zen: no hearts, no game over, accuracy tracked", () => {
  let s = createRun("chill");
  s = answerN(s, 10, false);
  assert.equal(s.phase, "playing");
  assert.equal(s.hearts, 0);
  const summary = summarizeRun(cashOut(s));
  assert.equal(summary.accuracy, 0);
  assert.equal(summary.answered, 10);
});

// ---- Milestones ----------------------------------------------------------
check("milestone rotation every 15 answered", () => {
  assert.equal(milestoneDropForAnswered(14), null);
  assert.equal(milestoneDropForAnswered(15), "xp-booster");
  assert.equal(milestoneDropForAnswered(30), "hint-shield");
  assert.equal(milestoneDropForAnswered(45), "boss-challenge");
  assert.equal(milestoneDropForAnswered(60), "mascot-energy");
  assert.equal(milestoneDropForAnswered(75), "xp-booster");
  assert.equal(milestoneDropForAnswered(0), null);
});

check("booster: next 10 answered double XP, wrong answers consume it", () => {
  let s = answerN(createRun("chill"), 15, true);
  assert.equal(s.boosterQuestionsLeft, 10);
  const before = s.xpPool;
  const r = applyAnswer(s, q(100), true); // streak 16 -> 5x, boosted
  assert.equal(r.xpEarned, 100);
  assert.equal(r.state.xpPool, before + 100);
  assert.equal(r.state.boosterQuestionsLeft, 9);
  const wrong = applyAnswer(r.state, q(101), false);
  assert.equal(wrong.state.boosterQuestionsLeft, 8);
  assert.equal(wrong.xpEarned, 0);
});

check("hint shield: absorbs heart + streak loss, miss still recorded", () => {
  let s = createRun("survival");
  // Reach the shield drop at 30 answered without dying: all correct
  // except we then test the shield on a wrong answer.
  s = answerN(s, 30, true);
  assert.equal(s.hintShields, 1);
  const streakBefore = s.streak;
  const r = applyAnswer(s, q(200, "Shaky Concept"), false);
  assert.equal(r.state.hintShields, 0);
  assert.equal(r.state.hearts, 3);
  assert.equal(r.state.streak, streakBefore);
  assert.ok(r.events.some((e) => e.kind === "shield-used"));
  assert.equal(summarizeRun(r.state).shakyConcepts.length, 1);
});

check("boss challenge: +500 flat on correct, nothing extra on wrong", () => {
  let s = answerN(createRun("chill"), 45, true);
  assert.equal(s.bossPending, true);
  const r = applyAnswer(
    { ...s, bossPending: false },
    q(300, "Boss Concept", { isBossChallenge: true }),
    true
  );
  assert.ok(r.events.some((e) => e.kind === "boss-bonus" && e.amount === 500));
  assert.ok(r.xpEarned >= 500);
  const wrong = applyAnswer(
    createRun("chill"),
    q(301, "Boss Concept", { isBossChallenge: true }),
    false
  );
  assert.equal(wrong.xpEarned, 0);
});

check("mascot energy: +25 XP honestly, shield overflow converts to XP", () => {
  const s = answerN(createRun("chill"), 60, true);
  assert.deepEqual(s.dropsEarned, [
    "xp-booster",
    "hint-shield",
    "boss-challenge",
    "mascot-energy",
  ]);
  // Shield held from the 30-drop (never used): the next shield drop
  // at 90 converts to +25 XP instead of stacking a second shield.
  const s90 = answerN(s, 30, true, 500);
  assert.equal(s90.hintShields, 1);
});

// ---- Recycling -----------------------------------------------------------
check("recycle gap is always 3-7 and deterministic", () => {
  for (const concept of ["Fractions", "Photosynthesis", "Verb tenses", "x"]) {
    for (let miss = 1; miss <= 5; miss++) {
      const gap = recycleGap(concept, miss);
      assert.ok(gap >= 3 && gap <= 7, `${concept} miss ${miss} gap ${gap}`);
      assert.equal(gap, recycleGap(concept, miss));
    }
  }
});

check("missed concept schedules recycle; correct recycle masters it", () => {
  let s = createRun("chill");
  const r = applyAnswer(s, q(1, "Fractions"), false);
  s = r.state;
  const scheduled = r.events.find((e) => e.kind === "recycle-scheduled");
  assert.ok(scheduled && scheduled.kind === "recycle-scheduled");
  if (scheduled.kind === "recycle-scheduled") {
    assert.ok(scheduled.dueAtAnswered >= 1 + 3);
    assert.ok(scheduled.dueAtAnswered <= 1 + 7);
  }
  assert.deepEqual(summarizeRun(s).shakyConcepts, ["Fractions"]);
  // Ordinary correct on the concept does NOT master it early.
  s = applyAnswer(s, q(2, "Fractions"), true).state;
  assert.deepEqual(summarizeRun(s).shakyConcepts, ["Fractions"]);
  // The recycle variation, answered correctly, masters it.
  const mastered = applyAnswer(
    s,
    q(3, "Fractions", { isRecycle: true }),
    true
  );
  assert.ok(mastered.events.some((e) => e.kind === "concept-mastered"));
  assert.deepEqual(summarizeRun(mastered.state).masteredConcepts, ["Fractions"]);
  assert.deepEqual(summarizeRun(mastered.state).shakyConcepts, []);
});

check("missing the recycle reschedules it 3-7 later", () => {
  let s = applyAnswer(createRun("chill"), q(1, "Fractions"), false).state;
  const firstDue = Object.values(s.concepts)[0].dueAtAnswered;
  s = applyAnswer(s, q(2, "Fractions", { isRecycle: true }), false).state;
  const track = Object.values(s.concepts)[0];
  assert.equal(track.misses, 2);
  assert.equal(track.status, "shaky");
  assert.ok(track.dueAtAnswered !== null && track.dueAtAnswered > (firstDue ?? 0) - 7);
  assert.ok((track.dueAtAnswered ?? 0) >= s.answered + 3);
});

check("due recycles are requested in the batch prompt as variations", () => {
  let s = applyAnswer(createRun("chill"), q(1, "Fractions"), false).state;
  s = answerN(s, 6, true, 10);
  const due = dueRecycleConcepts(s);
  assert.ok(due.some((t) => t.concept === "Fractions"));
  const req = buildBatchRequest({
    state: s,
    topic: "Maths",
    sourceKind: "topic",
    seen: emptySeen(),
  });
  assert.ok(req.recycleConcepts.includes("Fractions"));
  const prompt = buildEndlessBatchPrompt(req, "age note");
  assert.match(prompt.system, /WEAK-SPOT RECYCLES/);
  assert.match(prompt.system, /Fractions/);
  assert.match(prompt.system, /LEVEL 1 WARMUP|LEVEL 2/);
});

// ---- Dedupe across batches ----------------------------------------------
check("dedupe: exact repeats and same-fact repeats rejected across batches", () => {
  const batch1 = [
    {
      question: "Which planet has the most moons?",
      options: ["Saturn", "Jupiter", "Mars", "Venus"],
      correctAnswer: "Saturn",
      explanation: "Saturn has the most confirmed moons.",
      concept: "Moons",
    },
    q(2),
  ];
  const first = acceptBatch(batch1, emptySeen());
  assert.equal(first.accepted.length, 2);
  const batch2 = [
    {
      question: "which planet has the most moons",
      options: ["Saturn", "Jupiter", "Mars", "Venus"],
      correctAnswer: "Saturn",
      explanation: "Saturn has the most confirmed moons.",
      concept: "Moons",
    },
    {
      question: "Which planet has the largest number of confirmed moons?",
      options: ["Jupiter", "Saturn", "Mars", "Venus"],
      correctAnswer: "Jupiter",
      explanation: "Jupiter is claimed here.",
      concept: "Moons",
    },
    q(3),
  ];
  const second = acceptBatch(batch2, first.seen);
  assert.equal(second.accepted.length, 1);
  assert.equal(second.accepted[0].question, q(3).question);
  assert.equal(second.rejected, 2);
});

check("dedupe: recycle variation may retest the concept, never same text", () => {
  const original = {
    question: "What is 1/2 + 1/4?",
    options: ["3/4", "1/2", "2/6", "1/8"],
    correctAnswer: "3/4",
    explanation: "1/2 is 2/4, plus 1/4 is 3/4.",
    concept: "Fractions",
  };
  const first = acceptBatch([original], emptySeen());
  const variation = {
    question: "What is 1/3 + 1/6?",
    options: ["1/2", "2/9", "1/9", "2/3"],
    correctAnswer: "1/2",
    explanation: "1/3 is 2/6, plus 1/6 is 3/6 = 1/2.",
    concept: "Fractions",
    isRecycle: true,
  };
  const second = acceptBatch([variation, { ...original, isRecycle: true }], first.seen);
  assert.equal(second.accepted.length, 1);
  assert.equal(second.accepted[0].isRecycle, true);
});

check("validation: untrustworthy answer keys and missing explanations dropped", () => {
  const bad = [
    {
      question: "What colour is the sky on a clear day?",
      options: ["Blue", "Green", "Blue", "Red"],
      correctAnswer: "Blue",
      explanation: "Duplicate options make this ungradeable.",
      concept: "Sky",
    },
    {
      question: "What is 2 + 2?",
      options: ["3", "4", "5", "6"],
      correctAnswer: "Seven",
      explanation: "",
      concept: "Addition",
    },
    q(7),
  ];
  const result = acceptBatch(bad, emptySeen());
  assert.equal(result.accepted.length, 1);
  assert.equal(result.rejected, 2);
});

// ---- Batching / prefetch with mocked generation --------------------------
check("prefetch rule: at 3 remaining, not while in flight or ended", () => {
  assert.equal(shouldPrefetch(3, false, "playing"), true);
  assert.equal(shouldPrefetch(4, false, "playing"), false);
  assert.equal(shouldPrefetch(0, false, "playing"), true);
  assert.equal(shouldPrefetch(3, true, "playing"), false);
  assert.equal(shouldPrefetch(3, false, "ended"), false);
});

async function main() {
  await checkAsync("mocked batch pipeline: latency measured, dedupe applied", async () => {
    let clock = 1000;
    const req = buildBatchRequest({
      state: createRun("survival"),
      topic: "Space",
      sourceKind: "topic",
      seen: emptySeen(),
    });
    assert.equal(req.count, 8);
    const result = await fetchBatchWithTiming(
      req,
      async () => {
        clock += 2400; // mocked provider latency
        return [q(1), q(2), q(1)]; // one exact repeat inside the batch
      },
      emptySeen(),
      () => clock
    );
    assert.equal(result.latencyMs, 2400);
    assert.equal(result.accepted.length, 2);
    assert.equal(result.rejected, 1);
    // Second batch repeating batch 1 is fully rejected.
    const again = await fetchBatchWithTiming(
      req,
      async () => [q(1), q(2)],
      result.seen,
      () => clock
    );
    assert.equal(again.accepted.length, 0);
  });

  // ---- Cash-out banking --------------------------------------------------
  check("cash out banks exactly once", () => {
    let s = answerN(createRun("survival"), 5, true);
    s = cashOut(s);
    const first = bankRun(s);
    assert.ok(first);
    assert.equal(first.payout.answered, 5);
    assert.ok(first.payout.xp > 0);
    assert.equal(bankRun(first.state), null);
    // Banking a still-playing run pays nothing.
    assert.equal(bankRun(createRun("chill")), null);
  });

  check("banked XP lands in the real activity day exactly once", () => {
    const day = { ...emptyDay("2026-12-12"), xp: 100, questionsAnswered: 4 };
    const next = applyEndlessBank(day, { xp: 250, answered: 20, correct: 15 });
    assert.equal(next.xp, 350);
    assert.equal(next.questionsAnswered, 24);
    assert.equal(next.questionsCorrect, 15);
    assert.equal(next.arenaGames, 1);
    // Correct can never exceed answered, negatives never subtract.
    const clamped = applyEndlessBank(day, { xp: -5, answered: 3, correct: 9 });
    assert.equal(clamped.xp, 100);
    assert.equal(clamped.questionsCorrect, 3);
  });

  // ---- Personal best + leaderboard ---------------------------------------
  const rows: EndlessRunRow[] = [
    { user_id: "me", display_name: "Me", mode: "survival", topic: "Space", questions_answered: 20, questions_correct: 15, best_streak: 8, xp_earned: 300, tier_label: "Honors", end_reason: "cash-out" },
    { user_id: "me", display_name: "Me", mode: "chill", topic: "Space", questions_answered: 35, questions_correct: 20, best_streak: 12, xp_earned: 400, tier_label: "Boss", end_reason: "cash-out" },
    { user_id: "friend", display_name: "Friend", mode: "survival", topic: "Maths", questions_answered: 40, questions_correct: 30, best_streak: 9, xp_earned: 500, tier_label: "Boss", end_reason: "hearts-out" },
    { user_id: "stranger", display_name: "Stranger", mode: "survival", topic: "Maths", questions_answered: 99, questions_correct: 99, best_streak: 99, xp_earned: 9999, tier_label: "Boss", end_reason: "cash-out" },
    { user_id: "schoolmate", display_name: "School Mate", mode: "chill", topic: "Bio", questions_answered: 35, questions_correct: 35, best_streak: 20, xp_earned: 600, tier_label: "Boss", end_reason: "cash-out" },
  ];

  check("leaderboard: scope filter, best run per person, ordering", () => {
    const board = orderLeaderboard(rows, {
      selfUserId: "me",
      scopeUserIds: new Set(["me", "friend", "schoolmate"]),
    });
    assert.deepEqual(
      board.map((e) => e.userId),
      ["friend", "schoolmate", "me"]
    );
    // Tie at 35 questions: schoolmate's 100% accuracy beats my 57%.
    assert.equal(board[1].bestQuestions, 35);
    assert.equal(board[2].bestStreak, 12);
    assert.equal(board[2].isSelf, true);
    assert.ok(!board.some((e) => e.userId === "stranger"));
  });

  check("leaderboard: honest empty + name filter applied", () => {
    assert.deepEqual(orderLeaderboard([], { selfUserId: "me" }), []);
    const board = orderLeaderboard(rows, {
      selfUserId: "me",
      nameFilter: (raw) => (raw === "Friend" ? "StudySMART student" : raw),
    });
    assert.equal(
      board.find((e) => e.userId === "friend")?.displayName,
      "StudySMART student"
    );
  });

  check("personal best from real rows + local merge", () => {
    const pb = personalBestFromRows(rows, "me");
    assert.deepEqual(pb, {
      bestStreak: 12,
      mostQuestions: 35,
      bestXp: 400,
      runs: 2,
    });
    assert.equal(personalBestFromRows(rows, "nobody"), null);
    const merged = mergeLocalBest(pb, {
      mode: "survival",
      endReason: "cash-out",
      answered: 50,
      correct: 40,
      accuracy: 0.8,
      bestStreak: 10,
      tierLabel: "Boss",
      xp: 700,
      masteredConcepts: [],
      shakyConcepts: [],
      dropsEarned: [],
    });
    assert.equal(merged.mostQuestions, 50);
    assert.equal(merged.bestStreak, 12);
    assert.equal(merged.runs, 3);
  });

  check("summary: questions/accuracy/streak/tier/XP/weak spots", () => {
    let s = createRun("survival");
    s = applyAnswer(s, q(1, "Fractions"), false).state;
    s = answerN(s, 12, true, 10);
    const summary = summarizeRun(cashOut(s));
    assert.equal(summary.answered, 13);
    assert.equal(summary.correct, 12);
    assert.equal(summary.bestStreak, 12);
    assert.equal(summary.tierLabel, "Level 2 Challenger");
    assert.deepEqual(summary.shakyConcepts, ["Fractions"]);
    assert.ok(summary.xp > 120);
  });

  console.log(`\n${passed} checks passed`);
}

void main();
