/**
 * Wave 43 Job P — Scratchpad "Explain This Step Visually"
 * (lib/explainStepVideo.ts + components/ExplainStepVisually.tsx).
 *
 * Pins:
 * 1. Prompt/context built from the flagged step: problem, last
 *    good line, flagged line verbatim, checker note (the exact
 *    rule), the student's own numbers, micro-video word budgets —
 *    and never the correct final answer.
 * 2. Duration budget: a bloated quick-contract script (hook →
 *    teach → practice → teach → practice → recap → closing)
 *    compresses to hook → teach → recap at ≤15s counted, with no
 *    practice scene (the player waits on those indefinitely) and
 *    no closing; a script that cannot fit, or whose teach scene
 *    ignores the student's numbers, fails honestly.
 * 3. Cache key: rule + step pattern identity, exact-numbers
 *    variant — same pattern, different numbers, different key.
 * 4. Fallback text hint = the checker's own note.
 * 5. Component source pins: honest loading, fallback on failure,
 *    narration claimed ONLY as browser speechSynthesis, and the
 *    isolated scratchpad hook beside the flagged line's hint.
 *
 * Run: npx tsx lib/explainStepVideo.test.ts (from the worktree root)
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildExplainStepRequest,
  compressToExplainStepVideo,
  createExplainStepCache,
  EXPLAIN_STEP_TARGET_SECONDS,
  explainStepCacheKey,
  explainStepFallbackHint,
  extractStepNumbers,
  stepPattern,
  studentNumbers,
  trimStepNarration,
  type FlaggedStepContext,
} from "./explainStepVideo";
import {
  isPracticeScene,
  roleOf,
  totalVideoSeconds,
  type ExplainerScene,
} from "./videoExplainer";
import { captionCuesForScene } from "./videoStyle";

const ctx: FlaggedStepContext = {
  problem: "Solve 2x + 6 = 14",
  previousLine: "2x + 6 = 14",
  flaggedLine: "2x = 14 + 6",
  lineNumber: 2,
  checkerNote:
    "Moving +6 across the equals sign flips it to -6; you added it instead.",
};

// --- 1. Prompt/context from the flagged step -------------------------------
const req = buildExplainStepRequest(ctx, "middle");
assert.equal(req.style, "quick", "reuses the existing endpoint's quick style");
assert.equal(req.ageTier, "middle");
assert.ok(req.topic.includes(ctx.checkerNote), "topic is the exact rule");
for (const piece of [
  "Solve 2x + 6 = 14",
  "2x + 6 = 14",
  "2x = 14 + 6",
  ctx.checkerNote,
  "line 2",
  "2, 6, 14", // the student's own numbers, as digits
  "20–22 words",
  "15-second",
]) {
  assert.ok(req.notes.includes(piece), `notes must carry: ${piece}`);
}
assert.ok(
  !/correctAnswer|x = 4/.test(JSON.stringify(req)),
  "the correct final answer is never sent — teach the step, don't re-solve"
);
assert.deepEqual(studentNumbers(ctx), ["2", "6", "14"]);
assert.deepEqual(extractStepNumbers("x = 1/2 + 3.5 - 1/2"), ["1/2", "3.5"]);

// --- 2. Duration budget / compression ---------------------------------------
const words = (n: number, w = "idea") =>
  Array.from({ length: n }, () => w).join(" ") + ".";
const sentences = (count: number, per: number) =>
  Array.from({ length: count }, () => words(per)).join(" ");

/** What the quick contract actually returns: ~60s, practice
 *  scenes the player waits on, a closing question. */
function bloatedQuickScript(): ExplainerScene[] {
  return [
    { title: "Wait — really?", narration: sentences(2, 8), onScreenText: "Sign flip!", visual: "classroom set", role: "hook", gag: "jaw drops, starburst pops" },
    {
      title: "Flip the sign",
      narration:
        "Crossing the equals sign flips a term's sign. " +
        "So your +6 becomes -6: 2x = 14 - 6, never plus. " +
        sentences(2, 12),
      onScreenText: "Flip the sign",
      visual: "classroom board, worked example",
      role: "teach",
      conceptId: "concept-1",
      gag: "the plus sign wobbles and flips upside down",
    },
    { title: "Quick check", narration: words(10, "try"), onScreenText: "Quick check", visual: "card", kind: "practice", conceptId: "concept-1", question: "?", correctAnswer: "-6" },
    { title: "Extra idea", narration: sentences(3, 12), onScreenText: "Extra", visual: "set", role: "teach", conceptId: "concept-2" },
    { title: "Quick check 2", narration: words(10, "try"), onScreenText: "Quick check", visual: "card", kind: "practice", conceptId: "concept-2", question: "?", correctAnswer: "x" },
    { title: "The big ideas", narration: sentences(2, 10), onScreenText: "The big ideas", visual: "stage", role: "recap", gag: "confetti cannons fire" },
    { title: "Your turn", narration: sentences(2, 8), onScreenText: "Your turn", visual: "stage", role: "closing" },
  ];
}

