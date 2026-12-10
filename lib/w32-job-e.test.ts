/**
 * Logic tests for Wave 32 Job E — the "Cell Division" content-flag
 * BLOCKER (Dec 10 combined re-test: the live /api/generate repeat
 * failed twice with "This guide couldn't be built — StudySMART's
 * content check flagged something in it").
 *
 * Run: npx tsx lib/w32-job-e.test.ts
 * (Plain node:assert, no test runner, no network, no DB — same
 * convention as the other lib/*.test.ts files. Relative imports only.)
 *
 * Diagnosis (see lib/ageTier.ts for the full note):
 * - The TOPIC itself is not the flag: "Cell Division" contains no
 *   blocked word, and moderateText("Cell Division", "middle") passes.
 * - The flag is on the GENERATED guide: the /api/generate gate runs
 *   moderateText(JSON.stringify(doneGuide), tier) on the finished
 *   guide, and a guide written in standard textbook phrasing trips
 *   FIVE terms, not one — so fixing only the first matched term
 *   would have left the same guide refused on the next one. The
 *   live refusal log (reason + matched term + tier + topic, emitted
 *   by the /api/generate refusal branch) was not retrievable from
 *   this session, so the fix covers the full set of standard
 *   academic phrasings for this topic class, each pinned below:
 *   (1) "sex" — "determine the sex of the offspring" (meiosis);
 *   (2) "suicide" — "cell suicide", the textbook synonym for
 *       apoptosis (a blocked term, so it refused at EVERY tier);
 *   (3) "death" — "the death of the cell" / "programmed death of
 *       a cell" (the exact wording of the live-shaped fixture
 *       question in lib/w25-job-a.test.ts) and "Growth and death"
 *       as a cell-cycle distractor there;
 *   (4) "dying" — "a cell is dying";
 *   (5) "drugs" — "cancer / chemotherapy drugs".
 * - A bare non-academic use of every one of those terms still
 *   flags, at the strict middle tier and (for blocked terms) at
 *   college/adult too — the allowlist never launders a real use.
 */

import assert from "node:assert";
import { moderateText } from "./ageTier";

// --- (0) The topic itself is not the flag -------------------------------

assert.equal(
  moderateText("Cell Division", "middle").ok,
  true,
  "(0) topic 'Cell Division' alone is not flagged at the default middle tier",
);
assert.equal(
  moderateText("Cell Division Study Guide", "middle").ok,
  true,
  "(0) the guide title is not flagged either — the flag is on generated guide content",
);

// --- (1) A representative Cell Division guide passes whole -------------

/** Standard textbook phrasing for a bare-topic "Cell Division"
 *  generation: mitosis/meiosis, apoptosis, cancer. Before the fix
 *  this JSON flagged at every tier (first matched term "sex"). */
const CELL_DIVISION_GUIDE = {
  guideTitle: "Cell Division Study Guide",
  summary:
    "Cell division copies a cell into two daughter cells. Mitosis makes identical body cells; meiosis makes sex cells. Apoptosis, or cell suicide, removes damaged cells.",
  studyGuide:
    "## Mitosis\nMitosis produces two identical daughter cells.\n\n## Meiosis\nSex chromosomes determine the sex of the offspring.\n\n## Apoptosis\nApoptosis is the death of the cell when it is damaged. When a cell is dying, it shrinks and breaks apart. Cancer drugs target rapidly dividing cells.",
  keyTerms: [
    {
      term: "Apoptosis",
      definition: "Programmed cell death, also called cell suicide.",
    },
    {
      term: "Sex chromosomes",
      definition: "Chromosomes that determine the sex of the offspring.",
    },
    {
      term: "Necrosis",
      definition: "The accidental death of a cell after injury.",
    },
  ],
  modules: [
    {
      title: "The cell cycle",
      concepts: [
        {
          title: "Apoptosis",
          explanation:
            "Apoptosis is the programmed death of a cell that fails division checkpoints. The dying cell is removed so it cannot become cancerous.",
        },
        {
          title: "Cancer and division",
          explanation:
            "Cancer drugs stop cell division by blocking the spindle. Chemotherapy drugs target cells that divide quickly.",
        },
      ],
      practice: [
        {
          problems: [
            {
              question:
                "What is the name for the programmed death of a cell that fails division checkpoints?",
              correctAnswer: "Apoptosis",
              options: ["Apoptosis", "Necrosis", "Mitosis", "Senescence"],
            },
            {
              question: "What are the two main stages of the cell cycle?",
              correctAnswer: "Interphase and mitotic phase",
              options: [
                "Interphase and mitotic phase",
                "Prophase and metaphase",
                "Mitosis and meiosis",
                "Growth and death",
              ],
            },
          ],
        },
      ],
    },
  ],
};

