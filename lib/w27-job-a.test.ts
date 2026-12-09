/**
 * Wave 27 Job A tests: the concept-card glossary tautology.
 *
 * Root cause (Dec 9 re-test, deployment 218f79d): the cached
 * "Cell Division" repeat came back at exactly 20 questions with
 * no question whose correct answer is just the topic, and the
 * Vercel log showed "thin cache hit — topping up: {
 * cleanedTautologies: 10 }" on the first repeat and
 * "cleanedTautologies: 0" on the second — the questions were
 * clean. BUT the tautological glossary definition still showed
 * in the guide's Term 1 concept card in BOTH repeats: "The
 * supplied material identifies cell division as the topic but
 * does not define it." — the exact forbidden sentence.
 *
 * The Wave 26 fix scrubbed studyGuide / summary / cheatSheet /
 * keyConcepts / FAQ / curveballs, and the structured keyTerms
 * array was already caught in Wave 23 — but the sentence lives
 * in modules[].concepts[].formulaOrDefinition, the definition
 * box the concept card renders (GuideView / app/page.tsx), and
 * sanitizeGuide only ever stripped REFUSAL sentences from
 * concept fields. No scrub and no count ever looked there, so
 * the log said the guide was clean while the card showed the
 * sentence. Fix: the meta-definition scrub runs on every
 * concept string field (plus the module intro and the reasoning
 * example), countTautologicalItems counts those fields, and the
 * card render skips a definition box that stripped to empty.
 *
 * The answer-equals-topic rule is NOT narrowed in this job
 * (see the task note: no legitimate "identify the process"
 * question existed in this guide — the source was bare
 * topic-only — so the trade-off did not bite here).
 *
 * Run: npx tsx lib/w27-job-a.test.ts
 * (Plain node:assert, no network, no live database.)
 */
import assert from "node:assert";
import { countGuideQuestions, missingQuestionCount } from "./questionCount";
import {
  countTautologicalItems,
  decideCachedGuide,
  sanitizeGuide,
} from "./guideQuality";
import {
  appendTopUpQuestions,
  containsMetaDefinition,
  isTautologicalQuestion,
} from "./questionTopUp";
import { buildWorksheet } from "./worksheet";

let checks = 0;
function check(name: string, fn: () => void) {
  fn();
  checks += 1;
  console.log(`ok - ${name}`);
}

// --- Fixture helpers -------------------------------------------------------

type Mcq = {
  question: string;
  options: string[];
  correctAnswer: string;
  explanation: string;
};

function mcq(
  question: string,
  correctAnswer: string,
  wrong: [string, string, string]
): Mcq {
  return {
    question,
    options: [correctAnswer, ...wrong],
    correctAnswer,
    explanation: `${correctAnswer} is the correct answer.`,
  };
}

/** The exact forbidden sentence, verbatim from the re-test. */
const LIVE_META_DEF =
  "The supplied material identifies cell division as the topic but does not define it.";

/** 20 distinct real cell-division questions (test-only fixtures).
 *  Every answer is a real sub-concept, never the topic itself. */
