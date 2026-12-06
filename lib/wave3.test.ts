/**
 * Wave 3 (Dec 5) logic tests — ITEM 3, three audit partials:
 * (a) roast-essay rubric threading (lib/sourceGrounding.ts),
 * (b) inline fact-to-source mapping (lib/sourceGrounding.ts),
 * (c) study-time target computation + trim + fit note (lib/studyTime.ts).
 * Run: npx tsx lib/wave3.test.ts
 * (No test runner in package.json; plain node:assert, no network, no DB.)
 */
import assert from "node:assert";
import { conceptSourceRef, roastEssayRubricBlock } from "./sourceGrounding";
import {
  studyTimeFitNote,
  studyTimeTarget,
  studyTimeTargetPrompt,
  trimGuideToStudyTime,
  type TrimmableGuide,
} from "./studyTime";
import { countGuideQuestions } from "./questionCount";

// --- (a) rubric threading ----------------------------------------------
assert.strictEqual(roastEssayRubricBlock(undefined), "");
assert.strictEqual(roastEssayRubricBlock("   "), "");
const rubric =
  "Thesis (4 pts): clear, arguable claim. Evidence (3 pts): two quotes with analysis. Mechanics (3 pts): spelling and punctuation.";
const block = roastEssayRubricBlock(rubric);
assert.ok(block.includes(rubric), "the pasted rubric text reaches the prompt");
assert.ok(block.includes("rubric's own criterion names"), "scores must use the rubric's criteria");
assert.ok(block.includes("The student's rubric"), "the block names the rubric as the source");
// Long rubrics are capped, never passed through whole.
const longRubric = `x`.repeat(4000) + "TAILMARKER" + `y`.repeat(100);
assert.ok(!roastEssayRubricBlock(longRubric).includes("TAILMARKER"));

// --- (b) sourceRef mapping ----------------------------------------------
assert.strictEqual(conceptSourceRef({ sourceRef: "notes.pdf" }), "notes.pdf");
assert.strictEqual(conceptSourceRef({ sourceRef: "  Chapter 5 notes.pdf  " }), "Chapter 5 notes.pdf");
assert.strictEqual(conceptSourceRef({ sourceRef: " " }), null);
assert.strictEqual(conceptSourceRef({}), null);
assert.strictEqual(conceptSourceRef(null), null);
assert.strictEqual(conceptSourceRef(undefined), null);

// --- (c) study-time target ----------------------------------------------
assert.deepStrictEqual(studyTimeTarget("30 minutes"), { maxModules: 2, maxConceptsPerModule: 3, maxConcepts: 6 });
assert.deepStrictEqual(studyTimeTarget("1 hour"), { maxModules: 3, maxConceptsPerModule: 4, maxConcepts: 12 });
assert.deepStrictEqual(studyTimeTarget("2 hours"), { maxModules: 6, maxConceptsPerModule: 6, maxConcepts: 36 });
assert.deepStrictEqual(studyTimeTarget("5 hours"), { maxModules: 6, maxConceptsPerModule: 6, maxConcepts: 36 });
assert.strictEqual(studyTimeTarget("No set time"), null);
assert.strictEqual(studyTimeTarget(undefined), null);
assert.ok(studyTimeTargetPrompt("30 minutes").includes("at most 2 modules"));
assert.ok(studyTimeTargetPrompt("30 minutes").includes("6 concepts in total"));
assert.ok(studyTimeTargetPrompt("2 hours").includes("at most 6 modules"));
assert.strictEqual(studyTimeTargetPrompt("No set time"), "");
assert.strictEqual(studyTimeTargetPrompt(undefined), "");

// --- (c) fit note ---------------------------------------------------------
assert.strictEqual(
  studyTimeFitNote(12, "30 minutes"),
  "About 12 min of reading in your 30-minute session."
);
assert.strictEqual(
  studyTimeFitNote(45, "30 minutes"),
  "About 45 min of reading — longer than your 30-minute session."
);
assert.strictEqual(studyTimeFitNote(12, "No set time"), null);
assert.strictEqual(studyTimeFitNote(12, undefined), null);
assert.strictEqual(studyTimeFitNote(0, "30 minutes"), null);

