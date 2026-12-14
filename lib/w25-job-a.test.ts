/**
 * Wave 25 Job A tests: cached guides are cleaned on READ.
 *
 * Root cause (Dec 9 re-test, B2): sanitizeGuide only ran at
 * generation time, so a cached "Cell Division" guide built before
 * the Wave 23 fix was served as-is — tautological checkpoint Q1,
 * practice Q1, worksheet Q14, and a single tautological glossary
 * entry ("Cell division: The supplied material identifies cell
 * division as the topic but does not define it."), even though a
 * fresh "Krebs Cycle" build was clean. decideCachedGuide (see
 * lib/guideQuality.ts) is the fix: sanitize first, judge the
 * 20-question floor on the CLEANED count, serve when it still
 * holds, hand the guide to the top-up pass when it does not.
 *
 * Run: npx tsx lib/w25-job-a.test.ts
 * (Plain node:assert, no network, no live database.)
 */
import assert from "node:assert";
import { countGuideQuestions, missingQuestionCount } from "./questionCount";
import {
  countTautologicalItems,
  decideCachedGuide,
} from "./guideQuality";
import {
  appendTopUpQuestions,
  questionAsksForTopicItself,
} from "./questionTopUp";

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

/** The tautological padding the pre-fix model wrote, in its live
 *  wording: a question that can only be answered by naming the
 *  topic. */
const TAUT_QUESTION = mcq(
  "What topic does the supplied material name?",
  "Cell Division",
  ["Mitosis", "Meiosis", "Photosynthesis"]
);
const TAUT_CURVEBALLS = [
  {
    question: "What topic does the supplied material name?",
    skill: "recall",
    answer: "Cell Division",
    explanation: "The material names cell division.",
  },
  {
    question: "What subject does the material cover?",
    skill: "recall",
    answer: "Cell Division",
    explanation: "The material covers cell division.",
  },
];
/** The re-test's glossary entry, verbatim: the Wave 23 guard did
 *  NOT catch this wording ("identifies … as the topic" / "does
 *  not define it") — Wave 25 Job A extends the glossary
 *  meta-patterns so it is dropped too. */
const TAUT_GLOSSARY = {
  term: "Cell division",
  definition:
    "The supplied material identifies cell division as the topic but does not define it.",
};
const REAL_GLOSSARY = {
  term: "Mitosis",
  definition:
    "The process by which one cell splits into two identical daughter cells.",
};

/** 27 distinct real cell-division questions (answer + 3
 *  distractors each). None is tautological: every answer says
 *  more than the topic, and no question asks for the topic. */
