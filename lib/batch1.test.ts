/**
 * Logic tests for Batch 1 (Dec 1–3 mega-spec) pure modules:
 * lib/questionCount.ts, lib/pricing.ts, lib/worksheet.ts,
 * lib/citationBuilder.ts, lib/dayPlan.ts, lib/finalTest.ts,
 * lib/curveball.ts.
 * Run: npx tsc lib/batch1.test.ts --outDir /tmp/batch1-test \
 *        --module commonjs --target es2020 --esModuleInterop --skipLibCheck \
 *        && node /tmp/batch1-test/batch1.test.js
 * (No test runner in package.json; plain node:assert, no network, no DB.)
 */
import assert from "node:assert";
import {
  MIN_GUIDE_QUESTIONS,
  countGuideQuestions,
  meetsQuestionFloor,
  missingQuestionCount,
  questionFloorNote,
} from "./questionCount";
import {
  SCHOLAR_PRICE_MONTHLY,
  checkLimit,
  dayKey,
  freshUsage,
  isoWeekKey,
  isPlausibleSchoolCode,
  normalizeSchoolCode,
  planLabel,
  recordUsage,
  rollUsage,
} from "./pricing";
import { buildWorksheet, collectWorksheetQuestions } from "./worksheet";
import { formatBibliography, formatCitation } from "./citationBuilder";
import { buildDayPlan, daysUntilTest } from "./dayPlan";
import { gradeFinalTest, letterGrade, pickFinalTestQuestions } from "./finalTest";
import { CURVEBALL_COUNT, curveballPrompt, hasCurveballs } from "./curveball";
import { citationCoverage, sourceGroundingPrompt } from "./sourceGrounding";

// --- questionCount -------------------------------------------------------
const thinGuide = {
  modules: [
    {
      practice: [
        { problems: [{ question: "Q1" }, { question: "Q2" }] },
        { problems: [{ question: "Q3" }] },
      ],
      quiz: { questions: [{ question: "Q4" }, { question: "Q5" }] },
    },
  ],
  quiz: [{ question: "Q6" }],
};
assert.strictEqual(MIN_GUIDE_QUESTIONS, 20);
assert.deepStrictEqual(countGuideQuestions(thinGuide), {
  practice: 3,
  moduleQuiz: 2,
  quiz: 1,
  finalReview: 0,
  curveball: 0,
  total: 6,
});
assert.strictEqual(meetsQuestionFloor(thinGuide), false);
assert.strictEqual(missingQuestionCount(thinGuide), 14);
assert.ok((questionFloorNote(thinGuide) ?? "").includes("6 questions"));
assert.strictEqual(countGuideQuestions(null).total, 0);
assert.strictEqual(countGuideQuestions({}).total, 0);
// Blank / whitespace questions do not count.
assert.strictEqual(countGuideQuestions({ quiz: [{ question: "  " }, { question: "Real?" }] }).total, 1);
const fullGuide = {
  modules: Array.from({ length: 3 }, (_, m) => ({
    practice: [
      { problems: [{ question: `M${m}P1` }, { question: `M${m}P2` }] },
      { problems: [{ question: `M${m}P3` }, { question: `M${m}P4` }] },
    ],
  })),
  quiz: Array.from({ length: 6 }, (_, i) => ({ question: `Quiz ${i}` })),
  curveballQuestions: [{ question: "C1" }, { question: "C2" }],
};
assert.strictEqual(countGuideQuestions(fullGuide).total, 20);
assert.strictEqual(meetsQuestionFloor(fullGuide), true);
assert.strictEqual(questionFloorNote(fullGuide), null);

