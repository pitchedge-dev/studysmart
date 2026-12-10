/**
 * Wave 29 Job C tests: the cache-clean count is 3, not 14.
 *
 * Verdict (see the Wave 29 Job C note on decideCachedGuide in
 * lib/guideQuality.ts): the Wave 27 re-test's
 * "cache hit: { cleanedTautologies: 3 }" is CORRECT. Wave 27
 * predicted 14 ("previous 10 + 4 card/intro items"), but that
 * double-counted the 10 question tautologies: the Wave 26
 * re-test's first repeat already removed them and the route
 * wrote the cleaned, topped-up guide back under both cache
 * keys, so the second Wave 26 repeat already logged 0. The
 * cached copy the Wave 27 re-test read could only ever carry
 * what Wave 26's code did not cover — the card/intro
 * meta-definition sentences. And the "4" was the Wave 27 test
 * fixture's synthetic worst case (the sentence stacked into
 * intro + Term 1 definition + Term 1 explanation + Term 2
 * definition to exercise every scrub path), not a measurement
 * of the live guide: live it carried 3.
 *
 * So this file pins the live shape: a cached guide whose
 * questions are already clean (the Wave 26 write-back state)
 * but whose cards/intro carry exactly 3 meta-definition
 * sentences counts exactly 3, serves clean at 20 questions,
 * and counts 0 on the re-served copy. A fourth check proves
 * the counter is not blind to the fixture's 4th location: put
 * the sentence in Term 1's explanation as well and the count
 * rises to 4 — the live 3 means the sentence simply was not
 * there, not that it was missed.
 *
 * Run: npx tsx lib/w29-job-c.test.ts
 * (Plain node:assert, no network, no live database.)
 */
import assert from "node:assert";
import { countGuideQuestions } from "./questionCount";
import {
  countTautologicalItems,
  decideCachedGuide,
  sanitizeGuide,
} from "./guideQuality";

let checks = 0;
function check(name: string, fn: () => void) {
  fn();
  checks += 1;
  console.log(`ok - ${name}`);
}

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
 *  Every answer is a real sub-concept, never the topic itself —
 *  the Wave 26 write-back state: the questions are already clean. */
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

/** The live shape at the Wave 27 re-test: questions, glossary,
 *  Markdown and cheat sheet already clean (the Wave 26
 *  write-back), but the sentence still in THREE card/intro
 *  places — Term 1's definition (the observed live one, the
 *  whole definition), the module intro, and Term 2's definition
 *  (appended to a real definition). Counted: 3, not 14 and not
 *  the fixture's 4. */
function cachedWave26CleanGuide() {
  return {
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
        concepts: [
          {
            kind: "definition",
            label: "Term 1",
            title: "Cell Division",
            formulaOrDefinition: LIVE_META_DEF,
            example: "One skin cell divides into two skin cells.",
            explanation: "Mitosis copies the cell and splits it in two.",
          },
          {
            kind: "definition",
            label: "Term 2",
            title: "Mitosis",
            formulaOrDefinition: `Mitosis splits one cell into two identical cells. ${LIVE_META_DEF}`,
            example: "A fertilised egg divides again and again by mitosis.",
            explanation: "Mitosis copies the chromosomes, then splits the cell.",
          },
        ],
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
}

check("the Wave-26-clean cached guide counts exactly 3 tautological items, not 14", () => {
  const guide = cachedWave26CleanGuide();
  assert.strictEqual(countGuideQuestions(guide).total, 20);
  // 3 card/intro meta sentences. The 10 question tautologies
  // are NOT here to count: the Wave 26 re-test's first repeat
  // removed them and wrote the cleaned copy back, so a later
  // repeat can only ever clean what Wave 26's code did not
  // cover. 14 would double-count them.
  assert.strictEqual(countTautologicalItems(guide), 3);
});

check("the 3-item guide is served clean at exactly 20 questions", () => {
  const decision = decideCachedGuide(cachedWave26CleanGuide());
  assert.strictEqual(decision.action, "serve");
  assert.strictEqual(decision.tautologiesRemoved, 3);
  assert.strictEqual(decision.changed, true);
  const guide = decision.guide;
  assert.strictEqual(countGuideQuestions(guide).total, 20);
  assert.strictEqual(countTautologicalItems(guide), 0);
  // The forbidden sentence is gone from the WHOLE served guide.
  const serialized = JSON.stringify(guide);
  assert.strictEqual(
    serialized.includes("identifies cell division as the topic"),
    false,
    "the sentence survives somewhere in the served guide"
  );
  assert.strictEqual(serialized.includes("does not define it"), false);
  // Term 1's definition WAS only the sentence: it comes back
  // empty, so the card shows no definition box at all (the
  // re-test's observation). The real content around it survives.
  const mod = (guide as unknown as { modules: Array<{ intro: string; concepts: Array<{ formulaOrDefinition: string; explanation: string }> }> }).modules[0]!;
  assert.strictEqual(mod.intro, "How one cell becomes two.");
  assert.strictEqual(mod.concepts[0]!.formulaOrDefinition, "");
  assert.strictEqual(
    mod.concepts[1]!.formulaOrDefinition,
    "Mitosis splits one cell into two identical cells."
  );
  // sanitizeGuide is idempotent on the cleaned guide.
  assert.strictEqual(
    countTautologicalItems(sanitizeGuide(guide as never) as never),
    0
  );
});

check("the re-served copy counts 0 — the second repeat's log line", () => {
  const first = decideCachedGuide(cachedWave26CleanGuide());
  assert.strictEqual(first.action, "serve");
  // The route writes this cleaned copy back under the key that
  // hit (decision.changed is true), so the next repeat reads
  // the copy below and logs cleanedTautologies: 0.
  const second = decideCachedGuide(first.guide);
  assert.strictEqual(second.action, "serve");
  assert.strictEqual(second.tautologiesRemoved, 0);
  assert.strictEqual(second.changed, false);
  assert.strictEqual(countGuideQuestions(second.guide).total, 20);
});

check("the counter sees the Wave 27 fixture's 4th location — live 3 means it was not there, not missed", () => {
  const guide = cachedWave26CleanGuide();
  // The Wave 27 fixture's 4th item: the sentence embedded in
  // Term 1's explanation. Add it to the 3-item live shape.
  ((guide as unknown as {
    modules: Array<{
      concepts: Array<{ explanation: string }>;
    }>;
  }).modules[0]!.concepts[0]!).explanation =
    `Mitosis copies the cell and splits it in two. ${LIVE_META_DEF}`;
  assert.strictEqual(countTautologicalItems(guide), 4);
  const decision = decideCachedGuide(guide);
  assert.strictEqual(decision.action, "serve");
  assert.strictEqual(decision.tautologiesRemoved, 4);
  assert.strictEqual(countTautologicalItems(decision.guide), 0);
  assert.strictEqual(
    JSON.stringify(decision.guide).includes("identifies cell division as the topic"),
    false
  );
  const mod = (decision.guide as unknown as { modules: Array<{ concepts: Array<{ explanation: string }> }> }).modules[0]!;
  assert.strictEqual(
    mod.concepts[0]!.explanation,
    "Mitosis copies the cell and splits it in two."
  );
});

console.log(`\n${checks} checks passed`);