// --- (c) trim -------------------------------------------------------------
function makeGuide(
  modules: number,
  conceptsPerModule: number,
  problemsPerConcept = 2,
  quizCount = 6
): TrimmableGuide {
  const mods = [];
  for (let mi = 0; mi < modules; mi++) {
    const concepts = [];
    const practice = [];
    for (let ci = 0; ci < conceptsPerModule; ci++) {
      const title = `M${mi + 1}C${ci + 1}`;
      concepts.push({ title });
      practice.push({
        conceptTitle: title,
        problems: Array.from({ length: problemsPerConcept }, (_, pi) => ({
          question: `Q ${title} ${pi + 1}`,
        })),
      });
    }
    mods.push({ concepts, practice });
  }
  return {
    modules: mods,
    quiz: Array.from({ length: quizCount }, (_, i) => ({ question: `Quiz ${i + 1}` })),
    curveballQuestions: [{ question: "CB1" }, { question: "CB2" }],
  };
}

// Oversized 30-minute guide (4 modules x 4 concepts, 40 questions) is
// trimmed to the target: 2 modules x 3 concepts, still 20 questions.
const fat = makeGuide(4, 4);
assert.strictEqual(countGuideQuestions(fat).total, 40);
const trimmed = trimGuideToStudyTime(fat, "30 minutes");
assert.notStrictEqual(trimmed, fat, "a trimmed guide is a new object");
assert.strictEqual(trimmed.modules?.length, 2);
assert.deepStrictEqual(
  (trimmed.modules ?? []).map((m) => m.concepts?.length),
  [3, 3]
);
assert.strictEqual(countGuideQuestions(trimmed).total, 20, "the 20-question floor still holds after the trim");
assert.strictEqual(trimmed.quiz?.length, 6, "the guide-level quiz is never trimmed");
assert.strictEqual(trimmed.curveballQuestions?.length, 2, "curveballs are never trimmed");
// No orphaned practice: every surviving practice group matches a
// surviving concept.
for (const mod of trimmed.modules ?? []) {
  const titles = new Set((mod.concepts ?? []).map((c) => c.title));
  for (const group of mod.practice ?? []) {
    assert.ok(titles.has(group.conceptTitle), `practice for ${group.conceptTitle} survived its concept`);
  }
}
// A guide already at/below target is returned unchanged (same reference).
const rightSized = makeGuide(2, 3);
assert.strictEqual(trimGuideToStudyTime(rightSized, "30 minutes"), rightSized);
const longSession = makeGuide(6, 6);
assert.strictEqual(trimGuideToStudyTime(longSession, "2 hours"), longSession);
// No set time / no duration → no trim at all.
const anyGuide = makeGuide(6, 6);
assert.strictEqual(trimGuideToStudyTime(anyGuide, undefined), anyGuide);
assert.strictEqual(trimGuideToStudyTime(anyGuide, "No set time"), anyGuide);

// Floors win over the target: a 30-minute guide that is already below
// the 20-question floor is NOT trimmed thinner, even though it is over
// the module target.
const thinFat = makeGuide(4, 3, 1, 0); // 12 practice + 0 quiz + 2 curveball = 14
assert.strictEqual(countGuideQuestions(thinFat).total, 14);
assert.strictEqual(trimGuideToStudyTime(thinFat, "30 minutes"), thinFat);

// A 1-hour guide over its target trims to 3 modules x 4 concepts.
const oneHour = makeGuide(5, 5);
const trimmedHour = trimGuideToStudyTime(oneHour, "1 hour");
assert.strictEqual(trimmedHour.modules?.length, 3);
assert.deepStrictEqual(
  (trimmedHour.modules ?? []).map((m) => m.concepts?.length),
  [4, 4, 4]
);
assert.ok(countGuideQuestions(trimmedHour).total >= 20);

