/**
 * Wave 27 Job D tests: the Dec 9 re-test leftovers.
 *
 * (1) Worksheet Q15 — the Wave 26 repair refused the LIVE case.
 *     The model's own explanation flags the disagreement with a
 *     "Wait, correction" and then restates the wrong key AFTER the
 *     last equality ("... = 1,800 m³. Final answer = 900 m³" /
 *     "not 900 m³" / "the key says 900 m³"), and Wave 26's tail
 *     rule ("no different number may follow the last step") read
 *     that restated 900 as a new result and returned "unknown" —
 *     so the headline stayed "900 m³". The refined rule allows a
 *     tail number that is a restatement of a working value, an
 *     input, or the key itself (bare or flagged as wrong), and
 *     still blocks a genuinely new result or a key value derived
 *     with a reason ("because there are two groups"). The served
 *     worksheet is buildWorksheet at render time
 *     (components/WorksheetSection.tsx rebuilds it on every view,
 *     fresh or saved), so these buildWorksheet checks ARE the
 *     served/cached-path checks.
 * (2) "New ideas" — the identical concepts request hit the arena
 *     cache and returned the same four concepts, so the picker
 *     never visibly refreshed. buildConceptsRequest now carries
 *     regenerate + avoidConcepts; the route skips the cache read
 *     and refuses a set that repeats a rejected name.
 * (3) D3 honest loader — no code change: conceptWaitMessage is
 *     verified here at the 15s boundary (silent before, honest
 *     elapsed time after, no provider names, no fake percentage,
 *     no time promise). The re-test still needs a slow (>15s) run
 *     to see it on screen.
 *
 * Run: npx tsx lib/w27-job-d.test.ts
 * (Plain node:assert, no network, no live database.)
 */
import assert from "node:assert";
import {
  buildWorksheet,
  checkWorksheetArithmetic,
} from "./worksheet";
import { conceptWaitMessage } from "./arenaConcepts";
import { buildConceptsRequest } from "./arenaGenerate";

let checks = 0;
function check(name: string, fn: () => void) {
  checks += 1;
  fn();
  console.log(`ok ${checks} - ${name}`);
}

function q15Guide(explanation: string) {
  return {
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
                explanation,
              },
            ],
          },
        ],
      },
    ],
  };
}

function q15ServedAnswer(explanation: string): {
  answer: string;
  keyNote: "repaired" | "mismatch" | undefined;
} {
  const sheet = buildWorksheet("Water — Worksheet", q15Guide(explanation), "short");
  assert.equal(sheet.questions.length, 1);
  return {
    answer: sheet.questions[0].answer,
    keyNote: sheet.questions[0].keyNote,
  };
}

// --- (1) The exact live Q15 case, in every tail shape the model writes ---

const Q15_CORRECTION =
  "Wait, correction: 60,000 × 0.060 = 3,600 m³ total; 50% = 1,800 m³.";

check("Q15 live: verbatim 'Wait, correction' repairs to 1,800 m³", () => {
  const got = checkWorksheetArithmetic("900 m³", Q15_CORRECTION);
  assert.equal(got.status, "repaired");
  assert.equal(got.repairedAnswer, "1,800 m³");
});

check("Q15 live: tail restates the wrong key as 'Final answer = 900 m³'", () => {
  const got = checkWorksheetArithmetic(
    "900 m³",
    `${Q15_CORRECTION} Final answer = 900 m³.`
  );
  assert.equal(got.status, "repaired");
  assert.equal(got.repairedAnswer, "1,800 m³");
});

check("Q15 live: tail flags the key with 'not 900 m³'", () => {
  const got = checkWorksheetArithmetic(
    "900 m³",
    `${Q15_CORRECTION} So the answer is 1,800 m³, not 900 m³.`
  );
  assert.equal(got.status, "repaired");
  assert.equal(got.repairedAnswer, "1,800 m³");
});

check("Q15 live: tail flags the key with 'the key says 900 m³'", () => {
  const got = checkWorksheetArithmetic(
    "900 m³",
    `${Q15_CORRECTION} The key says 900 m³.`
  );
  assert.equal(got.status, "repaired");
  assert.equal(got.repairedAnswer, "1,800 m³");
});

check("Q15 live: tail restates the intermediate total 'out of 3,600 m³'", () => {
  const got = checkWorksheetArithmetic(
    "900 m³",
    `${Q15_CORRECTION.slice(0, -1)} out of 3,600 m³.`
  );
  assert.equal(got.status, "repaired");
  assert.equal(got.repairedAnswer, "1,800 m³");
});