const compressed = compressToExplainStepVideo("Sign flip", bloatedQuickScript(), ctx);
assert.ok(compressed.ok, "bloated quick script must compress");
if (compressed.ok) {
  const { scenes, totalSeconds } = compressed.video;
  assert.deepEqual(
    scenes.map((s) => roleOf(s)),
    ["hook", "teach", "recap"],
    "hook → teach → recap, compressed"
  );
  assert.ok(!scenes.some(isPracticeScene), "no practice scene to wait on");
  assert.ok(
    totalSeconds <= EXPLAIN_STEP_TARGET_SECONDS,
    `counted ${totalSeconds}s must fit the 15s budget`
  );
  assert.equal(totalSeconds, totalVideoSeconds(scenes));
  const teach = scenes[1];
  assert.equal(teach.onScreenText, "2x = 14 + 6", "student's own flagged line on screen");
  assert.ok(teach.narration.includes("14"), "teach uses the student's numbers");
  assert.ok(
    teach.narration.split(/\s+/).length <= 22,
    "teach narration within its 22-word budget"
  );
  // Captions: every cue ≥0.5s (Psychology-style burned-in captions).
  for (const scene of scenes) {
    for (const cue of captionCuesForScene(scene)) {
      assert.ok(cue.end - cue.start >= 0.5 - 1e-9, "no caption flashes under 0.5s");
    }
  }
}

// A teach scene that ignores the student's numbers is rejected.
const generic = bloatedQuickScript();
generic[1] = {
  ...generic[1],
  narration: "Moving terms flips their sign every single time. Always flip the sign when a term crosses over.",
};
const rejected = compressToExplainStepVideo("Generic", generic, ctx);
assert.ok(!rejected.ok, "generic rule video without the student's numbers must fail");
if (!rejected.ok) {
  assert.ok(rejected.problems.some((p) => p.includes("student's own numbers")));
}

// No teach scene at all → honest failure, never a fake video.
const noTeach = compressToExplainStepVideo(
  "Empty",
  [{ title: "Hook", narration: words(6), onScreenText: "Hi", visual: "set", role: "hook" }],
  ctx
);
assert.ok(!noTeach.ok);

// One giant unbreakable sentence cannot be chopped to fit.
assert.ok(
  trimStepNarration(words(30, "unbreakable"), 22).split(/\s+/).length > 22,
  "narration is never cut mid-thought to fake the length"
);
const giant = bloatedQuickScript();
giant[1] = { ...giant[1], narration: `Your 14 and 6 ${words(28, "rambling")}` };
assert.ok(
  !compressToExplainStepVideo("Giant", giant, ctx).ok,
  "over-budget script fails instead of claiming 15s"
);

// --- 3. Cache key: rule + step pattern, numbers variant ----------------------
assert.equal(stepPattern("2x = 14 + 6"), "#x = # + #");
const keyA = explainStepCacheKey(ctx);
assert.equal(
  keyA,
  explainStepCacheKey({ ...ctx, flaggedLine: "  2x   = 14 + 6 " }),
  "same step, sloppy whitespace → same key"
);
const samePatternDifferentNumbers = explainStepCacheKey({
  ...ctx,
  previousLine: "3x + 5 = 20",
  flaggedLine: "3x = 20 + 5",
  checkerNote: "Moving +5 across the equals sign flips it to -5; you added it instead.",
});
assert.notEqual(
  keyA,
  samePatternDifferentNumbers,
  "same rule+pattern but different numbers must not replay wrong numbers"
);
assert.ok(keyA.includes("numbers=2,6,14"));
assert.notEqual(
  keyA,
  explainStepCacheKey({ ...ctx, checkerNote: "You divided only one side by 2." }),
  "different rule → different key"
);

const cache = createExplainStepCache(2);
const video = { title: "t", scenes: [], totalSeconds: 15 };
cache.set("a", video);
cache.set("b", video);
cache.set("c", video);
assert.equal(cache.get("a"), null, "oldest evicted");
assert.equal(cache.get("c"), video);
assert.equal(cache.size, 2);

// --- 4. Fallback text hint ----------------------------------------------------
assert.equal(explainStepFallbackHint(ctx), ctx.checkerNote);
assert.ok(
  explainStepFallbackHint({ ...ctx, checkerNote: "  " }).includes("2x + 6 = 14"),
  "empty note falls back to comparing with the line above"
);

// --- 5. Component + hook source pins ------------------------------------------
const ROOT = process.cwd();
const component = readFileSync(
  join(ROOT, "components/ExplainStepVisually.tsx"),
  "utf8"
);
assert.ok(component.includes("/api/video-explainer"), "reuses the existing endpoint");
assert.ok(component.includes("ExplainerPlayer"), "reuses the existing player");
assert.ok(component.includes("explainStepCache"), "session cache wired");
assert.ok(
  component.includes("Making your ~15-second video"),
  "honest loading state"
);
assert.ok(
  component.includes("explainStepFallbackHint"),
  "generation failure falls back to the text hint"
);
assert.ok(
  component.includes("speechSynthesis voice only"),
  "narration claimed only as browser speechSynthesis"
);
assert.ok(
  !/recorded voice(?!;)/.test(component.replace("no recorded voice", "")),
  "never claims a recorded voice"
);

const scratchpad = readFileSync(
  join(ROOT, "components/HomeworkSubTools.tsx"),
  "utf8"
);
assert.ok(
  scratchpad.includes('l.verdict === "wrong"') &&
    scratchpad.includes("<ExplainStepVisually"),
  "button hook sits on the flagged line, beside the hint"
);
assert.ok(
  scratchpad.includes("checkerNote: l.note") &&
    scratchpad.includes("previousLine: i > 0 ? lines[i - 1].line : undefined"),
  "hook passes the flagged step context through"
);

console.log("explainStepVideo.test.ts: all assertions passed");