const REAL: Array<[string, string, [string, string, string]]> = [
  ["Which phase of mitosis is characterized by chromosomes lining up along the cell's equator?", "Metaphase", ["Anaphase", "Telophase", "Prophase"]],
  ["During which phase do sister chromatids separate and move to opposite poles?", "Anaphase", ["Metaphase", "Telophase", "Interphase"]],
  ["What structure pulls chromosomes apart during mitosis?", "Spindle fibers", ["Ribosomes", "Golgi apparatus", "Lysosomes"]],
  ["In which phase does the nuclear envelope break down?", "Prometaphase", ["Telophase", "Anaphase", "Cytokinesis"]],
  ["What is the final stage of mitosis, when two nuclei form?", "Telophase", ["Prophase", "Metaphase", "Anaphase"]],
  ["What divides the cytoplasm after mitosis?", "Cytokinesis", ["Karyokinesis", "Meiosis", "Fertilization"]],
  ["Which phase of the cell cycle is the cell growing and copying its DNA?", "Interphase", ["Mitosis", "Cytokinesis", "Apoptosis"]],
  ["What is the name of the structure where spindle fibers attach to a chromosome?", "Centromere", ["Centrosome", "Chromatid", "Nucleolus"]],
  ["How many daughter cells does mitosis produce?", "Two", ["One", "Four", "Eight"]],
  ["Which type of cell division produces four genetically different cells?", "Meiosis", ["Mitosis", "Binary fission", "Budding"]],
  ["What checkpoint checks that DNA is undamaged before the cell divides?", "G1 checkpoint", ["G2 checkpoint", "M checkpoint", "S checkpoint"]],
  ["Which organelle organizes the spindle fibers in animal cells?", "Centrosome", ["Mitochondrion", "Endoplasmic reticulum", "Vacuole"]],
  ["What happens during the S phase of interphase?", "DNA replication", ["Cell growth", "Nuclear division", "Cytoplasm division"]],
  ["Which phase comes immediately after metaphase?", "Anaphase", ["Prophase", "Telophase", "Interphase"]],
  ["What holds sister chromatids together before they separate?", "Cohesin", ["Actin", "Tubulin", "Keratin"]],
  ["In plant cells, what structure forms to divide the cytoplasm?", "Cell plate", ["Cleavage furrow", "Cell wall", "Middle lamella"]],
  ["Which process reduces the chromosome number by half?", "Meiosis", ["Mitosis", "Fertilization", "Replication"]],
  ["What is the division of the nucleus called?", "Karyokinesis", ["Cytokinesis", "Karyotype", "Plasmolysis"]],
  ["Which checkpoint ensures chromosomes are attached to the spindle?", "Metaphase checkpoint", ["G1 checkpoint", "G2 checkpoint", "S checkpoint"]],
  ["What phase of mitosis sees chromosomes condense and become visible?", "Prophase", ["Telophase", "Anaphase", "Cytokinesis"]],
  ["What is the main difference between mitosis and meiosis?", "Meiosis produces four haploid cells", ["Mitosis produces four haploid cells", "Meiosis produces two diploid cells", "Mitosis produces four diploid cells"]],
  ["Which checkpoint checks DNA replication is complete?", "G2 checkpoint", ["G1 checkpoint", "M checkpoint", "S checkpoint"]],
  ["What enzyme unwinds DNA before replication?", "Helicase", ["Ligase", "Polymerase", "Primase"]],
  ["During which phase do chromosomes first become visible as distinct structures?", "Prophase", ["Metaphase", "Anaphase", "Telophase"]],
  ["What is the name for the programmed death of a cell that fails division checkpoints?", "Apoptosis", ["Necrosis", "Mitosis", "Senescence"]],
  ["What are the two main stages of the cell cycle?", "Interphase and mitotic phase", ["Prophase and metaphase", "Mitosis and meiosis", "Growth and death"]],
  ["What structure forms between the two new nuclei in a dividing plant cell?", "Phragmoplast", ["Spindle", "Centrosome", "Cleavage furrow"]],
];
const realMcq = (i: number): Mcq => {
  const [q, a, w] = REAL[i]!;
  return mcq(q, a, w);
};

function allQuestionTexts(guide: {
  modules?: Array<{
    practice?: Array<{ problems?: Array<{ question?: string }> }>;
    checkpoint?: { questions?: Array<{ question?: string }> };
  }>;
  quiz?: Array<{ question?: string }>;
  finalReview?: { questions?: Array<{ question?: string }> };
  curveballQuestions?: Array<{ question?: string }>;
}): string[] {
  const out: string[] = [];
  for (const mod of guide.modules ?? []) {
    for (const g of mod.practice ?? []) {
      for (const p of g.problems ?? []) {
        if (p.question) out.push(p.question);
      }
    }
    for (const q of mod.checkpoint?.questions ?? []) {
      if (q.question) out.push(q.question);
    }
  }
  for (const q of guide.quiz ?? []) if (q.question) out.push(q.question);
  for (const q of guide.finalReview?.questions ?? []) {
    if (q.question) out.push(q.question);
  }
  for (const q of guide.curveballQuestions ?? []) {
    if (q.question) out.push(q.question);
  }
  return out;
}

