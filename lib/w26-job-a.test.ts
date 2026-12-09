/**
 * Wave 26 Job A tests: the cached-guide sanitizer catches the
 * Dec 9 re-test's LIVE tautologies.
 *
 * Root cause (Dec 9 re-test, deployment 10b5245): the served
 * "Cell Division" guide still carried the exact forbidden
 * glossary entry ("The supplied material identifies cell division
 * as the topic but does not define it.") and scenario questions
 * whose answer is just the topic — while the server log showed
 * "cache hit: { cleanedTautologies: 0 }". The wiring was fine
 * (decideCachedGuide ran on the cache-hit branch); the DETECTORS
 * were the problem, in two places:
 *
 *  (1) isTautologicalQuestion only caught questions that ask for
 *      the topic itself, or whose question AND answer both add
 *      nothing beyond the topic. The live questions are long
 *      scenarios ("During mitosis, one parent cell produces two
 *      daughter cells that are genetically identical. What large
 *      process…", "During a study session, a group of friends
 *      agrees to focus on the idea that living things grow
 *      because…", "…what process just happened?") — the wording
 *      adds words beyond the topic, so the question side looked
 *      substantive, even though the correct answer is just the
 *      topic. Fix: ANY question whose correct answer equals the
 *      topic is tautological, regardless of phrasing.
 *  (2) The glossary meta-patterns only ran on the structured
 *      keyTerms array — and the exact live wording IS caught
 *      there (asserted below). The live copy therefore sits in
 *      the guide's free text, where no check ever looked: the
 *      model writes the same glossary line into the study-guide
 *      Markdown (and the cheat sheet). Fix: scrub
 *      meta-definition sentences from the free-text fields too,
 *      and count them, so the log's cleanedTautologies tells the
 *      truth.
 *
 * Run: npx tsx lib/w26-job-a.test.ts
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
  answerEqualsTopic,
  appendTopUpQuestions,
  containsMetaDefinition,
  isTautologicalGlossaryEntry,
  isTautologicalQuestion,
} from "./questionTopUp";
import {
  isOverloadedError,
  isRetryableProviderError,
  OVERLOADED_MESSAGE,
} from "./providers";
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

/** The Dec 9 re-test's live tautological questions. The question
 *  texts are quoted verbatim up to the report's truncation ("…");
 *  the tails are the minimal natural completion — detection does
 *  not depend on them, because the rule is the ANSWER, not the
 *  phrasing. */
const LIVE_CHECKPOINT_Q = mcq(
  "During mitosis, one parent cell produces two daughter cells that are genetically identical. What large process is this an example of?",
  "Cell division",
  ["Photosynthesis", "Respiration", "Fermentation"]
);
const LIVE_PRACTICE_Q = mcq(
  "During a study session, a group of friends agrees to focus on the idea that living things grow because cells divide. What process are they studying?",
  "Cell division",
  ["Photosynthesis", "Respiration", "Digestion"]
);
/** Worksheet Q14–18 phrasing ("what process just happened"):
 *  worksheet questions are DERIVED from the guide's own practice
 *  / checkpoint / quiz questions (see lib/worksheet.ts), so the
 *  fixture puts it in as a practice problem — cleaning the guide
 *  cleans the worksheet with it. */
const LIVE_WORKSHEET_Q = mcq(
  "A cell splits into two identical daughter cells. What process just happened?",
  "Cell division",
  ["Photosynthesis", "Respiration", "Fermentation"]
);
/** The exact forbidden glossary entry, verbatim from the re-test. */
const LIVE_GLOSSARY_DEF =
  "The supplied material identifies cell division as the topic but does not define it.";
const LIVE_GLOSSARY = {
  term: "Cell division",
  definition: LIVE_GLOSSARY_DEF,
};
const REAL_GLOSSARY = {
  term: "Mitosis",
  definition:
    "The process by which one cell splits into two identical daughter cells.",
};

/** 20 distinct real cell-division questions (test-only fixtures).
 *  Every answer is a real sub-concept, never the topic itself. */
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
];
const realMcq = (i: number): Mcq => {
  const [q, a, w] = REAL[i]!;
  return mcq(q, a, w);
};