const REAL: Array<[string, string, [string, string, string]]> = [
  ["Which phase of mitosis lines chromosomes up along the cell's equator?", "Metaphase", ["Anaphase", "Telophase", "Prophase"]],
  ["During which phase do sister chromatids separate and move to opposite poles?", "Anaphase", ["Metaphase", "Telophase", "Interphase"]],
  ["What structure pulls chromosomes apart during mitosis?", "Spindle fibers", ["Ribosomes", "Lysosomes", "Golgi apparatus"]],
  ["In which phase does the nuclear envelope break down?", "Prometaphase", ["Telophase", "Anaphase", "Cytokinesis"]],
  ["What is the final stage of mitosis, when two nuclei form?", "Telophase", ["Prophase", "Metaphase", "Anaphase"]],
  ["What divides the cytoplasm after mitosis?", "Cytokinesis", ["Karyokinesis", "Meiosis", "Fertilization"]],
  ["Which phase of the cell cycle copies the DNA?", "S phase", ["G1 phase", "M phase", "G0 phase"]],
  ["What is the name of the structure where spindle fibers attach to a chromosome?", "Centromere", ["Centrosome", "Nucleolus", "Chromatid"]],
  ["How many daughter cells does mitosis produce?", "Two", ["One", "Four", "Eight"]],
  ["Which type of cell division produces four genetically different cells?", "Meiosis", ["Mitosis", "Binary fission", "Budding"]],
  ["What checkpoint checks that DNA is undamaged before the cell divides?", "G1 checkpoint", ["G2 checkpoint", "M checkpoint", "S checkpoint"]],
  ["Which organelle organizes the spindle fibers in animal cells?", "Centrosome", ["Mitochondrion", "Vacuole", "Ribosome"]],
  ["What happens during the S phase of interphase?", "DNA replication", ["Cell growth", "Nuclear division", "Protein synthesis"]],
  ["Which phase comes immediately after metaphase?", "Anaphase", ["Prophase", "Telophase", "Interphase"]],
  ["What holds sister chromatids together before they separate?", "Cohesin", ["Actin", "Tubulin", "Keratin"]],
  ["In plant cells, what structure forms to divide the cytoplasm?", "Cell plate", ["Cleavage furrow", "Cell wall", "Middle lamella"]],
  ["Which process reduces the chromosome number by half?", "Meiosis", ["Mitosis", "Fertilization", "Replication"]],
  ["What is the division of the nucleus called?", "Karyokinesis", ["Cytokinesis", "Plasmolysis", "Karyotype"]],
  ["Which checkpoint ensures chromosomes are attached to the spindle?", "Metaphase checkpoint", ["G1 checkpoint", "G2 checkpoint", "S checkpoint"]],
  ["What phase of mitosis sees chromosomes condense and become visible?", "Prophase", ["Telophase", "Anaphase", "Cytokinesis"]],
];
const realMcq = (i: number): Mcq => {
  const [q, a, w] = REAL[i]!;
  return mcq(q, a, w);
};

/** The Dec 9 live tautological question (answer is just the topic). */
const LIVE_TAUT_Q = mcq(
  "During mitosis, one parent cell produces two daughter cells that are genetically identical. What large process is this an example of?",
  "Cell division",
  ["Photosynthesis", "Respiration", "Fermentation"]
);

/** A concept whose definition IS the forbidden sentence — the
 *  Term 1 card as the re-test saw it — plus a second concept
 *  whose real definition has the sentence appended, and an
 *  explanation with the sentence embedded mid-text. */
const DIRTY_CONCEPTS = [
  {
    kind: "definition",
    label: "Term 1",
    title: "Cell Division",
    formulaOrDefinition: LIVE_META_DEF,
    example: "One skin cell divides into two skin cells.",
    explanation: `Mitosis copies the cell and splits it in two. ${LIVE_META_DEF}`,
  },
  {
    kind: "definition",
    label: "Term 2",
    title: "Mitosis",
    formulaOrDefinition: `Mitosis splits one cell into two identical cells. ${LIVE_META_DEF}`,
    example: "A fertilised egg divides again and again by mitosis.",
    explanation: "Mitosis copies the chromosomes, then splits the cell.",
  },
];

// --- (1) The sentence, in the concept-card location -----------------------

check("the exact live sentence is meta-definition in a concept definition", () => {
  assert.strictEqual(containsMetaDefinition(LIVE_META_DEF), true);
  assert.strictEqual(
    containsMetaDefinition("Mitosis splits one cell into two identical cells."),
    false,
    "a real definition is not meta"
  );
  assert.strictEqual(
    containsMetaDefinition("Mitosis copies the cell and splits it in two."),
    false,
    "real concept prose is not meta"
  );
});

check("sanitizeGuide strips the sentence from concept fields and keeps the real sentences", () => {
  const cleaned = sanitizeGuide({
    guideTitle: "Cell Division Study Guide",
    studyGuide: "Cell division is how one cell becomes two.",
    modules: [
      {
        moduleNumber: 1,
        title: "Cell division basics",
        intro: `How one cell becomes two. ${LIVE_META_DEF}`,
        format: "core-ideas",
        concepts: DIRTY_CONCEPTS,
        practice: [],
      },
    ],
  } as never) as unknown as {
    modules: Array<{
      intro: string;
      concepts: Array<{
        formulaOrDefinition: string;
        explanation: string;
        example: string;
      }>;
    }>;
  };
  const mod = cleaned.modules[0]!;
  const term1 = mod.concepts[0]!;
  const term2 = mod.concepts[1]!;
  // Term 1's definition WAS only the sentence: it comes back
  // empty (the card render skips an empty definition box).
  assert.strictEqual(term1.formulaOrDefinition, "");
  // The real sentence in Term 1's explanation survives.
  assert.strictEqual(
    term1.explanation,
    "Mitosis copies the cell and splits it in two."
  );
  // Term 2's real definition survives; only the appended
  // sentence goes.
  assert.strictEqual(
    term2.formulaOrDefinition,
    "Mitosis splits one cell into two identical cells."
  );
  assert.strictEqual(
    term2.explanation,
    "Mitosis copies the chromosomes, then splits the cell."
  );
  // The module intro keeps its real sentence too.
  assert.strictEqual(mod.intro, "How one cell becomes two.");
  // Nothing meta is left anywhere in the cleaned guide.
  assert.strictEqual(
    JSON.stringify(cleaned).includes("identifies cell division as the topic"),
    false
  );
  assert.strictEqual(JSON.stringify(cleaned).includes("does not define it"), false);
});