// --- (1) A cached pre-fix guide is served clean ---------------------------
// Raw: 24 counted questions (20 real + 1 tautological checkpoint
// Q1 + 1 tautological practice Q + 2 tautological curveballs),
// a tautological glossary entry and a tautological FAQ entry.
// Cleaned: 20 real questions, no tautology anywhere.
const cachedPreFix = {
  topicType: "science",
  guideTitle: "Cell Division Study Guide",
  summary: "How cells divide by mitosis.",
  studyGuide: "Cell division is how one cell becomes two.",
  objectives: [],
  realWorldApplications: [],
  keyConcepts: [],
  keyTerms: [TAUT_GLOSSARY, REAL_GLOSSARY],
  faq: [
    {
      question: "What topic does this guide cover?",
      answer: "Cell division is the topic of this guide.",
    },
    {
      question: "How long does mitosis take in a human cell?",
      answer: "About an hour in most human cells.",
    },
  ],
  modules: [
    {
      moduleNumber: 1,
      title: "Cell division basics",
      intro: "How one cell becomes two.",
      format: "core-ideas",
      concepts: [
        {
          kind: "definition",
          label: "Mitosis",
          title: "Mitosis",
          formulaOrDefinition:
            "Division producing two identical cells.",
          example: "One skin cell divides into two skin cells.",
          explanation: "Mitosis copies the cell and splits it in two.",
        },
      ],
      checkpoint: {
        questions: [TAUT_QUESTION, realMcq(0), realMcq(1), realMcq(2), realMcq(3)],
      },
      practice: [
        {
          conceptTitle: "Mitosis",
          problems: [
            TAUT_QUESTION,
            realMcq(4),
            realMcq(5),
            realMcq(6),
            realMcq(7),
            realMcq(8),
            realMcq(9),
          ],
        },
        {
          conceptTitle: "Meiosis",
          problems: [
            realMcq(10),
            realMcq(11),
            realMcq(12),
            realMcq(13),
            realMcq(14),
            realMcq(15),
          ],
        },
      ],
    },
  ],
  quiz: [realMcq(16), realMcq(17), realMcq(18), realMcq(19)],
  curveballQuestions: TAUT_CURVEBALLS,
};

check("cached pre-fix guide: 24 counted questions raw, 6 tautological items", () => {
  assert.strictEqual(countGuideQuestions(cachedPreFix).total, 24);
  assert.strictEqual(countTautologicalItems(cachedPreFix), 6);
});

check("cached pre-fix guide is served clean at the 20-question floor", () => {
  const decision = decideCachedGuide(cachedPreFix);
  assert.strictEqual(decision.action, "serve");
  assert.strictEqual(decision.tautologiesRemoved, 6);
  assert.strictEqual(decision.changed, true);
  const guide = decision.guide;
  assert.strictEqual(countGuideQuestions(guide).total, 20);
  assert.strictEqual(countTautologicalItems(guide), 0);
  // No question left asks for the topic itself (the worksheet is
  // built from these questions, so worksheet Q14 goes with them).
  for (const text of allQuestionTexts(guide)) {
    assert.strictEqual(
      questionAsksForTopicItself(text),
      false,
      `tautological question survived cleaning: ${text}`
    );
  }
  // The glossary keeps the real definition and loses the
  // topic-defined-by-the-topic entry.
  assert.deepStrictEqual(guide.keyTerms, [REAL_GLOSSARY]);
  // The tautological FAQ entry goes; the real one stays.
  assert.strictEqual(guide.faq?.length, 1);
  assert.strictEqual(
    guide.faq?.[0]?.question,
    "How long does mitosis take in a human cell?"
  );
  // Both tautological curveballs go.
  assert.strictEqual(guide.curveballQuestions?.length, 0);
});

// --- (2) Cleaning below the floor hands the guide to top-up ------------
// Raw: 17 counted questions (13 real + 1 tautological checkpoint
// Q1 + 1 tautological practice Q + 2 tautological curveballs).
// Cleaned: 13 real questions — 7 short of the floor.
const cachedThinAfterCleaning = {
  topicType: "science",
  guideTitle: "Cell Division Study Guide",
  summary: "How cells divide by mitosis.",
  studyGuide: "Cell division is how one cell becomes two.",
  objectives: [],
  realWorldApplications: [],
  keyConcepts: [],
  keyTerms: [TAUT_GLOSSARY, REAL_GLOSSARY],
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
          label: "Mitosis",
          title: "Mitosis",
          formulaOrDefinition:
            "Division producing two identical cells.",
          example: "One skin cell divides into two skin cells.",
          explanation: "Mitosis copies the cell and splits it in two.",
        },
      ],
      checkpoint: {
        questions: [TAUT_QUESTION, realMcq(0), realMcq(1)],
      },
      practice: [
        {
          conceptTitle: "Mitosis",
          problems: [
            TAUT_QUESTION,
            realMcq(2),
            realMcq(3),
            realMcq(4),
            realMcq(5),
            realMcq(6),
            realMcq(7),
            realMcq(8),
          ],
        },
      ],
    },
  ],
  quiz: [realMcq(9), realMcq(10), realMcq(11), realMcq(12)],
  curveballQuestions: TAUT_CURVEBALLS,
};

