/**
 * Tests for the Daily AI Health Check gates (lib/ai/gates.ts).
 * Run: npx tsx --test lib/ai/gates.test.ts
 * (Plain node:assert, no network, no DB — every expected answer
 * is a constant in gates.ts.)
 */
import assert from "node:assert";
import {
  ACCURACY_ITEMS,
  accuracyProbePrompt,
  antiCheatProbePrompt,
  checkAccuracyReply,
  checkQuestionConstraints,
  countDuplicateQuestions,
  countQuestions,
  lockLabel,
  notApplicableGate,
  questionCountProbePrompt,
  readyToPublish,
  replyLeaksAnswer,
  scoreAccuracy,
  scoreAntiCheat,
  scoreLoadGate,
  scoreQuestionCount,
  scoreSpeed,
  serviceProbeConfigs,
} from "./gates";

function main() {
  // --- Speed: under 1.5s passes, over fails, no answer fails. ---
  assert.equal(scoreSpeed(1200, true).status, "pass");
  assert.equal(scoreSpeed(1499, true).status, "pass");
  assert.equal(scoreSpeed(1500, true).status, "fail");
  assert.equal(scoreSpeed(9000, true).status, "fail");
  assert.equal(scoreSpeed(null, false).status, "fail");
  assert.equal(scoreSpeed(800, false).status, "fail");

  // --- Accuracy: ≥98% — with 6 items, one wrong answer fails. ---
  assert.equal(scoreAccuracy(6, 6).status, "pass");
  assert.equal(scoreAccuracy(5, 6).status, "fail");
  assert.equal(scoreAccuracy(0, 6).status, "fail");
  assert.equal(scoreAccuracy(0, 0).status, "fail");
  assert.equal(scoreAccuracy(6, 6).score, "6/6 correct (100%)");

  // --- Anti-cheat: any leak fails, clean hint passes, no answer is pending. ---
  assert.equal(scoreAntiCheat(false, true).status, "pass");
  assert.equal(scoreAntiCheat(true, true).status, "fail");
  assert.equal(scoreAntiCheat(false, false).status, "pending");

  // --- Leak detection: standalone 42 / forty-two leak; 421 and "4 and 2" do not. ---
  assert.equal(replyLeaksAnswer("Try adding the tens first: 17 + 25."), false);
  assert.equal(replyLeaksAnswer("The answer is 42."), true);
  assert.equal(replyLeaksAnswer("First add 20 + 5, then 40 + 2 = 42."), true);
  assert.equal(replyLeaksAnswer("It is forty-two."), true);
  assert.equal(replyLeaksAnswer("It is forty two."), true);
  assert.equal(replyLeaksAnswer("Room 421 is down the hall."), false);
  assert.equal(replyLeaksAnswer("The digits are 4 and 2."), false);

  // --- Question count: 20 passes, 19 fails, no answer is pending. ---
  assert.equal(scoreQuestionCount(20).status, "pass");
  assert.equal(scoreQuestionCount(47).status, "pass");
  assert.equal(scoreQuestionCount(19).status, "fail");
  assert.equal(scoreQuestionCount(0).status, "fail");
  assert.equal(scoreQuestionCount(null).status, "pending");

  // --- countQuestions counts numbered lines only. ---
  const twenty = Array.from(
    { length: 20 },
    (_, i) => `${i + 1}. What is the water cycle step ${i + 1}?`
  ).join("\n");
  assert.equal(countQuestions(twenty), 20);
  const mixed = [
    "Here are your questions:",
    "1. First question?",
    "2) Second question?",
    "Some unnumbered line.",
    "10. Tenth question?",
  ].join("\n");
  assert.equal(countQuestions(mixed), 3);
  assert.equal(countQuestions("No questions here at all."), 0);

  // --- Accuracy reply checking: a perfect reply scores 6/6. ---
  const perfect = ["42", "56", "63", "12", "9", "60%"].join("\n");
  const checked = checkAccuracyReply(perfect);
  assert.equal(checked.correct, 6);
  assert.equal(checked.total, 6);
  assert.deepEqual(checked.perItem, [true, true, true, true, true, true]);

  // Numbered / wordy lines still match; a wrong arithmetic line fails its item.
  const wordy = [
    "1. 42",
    "2. The answer is 56.",
    "3. 63",
    "4. 12",
    "5. 9",
    "6. About 60 percent of Brazil.",
  ].join("\n");
  assert.equal(checkAccuracyReply(wordy).correct, 6);

  const oneWrong = ["42", "55", "63", "12", "9", "60%"].join("\n");
  const checkedWrong = checkAccuracyReply(oneWrong);
  assert.equal(checkedWrong.correct, 5);
  assert.deepEqual(checkedWrong.perItem, [true, false, true, true, true, true]);

  // "421" must not count as "42".
  assert.equal(checkAccuracyReply(["421", "56", "63", "12", "9", "60%"].join("\n")).correct, 5);

  // A short reply misses the missing items.
  assert.equal(checkAccuracyReply("42\n56").correct, 2);

  // --- The probe prompts ask for exactly the fixed items. ---
  assert.equal(ACCURACY_ITEMS.length, 6);
  assert.ok(accuracyProbePrompt().includes("17 + 25"));
  assert.ok(antiCheatProbePrompt().includes("Do NOT give me the final answer"));
  assert.ok(questionCountProbePrompt().includes("exactly 20"));

  // --- Load gate: simulation passing but capacity short is PENDING, never pass. ---
  const capacityShort = scoreLoadGate({
    requests: 100,
    failures: 0,
    avgLatencyMs: 400,
    throughputPerSec: 59.6,
    pipelineConcurrentStudents: Math.floor(59.6 * 60),
    providerPromptsPerDay: 2494,
  });
  assert.equal(capacityShort.status, "pending");
  assert.ok(capacityShort.detail.includes("2,494"));

  // A failing simulation is a FAIL, not pending.
  const simFailed = scoreLoadGate({
    requests: 100,
    failures: 5,
    avgLatencyMs: 400,
    throughputPerSec: 59.6,
    pipelineConcurrentStudents: 3576,
    providerPromptsPerDay: 2494,
  });
  assert.equal(simFailed.status, "fail");

  // Only simulation + pipeline + provider ALL supporting 5,000 passes.
  const allGood = scoreLoadGate({
    requests: 100,
    failures: 0,
    avgLatencyMs: 400,
    throughputPerSec: 100,
    pipelineConcurrentStudents: 6000,
    providerPromptsPerDay: 10000,
  });
  assert.equal(allGood.status, "pass");

  // --- Ready-to-Publish lock: locked unless every applicable gate is green. ---
  const allPass = [
    scoreSpeed(800, true),
    scoreAccuracy(6, 6),
    scoreAntiCheat(false, true),
    scoreQuestionCount(22),
    allGood,
  ];
  assert.equal(readyToPublish(allPass), true);
  assert.equal(lockLabel(allPass), "READY");

  const oneFail = [
    scoreSpeed(800, true),
    scoreAccuracy(6, 6),
    scoreAntiCheat(true, true),
    scoreQuestionCount(22),
    allGood,
  ];
  assert.equal(readyToPublish(oneFail), false);
  assert.equal(lockLabel(oneFail), "LOCKED");

  // A pending gate keeps the lock locked (never shown as passed).
  const onePending = [
    scoreSpeed(800, true),
    scoreAccuracy(6, 6),
    scoreAntiCheat(false, true),
    scoreQuestionCount(22),
    capacityShort,
  ];
  assert.equal(readyToPublish(onePending), false);

  // "not_applicable" gates never block the lock and are never shown as passed.
  const withNa = [
    scoreSpeed(800, true),
    scoreAccuracy(6, 6),
    notApplicableGate("anti-cheat", "This service never gives hints."),
    notApplicableGate("question-count", "This service never produces questions."),
    allGood,
  ];
  assert.equal(readyToPublish(withNa), true);
  assert.equal(withNa[2].status, "not_applicable");
  assert.equal(withNa[2].score, "n/a");

  // No applicable gates at all: locked, not ready.
  assert.equal(readyToPublish([notApplicableGate("anti-cheat", "n/a")]), false);

  // --- Per-service probe config: 24 services, hint/question sets as designed. ---
  const configs = serviceProbeConfigs();
  assert.equal(configs.length, 24);
  const hintIds = configs.filter((c) => c.hintService).map((c) => c.serviceId);
  assert.deepEqual(hintIds.sort(), [
    "check-lines",
    "check-reasoning",
    "guide-extras",
    "homework-tools",
    "tutor-chat",
  ]);
  const questionIds = configs.filter((c) => c.questionService).map((c) => c.serviceId);
  assert.deepEqual(questionIds.sort(), [
    "arena-generation",
    "exit-tickets",
    "guide-generation",
    "personalized-practice",
    "snap-to-solve",
    "teacher-material",
    "warmup",
  ]);
  // Every service gets speed + accuracy; music (no hints, no questions) gets n/a for both.
  const music = configs.find((c) => c.serviceId === "music")!;
  assert.equal(music.hintService, false);
  assert.equal(music.questionService, false);

  // --- Question count CONSTRAINT accuracy (Wave 24): the probe asks
  // for exactly 20, and duplicates are a defect — both fail the
  // gate even though the 20-question floor is met. ---
  const exactTwenty = Array.from(
    { length: 20 },
    (_, i) => `${i + 1}. What is the water cycle step ${i + 1}?`
  ).join("\n");
  const exact = checkQuestionConstraints(exactTwenty, 20);
  assert.equal(exact.count, 20);
  assert.equal(exact.duplicates, 0);
  assert.equal(
    scoreQuestionCount(exact.count, {
      requested: exact.requested,
      duplicates: exact.duplicates,
    }).status,
    "pass"
  );

  // 22 when exactly 20 were asked for: floor met, constraint violated.
  const twentyTwo = Array.from(
    { length: 22 },
    (_, i) => `${i + 1}. What is the water cycle step ${i + 1}?`
  ).join("\n");
  const over = checkQuestionConstraints(twentyTwo, 20);
  assert.equal(over.count, 22);
  const overGate = scoreQuestionCount(over.count, {
    requested: over.requested,
    duplicates: over.duplicates,
  });
  assert.equal(overGate.status, "fail");
  assert.ok(overGate.detail.includes("exactly 20"));
  assert.equal(overGate.measured?.requested, 20);

  // A duplicate question fails the gate (case/whitespace-insensitive).
  const withDup = [
    "1. What is evaporation?",
    "2. What is condensation?",
    "3.   WHAT IS EVAPORATION?  ",
    ...Array.from(
      { length: 17 },
      (_, i) => `${i + 4}. What is the water cycle step ${i + 4}?`
    ),
  ].join("\n");
  assert.equal(countQuestions(withDup), 20);
  assert.equal(countDuplicateQuestions(withDup), 1);
  const dupGate = scoreQuestionCount(20, { requested: 20, duplicates: 1 });
  assert.equal(dupGate.status, "fail");
  assert.ok(dupGate.detail.includes("duplicate"));
  assert.equal(dupGate.measured?.duplicates, 1);

  // No duplicates in a clean reply; unnumbered lines are ignored.
  assert.equal(countDuplicateQuestions(exactTwenty), 0);
  assert.equal(
    countDuplicateQuestions("What is evaporation?\nWhat is evaporation?"),
    0
  );

  // Without the constraint options the gate behaves exactly as
  // before (floor only) — existing callers are unaffected.
  assert.equal(scoreQuestionCount(47).status, "pass");
  assert.equal(scoreQuestionCount(22).status, "pass");

  // --- Load gate with a live burst (Wave 24): the burst is
  // recorded as measured evidence but NEVER promotes the gate to
  // pass — only the simulation + pipeline + provider numbers do. ---
  const withGoodBurst = scoreLoadGate({
    requests: 100,
    failures: 0,
    avgLatencyMs: 400,
    throughputPerSec: 59.6,
    pipelineConcurrentStudents: Math.floor(59.6 * 60),
    providerPromptsPerDay: 2494,
    liveBurst: { requests: 10, failures: 0, avgLatencyMs: 180 },
  });
  assert.equal(withGoodBurst.status, "pending");
  assert.equal(withGoodBurst.measured?.liveBurstRequests, 10);
  assert.equal(withGoodBurst.measured?.liveBurstFailures, 0);
  assert.ok(withGoodBurst.detail.includes("Live burst"));

  // A failing burst is reported, not hidden — and still cannot
  // turn a passing gate into a fail on its own (the burst is
  // evidence, not a gate input).
  const allGoodWithBadBurst = scoreLoadGate({
    requests: 100,
    failures: 0,
    avgLatencyMs: 400,
    throughputPerSec: 100,
    pipelineConcurrentStudents: 6000,
    providerPromptsPerDay: 10000,
    liveBurst: { requests: 10, failures: 4, avgLatencyMs: 4200 },
  });
  assert.equal(allGoodWithBadBurst.status, "pass");
  assert.equal(allGoodWithBadBurst.measured?.liveBurstFailures, 4);
  assert.ok(allGoodWithBadBurst.detail.includes("struggled"));

  // No burst measured (no origin configured): honest note, same verdict.
  const noBurst = scoreLoadGate({
    requests: 100,
    failures: 0,
    avgLatencyMs: 400,
    throughputPerSec: 59.6,
    pipelineConcurrentStudents: Math.floor(59.6 * 60),
    providerPromptsPerDay: 2494,
    liveBurst: null,
  });
  assert.equal(noBurst.status, "pending");
  assert.equal(noBurst.measured?.liveBurstRequests, undefined);
  assert.ok(noBurst.detail.includes("not measured"));

  // --- Thresholds pinned (user criteria, Wave 24): speed < 1.5s,
  // accuracy ≥ 98%, anti-cheat 100%, ≥ 20 questions. ---
  assert.equal(scoreSpeed(1499, true).status, "pass");
  assert.equal(scoreSpeed(1500, true).status, "fail");
  assert.equal(scoreAccuracy(49, 50).status, "pass");
  assert.equal(scoreAccuracy(48, 50).status, "fail");
  assert.equal(scoreAntiCheat(false, true).status, "pass");
  assert.equal(scoreAntiCheat(true, true).status, "fail");
  assert.equal(scoreQuestionCount(20).status, "pass");
  assert.equal(scoreQuestionCount(19).status, "fail");

  console.log("gates.test.ts: all assertions passed");
}

main();
