/**
 * Wave 26 Job D tests: the four smaller Dec 9 re-test defects.
 *
 * (1) Worksheet Q15 answer-key arithmetic — the key is the guide's
 *     model-written correctAnswer, copied verbatim, so a key can
 *     contradict its own working ("900 m³" while the explanation
 *     computes 60,000 m² × 0.060 = 3,600 m³ and 50% runoff =
 *     1,800 m³). checkWorksheetArithmetic (lib/worksheet.ts)
 *     recomputes a working's stated equalities locally and repairs
 *     the key only on a self-consistent working with a bare numeric
 *     key; anything else is left alone or flagged, never guessed.
 * (2) /import first-visit hang — the bookmarklet handshake window
 *     (lib/bookmarklet.ts): the opener used to stop after 10s,
 *     before a cold first load of /import had mounted.
 * (3) Concept-generation latency — honest wait copy
 *     (lib/arenaConcepts.ts): no provider names, no fake progress,
 *     just the real elapsed time after 15s.
 * (4) Slow AI grader verdict — bounded queue wait
 *     (lib/ai/queue.test.ts): a grade that cannot get a Tutor AI
 *     slot in time is refused fast instead of queueing forever.
 *
 * Run: npx tsx lib/w26-job-d.test.ts
 * (Plain node:assert, no network, no live database.)
 */
import assert from "node:assert";
import {
  buildWorksheet,
  checkWorksheetArithmetic,
  parseBareNumericAnswer,
} from "./worksheet";
import { conceptWaitMessage } from "./arenaConcepts";
import {
  BOOKMARKLET_SEND_WINDOW_MS,
  buildBookmarkletCode,
  IMPORT_RECEIVE_TIMEOUT_MS,
} from "./bookmarklet";

let checks = 0;
function check(name: string, fn: () => void) {
  checks += 1;
  fn();
  console.log(`ok ${checks} - ${name}`);
}

// --- (1) The Dec 9 re-test case, verbatim numbers --------------------------

// The working as the re-test quoted it: 60,000 m² × 0.060 = 3,600 m³;
// 50% runoff = 1,800 m³. The key said 900 m³.
const Q15_WORKING =
  "The field covers 60,000 m² and the rainfall is 0.060 m, so " +
  "60,000 m² × 0.060 = 3,600 m³. 50% runoff = 1,800 m³.";

check("Q15: key 900 m³ is repaired to the working's 1,800 m³", () => {
  const got = checkWorksheetArithmetic("900 m³", Q15_WORKING);
  assert.equal(got.status, "repaired");
  assert.equal(got.repairedAnswer, "1,800 m³");
  assert.equal(got.computedValue, 1800);
});

check("Q15: the percent-of phrasing also repairs", () => {
  const got = checkWorksheetArithmetic(
    "900 m³",
    "60,000 m² × 0.060 = 3,600 m³. 50% of 3,600 m³ = 1,800 m³."
  );
  assert.equal(got.status, "repaired");
  assert.equal(got.repairedAnswer, "1,800 m³");
});

check("Q15: a correct key is a match, left alone", () => {
  const got = checkWorksheetArithmetic("1,800 m³", Q15_WORKING);
  assert.equal(got.status, "match");
  assert.equal(got.repairedAnswer, undefined);
});

check("Q15: buildWorksheet serves the repaired key with a note", () => {
  const guide = {
    modules: [
      {
        title: "Water",
        practice: [
          {
            problems: [
              {
                question:
                  "A field of 60,000 m² gets 0.060 m of rain and half runs off. How much water runs off?",
                correctAnswer: "900 m³",
                explanation: Q15_WORKING,
              },
            ],
          },
        ],
      },
    ],
  };
  const sheet = buildWorksheet("Water — Worksheet", guide, "short");
  assert.equal(sheet.questions.length, 1);
  assert.equal(sheet.questions[0].answer, "1,800 m³");
  assert.equal(sheet.questions[0].keyNote, "repaired");
});

// --- (1) The repair stays conservative -------------------------------------

check("no equalities in the working: unknown, key untouched", () => {
  const got = checkWorksheetArithmetic(
    "900 m³",
    "Half the rain runs off the field."
  );
  assert.equal(got.status, "unknown");
  assert.equal(got.repairedAnswer, undefined);
});

check("no explanation at all: unknown, key untouched", () => {
  assert.equal(checkWorksheetArithmetic("900 m³").status, "unknown");
  assert.equal(
    checkWorksheetArithmetic("900 m³", "").status,
    "unknown"
  );
});

check("a working that contradicts its own arithmetic is never trusted", () => {
  // 60,000 × 0.060 is 3,600, not 3,000 — the working is broken,
  // so no repair off it even though the key disagrees.
  const got = checkWorksheetArithmetic(
    "900 m³",
    "60,000 m² × 0.060 = 3,000 m³. 50% of 3,000 m³ = 1,500 m³."
  );
  assert.equal(got.status, "unknown");
  assert.equal(got.repairedAnswer, undefined);
});