check("cached guide that drops below the floor when cleaned is not served thin", () => {
  assert.strictEqual(countGuideQuestions(cachedThinAfterCleaning).total, 17);
  const decision = decideCachedGuide(cachedThinAfterCleaning);
  assert.strictEqual(decision.action, "topUp");
  assert.strictEqual(countTautologicalItems(decision.guide), 0);
  assert.strictEqual(countGuideQuestions(decision.guide).total, 13);
  assert.strictEqual(missingQuestionCount(decision.guide), 7);
});

check("the cleaned thin guide refills to exactly 20 with fresh questions", () => {
  const decision = decideCachedGuide(cachedThinAfterCleaning);
  assert.strictEqual(decision.action, "topUp");
  // The 7 fresh questions the top-up pass would fetch: distinct
  // from the 13 already in the guide, none tautological.
  const fresh = [13, 14, 15, 16, 17, 18, 19].map(realMcq);
  const refilled = appendTopUpQuestions(decision.guide, fresh, {
    includeQuiz: true,
  });
  assert.strictEqual(refilled.added, 7);
  assert.strictEqual(countGuideQuestions(refilled.guide).total, 20);
  assert.strictEqual(missingQuestionCount(refilled.guide), 0);
  assert.strictEqual(countTautologicalItems(refilled.guide), 0);
});

// --- (3) A clean cached guide is served unchanged -------------------------
const cachedClean = {
  topicType: "science",
  guideTitle: "Cell Division Study Guide",
  summary: "How cells divide by mitosis.",
  studyGuide: "Cell division is how one cell becomes two.",
  objectives: [],
  realWorldApplications: [],
  keyConcepts: [],
  keyTerms: [REAL_GLOSSARY],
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
      intro: "How one cell becomes two.",
      format: "core-ideas",
      concepts: [
        {
          kind: "definition",
          label: "Mitosis",
          title: "Mitosis",
          formulaOrDefinition:
            "Division producing two identical cells.",
          example: "One skin cell divides into two skin cells.",
          explanation: "Mitosis copies the cell and splits it in two.",
        },
      ],
      checkpoint: {
        questions: [realMcq(0), realMcq(1), realMcq(2), realMcq(3), realMcq(4)],
      },
      practice: [
        {
          conceptTitle: "Mitosis",
          problems: [
            realMcq(5),
            realMcq(6),
            realMcq(7),
            realMcq(8),
            realMcq(9),
            realMcq(10),
          ],
        },
        {
          conceptTitle: "Meiosis",
          problems: [
            realMcq(11),
            realMcq(12),
            realMcq(13),
            realMcq(14),
            realMcq(15),
          ],
        },
      ],
    },
  ],
  quiz: [realMcq(16), realMcq(17), realMcq(18), realMcq(19)],
  curveballQuestions: [
    {
      question: "A skin cell is cut during a paper cut — how does mitosis help it heal?",
      skill: "application",
      answer: "Mitosis produces new skin cells to replace the damaged ones.",
      explanation: "New cells come from mitosis of nearby skin cells.",
    },
  ],
};

check("cached MC guide is served with options stripped (open-ended conversion)", () => {
  assert.strictEqual(countGuideQuestions(cachedClean).total, 21);
  const decision = decideCachedGuide(cachedClean);
  assert.strictEqual(decision.action, "serve");
  assert.strictEqual(decision.tautologiesRemoved, 0);
  assert.strictEqual(decision.changed, true);
  assert.ok(!JSON.stringify(decision.guide).includes('"options"'));
});

console.log(`\n${checks} checks passed`);