// --- (1) The answer-equals-topic rule --------------------------------------

check("a question whose answer is the topic is tautological whatever the scenario says", () => {
  assert.strictEqual(
    isTautologicalQuestion(LIVE_CHECKPOINT_Q.question, "Cell division", "Cell Division"),
    true,
    "the live checkpoint question"
  );
  assert.strictEqual(
    isTautologicalQuestion(LIVE_PRACTICE_Q.question, "Cell division", "Cell Division"),
    true,
    "the live practice question"
  );
  assert.strictEqual(
    isTautologicalQuestion(LIVE_WORKSHEET_Q.question, "Cell division", "Cell Division"),
    true,
    "the live worksheet phrasing"
  );
  // The old Wave 22 carve-out is gone on purpose (see
  // isTautologicalQuestion): "What is mitosis?" answered with
  // just the topic is padding now too.
  assert.strictEqual(
    isTautologicalQuestion("What is mitosis?", "Cell division", "Cell Division"),
    true
  );
});

check("answerEqualsTopic ignores case, punctuation and a leading article — and nothing else", () => {
  assert.strictEqual(answerEqualsTopic("Cell division", "Cell Division"), true);
  assert.strictEqual(answerEqualsTopic("Cell division.", "Cell Division"), true);
  assert.strictEqual(answerEqualsTopic("CELL DIVISION!", "Cell Division"), true);
  assert.strictEqual(answerEqualsTopic("The cell division", "Cell Division"), true);
  assert.strictEqual(answerEqualsTopic("The Great Gatsby", "The Great Gatsby"), true);
  assert.strictEqual(answerEqualsTopic("Mitosis", "Cell Division"), false);
  assert.strictEqual(
    answerEqualsTopic(
      "Cell division is the process by which one cell splits into two",
      "Cell Division"
    ),
    false,
    "an answer that ADDS words beyond the topic is not an equal"
  );
  assert.strictEqual(answerEqualsTopic("", "Cell Division"), false);
  assert.strictEqual(answerEqualsTopic("Cell division", ""), false);
});

check("real sub-concept questions still survive", () => {
  assert.strictEqual(
    isTautologicalQuestion(
      "Which phase of mitosis separates sister chromatids?",
      "Anaphase",
      "Cell Division"
    ),
    false
  );
  assert.strictEqual(
    isTautologicalQuestion(
      "Which process produces two identical daughter cells?",
      "Mitosis",
      "Cell Division"
    ),
    false
  );
  assert.strictEqual(
    isTautologicalQuestion(
      "What topic does the supplied material name?",
      "Cell Division",
      "Cell Division"
    ),
    true,
    "the old topic-ask still drops"
  );
});

// --- (2) The glossary entry, in every place the model puts it ------------

check("the exact live glossary wording is meta-definition, wherever it sits", () => {
  assert.strictEqual(
    isTautologicalGlossaryEntry("Cell division", LIVE_GLOSSARY_DEF, "Cell Division"),
    true,
    "the structured keyTerms entry (Wave 25 already caught this)"
  );
  assert.strictEqual(containsMetaDefinition(LIVE_GLOSSARY_DEF), true);
  assert.strictEqual(
    containsMetaDefinition(REAL_GLOSSARY.definition),
    false,
    "a real definition is not meta"
  );
  assert.strictEqual(
    containsMetaDefinition("Cell division is how one cell becomes two identical cells."),
    false,
    "real guide prose is not meta"
  );
});

// --- (3) A cached guide carrying the live failures is served clean --------

/** Raw: 23 counted questions (20 real + the 3 live tautological
 *  ones), the meta glossary entry in keyTerms AND in the
 *  study-guide Markdown AND in the cheat sheet AND in
 *  keyConcepts, and a real-question FAQ entry whose ANSWER is the
 *  meta sentence. Cleaned: exactly 20 real questions, no
 *  tautology anywhere. */