check("a wordy key is left alone, never guessed at", () => {
  // "About 900 cubic metres of water" does not start with a number,
  // so the check cannot parse it — unknown, key shown as-is.
  const got = checkWorksheetArithmetic(
    "About 900 cubic metres of water",
    Q15_WORKING
  );
  assert.equal(got.status, "unknown");
  assert.equal(got.repairedAnswer, undefined);
});

check("a different unit in the key is flagged, never rewritten", () => {
  const got = checkWorksheetArithmetic("900 m²", Q15_WORKING);
  assert.equal(got.status, "mismatch");
  assert.equal(got.repairedAnswer, undefined);
});

check("an equality that is not the final step is not trusted", () => {
  // The working goes on past "5 + 5 = 10" with a different
  // number — the equality is an aside, not the answer's working.
  const got = checkWorksheetArithmetic(
    "20",
    "First, 5 + 5 = 10. The answer is 20 because there are two groups."
  );
  assert.equal(got.status, "unknown");
});

check("a restatement of the same final value after the equality is fine", () => {
  const got = checkWorksheetArithmetic(
    "900 m³",
    "60,000 m² × 0.060 = 3,600 m³. 50% of 3,600 m³ = 1,800 m³. So the runoff is 1,800 m³."
  );
  assert.equal(got.status, "repaired");
  assert.equal(got.repairedAnswer, "1,800 m³");
});

check("rounding-level disagreement is not a repair", () => {
  // 1,800 vs 1,799 is rounding noise, not a wrong key.
  const got = checkWorksheetArithmetic(
    "1,799 m³",
    "60,000 m² × 0.060 = 3,600 m³. 50% of 3,600 m³ = 1,800 m³."
  );
  assert.equal(got.status, "match");
});

check("division, addition and subtraction chains repair too", () => {
  assert.equal(
    checkWorksheetArithmetic("9", "18 / 2 = 9.").status,
    "match"
  );
  const divided = checkWorksheetArithmetic("8", "18 / 2 = 9.");
  assert.equal(divided.status, "repaired");
  assert.equal(divided.repairedAnswer, "9");
  const added = checkWorksheetArithmetic("11", "7 + 5 = 12.");
  assert.equal(added.status, "repaired");
  assert.equal(added.repairedAnswer, "12");
  const subtracted = checkWorksheetArithmetic("4", "10 - 3 = 7.");
  assert.equal(subtracted.status, "repaired");
  assert.equal(subtracted.repairedAnswer, "7");
});

check("decimals repair without thousands separators", () => {
  const got = checkWorksheetArithmetic("2.5", "1.2 × 2 = 2.4.");
  assert.equal(got.status, "repaired");
  assert.equal(got.repairedAnswer, "2.4");
});

check("a bare number with no unit repairs, keeping no unit", () => {
  const got = checkWorksheetArithmetic("8", "4 × 3 = 12.");
  assert.equal(got.status, "repaired");
  assert.equal(got.repairedAnswer, "12");
});

check("parseBareNumericAnswer rejects wordy keys", () => {
  assert.equal(parseBareNumericAnswer("900 m³")?.value, 900);
  assert.equal(parseBareNumericAnswer("1,800 m³")?.value, 1800);
  assert.equal(parseBareNumericAnswer("1,800 m³")?.unit, "m³");
  assert.equal(parseBareNumericAnswer("B"), null);
  assert.equal(parseBareNumericAnswer("About 900 cubic metres"), null);
  assert.equal(parseBareNumericAnswer("The Sun"), null);
});

// --- (2) The bookmarklet handshake survives a slow first load -------------

check("the bookmarklet keeps sending for 30s, not 10s", () => {
  assert.equal(BOOKMARKLET_SEND_WINDOW_MS, 30000);
  // The /import-side paste fallback still appears after 10s.
  assert.equal(IMPORT_RECEIVE_TIMEOUT_MS, 10000);
  const code = buildBookmarkletCode("https://studysmart.example");
  // 30s at one send per 500ms = 60 tries.
  assert.ok(code.includes("tries>=60"));
  assert.ok(code.includes("setTimeout(cleanup,30000)"));
});

// --- (3) Honest concept-generation wait copy -------------------------------

check("concept wait message is silent early, honest late", () => {
  assert.equal(conceptWaitMessage(0), null);
  assert.equal(conceptWaitMessage(14), null);
  const late = conceptWaitMessage(45);
  assert.ok(late);
  assert.ok(late.includes("45s"));
  // No provider names, no fake percentage, no time promise.
  assert.ok(!/gemini|pollinations|sarvam|cohere|chatgpt/i.test(late));
  assert.ok(!/%/.test(late.replace("45s", "")));
  assert.ok(!/just a few seconds/i.test(late));
});

console.log(`w26-job-d.test.ts: all ${checks} checks passed`);