// --- pricing -------------------------------------------------------------
assert.strictEqual(SCHOLAR_PRICE_MONTHLY, 5.99);
assert.strictEqual(planLabel("scholar"), "Scholar ($5.99/month)");
assert.strictEqual(planLabel("free"), "Free");
const monday = new Date(2026, 11, 7, 10, 0, 0); // Mon 7 Dec 2026
assert.strictEqual(isoWeekKey(monday), "2026-W50");
assert.strictEqual(dayKey(monday), "2026-12-07");
const usage = freshUsage(monday);
assert.deepStrictEqual(checkLimit("free", "guide", usage, monday), {
  allowed: true,
  remaining: 2,
  message: null,
});
const used1 = recordUsage("free", "guide", usage, monday);
const used2 = recordUsage("free", "guide", used1, monday);
const blocked = checkLimit("free", "guide", used2, monday);
assert.strictEqual(blocked.allowed, false);
assert.strictEqual(blocked.remaining, 0);
assert.ok((blocked.message ?? "").includes("$5.99/month"));
// Scholar is unlimited.
assert.strictEqual(checkLimit("scholar", "guide", used2, monday).allowed, true);
assert.strictEqual(checkLimit("scholar", "guide", used2, monday).remaining, null);
// Homework resets the next day; guides reset the next week.
const tuesday = new Date(2026, 11, 8, 10, 0, 0);
const hw = recordUsage("free", "homework", recordUsage("free", "homework", usage, monday), monday);
assert.strictEqual(checkLimit("free", "homework", hw, monday).remaining, 2);
assert.strictEqual(checkLimit("free", "homework", hw, tuesday).remaining, 4);
const nextMonday = new Date(2026, 11, 14, 10, 0, 0);
assert.strictEqual(checkLimit("free", "guide", used2, nextMonday).remaining, 2);
assert.deepStrictEqual(rollUsage(used2, nextMonday), freshUsage(nextMonday));
// School codes.
assert.strictEqual(isPlausibleSchoolCode("RIVERS-2026"), true);
assert.strictEqual(isPlausibleSchoolCode("ab"), false);
assert.strictEqual(isPlausibleSchoolCode("has space"), false);
assert.strictEqual(normalizeSchoolCode(" rivers-2026 "), "RIVERS-2026");

// --- worksheet -----------------------------------------------------------
const wsGuide = {
  modules: [
    {
      title: "Cells",
      practice: [
        { problems: [{ question: "What is a cell?", correctAnswer: "Basic unit of life.", explanation: "All living things are made of cells." }] },
        { problems: [{ question: "What is a cell?", correctAnswer: "dup" }] }, // deduped
      ],
      quiz: { questions: [{ question: "Which organelle makes energy?", correctAnswer: "Mitochondria", explanation: "It makes ATP." }] },
    },
  ],
  quiz: [{ question: "Name one cell part.", correctAnswer: "Nucleus" }],
  curveballQuestions: [{ question: "A new organism is found with no nucleus — what is it?", answer: "A prokaryote.", explanation: "No nucleus means prokaryote." }],
};
assert.strictEqual(collectWorksheetQuestions(wsGuide).length, 4);
const ws = buildWorksheet("Bio Guide", wsGuide, "short");
assert.strictEqual(ws.questions.length, 4);
assert.strictEqual(ws.truncated, true); // only 4 available, short wants 10
assert.strictEqual(ws.questions[0].number, 1);
assert.ok(ws.questions[0].answerLines >= 3);
assert.strictEqual(ws.questions[0].answer, "Basic unit of life.");
const wsLong = buildWorksheet("Bio Guide", wsGuide, "long");
assert.strictEqual(wsLong.questions.length, 4); // never invents questions