// --- (2) A cached guide with dirty concept cards is served clean ---------

/** Raw: 20 real questions, clean keyTerms / Markdown / cheat
 *  sheet — the Wave 26 fix already covers those — but the
 *  concept cards and the module intro carry the sentence.
 *  Counted tautologies: Term 1 definition (1) + Term 1
 *  explanation (1) + Term 2 definition (1) + intro (1) = 4. */
const cachedDirtyCards = {
  topicType: "science",
  guideTitle: "Cell Division Study Guide",
  summary: "How cells divide by mitosis.",
  studyGuide:
    "# Cell Division\n" +
    "Cell division is how one cell becomes two identical cells.\n" +
    "- **Mitosis:** The process by which one cell splits into two identical daughter cells.",
  objectives: [],
  realWorldApplications: [],
  keyConcepts: ["Mitosis"],
  keyTerms: [
    {
      term: "Mitosis",
      definition:
        "The process by which one cell splits into two identical daughter cells.",
    },
  ],
  cheatSheet: "Mitosis: one cell becomes two identical cells.",
  faq: [
    {
      question: "How long does mitosis take in a human cell?",
      answer: "About an hour in most human cells.",
    },
  ],
  modules: [
    {
      moduleNumber: 1,
      title: "Cell division basics",
      intro: `How one cell becomes two. ${LIVE_META_DEF}`,
      format: "core-ideas",
      concepts: DIRTY_CONCEPTS,
      checkpoint: {
        questions: [realMcq(6), realMcq(7), realMcq(8), realMcq(9), realMcq(10)],
      },
      practice: [
        {
          conceptTitle: "Mitosis",
          problems: [realMcq(11), realMcq(12), realMcq(13)],
        },
        {
          conceptTitle: "Meiosis",
          problems: [realMcq(14), realMcq(15), realMcq(16)],
        },
        {
          conceptTitle: "Checkpoints",
          problems: [realMcq(17), realMcq(18), realMcq(19)],
        },
      ],
    },
  ],
  quiz: [realMcq(0), realMcq(1), realMcq(2), realMcq(3), realMcq(4), realMcq(5)],
  curveballQuestions: [],
};

check("the dirty-card cached guide counts 4 tautological items, not 0", () => {
  assert.strictEqual(countGuideQuestions(cachedDirtyCards).total, 20);
  assert.strictEqual(countTautologicalItems(cachedDirtyCards), 4);
});

check("the dirty-card cached guide is served clean at exactly 20 questions", () => {
  const decision = decideCachedGuide(cachedDirtyCards);
  assert.strictEqual(decision.action, "serve");
  assert.strictEqual(decision.tautologiesRemoved, 4);
  assert.strictEqual(decision.changed, true);
  const guide = decision.guide;
  assert.strictEqual(countGuideQuestions(guide).total, 20);
  assert.strictEqual(countTautologicalItems(guide), 0);
  // The forbidden sentence is gone from the WHOLE served guide
  // — questions, glossary, concept cards, Markdown, cheat
  // sheet — not just from the fields Wave 26 covered.
  const serialized = JSON.stringify(guide);
  assert.strictEqual(
    serialized.includes("identifies cell division as the topic"),
    false,
    "the sentence survives somewhere in the served guide"
  );
  assert.strictEqual(serialized.includes("does not define it"), false);
  // The Term 1 card's definition is empty now (render skips
  // the box); the real content around it survives.
  const mod = (guide as unknown as { modules: Array<{ concepts: Array<{ formulaOrDefinition: string; explanation: string }> }> }).modules[0]!;
  assert.strictEqual(mod.concepts[0]!.formulaOrDefinition, "");
  assert.strictEqual(
    mod.concepts[1]!.formulaOrDefinition,
    "Mitosis splits one cell into two identical cells."
  );
  // The worksheet is built from these questions, so it is clean
  // too — and its serialised form carries no trace either.
  const worksheet = buildWorksheet(
    "Cell Division Study Guide",
    guide as never,
    "long"
  );
  assert.strictEqual(worksheet.questions.length, 20);
  assert.strictEqual(
    JSON.stringify(worksheet).includes("identifies cell division as the topic"),
    false
  );
  // sanitizeGuide is idempotent on the cleaned guide.
  assert.strictEqual(
    countTautologicalItems(sanitizeGuide(guide as never) as never),
    0
  );
});