// --- (b2) sourceRef survives the whole generation chain -------------
// Wave 4 live finding (Dec 5): a fresh topic-typed "Water Cycle"
// guide showed NO "Source:" / "Not traced" chip on any concept card.
// That is correct BY DESIGN for a typed-notes guide — but the chain
// must still carry sourceRef on upload-based guides, or the chips
// could never appear anywhere. These tests pin every link: schema
// validation (full + simplified fallback), salvage (strict + repair),
// sanitize, and the chip-gating inputs GuideView reads
// (components/GuideView.tsx:1444 + 1474-1494: sourceRef ? "Source:"
// chip : coverage.hasUploadedSources ? amber "Not traced" chip : null).
import { GenerateResultSchema } from "./guideSchema";
import { SimpleGenerateResultSchema } from "./routeSchemas";
import { salvageObject } from "./salvageJson";
import { sanitizeGuide } from "./guideQuality";
import { citationCoverage } from "./sourceGrounding";

const guideWithSources = {
  topicType: "science",
  guideTitle: "The Water Cycle Study Guide",
  studyGuide: "# Water Cycle\nEvaporation, condensation, precipitation.",
  summary: "How water moves through evaporation, condensation, and precipitation.",
  keyTerms: [{ term: "Evaporation", definition: "Water turning to vapour." }],
  keyConcepts: ["Evaporation", "Condensation"],
  modules: [
    {
      moduleNumber: 1,
      title: "The cycle",
      intro: "How water moves.",
      format: "core-ideas",
      concepts: [
        {
          kind: "definition",
          label: "1",
          title: "Evaporation",
          formulaOrDefinition: "Liquid water becomes vapour.",
          example: "A puddle dries in the sun.",
          sourceRef: "water-cycle-notes.pdf",
        },
        {
          kind: "definition",
          label: "2",
          title: "Condensation",
          formulaOrDefinition: "Vapour cools into droplets.",
          example: "Dew on morning grass.",
        },
      ],
      practice: [
        {
          conceptTitle: "Evaporation",
          problems: [
            {
              question: "What is evaporation?",
              correctAnswer: "Liquid turning to vapour.",
              explanation: "Heat turns liquid water into vapour.",
            },
          ],
        },
        {
          conceptTitle: "Condensation",
          problems: [
            {
              question: "What is condensation?",
              correctAnswer: "Vapour cooling into droplets.",
              explanation: "Cooling makes vapour form droplets.",
            },
          ],
        },
      ],
    },
  ],
  givenResources: [{ name: "water-cycle-notes.pdf", kind: "text" }],
};

// Full schema: sourceRef is a declared optional field, so zod keeps
// it (never stripped as an unknown key); givenResources survives too.
const parsedFull = GenerateResultSchema.safeParse(guideWithSources);
assert.ok(parsedFull.success, "guide with sourceRef + givenResources validates");
if (parsedFull.success) {
  assert.strictEqual(
    parsedFull.data.modules[0].concepts[0].sourceRef,
    "water-cycle-notes.pdf",
    "sourceRef survives full-schema validation"
  );
  // The uncited concept carries NO sourceRef — never an invented one.
  assert.strictEqual(parsedFull.data.modules[0].concepts[1].sourceRef, undefined);
  assert.strictEqual(parsedFull.data.givenResources?.[0].name, "water-cycle-notes.pdf");
}

// Simplified fallback schema (SimpleGenerateResultSchema, used when
// the full shape fails): its modules also use ConceptSchema, so
// sourceRef survives the fallback path as well.
const parsedSimple = SimpleGenerateResultSchema.safeParse(guideWithSources);
assert.ok(parsedSimple.success, "guide with sourceRef validates in the simplified shape");
if (parsedSimple.success) {
  assert.strictEqual(
    parsedSimple.data.modules[0].concepts[0].sourceRef,
    "water-cycle-notes.pdf",
    "sourceRef survives the simplified-fallback schema"
  );
}