const cachedLiveDirty = {
  topicType: "science",
  guideTitle: "Cell Division Study Guide",
  summary: "How cells divide by mitosis.",
  studyGuide:
    "# Cell Division\n" +
    "Cell division is how one cell becomes two identical cells.\n" +
    "## Glossary\n" +
    `- **Cell division:** ${LIVE_GLOSSARY_DEF}\n` +
    "- **Mitosis:** The process by which one cell splits into two identical daughter cells.",
  objectives: [],
  realWorldApplications: [],
  keyConcepts: ["Mitosis", LIVE_GLOSSARY_DEF],
  keyTerms: [LIVE_GLOSSARY, REAL_GLOSSARY],
  cheatSheet:
    `Mitosis: one cell becomes two identical cells. ${LIVE_GLOSSARY_DEF}`,
  faq: [
    {
      question: "How long does mitosis take in a human cell?",
      answer: "About an hour in most human cells.",
    },
    {
      question: "What is mitosis?",
      answer: LIVE_GLOSSARY_DEF,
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
        questions: [LIVE_CHECKPOINT_Q, realMcq(0), realMcq(1), realMcq(2), realMcq(3)],
      },
      practice: [
        {
          conceptTitle: "Mitosis",
          problems: [LIVE_PRACTICE_Q, LIVE_WORKSHEET_Q, realMcq(4), realMcq(5), realMcq(6)],
        },
        {
          conceptTitle: "Meiosis",
          problems: [realMcq(7), realMcq(8), realMcq(9), realMcq(10), realMcq(11), realMcq(12)],
        },
      ],
    },
  ],
  quiz: [realMcq(13), realMcq(14), realMcq(15), realMcq(16), realMcq(17), realMcq(18), realMcq(19)],
  curveballQuestions: [],
};

check("the live-dirty cached guide counts 8 tautological items, not 0", () => {
  assert.strictEqual(countGuideQuestions(cachedLiveDirty).total, 23);
  // 3 live questions + 1 keyTerms entry + 1 Markdown glossary
  // line + 1 cheat-sheet sentence + 1 keyConcepts string + 1
  // meta FAQ answer = 8. The Dec 9 log said 0.
  assert.strictEqual(countTautologicalItems(cachedLiveDirty), 8);
});

check("the live-dirty cached guide is served clean at exactly 20 questions", () => {
  const decision = decideCachedGuide(cachedLiveDirty);
  assert.strictEqual(decision.action, "serve");
  assert.strictEqual(decision.tautologiesRemoved, 8);
  assert.strictEqual(decision.changed, true);
  const guide = decision.guide;
  assert.strictEqual(countGuideQuestions(guide).total, 20);
  assert.strictEqual(countTautologicalItems(guide), 0);
  // No question left is answered by just the topic — the
  // worksheet is built from these questions, so worksheet Q14–18
  // go with them.
  const worksheet = buildWorksheet(
    "Cell Division Study Guide",
    guide as never,
    "long"
  );
  assert.strictEqual(worksheet.questions.length, 20);
  for (const wq of worksheet.questions) {
    assert.strictEqual(
      answerEqualsTopic(wq.answer, "Cell Division"),
      false,
      `tautological worksheet question survived: ${wq.prompt}`
    );
  }
  // The glossary is gone from every place it hid: the Markdown
  // keeps its real lines, the cheat sheet keeps its real
  // sentence, the key terms keep the real definition.
  assert.strictEqual(
    (guide.studyGuide as string).includes("identifies cell division"),
    false
  );
  assert.strictEqual(
    (guide.studyGuide as string).includes("Mitosis"),
    true,
    "the real glossary line in the Markdown survives"
  );
  assert.strictEqual(
    guide.cheatSheet,
    "Mitosis: one cell becomes two identical cells."
  );
  assert.deepStrictEqual(guide.keyTerms, [REAL_GLOSSARY]);
  assert.deepStrictEqual(guide.keyConcepts, ["Mitosis"]);
  // The meta-answer FAQ entry goes; the real one stays.
  assert.strictEqual(guide.faq?.length, 1);
  assert.strictEqual(
    guide.faq?.[0]?.question,
    "How long does mitosis take in a human cell?"
  );
  // sanitizeGuide is idempotent on the cleaned guide.
  assert.strictEqual(
    countTautologicalItems(sanitizeGuide(guide as never) as never),
    0
  );
});