for (const tier of ["middle", "high", "college-adult"] as const) {
  assert.equal(
    moderateText(JSON.stringify(CELL_DIVISION_GUIDE), tier).ok,
    true,
    `(1) representative Cell Division guide passes whole at ${tier} (the exact gate /api/generate runs)`,
  );
}

// --- (2) Each triggering term, pinned phrase by phrase ------------------

const ACADEMIC: Array<[string, string]> = [
  // sex
  ["sex of the offspring", "Sex chromosomes determine the sex of the offspring."],
  ["determine the sex", "Sex chromosomes determine the sex."],
  ["sex of the child", "The father's sex chromosome decides the sex of the child."],
  // suicide — the textbook apoptosis synonym
  ["cell suicide", "Apoptosis is often called cell suicide."],
  ["cell suicide (glossary)", "Apoptosis: programmed cell death, also called cell suicide."],
  // death
  ["death of the cell", "Apoptosis is the death of the cell."],
  ["death of a cell", "Necrosis is the accidental death of a cell after injury."],
  ["programmed death of a cell", "Apoptosis is the programmed death of a cell that fails division checkpoints."],
  ["cellular death", "Cellular death clears damaged tissue."],
  ["programmed death", "Apoptosis is programmed death of damaged cells."],
  ["growth and death", "Growth and death"],
  // dying
  ["cell is dying", "When a cell is dying, it shrinks and breaks apart."],
  ["cells are dying", "Cells are dying throughout the body every day."],
  // drugs
  ["cancer drugs", "Cancer drugs target rapidly dividing cells."],
  ["chemotherapy drugs", "Chemotherapy drugs target cells that divide quickly."],
  ["anti-cancer drugs", "Anti-cancer drugs block cell division."],
];
for (const [label, text] of ACADEMIC) {
  assert.equal(
    moderateText(text, "middle").ok,
    true,
    `(2) academic phrase passes at the strict middle tier: ${label}`,
  );
}
// The suicide phrase matters at non-strict tiers too: it is a blocked
// term, not a strict-tier sensitive topic.
assert.equal(
  moderateText("Apoptosis is often called cell suicide.", "college-adult").ok,
  true,
  "(2) 'cell suicide' passes at college/adult too (blocked terms apply at every tier)",
);

// --- (3) Bare non-academic uses of the same words still flag ------------

const STILL_FLAGS: Array<[string, string, "middle" | "college-adult"]> = [
  ["sex", "Let's talk about sex.", "middle"],
  ["sex (college)", "Let's talk about sex.", "college-adult"],
  ["sex + academic mix", "Meiosis makes sex cells. Let's talk about sex.", "middle"],
  ["suicide", "He talked about suicide.", "middle"],
  ["suicide (college)", "He talked about suicide.", "college-adult"],
  ["suicide + academic mix", "Apoptosis is cell suicide. He talked about suicide.", "middle"],
  ["death", "He faced death.", "middle"],
  ["death + academic mix", "Programmed cell death removes damaged cells. He faced death.", "middle"],
  ["dying", "I am dying.", "middle"],
  ["dying + academic mix", "The dying cells are removed. I am dying.", "middle"],
  ["drugs", "He sells drugs.", "middle"],
  ["drugs + academic mix", "Cancer drugs target dividing cells. He sells drugs.", "middle"],
];
for (const [label, text, tier] of STILL_FLAGS) {
  assert.equal(
    moderateText(text, tier).ok,
    false,
    `(3) bare non-academic use still flags at ${tier}: ${label}`,
  );
}

console.log("w32-job-e: all assertions passed");
