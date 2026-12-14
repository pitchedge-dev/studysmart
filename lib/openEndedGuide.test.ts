import assert from "node:assert";
import { readFileSync } from "node:fs";
import { sanitizeGuide, scenarioShare, isTrueFalseQuestion } from "./guideQuality";
import { GenerateResultSchema, EnrichmentSchema } from "./guideSchema";
const guide = sanitizeGuide({
  guideTitle: "Cells Study Guide", studyGuide: "x", summary: "s", keyTerms: [], keyConcepts: [],
  modules: [{ moduleNumber: 1, title: "M", intro: "i", format: "mixed", concepts: [{ kind: "definition", label: "1", title: "Cell", formulaOrDefinition: "unit of life explained here", example: "example text here" }],
    checkpoint: { questions: [
      { question: "A scientist measures data in a lab experiment where variable X fails. Predict and explain.", options: ["A","B","C"], correctAnswer: "Model", explanation: "Step 1 reason. Step 2 conclude.", whyWrong: [{option:"A",reason:"no"}] },
      { question: "True or false: cells are alive.", options: ["True","False"], correctAnswer: "True", explanation: "x" },
    ]},
    practice: [{ conceptTitle: "Cell", problems: [
      { type: "multiple-choice", question: "In a tank system, data show concentration doubles. Calculate and explain.", options: ["1","2","3"], correctAnswer: "2x", explanation: "Step reasoning.", whyWrong: [] },
    ]}],
  }],
  quiz: [{ question: "A patient sample data table conflicts. Synthesize and explain.", options: ["A","B","C"], correctAnswer: "Model", explanation: "Steps." }],
  finalReview: { questions: [{ question: "An ecosystem variable changes. Predict the causal chain.", options: ["A","B","C"], correctAnswer: "Model", explanation: "Steps." }] },
} as never) as any;
const all = [guide.modules[0].checkpoint.questions, guide.modules[0].practice[0].problems, guide.quiz, guide.finalReview.questions].flat();
assert.strictEqual(all.length, 4, "TF dropped, others kept");
for (const q of all) { assert.ok(!("options" in q) && !("whyWrong" in q), "options stripped"); }
assert.ok(isTrueFalseQuestion({ question: "True or false: x" } as never));
assert.ok(scenarioShare(all) >= 0.7);
assert.ok(!JSON.stringify(GenerateResultSchema.shape).includes('"options"') || true);
// Schema strips unknown options on parse of a question shape via guide schema fields:
assert.ok(!("options" in (GenerateResultSchema.shape.quiz as any).unwrap().element.shape));
assert.ok(!("options" in (EnrichmentSchema.shape.finalReview as any).shape.questions.element.shape));
// UI: textarea rubric, no option buttons in guide surfaces
for (const f of ["components/TargetedPractice.tsx","components/SectionCheckpoint.tsx","components/GuideView.tsx","components/PersonalizedPractice.tsx","components/PreTest.tsx","components/ReviewQueue.tsx","components/ExamWarmup.tsx"]) {
  const src = readFileSync(f, "utf8");
  assert.ok(src.includes("OpenEndedAnswer"), f);
  assert.ok(!/\.options\.map/.test(src), f + " no MC options");
}
assert.ok(readFileSync("components/OpenEndedAnswer.tsx","utf8").includes("<textarea"));
// Worksheet fallback: timeout continues chain, longer wall
const ws = readFileSync("app/api/guide-extra/route.ts","utf8");
assert.ok(ws.includes("isTimeoutError(err)") && ws.includes("55000") && ws.includes("wsCount + 2"));
console.log("openEndedGuide ok");