// Salvage, strict pass: a complete guide JSON round-trips with its
// sourceRef intact.
const salvagedStrict = salvageObject(
  JSON.stringify(guideWithSources),
  GenerateResultSchema
);
assert.ok(salvagedStrict !== null, "complete guide salvages");
assert.strictEqual(
  salvagedStrict?.modules[0].concepts[0].sourceRef,
  "water-cycle-notes.pdf",
  "sourceRef survives the strict salvage pass"
);

// Salvage, repair pass: a complete guide that fails validation on a
// NESTED rule (checkpoint with 2 questions, schema needs 5) is
// repaired by dropping the bad checkpoint — and the concept's
// sourceRef still survives the repair.
const badCheckpoint = {
  questions: [
    {
      question: "Q1?",
      options: ["A", "B", "C"],
      correctAnswer: "A",
      explanation: "Because A.",
    },
    {
      question: "Q2?",
      options: ["A", "B", "C"],
      correctAnswer: "B",
      explanation: "Because B.",
    },
  ],
};
const guideBadCheckpoint = {
  ...guideWithSources,
  modules: [{ ...guideWithSources.modules[0], checkpoint: badCheckpoint }],
};
const salvagedRepaired = salvageObject(
  JSON.stringify(guideBadCheckpoint),
  GenerateResultSchema
);
assert.ok(salvagedRepaired !== null, "guide with a bad checkpoint still salvages");
assert.strictEqual(
  salvagedRepaired?.modules[0].checkpoint,
  undefined,
  "the unrepairable checkpoint is dropped, not kept broken"
);
assert.strictEqual(
  salvagedRepaired?.modules[0].concepts[0].sourceRef,
  "water-cycle-notes.pdf",
  "sourceRef survives the salvage repair pass"
);

// sanitizeGuide (runs on EVERY generated guide before it is
// returned) strips refusal text only — it never touches sourceRef
// or givenResources.
const sanitized = sanitizeGuide(
  JSON.parse(JSON.stringify(guideWithSources)) as never
);
assert.strictEqual(
  (sanitized as unknown as { modules: Array<{ concepts: Array<{ sourceRef?: string }> }> }).modules[0].concepts[0].sourceRef,
  "water-cycle-notes.pdf",
  "sourceRef survives sanitizeGuide"
);
assert.strictEqual(
  (sanitized as unknown as { givenResources: Array<{ name?: string }> }).givenResources[0].name,
  "water-cycle-notes.pdf",
  "givenResources survives sanitizeGuide"
);

// Chip gating — the exact inputs GuideView's ternary reads:
// Typed-notes guide (the Water Cycle live case): no uploads, no
// sourceRef → hasUploadedSources false, no flag → NEITHER chip.
const typedCoverage = citationCoverage({
  modules: [{ concepts: [{ title: "Evaporation" }, { title: "Condensation" }] }],
  givenResources: [],
});
assert.strictEqual(typedCoverage.hasUploadedSources, false);
assert.strictEqual(typedCoverage.note, null);
assert.strictEqual(conceptSourceRef({}), null);
// Upload-based guide: a cited concept yields the "Source:" chip,
// an uncited concept in the same guide yields the amber chip plus
// the banner note.
const uploadCoverage = citationCoverage({
  modules: [
    {
      concepts: [
        { title: "Evaporation", sourceRef: "water-cycle-notes.pdf" },
        { title: "Condensation" },
      ],
    },
  ],
  givenResources: [{ name: "water-cycle-notes.pdf" }],
});
assert.strictEqual(uploadCoverage.hasUploadedSources, true);
assert.strictEqual(uploadCoverage.cited, 1);
assert.strictEqual(uploadCoverage.uncited, 1);
assert.ok((uploadCoverage.note ?? "").includes("1 of 2 concepts"));
assert.strictEqual(
  conceptSourceRef({ sourceRef: "water-cycle-notes.pdf" }),
  "water-cycle-notes.pdf"
);
assert.strictEqual(conceptSourceRef({}), null);

console.log("Wave 3 logic tests: all passed.");