// --- (4) Cleaning below the floor still hands the guide to top-up --------

/** Raw: 16 counted questions (13 real + the 3 live tautological
 *  ones). Cleaned: 13 real — 7 short of the floor. */
const cachedThinLiveDirty = {
  topicType: "science",
  guideTitle: "Cell Division Study Guide",
  summary: "How cells divide by mitosis.",
  studyGuide: "Cell division is how one cell becomes two.",
  objectives: [],
  realWorldApplications: [],
  keyConcepts: [],
  keyTerms: [LIVE_GLOSSARY, REAL_GLOSSARY],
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
        questions: [LIVE_CHECKPOINT_Q, realMcq(0), realMcq(1)],
      },
      practice: [
        {
          conceptTitle: "Mitosis",
          problems: [
            LIVE_PRACTICE_Q,
            LIVE_WORKSHEET_Q,
            realMcq(2),
            realMcq(3),
            realMcq(4),
            realMcq(5),
            realMcq(6),
            realMcq(7),
          ],
        },
      ],
    },
  ],
  quiz: [realMcq(8), realMcq(9), realMcq(10), realMcq(11), realMcq(12)],
  curveballQuestions: [],
};

check("the thin live-dirty guide is not served thin after cleaning", () => {
  assert.strictEqual(countGuideQuestions(cachedThinLiveDirty).total, 16);
  const decision = decideCachedGuide(cachedThinLiveDirty);
  assert.strictEqual(decision.action, "topUp");
  // 3 live questions + 1 keyTerms entry = 4.
  assert.strictEqual(decision.tautologiesRemoved, 4);
  assert.strictEqual(countTautologicalItems(decision.guide), 0);
  assert.strictEqual(countGuideQuestions(decision.guide).total, 13);
  assert.strictEqual(missingQuestionCount(decision.guide), 7);
});

check("the cleaned thin guide refills to exactly 20 — and the top-up filter drops topic-answer questions too", () => {
  const decision = decideCachedGuide(cachedThinLiveDirty);
  assert.strictEqual(decision.action, "topUp");
  // The 7 fresh questions the top-up pass would fetch, plus one
  // the model must NOT be allowed to smuggle back in: a fresh
  // question whose answer is just the topic.
  const fresh = [13, 14, 15, 16, 17, 18, 19].map(realMcq);
  const refilled = appendTopUpQuestions(
    decision.guide,
    [...fresh, mcq("What is mitosis?", "Cell division", ["Photosynthesis", "Respiration", "Fermentation"])],
    { includeQuiz: true }
  );
  assert.strictEqual(refilled.added, 7);
  assert.strictEqual(countGuideQuestions(refilled.guide).total, 20);
  assert.strictEqual(missingQuestionCount(refilled.guide), 0);
  assert.strictEqual(countTautologicalItems(refilled.guide), 0);
});

// --- (5) The Gemini quota failure rotates, and never reaches the student --

check("a Gemini quota exhaustion classifies as overloaded / retryable, so the chain rotates", () => {
  const geminiQuota = new Error(
    "You exceeded your current quota, please try again later. Please retry in 14h2m52s"
  );
  assert.strictEqual(isOverloadedError(geminiQuota), true);
  assert.strictEqual(isRetryableProviderError(geminiQuota), true);
  const geminiQuota429 = Object.assign(
    new Error("You exceeded your current quota, please try again later."),
    { statusCode: 429 }
  );
  assert.strictEqual(isOverloadedError(geminiQuota429), true);
  assert.strictEqual(isRetryableProviderError(geminiQuota429), true);
});

check("the message a student sees on total failure names no provider and no quota", () => {
  assert.strictEqual(
    OVERLOADED_MESSAGE,
    "StudySMART's AI services are busy right now — try again in a few seconds."
  );
  assert.strictEqual(/gemini/i.test(OVERLOADED_MESSAGE), false);
  assert.strictEqual(/quota/i.test(OVERLOADED_MESSAGE), false);
});

console.log(`\n${checks} checks passed`);
