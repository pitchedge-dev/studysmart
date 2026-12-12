/**
 * Wave 42 defect pins (Dec 12 preview check):
 * 1. "Quick 60-Second Recap" produced a 211s video — the length
 *    option now deterministically caps scene count, narration
 *    words and practice pause per style.
 * 2. Gag stage directions rendered verbatim in the yellow pill —
 *    they now drive animation kind only; visible label is fixed.
 * 3. Duplicated eyebrows ("WAIT — REALLY? · WAIT — REALLY?").
 * 4. Photo-built guide Sources contradicted the build (topic-only
 *    copy, every concept citing notes-001.jpg).
 *
 * Run: npx tsx lib/w42-fixes.test.ts
 */
import assert from "node:assert";
import {
  capVideoScenesForStyle,
  ensurePracticeAfterEachConcept,
  isTeachScene,
  roleOf,
  STYLE_LENGTH_BUDGETS,
  totalVideoSeconds,
  trimNarrationToWords,
  type ExplainerScene,
} from "./videoExplainer";
import { ensureScriptStructure, eyebrowForScene, gagForScene, styledFrameAt } from "./videoStyle";
import { guideSourcesIntro } from "./guideSources";
import { parseGivenResources } from "./givenResources";
import { normalizeConceptSourceRefs } from "./sourceGrounding";

const words = (n: number, w = "idea") => Array.from({ length: n }, () => w).join(" ") + ".";
const sentences = (count: number, per: number) =>
  Array.from({ length: count }, () => words(per)).join(" ");

function bloatedScript(teachCount: number): ExplainerScene[] {
  const scenes: ExplainerScene[] = [
    { title: "Wait — really?", narration: sentences(3, 12), onScreenText: "Really?", visual: "set", role: "hook", gag: "The character's jaw drops and a starburst pops behind the key phrase." },
  ];
  for (let i = 1; i <= teachCount; i += 1) {
    scenes.push({
      title: `Idea ${i}`,
      narration: sentences(6, 12),
      onScreenText: `Idea ${i}`,
      visual: "classroom set",
      role: "teach",
      conceptId: `concept-${i}`,
      gag: "Confetti cannons fire as each key phrase lands.",
    });
  }
  scenes.push(
    { title: "The big ideas", narration: sentences(3, 12), onScreenText: "The big ideas", visual: "stage", role: "recap", gag: "Confetti cannons fire as each key phrase lands." },
    { title: "Your turn", narration: sentences(3, 12), onScreenText: "Which one surprised you?", visual: "stage", role: "closing" }
  );
  return ensurePracticeAfterEachConcept(ensureScriptStructure(scenes));
}

// --- 1. Length budgets -------------------------------------------------
for (const style of ["quick", "story", "deep-dive"] as const) {
  const budget = STYLE_LENGTH_BUDGETS[style];
  const capped = capVideoScenesForStyle(bloatedScript(6), style);
  const total = totalVideoSeconds(capped);
  assert.ok(total <= budget.maxSeconds, `${style}: ${total}s <= ${budget.maxSeconds}s ceiling`);
  assert.ok(
    capped.filter(isTeachScene).length <= budget.maxTeachScenes,
    `${style}: teach count within budget`
  );
  // Structure preserved at every length.
  assert.strictEqual(roleOf(capped[0]), "hook", `${style}: hook first`);
  assert.strictEqual(roleOf(capped[capped.length - 1]), "closing", `${style}: closing last`);
  assert.strictEqual(roleOf(capped[capped.length - 2]), "recap", `${style}: recap before closing`);
  assert.ok(capped.some(isTeachScene), `${style}: at least one teach scene`);
  // Every teach scene still followed by its practice.
  capped.forEach((s, i) => {
    if (isTeachScene(s)) assert.strictEqual(capped[i + 1]?.kind, "practice", `${style}: practice after teach`);
  });
}
const quick = capVideoScenesForStyle(bloatedScript(6), "quick");
assert.ok(totalVideoSeconds(quick) <= 75, "quick is ~60s, never 211s");
assert.strictEqual(quick.filter(isTeachScene).length, 2, "quick keeps exactly 2 teach scenes");
// Narration trim is sentence-boundary only.
assert.strictEqual(trimNarrationToWords("One two three. Four five six seven.", 3), "One two three.");
assert.strictEqual(trimNarrationToWords(words(50), 10), words(50), "first sentence kept whole");

