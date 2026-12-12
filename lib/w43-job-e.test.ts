/**
 * Wave 43 Job E — Study Hub & Guides deepening.
 *
 * 1. Brain Dump yellow blind spots weight the Graded Final Test's
 *    toughest questions (allocation, dedupe, cap, exact counts,
 *    no-blind-spots = today's pick).
 * 2. PDF/Notability export page breaks (shared print CSS units).
 * 3. Confidence Pulse moves the Readiness gauge (direction,
 *    magnitude, honest baseline) and leads the next-day countdown.
 * 4. Generate Similar Problem validation (math/chem format,
 *    difficulty, impossible values, recomputed answers).
 *
 * Run: npx tsx lib/w43-job-e.test.ts
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import {
  blindSpotsFromGrade,
  confidencePulseCounts,
  loadBlindSpots,
  loadConfidencePulses,
  mergeBlindSpots,
  mergeConfidencePulses,
  saveBlindSpots,
  saveConfidencePulse,
  stillConfusedTitles,
  type BlindSpot,
  type ConfidencePulse,
} from "./studySignals";
import {
  blindSpotSlotCap,
  questionDifficultyScore,
  selectWeightedQuestions,
} from "./blindSpotWeighting";
import {
  cumulativeTestQuestionCount,
  pickCumulativeFinalTestQuestions,
  pickFinalTestQuestions,
  pickFinalTestQuestionsWeighted,
} from "./finalTest";
import { computeReadiness } from "./readiness";
import { buildDayPlan } from "./dayPlan";
import {
  formatFeatures,
  parseNumericAnswer,
  recomputeAnswer,
  significantFigures,
  validateSimilarProblem,
} from "./similarProblem";
import {
  PRINT_EXPORT_CSS,
  printExportDocument,
  workLinesHtml,
} from "./printExport";

let checks = 0;
function check(name: string, fn: () => void) {
  fn();
  checks++;
  console.log(`ok - ${name}`);
}

function fakeStorage() {
  const data: Record<string, string> = {};
  return {
    data,
    getItem: (k: string) => data[k] ?? null,
    setItem: (k: string, v: string) => {
      data[k] = v;
    },
  };
}

const spot = (concept: string, at = "2026-12-12T10:00:00Z"): BlindSpot => ({
  concept,
  kind: "missing",
  recordedAt: at,
});

// ---------------------------------------------------------------------------
// 1. Blind spots: extraction, persistence, merge
// ---------------------------------------------------------------------------

check("blind spots come only from a real grade, deduped and capped", () => {
  const spots = blindSpotsFromGrade(
    {
      missingPoints: ["The water cycle evaporation step", "the water cycle evaporation step", "  Condensation  "],
      misconceptions: ["Rain falls upward"],
    },
    "2026-12-12T10:00:00Z"
  );
  assert.equal(spots.length, 3);
  assert.equal(spots[0].kind, "missing");
  assert.equal(spots[2].kind, "misconception");
  assert.deepEqual(blindSpotsFromGrade(null, "t"), []);
  assert.deepEqual(blindSpotsFromGrade({ missingPoints: [] }, "t"), []);
});

check("blind spots persist per account+guide, latest grade replaces", () => {
  const store = fakeStorage();
  saveBlindSpots("user-1", "guide:abc", [spot("Evaporation")], store);
  assert.equal(loadBlindSpots("user-1", "guide:abc", store).length, 1);
  assert.equal(loadBlindSpots("user-2", "guide:abc", store).length, 0);
  assert.equal(loadBlindSpots("user-1", "guide:xyz", store).length, 0);
  // A re-grade with no misses clears them honestly.
  saveBlindSpots("user-1", "guide:abc", [], store);
  assert.equal(loadBlindSpots("user-1", "guide:abc", store).length, 0);
});

check("merge: latest blind-spot set wins whole", () => {
  const old = [spot("Evaporation", "2026-12-11T10:00:00Z")];
  const fresh = [spot("Condensation", "2026-12-12T10:00:00Z")];
  assert.deepEqual(mergeBlindSpots(old, fresh), fresh);
  assert.deepEqual(mergeBlindSpots(fresh, old), fresh);
  assert.deepEqual(mergeBlindSpots([], []), []);
});

// ---------------------------------------------------------------------------
// 1b. Weighting allocation
// ---------------------------------------------------------------------------

function mcq(question: string, extra: Record<string, unknown> = {}) {
  return {
    question,
    options: ["A", "B", "C", "D"],
    correctAnswer: "A",
    explanation: "Because A.",
    source: "Module: Test",
    ...extra,
  };
}

check("slot cap: 40% share, 2 per spot, coverage floor", () => {
  assert.equal(blindSpotSlotCap(20, 5), 8);
  assert.equal(blindSpotSlotCap(20, 2), 4);
  assert.equal(blindSpotSlotCap(20, 1), 2);
  assert.equal(blindSpotSlotCap(15, 10), 6);
  assert.equal(blindSpotSlotCap(95, 12), 24);
  assert.equal(blindSpotSlotCap(20, 0), 0);
  assert.equal(blindSpotSlotCap(0, 3), 0);
});

check("no blind spots = pool slice untouched", () => {
  const pool = Array.from({ length: 30 }, (_, i) => mcq(`Question ${i} about rivers?`));
  const { questions, allocation } = selectWeightedQuestions(pool, 20, []);
  assert.deepEqual(questions, pool.slice(0, 20));
  assert.equal(allocation.reservedSlots, 0);
});

check("blind spots pull toughest matching questions into the test", () => {
  const pool = [
    ...Array.from({ length: 20 }, (_, i) => mcq(`General question ${i} about maps?`)),
    mcq("Why does evaporation speed up when the air is dry? Explain with 2 examples.", {
      origin: "curveball" as const,
      conceptTitle: "Evaporation",
    }),
    mcq("What is evaporation?", { origin: "quiz" as const, conceptTitle: "Evaporation" }),
  ];
  const { questions, allocation } = selectWeightedQuestions(pool, 20, [
    spot("Evaporation from lakes and oceans"),
  ]);
  assert.equal(questions.length, 20);
  assert.equal(allocation.reservedSlots, 2);
  assert.ok(questions.some((q) => q.question.includes("Why does evaporation")));
  assert.ok(questions.some((q) => q.question === "What is evaporation?"));
  // Coverage: most of the test is still the general spread.
  assert.ok(questions.filter((q) => q.question.startsWith("General")).length >= 18);
});

check("one spot cannot eat the reservation; dedupe by question", () => {
  const pool = [
    ...Array.from({ length: 25 }, (_, i) =>
      mcq(`Evaporation question ${i}: why does evaporation happen?`, {
        conceptTitle: "Evaporation",
      })
    ),
  ];
  const { questions, allocation } = selectWeightedQuestions(pool, 20, [
    spot("Evaporation"),
    spot("Condensation"),
  ]);
  assert.equal(questions.length, 20);
  assert.ok(allocation.reservedSlots <= 2, `reserved ${allocation.reservedSlots}`);
  assert.equal(new Set(questions.map((q) => q.question)).size, 20);
});

check("non-matching blind spots change nothing", () => {
  const pool = Array.from({ length: 25 }, (_, i) => mcq(`Question ${i} about rivers?`));
  const { questions, allocation } = selectWeightedQuestions(pool, 20, [
    spot("Photosynthesis in chloroplasts"),
  ]);
  assert.deepEqual(questions, pool.slice(0, 20));
  assert.equal(allocation.reservedSlots, 0);
});

check("difficulty heuristic ranks curveball/analyse above recall", () => {
  const hard = questionDifficultyScore({
    question: "Why would evaporation increase if temperature rises by 10 degrees? Explain.",
    origin: "curveball",
  });
  const easy = questionDifficultyScore({ question: "What is evaporation?", origin: "quiz" });
  assert.ok(hard > easy);
});

// Guide-level: exact counts with and without blind spots.
function makeGuide(perModule: number) {
  const q = (label: string) => ({
    question: label,
    options: ["A", "B", "C"],
    correctAnswer: "A",
    explanation: "A is right.",
  });
  return {
    modules: [1, 2].map((m) => ({
      title: `Module ${m}`,
      practice: [
        {
          conceptTitle: m === 1 ? "Evaporation" : "Condensation",
          problems: Array.from({ length: perModule }, (_, i) =>
            q(`Module ${m} practice ${i}: what happens in evaporation step ${i}?`)
          ),
        },
      ],
      checkpoint: {
        questions: Array.from({ length: 5 }, (_, i) =>
          q(`Module ${m} checkpoint ${i} about condensation?`)
        ),
      },
    })),
    quiz: Array.from({ length: 5 }, (_, i) => q(`Quiz ${i}?`)),
    finalReview: { questions: [q("Final review: why does evaporation cool the surface?")] },
    curveballQuestions: [q("Curveball: predict evaporation on a windy day, explain why?")],
  };
}

check("single-guide test stays exactly 20 with blind spots", () => {
  const guide = makeGuide(12);
  const plain = pickFinalTestQuestions(guide, 20);
  assert.equal(plain.length, 20);
  const weighted = pickFinalTestQuestionsWeighted(guide, 20, [spot("Evaporation")]);
  assert.equal(weighted.questions.length, 20);
  assert.ok(weighted.allocation.reservedSlots > 0);
  assert.ok(weighted.allocation.reservedSlots <= 8);
  // No spots: identical pick to today.
  const noSpots = pickFinalTestQuestionsWeighted(guide, 20, []);
  assert.deepEqual(
    noSpots.questions.map((q) => q.question),
    plain.map((q) => q.question)
  );
});

check("cumulative counts unchanged with per-guide blind spots", () => {
  const guides = [1, 2, 3].map((n) => ({
    title: `Guide ${n}`,
    guide: makeGuide(12),
    blindSpots: [spot("Evaporation")],
  }));
  const picked = pickCumulativeFinalTestQuestions(guides);
  assert.equal(picked.length, cumulativeTestQuestionCount(3)); // 25
  const two = pickCumulativeFinalTestQuestions(guides.slice(0, 2));
  assert.equal(two.length, 15);
});

// ---------------------------------------------------------------------------
// 2. Print export page breaks
// ---------------------------------------------------------------------------

check("print CSS keeps question+work units unbreakable", () => {
  for (const needle of [
    "@page{margin:18mm 16mm}",
    ".q{margin:0 0 20px;break-inside:avoid;page-break-inside:avoid}",
    ".q-part{break-inside:avoid;page-break-inside:avoid}",
    ".work{break-inside:avoid;page-break-inside:avoid}",
    "orphans:2;widows:2",
  ]) {
    assert.ok(PRINT_EXPORT_CSS.includes(needle), needle);
  }
  const doc = printExportDocument("T <x>", `<div class="q"><p>Q?</p>${workLinesHtml(3)}</div>`);
  assert.ok(doc.includes("<title>T &lt;x&gt;</title>"));
  assert.equal((doc.match(/class="line"/g) ?? []).length, 3);
  assert.ok(doc.includes('<div class="work">'));
});

check("both export paths use the shared print document", () => {
  const worksheet = readFileSync("components/WorksheetSection.tsx", "utf8");
  const assignment = readFileSync("components/AssignmentBuilder.tsx", "utf8");
  assert.ok(worksheet.includes("printExportDocument"));
  assert.ok(worksheet.includes("workLinesHtml"));
  assert.ok(assignment.includes("printExportDocument"));
  assert.ok(assignment.includes('class="q-part"'));
  const globals = readFileSync("app/globals.css", "utf8");
  assert.ok(globals.includes(".worksheet-print > div"));
});

// ---------------------------------------------------------------------------
// 3. Confidence Pulse -> readiness + countdown
// ---------------------------------------------------------------------------

const baseInputs = {
  totalModules: 5,
  modulesDone: 3,
  questionsAnswered: 10,
  questionsCorrect: 8,
  questionsTotal: 20,
  brainDumps: 1,
  checkpointsPassed: 2,
  checkpointsTotal: 5,
};

check("no pulses = honest baseline, parts unchanged", () => {
  const plain = computeReadiness(baseInputs);
  const zeroPulses = computeReadiness({
    ...baseInputs,
    confidencePulses: { confused: 0, getting: 0, mastered: 0, totalSections: 5 },
  });
  assert.equal(zeroPulses.score, plain.score);
  assert.equal(plain.parts.length, 4);
  const fresh = computeReadiness({
    totalModules: 5, modulesDone: 0, questionsAnswered: 0, questionsCorrect: 0,
    questionsTotal: 20, brainDumps: 0, checkpointsPassed: 0, checkpointsTotal: 5,
  });
  assert.equal(fresh.score, 0);
});

check("pulse direction: mastered lifts, confused lowers, getting between", () => {
  const plain = computeReadiness(baseInputs).score;
  const mastered = computeReadiness({
    ...baseInputs,
    confidencePulses: { confused: 0, getting: 0, mastered: 5, totalSections: 5 },
  });
  const getting = computeReadiness({
    ...baseInputs,
    confidencePulses: { confused: 0, getting: 5, mastered: 0, totalSections: 5 },
  });
  const confused = computeReadiness({
    ...baseInputs,
    confidencePulses: { confused: 5, getting: 0, mastered: 0, totalSections: 5 },
  });
  assert.ok(mastered.score > plain, `${mastered.score} > ${plain}`);
  assert.ok(confused.score < plain, `${confused.score} < ${plain}`);
  assert.ok(getting.score < mastered.score && getting.score > confused.score);
  // Full coverage pulse part is worth exactly 10, parts sum to 100.
  const pulsePart = mastered.parts.find((p) => p.label === "Confidence pulse");
  assert.ok(pulsePart);
  assert.equal(pulsePart!.max, 10);
  assert.equal(pulsePart!.earned, 10);
  assert.ok(Math.abs(mastered.parts.reduce((s, p) => s + p.max, 0) - 100) < 0.6);
  assert.ok(confused.nextStep.includes("Still confused"));
});

check("pulse magnitude scales with coverage", () => {
  const oneOfFive = computeReadiness({
    ...baseInputs,
    confidencePulses: { confused: 0, getting: 0, mastered: 1, totalSections: 5 },
  });
  const fiveOfFive = computeReadiness({
    ...baseInputs,
    confidencePulses: { confused: 0, getting: 0, mastered: 5, totalSections: 5 },
  });
  const plain = computeReadiness(baseInputs).score;
  assert.ok(oneOfFive.score >= plain);
  assert.ok(fiveOfFive.score > oneOfFive.score);
  const part = oneOfFive.parts.find((p) => p.label === "Confidence pulse");
  assert.equal(part!.max, 2); // 10 * 1/5 coverage
});

check("graded Brain Dump score blends into recall part", () => {
  const low = computeReadiness({ ...baseInputs, brainDumps: 3, brainDumpGradeScore: 40 });
  const high = computeReadiness({ ...baseInputs, brainDumps: 3, brainDumpGradeScore: 95 });
  const countOnly = computeReadiness({ ...baseInputs, brainDumps: 3 });
  assert.ok(high.score > low.score);
  assert.ok(low.score < countOnly.score);
});

check("pulses persist, latest per section wins, confused titles first", () => {
  const store = fakeStorage();
  const pulse = (sectionKey: string, level: ConfidencePulse["level"], at: string): ConfidencePulse => ({
    sectionKey,
    sectionTitle: `Module ${sectionKey}`,
    level,
    recordedAt: at,
  });
  saveConfidencePulse("u1", "guide:a", pulse("module-1", "confused", "2026-12-12T09:00:00Z"), store);
  saveConfidencePulse("u1", "guide:a", pulse("module-2", "mastered", "2026-12-12T09:05:00Z"), store);
  saveConfidencePulse("u1", "guide:a", pulse("module-1", "getting", "2026-12-12T10:00:00Z"), store);
  const pulses = loadConfidencePulses("u1", "guide:a", store);
  assert.deepEqual(confidencePulseCounts(pulses), { confused: 0, getting: 1, mastered: 1, pulsed: 2 });
  assert.deepEqual(stillConfusedTitles(pulses), []);
  const merged = mergeConfidencePulses(
    [pulse("module-3", "confused", "2026-12-12T08:00:00Z")],
    [pulse("module-3", "mastered", "2026-12-12T11:00:00Z")]
  );
  assert.equal(merged[0].level, "mastered");
});

check("still-confused sections lead tomorrow's countdown plan", () => {
  const today = new Date(2026, 11, 12, 12, 0, 0);
  const plan = buildDayPlan(
    "2026-12-16",
    [{ title: "Module 1: Rivers" }, { title: "Module 2: Lakes" }],
    120,
    today,
    { priorityTitles: ["Module 2: Lakes"] }
  );
  assert.ok(plan);
  // Day 0 = today, day 1 = tomorrow carries the priority.
  assert.equal(plan!.days[0].priority, undefined);
  assert.deepEqual(plan!.days[1].priority, ["Module 2: Lakes"]);
  const plain = buildDayPlan("2026-12-16", [{ title: "Module 1: Rivers" }], 120, today);
  assert.ok(plain!.days.every((d) => d.priority === undefined));
});

// ---------------------------------------------------------------------------
// 4. Similar problem validation
// ---------------------------------------------------------------------------

check("format features detect math/chem symbols", () => {
  assert.ok(formatFeatures("What is 3/4 + 1/2?").fraction);
  assert.ok(formatFeatures("Simplify x^2 · x^3").exponent);
  assert.ok(formatFeatures("Simplify x²").exponent);
  assert.ok(formatFeatures("How many atoms in H₂O?").subscript);
  assert.ok(formatFeatures("How many atoms in CO2?").subscript);
  assert.ok(formatFeatures("Balance H₂ + O₂ → H₂O").chemicalArrow);
  assert.ok(formatFeatures("Write 4.5 × 10^3 in full").scientific);
});

check("answer parsing: units, kinds, sig figs", () => {
  assert.deepEqual(parseNumericAnswer("10.0 cm"), { value: 10, unit: "cm", kind: "decimal" });
  assert.equal(parseNumericAnswer("5/6")?.kind, "fraction");
  assert.equal(parseNumericAnswer("25%")?.kind, "percent");
  assert.equal(parseNumericAnswer("$4.50")?.kind, "currency");
  assert.equal(significantFigures("12.0 cm"), 3);
  assert.equal(significantFigures("0.045 g"), 2);
  assert.equal(significantFigures("1.20 × 10^3"), 3);
});

check("recompute: arithmetic, percent-of, linear", () => {
  assert.equal(recomputeAnswer("What is 3/4 + 1/2?"), 1.25);
  assert.equal(recomputeAnswer("Calculate 12 × 8"), 96);
  assert.equal(recomputeAnswer("What is 20% of 150?"), 30);
  assert.equal(recomputeAnswer("Solve 3x + 5 = 20"), 5);
  assert.equal(recomputeAnswer("Solve x - 7 = 12"), 19);
  assert.equal(recomputeAnswer("Why does the Moon shine?"), null);
});

const okVariant = (
  original: Parameters<typeof validateSimilarProblem>[0],
  variant: Parameters<typeof validateSimilarProblem>[1]
) => validateSimilarProblem(original, variant);

check("valid fraction variant passes", () => {
  const verdict = okVariant(
    { question: "What is 3/4 + 1/2?", correctAnswer: "5/4", explanation: "3/4 + 2/4 = 5/4." },
    { question: "What is 2/3 + 1/6?", correctAnswer: "5/6", explanation: "4/6 + 1/6 = 5/6." }
  );
  assert.deepEqual(verdict, { ok: true, reasons: [] });
});

check("valid chem subscript variant passes; dropping subscripts fails", () => {
  const original = {
    question: "How many oxygen atoms are in one molecule of H₂O?",
    correctAnswer: "1",
    explanation: "H₂O has one oxygen atom.",
  };
  assert.ok(okVariant(original, {
    question: "How many oxygen atoms are in one molecule of CO₂?",
    correctAnswer: "2",
    explanation: "CO₂ has two oxygen atoms.",
  }).ok);
  const dropped = okVariant(original, {
    question: "How many oxygen atoms are in one molecule of water?",
    correctAnswer: "1",
    explanation: "Water has one oxygen atom.",
  });
  assert.equal(dropped.ok, false);
  assert.ok(dropped.reasons.some((r) => r.includes("subscripts")));
});

check("exponent format preserved both ways", () => {
  const original = {
    question: "Simplify x^2 × x^3. Give the exponent.",
    correctAnswer: "5",
    explanation: "2 + 3 = 5.",
  };
  assert.ok(okVariant(original, {
    question: "Simplify y^4 × y^2. Give the exponent.",
    correctAnswer: "6",
    explanation: "4 + 2 = 6.",
  }).ok);
  const harder = okVariant(
    { question: "What is 6 × 7?", correctAnswer: "42", explanation: "6 × 7 = 42." },
    { question: "What is 6^2 × 7?", correctAnswer: "252", explanation: "36 × 7 = 252." }
  );
  assert.equal(harder.ok, false);
  assert.ok(harder.reasons.some((r) => r.includes("exponents")));
});

check("unit and sig-fig breaks are rejected", () => {
  const original = {
    question: "A rope is 12.0 cm long. You cut off 2.0 cm. How long is it now?",
    correctAnswer: "10.0 cm",
    explanation: "12.0 - 2.0 = 10.0 cm.",
  };
  assert.ok(okVariant(original, {
    question: "A ribbon is 15.0 cm long. You cut off 3.0 cm. How long is it now?",
    correctAnswer: "12.0 cm",
    explanation: "15.0 - 3.0 = 12.0 cm.",
  }).ok);
  const unitBreak = okVariant(original, {
    question: "A ribbon is 15.0 cm long. You cut off 3.0 cm. How long is it now?",
    correctAnswer: "12.0 m",
    explanation: "15.0 - 3.0 = 12.0 m.",
  });
  assert.equal(unitBreak.ok, false);
  assert.ok(unitBreak.reasons.some((r) => r.includes("unit")));
  const sfBreak = okVariant(original, {
    question: "A ribbon is 9.5 cm long. You cut off 1.5 cm. How long is it now?",
    correctAnswer: "8.0 cm",
    explanation: "9.5 - 1.5 = 8.0 cm.",
  });
  assert.equal(sfBreak.ok, false);
  assert.ok(sfBreak.reasons.some((r) => r.includes("significant figures")));
});

check("impossible values are rejected", () => {
  const original = {
    question: "A rectangle is 6 cm long and 4 cm wide. What is its area?",
    correctAnswer: "24 cm²",
    explanation: "6 × 4 = 24 cm².",
  };
  const negative = okVariant(original, {
    question: "A rectangle is -5 cm long and 4 cm wide. What is its area?",
    correctAnswer: "-20 cm²",
    explanation: "-5 × 4 = -20 cm².",
  });
  assert.equal(negative.ok, false);
  const divZero = okVariant(
    { question: "What is 12 ÷ 3?", correctAnswer: "4", explanation: "12 ÷ 3 = 4." },
    { question: "What is 12 ÷ 0?", correctAnswer: "0", explanation: "12 ÷ 0 = 0." }
  );
  assert.equal(divZero.ok, false);
  assert.ok(divZero.reasons.some((r) => r.includes("division by zero")));
  const probability = okVariant(
    {
      question: "A bag has 3 red and 7 blue marbles. What is the probability of red?",
      correctAnswer: "3/10",
      explanation: "3 out of 10 marbles are red.",
    },
    {
      question: "A bag has 12 red and 8 blue marbles. What is the probability of red?",
      correctAnswer: "3/2",
      explanation: "12 out of 8 marbles are red.",
    }
  );
  assert.equal(probability.ok, false);
});

check("wrong keys are recomputed and rejected", () => {
  const wrong = okVariant(
    { question: "What is 20% of 150?", correctAnswer: "30", explanation: "0.2 × 150 = 30." },
    { question: "What is 30% of 200?", correctAnswer: "50", explanation: "30% of 200 is 50." }
  );
  assert.equal(wrong.ok, false);
  assert.ok(wrong.reasons.some((r) => r.includes("recomputed")));
  const workingDisagrees = okVariant(
    {
      question: "A train travels 120 km in 2 hours. What is its speed?",
      correctAnswer: "60 km/h",
      explanation: "120 ÷ 2 = 60 km/h.",
    },
    {
      question: "A train travels 180 km in 3 hours. What is its speed?",
      correctAnswer: "50 km/h",
      explanation: "180 ÷ 3 = 60 km/h.",
    }
  );
  assert.equal(workingDisagrees.ok, false);
});

check("repeats and difficulty jumps are rejected", () => {
  const original = { question: "What is 6 × 7?", correctAnswer: "42", explanation: "6 × 7 = 42." };
  assert.equal(okVariant(original, { ...original }).ok, false);
  const jump = okVariant(original, {
    question: "What is 640 × 720?",
    correctAnswer: "460800",
    explanation: "640 × 720 = 460800.",
  });
  assert.equal(jump.ok, false);
  const decimals = okVariant(original, {
    question: "What is 6.5 × 7.2?",
    correctAnswer: "46.8",
    explanation: "6.5 × 7.2 = 46.8.",
  });
  assert.equal(decimals.ok, false);
});

check("options shape preserved; key must be an option", () => {
  const original = {
    question: "Which gas do plants absorb?",
    correctAnswer: "Carbon dioxide",
    options: ["Oxygen", "Carbon dioxide", "Nitrogen", "Helium"],
    explanation: "Plants absorb carbon dioxide for photosynthesis.",
  };
  assert.ok(okVariant(original, {
    question: "Which gas do animals breathe in?",
    correctAnswer: "Oxygen",
    options: ["Oxygen", "Carbon dioxide", "Nitrogen", "Helium"],
    explanation: "Animals breathe in oxygen.",
  }).ok);
  const noOptions = okVariant(original, {
    question: "Which gas do animals breathe in?",
    correctAnswer: "Oxygen",
    explanation: "Animals breathe in oxygen.",
  });
  assert.equal(noOptions.ok, false);
  const keyNotOption = okVariant(original, {
    question: "Which gas do animals breathe in?",
    correctAnswer: "Hydrogen",
    options: ["Oxygen", "Carbon dioxide", "Nitrogen", "Helium"],
    explanation: "Animals breathe in oxygen.",
  });
  assert.equal(keyNotOption.ok, false);
});

check("migration 0065 file exists with RLS + grants, both tables", () => {
  const sql = readFileSync("supabase/migrations/0065_study_signals.sql", "utf8");
  for (const needle of [
    "brain_dump_blind_spots",
    "confidence_pulses",
    "enable row level security",
    "auth.uid() = user_id",
    "grant select, insert, update, delete",
  ]) {
    assert.ok(sql.includes(needle), needle);
  }
});

console.log(`\nw43-job-e: ${checks} checks passed`);
