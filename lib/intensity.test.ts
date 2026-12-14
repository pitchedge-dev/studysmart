import assert from "node:assert";
import { readFileSync } from "node:fs";
import { INTENSITY_PROMPT, INTENSITY_FINAL_TEST } from "./intensity";
import { pickFinalTestQuestions, gradeFinalTest, cumulativeTestQuestionCount, isTrueFalseQuestion } from "./finalTest";
import { filterTopUpQuestions, topUpPrompt } from "./questionTopUp";
for (const s of ["1.2x","above-test","edge cases","Above-Test Hard Example","open-ended","True/False questions are banned","70%","scenario","Hint Ladder","first principles","no easy"])
  assert.ok(INTENSITY_PROMPT.toLowerCase().includes(s.toLowerCase()), s);
assert.ok(INTENSITY_FINAL_TEST.includes("NO EXCEPTIONS") && INTENSITY_FINAL_TEST.includes("No multiple-choice options"));
assert.ok(!readFileSync("lib/intensity.ts","utf8").includes("MC_EXCEPTION"), "no MC exception remains");
const ws = readFileSync("components/PracticeWorksheet.tsx","utf8");
assert.ok(!/Foundational|Grade Level|aria-label="Difficulty"|aria-label="Format"/.test(ws), "no easy options");
for (const f of ["app/api/generate/route.ts","app/api/enrich/route.ts","app/api/guide-extra/route.ts","lib/questionTopUp.ts","app/api/brain-dump-grade/route.ts","app/api/final-test-grade/route.ts"])
  assert.ok(readFileSync(f,"utf8").includes("INTENSITY"), f+" wired");
for (const f of ["components/TeacherPortalExtras.tsx","components/FinalTestCard.tsx"])
  assert.ok(!/Foundational|ELI5|Grade-Level Standard/.test(readFileSync(f,"utf8")), f+" no watered-down option");
const page = readFileSync("app/final-test/[id]/page.tsx","utf8");
assert.ok(!page.includes("options.map") && !page.includes('type="radio"'), "final test renders no MC options");
assert.ok(page.includes("/api/final-test-grade") && page.includes("Retry grading"), "rubric grading + honest retry");
const guide = { modules: [{ title: "M", practice: [{ conceptTitle: "C", problems: [
  ...Array.from({length: 16}, (_, i) => ({ question: `In a lab experiment, a tank holds ${i+2} L and drains ${i+1} L in 3 minutes. Calculate the rate and explain why it changes.`, options: ["1 L/min","2 L/min"], correctAnswer: "1 L/min", explanation: "Step 1 divide. Step 2 explain." })),
  ...Array.from({length: 8}, (_, i) => ({ question: `Explain concept number ${i} in your own words with its causal chain.`, answer: `Model ${i}`, explanation: "Steps." })),
  { question: "True or false: water is wet.", options: ["True","False"], correctAnswer: "True" },
]}]}]};
const picked = pickFinalTestQuestions(guide as never, 20);
assert.strictEqual(picked.length, 20, "single-topic count kept");
assert.ok(picked.every((q) => q.options.length === 0 && q.format === "open-ended"), "all open-ended, options stripped");
assert.ok(picked.filter((q) => q.scenario).length >= 14, ">=70% scenario");
assert.ok(!picked.some((q) => isTrueFalseQuestion(q.question, q.options, q.correctAnswer)), "no T/F");
assert.strictEqual(cumulativeTestQuestionCount(2), 15);
assert.strictEqual(cumulativeTestQuestionCount(10), 95);
const partial = gradeFinalTest({ total: 20, pointsEarned: 17.5, graded: 20, pending: 0 });
assert.strictEqual(partial.scorePct, 88); assert.ok(partial.passed);
const pending = gradeFinalTest({ total: 20, pointsEarned: 10, graded: 15, pending: 5 });
assert.ok(!pending.passed && pending.summary.includes("no final score yet"));
const fresh = filterTopUpQuestions({ modules: [] } as never, [
  { question: "A scientist measures 4 samples of 25 mL. Calculate total volume and explain the unit conversion.", correctAnswer: "100 mL", explanation: "Step 1: 4x25=100 mL." },
  { question: "True or false: ice melts.", correctAnswer: "True", explanation: "x" },
]);
assert.strictEqual(fresh.length, 1); assert.deepStrictEqual(fresh[0].options, []);
const prompt = topUpPrompt({ guideTitle: "Cells Study Guide", modules: [] } as never, 5);
assert.ok(prompt.system.includes("NO options") && !/exactly 4 short options/.test(prompt.system));
console.log("intensity ok");