// --- citationBuilder -----------------------------------------------------
const src = {
  authors: ["Ada Lovelace", "Charles Babbage"],
  title: "Notes on the Analytical Engine",
  publisher: "Taylor & Francis",
  year: 1843,
  url: "https://example.org/engine",
};
assert.strictEqual(
  formatCitation(src, "mla"),
  'Lovelace, Ada and Babbage, Charles. "Notes on the Analytical Engine." Taylor & Francis, 1843. https://example.org/engine.'
);
assert.strictEqual(
  formatCitation(src, "apa"),
  "Lovelace, A. & Babbage, C. (1843). Notes on the Analytical Engine. Taylor & Francis. https://example.org/engine"
);
assert.strictEqual(
  formatCitation(src, "chicago"),
  'Lovelace, Ada and Babbage, Charles. "Notes on the Analytical Engine." Taylor & Francis, 1843. https://example.org/engine.'
);
// Missing fields are omitted, never invented.
assert.strictEqual(formatCitation({ title: "Untitled Notes" }, "mla"), '"Untitled Notes."');
assert.strictEqual(formatCitation({ title: "Untitled Notes" }, "apa"), "Untitled Notes.");
assert.strictEqual(
  formatBibliography([src, { title: "Second Work", year: 1900 }], "mla").split("\n").length,
  2
);

// --- dayPlan -------------------------------------------------------------
const today = new Date(2026, 11, 4, 12, 0, 0); // Fri 4 Dec 2026
assert.strictEqual(daysUntilTest("2026-12-07", today), 3);
assert.strictEqual(daysUntilTest("2026-12-04", today), 0);
assert.strictEqual(daysUntilTest("2026-12-01", today), -3);
assert.strictEqual(daysUntilTest("not-a-date", today), -1);
assert.strictEqual(buildDayPlan(undefined, [{ title: "A" }], null, today), null);
assert.strictEqual(buildDayPlan("2026-12-01", [{ title: "A" }], null, today), null);
const plan = buildDayPlan("2026-12-07", [{ title: "M1" }, { title: "M2" }, { title: "M3" }], 120, today);
assert.ok(plan);
assert.strictEqual(plan.totalDays, 3);
assert.strictEqual(plan.days[2].isReviewDay, true);
assert.deepStrictEqual(plan.days[0].modules, ["M1"]);
assert.deepStrictEqual(plan.days[1].modules, ["M2"]);
// The review day carries the leftover module as a revisit, not a drop.
assert.deepStrictEqual(plan.days[2].modules, ["M3"]);
assert.strictEqual(plan.days[0].minutes, 40);
const todayPlan = buildDayPlan("2026-12-04", [{ title: "M1" }], 60, today);
assert.ok(todayPlan);
assert.strictEqual(todayPlan.totalDays, 1);
assert.strictEqual(todayPlan.days[0].isReviewDay, true);

// --- finalTest -----------------------------------------------------------
assert.strictEqual(letterGrade(95), "A");
assert.strictEqual(letterGrade(90), "A");
assert.strictEqual(letterGrade(89), "B");
assert.strictEqual(letterGrade(70), "C");
assert.strictEqual(letterGrade(60), "D");
assert.strictEqual(letterGrade(59), "F");
const score = gradeFinalTest({ mcqTotal: 10, mcqCorrect: 8, showWorkTotal: 2, showWorkSubmitted: 2 });
assert.strictEqual(score.scorePct, 80);
assert.strictEqual(score.letter, "B");
assert.strictEqual(score.passed, true);
assert.ok(score.summary.includes("rubric-graded"));
const fail = gradeFinalTest({ mcqTotal: 10, mcqCorrect: 6, showWorkTotal: 0, showWorkSubmitted: 0 });
assert.strictEqual(fail.passed, false);
assert.strictEqual(fail.letter, "D");
const picked = pickFinalTestQuestions(
  {
    modules: [
      {
        title: "A",
        practice: [{ problems: [{ question: "PA1", options: ["1", "2"], correctAnswer: "1" }] }],
      },
      {
        title: "B",
        practice: [{ problems: [{ question: "PB1", options: ["3", "4"], correctAnswer: "3" }] }],
      },
    ],
    quiz: [{ question: "QZ", options: ["x", "y"], correctAnswer: "x" }],
  },
  20
);
assert.strictEqual(picked.length, 3);
assert.strictEqual(picked[0].source, "Module: A");
// Short-answer problems ARE the test now: open-ended, options stripped.
const saPicked = pickFinalTestQuestions({ modules: [{ practice: [{ problems: [{ question: "SA", answer: "word" }] }] }] });
assert.strictEqual(saPicked.length, 1);
assert.deepStrictEqual(saPicked[0].options, []);