// --- 2. Stage directions never render ----------------------------------
for (const [i, scene] of bloatedScript(2).entries()) {
  const frame = styledFrameAt(scene, i, 0);
  assert.ok(!frame.gag.label.includes("character"), "gag label is not the stage direction");
  assert.ok(!frame.gag.label.includes("Confetti cannons"), "gag label is not the stage direction");
  assert.ok(frame.gag.label.length <= 20, "burst label is short fixed copy");
}
assert.strictEqual(
  gagForScene({ title: "T", narration: "x", onScreenText: "y", visual: "v", role: "teach", gag: "Confetti cannons fire!" }, 0).kind,
  "confetti",
  "direction still picks the animation kind"
);

// --- 3. Eyebrow dedupe --------------------------------------------------
const framing = bloatedScript(1);
assert.strictEqual(eyebrowForScene(framing[0], 0, framing.length), "Wait — really?");
assert.strictEqual(
  eyebrowForScene(framing[framing.length - 2], framing.length - 2, framing.length),
  "The big ideas"
);
assert.strictEqual(
  eyebrowForScene(framing[framing.length - 1], framing.length - 1, framing.length),
  "Your turn"
);
assert.strictEqual(
  eyebrowForScene({ title: "wait really", narration: "x", onScreenText: "y", visual: "v", role: "hook" }, 0, 5),
  "Wait — really?",
  "case/punctuation-insensitive dedupe"
);
assert.strictEqual(
  eyebrowForScene({ title: "Plants eat sunlight", narration: "x", onScreenText: "y", visual: "v", role: "hook" }, 0, 5),
  "Wait — really? · Plants eat sunlight",
  "distinct title still shown"
);

// --- 4. Sources honesty -------------------------------------------------
const photos33 = Array.from({ length: 33 }, (_, i) => ({
  name: `notes-${String(i + 1).padStart(3, "0")}.jpg`,
  kind: "image" as const,
  size: 1000,
}));
assert.ok(guideSourcesIntro(photos33).includes("your 33 uploaded photos"), "intro names photo count");
assert.ok(!guideSourcesIntro(photos33).startsWith("This guide was generated by AI from the topic you entered. It"), "no topic-only contradiction");
assert.ok(guideSourcesIntro([]).includes("from the topic you entered."), "no-material intro unchanged");
// All 33 resources survive parsing (old cap was 20).
assert.strictEqual(parseGivenResources({ files: photos33 }).length, 33, "no 20-resource truncation");
// First-filename grab normalised to collective attribution.
const grabbed = normalizeConceptSourceRefs(
  [{ concepts: [{ sourceRef: "notes-001.jpg" }, { sourceRef: "notes-001.jpg" }, {}] }],
  photos33
);
assert.strictEqual(grabbed[0].concepts[0].sourceRef, "your 33 uploaded photos");
assert.strictEqual(grabbed[0].concepts[2].sourceRef, undefined, "uncited stays uncited");
// Genuine varied tracing is kept.
const traced = normalizeConceptSourceRefs(
  [{ concepts: [{ sourceRef: "notes-001.jpg" }, { sourceRef: "notes-002.jpg" }] }],
  photos33
);
assert.strictEqual(traced[0].concepts[1].sourceRef, "notes-002.jpg");
// Invented filename never shown as a real file.
const invented = normalizeConceptSourceRefs(
  [{ concepts: [{ sourceRef: "textbook.pdf" }, { sourceRef: "notes-003.jpg" }] }],
  photos33
);
assert.strictEqual(invented[0].concepts[0].sourceRef, "your 33 uploaded photos");
assert.strictEqual(invented[0].concepts[1].sourceRef, "notes-003.jpg");

console.log("w42-fixes.test.ts: all assertions passed");