// --- (3) No regression: the Wave 26 question rule still holds -------------

check("the answer-equals-topic rule still drops scenario questions (Wave 26, not narrowed)", () => {
  assert.strictEqual(
    isTautologicalQuestion(LIVE_TAUT_Q.question, "Cell division", "Cell Division"),
    true
  );
  assert.strictEqual(
    isTautologicalQuestion(
      "Which phase of mitosis separates sister chromatids?",
      "Anaphase",
      "Cell Division"
    ),
    false,
    "a real sub-concept question still survives"
  );
});

/** Raw: 16 counted questions (13 real + 3 tautological ones)
 *  and a dirty Term 1 card. Cleaned: 13 real — 7 short of the
 *  floor — and the card is clean. */
const cachedThinDirtyCards = {
  topicType: "science",
  guideTitle: "Cell Division Study Guide",
  summary: "How cells divide by mitosis.",
  studyGuide: "Cell division is how one cell becomes two.",
  objectives: [],
  realWorldApplications: [],
  keyConcepts: [],
  keyTerms: [
    {
      term: "Mitosis",
      definition:
        "The process by which one cell splits into two identical daughter cells.",
    },
  ],
  faq: [],
  modules: [
    {
      moduleNumber: 1,
      title: "Cell division basics",
      intro: "How one cell becomes two.",
      format: "core-ideas",
      concepts: [
        {
          kind: "definition",
          label: "Term 1",
          title: "Cell Division",
          formulaOrDefinition: LIVE_META_DEF,
          example: "One skin cell divides into two skin cells.",
          explanation: "Mitosis copies the cell and splits it in two.",
        },
      ],
      checkpoint: {
        questions: [LIVE_TAUT_Q, realMcq(5), realMcq(6)],
      },
      practice: [
        {
          conceptTitle: "Mitosis",
          problems: [
            LIVE_TAUT_Q,
            mcq(
              "A cell splits into two identical daughter cells. What process just happened?",
              "Cell division",
              ["Photosynthesis", "Respiration", "Fermentation"]
            ),
            realMcq(7),
            realMcq(8),
            realMcq(9),
            realMcq(10),
            realMcq(11),
            realMcq(12),
          ],
        },
      ],
    },
  ],
  quiz: [realMcq(0), realMcq(1), realMcq(2), realMcq(3), realMcq(4)],
  curveballQuestions: [],
};

check("the thin dirty-card guide is not served thin after cleaning", () => {
  assert.strictEqual(countGuideQuestions(cachedThinDirtyCards).total, 16);
  const decision = decideCachedGuide(cachedThinDirtyCards);
  assert.strictEqual(decision.action, "topUp");
  // 3 live questions + 1 dirty concept definition = 4.
  assert.strictEqual(decision.tautologiesRemoved, 4);
  assert.strictEqual(countTautologicalItems(decision.guide), 0);
  assert.strictEqual(countGuideQuestions(decision.guide).total, 13);
  assert.strictEqual(missingQuestionCount(decision.guide), 7);
  assert.strictEqual(
    JSON.stringify(decision.guide).includes("identifies cell division as the topic"),
    false
  );
});

check("the cleaned thin guide refills to exactly 20 — and the top-up filter still drops topic-answer questions", () => {
  const decision = decideCachedGuide(cachedThinDirtyCards);
  assert.strictEqual(decision.action, "topUp");
  const fresh = [13, 14, 15, 16, 17, 18, 19].map(realMcq);
  const refilled = appendTopUpQuestions(
    decision.guide,
    [...fresh, LIVE_TAUT_Q],
    { includeQuiz: true }
  );
  assert.strictEqual(refilled.added, 7);
  assert.strictEqual(countGuideQuestions(refilled.guide).total, 20);
  assert.strictEqual(missingQuestionCount(refilled.guide), 0);
  assert.strictEqual(countTautologicalItems(refilled.guide), 0);
  assert.strictEqual(
    JSON.stringify(refilled.guide).includes("identifies cell division as the topic"),
    false
  );
});

console.log(`\n${checks} checks passed`);