// --- curveball -----------------------------------------------------------
assert.strictEqual(CURVEBALL_COUNT, 2);
assert.ok(curveballPrompt().includes("exactly 2"));
assert.strictEqual(
  hasCurveballs([
    { question: "Q1", skill: "S1", answer: "A1", explanation: "E1" },
    { question: "Q2", skill: "S2", answer: "A2", explanation: "E2" },
  ]),
  true
);
assert.strictEqual(hasCurveballs([{ question: "Q1", skill: "S1", answer: "A1", explanation: "E1" }]), false);
assert.strictEqual(hasCurveballs(undefined), false);

// --- sourceGrounding ---------------------------------------------------
assert.ok(sourceGroundingPrompt(false).includes("Never invent"));
assert.ok(sourceGroundingPrompt(true).includes("sourceRef"));
const cov = citationCoverage({
  modules: [
    { concepts: [{ title: "C1", sourceRef: "notes.pdf" }, { title: "C2" }, { title: "C3", sourceRef: " " }] },
  ],
  givenResources: [{ name: "notes.pdf" }],
});
assert.strictEqual(cov.total, 3);
assert.strictEqual(cov.cited, 1);
assert.strictEqual(cov.uncited, 2);
assert.deepStrictEqual(cov.uncitedTitles, ["C2", "C3"]);
assert.strictEqual(cov.hasUploadedSources, true);
assert.ok((cov.note ?? "").includes("2 of 3 concepts"));
assert.strictEqual(citationCoverage(null).total, 0);
// No uploaded files → no flag (typed notes only).
assert.strictEqual(
  citationCoverage({ modules: [{ concepts: [{ title: "C1" }] }], givenResources: [] }).note,
  null
);

// --- study-time scaling (5-hour option, Dec 1–3 mega-spec item 3) ---
import {
  isRealStudyHours,
  isValidStudyHours,
  studyHoursLabel,
  studyHoursMinutes,
  studyTimeGuidance,
} from "./studyTime";
assert.strictEqual(studyHoursMinutes("5 hours"), 300);
assert.strictEqual(studyHoursMinutes("4 hours"), 240);
assert.strictEqual(studyHoursLabel("5 hours"), "5-hour session");
assert.strictEqual(isRealStudyHours("5 hours"), true);
assert.strictEqual(isValidStudyHours("5 hours"), true);
// Legacy "4+ hours" still validates so older saved guides keep depth.
assert.strictEqual(isValidStudyHours("4+ hours"), true);
assert.strictEqual(studyHoursMinutes("4+ hours"), 240);
assert.strictEqual(studyHoursMinutes("No set time"), null);
assert.ok(studyTimeGuidance("5 hours").includes("5 hours of material"));

// --- school-code normalisation (Batch 2 fix, Dec 4) --------------------
// parseVipCode returns only the prefix (MENLO) and can never match the
// full `code` column — validation must use normalizeVipCode, which
// returns the full MENLO-VIP30.
import { normalizeVipCode, parseVipCode } from "./school";
assert.strictEqual(parseVipCode("menlo-vip30"), "MENLO");
assert.strictEqual(normalizeVipCode("menlo-vip30"), "MENLO-VIP30");
assert.strictEqual(normalizeVipCode("  MENLO-VIP30 "), "MENLO-VIP30");
assert.strictEqual(normalizeVipCode("not-a-code"), null);
assert.strictEqual(normalizeVipCode(null), null);

console.log("Batch 1 logic tests: all passed.");