check("Q15 live: tail restates the input '50% of it runs off'", () => {
  const got = checkWorksheetArithmetic(
    "900 m³",
    "60,000 m² × 0.060 = 3,600 m³. 50% of 3,600 m³ = 1,800 m³. So 50% of the rain runs off, which is 1,800 m³."
  );
  assert.equal(got.status, "repaired");
  assert.equal(got.repairedAnswer, "1,800 m³");
});

check("Q15 live: the served worksheet headline reads '1,800 m³ (corrected to match the working)'", () => {
  const served = q15ServedAnswer(`${Q15_CORRECTION} Final answer = 900 m³.`);
  assert.equal(served.answer, "1,800 m³");
  assert.equal(served.keyNote, "repaired");
  // The "(corrected to match the working)" note is rendered by
  // WorksheetSection from keyNote === "repaired" — the value and
  // the note flag travel together, so a repaired headline always
  // carries the note on screen and in print.
});

check("Q15 live: 'not 900' tail also repairs on the served worksheet", () => {
  const served = q15ServedAnswer(
    `${Q15_CORRECTION} So the answer is 1,800 m³, not 900 m³.`
  );
  assert.equal(served.answer, "1,800 m³");
  assert.equal(served.keyNote, "repaired");
});

// --- (1) The refined tail rule stays conservative --------------------------

check("a key value derived with a reason still blocks the repair", () => {
  // The arithmetic is an aside; the answer comes from counting
  // groups, not from 5 + 5 = 10. Repairing to 10 would be wrong.
  const got = checkWorksheetArithmetic(
    "20",
    "First, 5 + 5 = 10. The answer is 20 because there are two groups."
  );
  assert.equal(got.status, "unknown");
  assert.equal(got.repairedAnswer, undefined);
});

check("a genuinely new number after the last step still blocks", () => {
  const got = checkWorksheetArithmetic(
    "20",
    "First, 5 + 5 = 10. Then add 7 more to get 17."
  );
  assert.equal(got.status, "unknown");
});

check("a correct key is a match, left alone", () => {
  const got = checkWorksheetArithmetic("1,800 m³", Q15_CORRECTION);
  assert.equal(got.status, "match");
  assert.equal(got.repairedAnswer, undefined);
});

check("a working that contradicts its own arithmetic is never trusted", () => {
  const got = checkWorksheetArithmetic(
    "900 m³",
    "60,000 m² × 0.060 = 3,000 m³. 50% of 3,000 m³ = 1,500 m³."
  );
  assert.equal(got.status, "unknown");
});

// --- (2) "New ideas" asks for a fresh set, not the cached one -------------

check("buildConceptsRequest carries regenerate + avoidConcepts", () => {
  const body = buildConceptsRequest({
    source: "Volcanoes",
    regenerate: true,
    avoidConcepts: ["Volcano Sprint", "Lava Duel", "Ash Race", "Magma Quest"],
  });
  assert.equal(body.step, "concepts");
  assert.equal(body.regenerate, true);
  assert.deepEqual(body.avoidConcepts, [
    "Volcano Sprint",
    "Lava Duel",
    "Ash Race",
    "Magma Quest",
  ]);
});

check("a plain concepts load sends neither flag, so first visits still serve the cache", () => {
  const body = buildConceptsRequest({ source: "Volcanoes" });
  assert.equal(body.step, "concepts");
  assert.equal("regenerate" in body, false);
  assert.equal("avoidConcepts" in body, false);
});

check("empty / blank avoid names are dropped, never sent", () => {
  const body = buildConceptsRequest({
    source: "Volcanoes",
    regenerate: true,
    avoidConcepts: ["  ", "Volcano Sprint"],
  });
  assert.equal(body.regenerate, true);
  assert.deepEqual(body.avoidConcepts, ["Volcano Sprint"]);
});

// --- (3) D3 honest loader: silent under 15s, honest elapsed time after ----

check("concept wait message is silent at 14s, honest at 15s", () => {
  assert.equal(conceptWaitMessage(14), null);
  const at15 = conceptWaitMessage(15);
  assert.ok(at15);
  assert.ok(at15.includes("15s"));
  // No provider names, no fake percentage, no time promise.
  assert.ok(!/gemini|pollinations|sarvam|cohere|chatgpt/i.test(at15));
  assert.ok(!/%/.test(at15.replace("15s", "")));
  assert.ok(!/just a few seconds/i.test(at15));
});

console.log(`w27-job-d.test.ts: all ${checks} checks passed`);
