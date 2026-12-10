/**
 * Wave 33 Job E — 3D movement, feedback toast, Homework Helper
 * LaTeX / hints. Pure node:assert, no browser, no network, no DB.
 * Run: npx tsx lib/w33-job-e.test.ts
 *
 *   (1) 3D movement: the Dec 10 re-test ("Solar System Race") saw a
 *       correct answer move the avatar a tile, but pad "Move right"
 *       and ArrowRight showed NO visible movement. The tap step was
 *       0.9 units (~35px at the 420px canvas — about one
 *       avatar-width, and the lerp trails the tap). The step is
 *       now 1.6 units and every discrete press also plays the
 *       step-hop (nudgeHopY), so a tap jumps as well as steps.
 *   (2) Feedback toast: the "submitted" flag was one session-wide
 *       key shared by every account in the tab, so an earlier
 *       account's submit silenced the automatic prompt for every
 *       later account that session — fresh signup72 saw no toast
 *       after either guide. The flag is now per-account.
 *   (3) Homework Helper: replies arrived in raw LaTeX ("$5 \times
 *       5$", "\9 \times 6") and hint-only replies repeated the
 *       same question twice in different words. LaTeX now converts
 *       to formatted maths, the prompt forbids repeats and LaTeX,
 *       and near-duplicate sentences collapse on arrival.
 */
import assert from "node:assert";
import {
  NUDGE_HOP_HEIGHT,
  NUDGE_HOP_MS,
  ROAM_MAX_RADIUS,
  ROAM_NUDGE_STEP,
  nudgeHopY,
  nudgeRoamOffset,
} from "./arenaWorldRoam";
import {
  FEEDBACK_SUBMITTED_KEY,
  feedbackSubmittedKey,
  hasSubmittedFeedback,
  markFeedbackSubmitted,
} from "./feedbackPrompt";
import {
  formatMathText,
  latexToReadable,
  mathTextToPlain,
  splitMathSegments,
} from "./homeworkMath";
import {
  HOMEWORK_SYSTEM_PROMPT,
  buildChatSystemPrompt,
  dedupeTutorReply,
} from "./homeworkTutor";

// --- (1) 3D movement: a tap steps far and hops ------------------------
{
  assert.equal(ROAM_NUDGE_STEP, 1.6, "one tap steps 1.6 units (was 0.9)");
  const one = nudgeRoamOffset({ x: 0, z: 0 }, "arrowright");
  assert.ok(Math.abs(one.x - 1.6) < 1e-9, "ArrowRight steps +1.6 in x");
  assert.equal(one.z, 0);
  const pad = nudgeRoamOffset({ x: 0, z: 0 }, "d");
  assert.ok(Math.abs(pad.x - 1.6) < 1e-9, "pad Move right steps +1.6 in x");
  // Two taps reach the roam radius — the step is half the radius,
  // so two taps in one direction use the whole free range.
  const two = nudgeRoamOffset(nudgeRoamOffset({ x: 0, z: 0 }, "d"), "d");
  assert.ok(
    Math.abs(two.x - ROAM_MAX_RADIUS) < 1e-9,
    "two taps reach the roam radius"
  );
  // The step never leaves the radius.
  const edge = nudgeRoamOffset({ x: ROAM_MAX_RADIUS, z: 0 }, "d");
  assert.ok(Math.abs(Math.hypot(edge.x, edge.z) - ROAM_MAX_RADIUS) < 1e-9);

  // The step-hop: a sine arc, 0 at both ends, peak mid-hop.
  assert.equal(NUDGE_HOP_MS, 320);
  assert.equal(NUDGE_HOP_HEIGHT, 0.35);
  assert.equal(nudgeHopY(0), 0, "hop starts on the ground");
  assert.equal(nudgeHopY(1), 0, "hop lands on the ground");
  assert.equal(nudgeHopY(-0.5), 0, "before the hop is 0");
  assert.equal(nudgeHopY(1.5), 0, "after the hop is 0");
  assert.ok(
    Math.abs(nudgeHopY(0.5) - NUDGE_HOP_HEIGHT) < 1e-9,
    "mid-hop is the peak height"
  );
  assert.ok(
    nudgeHopY(0.25) > 0 && nudgeHopY(0.25) < NUDGE_HOP_HEIGHT,
    "quarter-hop is rising"
  );
  assert.ok(
    nudgeHopY(0.75) > 0 && nudgeHopY(0.75) < NUDGE_HOP_HEIGHT,
    "three-quarter hop is falling"
  );
}

// --- (2) Feedback toast: the submitted flag is per-account -----------
class FakeStorage {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}
{
  const storage = new FakeStorage();
  // Key shape: base key for a guest, ":<id>" for an account.
  assert.equal(feedbackSubmittedKey(), FEEDBACK_SUBMITTED_KEY);
  assert.equal(feedbackSubmittedKey(null), FEEDBACK_SUBMITTED_KEY);
  assert.equal(feedbackSubmittedKey(""), FEEDBACK_SUBMITTED_KEY);
  assert.equal(feedbackSubmittedKey("  "), FEEDBACK_SUBMITTED_KEY);
  assert.equal(
    feedbackSubmittedKey("user-a"),
    `${FEEDBACK_SUBMITTED_KEY}:user-a`
  );

  // The Dec 10 shape: account A submits, fresh account B in the
  // same tab must still get its automatic prompt.
  assert.equal(hasSubmittedFeedback(storage, "user-a"), false);
  markFeedbackSubmitted(storage, "user-a");
  assert.equal(hasSubmittedFeedback(storage, "user-a"), true);
  assert.equal(
    hasSubmittedFeedback(storage, "user-b"),
    false,
    "one account's submit never silences another account"
  );
  assert.equal(
    hasSubmittedFeedback(storage),
    false,
    "the guest key is untouched by an account submit"
  );
  assert.equal(
    storage.getItem(feedbackSubmittedKey("user-a")),
    "1",
    "the account flag persists under its own key"
  );
  // A guest submit still records under the base key (unchanged).
  markFeedbackSubmitted(storage, null);
  assert.equal(hasSubmittedFeedback(storage), true);
  assert.equal(storage.getItem(FEEDBACK_SUBMITTED_KEY), "1");
  // No storage / throwing storage never throws.
  assert.equal(hasSubmittedFeedback(null, "user-a"), false);
  markFeedbackSubmitted(null, "user-a");
}

// --- (3a) Homework Helper: raw LaTeX becomes formatted maths --------
{
  // The exact Dec 10 re-test strings.
  assert.equal(
    mathTextToPlain("$5 \\times 5$"),
    "5 × 5",
    '"$5 \\times 5$" renders as "5 × 5"'
  );
  assert.equal(
    mathTextToPlain("working out \\9 \\times 6)?"),
    "working out 9 × 6)?",
    'the mangled "\\9 \\times 6" renders as "9 × 6"'
  );
  // Structure: a $...$ span splits out as a maths segment.
  assert.deepStrictEqual(splitMathSegments("$5 \\times 5$"), [
    { kind: "math", text: "5 \\times 5" },
  ]);
  assert.deepStrictEqual(formatMathText("$5 \\times 5$"), [
    { kind: "math", text: "5 × 5" },
  ]);

  // Fractions, powers, roots, symbols.
  assert.equal(latexToReadable("\\frac{1}{2}", "math"), "1/2");
  assert.equal(
    mathTextToPlain("The answer is $\\frac{3}{4}$ of the pizza."),
    "The answer is 3/4 of the pizza."
  );
  assert.equal(latexToReadable("x^2 + y_2", "math"), "x² + y₂");
  assert.equal(latexToReadable("\\sqrt{16} = 4", "math"), "√16 = 4");
  assert.equal(
    latexToReadable("\\sqrt{x + 1}", "math"),
    "√(x + 1)"
  );
  assert.equal(
    latexToReadable("a \\div b \\cdot c \\pm d", "math"),
    "a ÷ b · c ± d"
  );
  assert.equal(latexToReadable("\\pi \\approx 3.14", "math"), "π ≈ 3.14");
  assert.equal(
    latexToReadable("x^{10} \\leq y_{3}", "math"),
    "x¹⁰ ≤ y₃"
  );
  // Bare commands in prose convert; anything else keeps its
  // backslash, so ordinary text is never mangled.
  assert.equal(latexToReadable("a \\div b", "text"), "a ÷ b");
  assert.equal(latexToReadable("C:\\Users\\Aarav", "text"), "C:\\Users\\Aarav");
  assert.equal(
    latexToReadable("Try \\frac{1}{2} of it", "text"),
    "Try 1/2 of it"
  );
  // Prices are not maths; an unmatched $ stays literal; plain
  // text passes through unchanged.
  assert.equal(mathTextToPlain("It costs $5 and $6."), "It costs $5 and $6.");
  assert.equal(mathTextToPlain("It costs $5"), "It costs $5");
  assert.equal(
    mathTextToPlain("Plain text, no maths."),
    "Plain text, no maths."
  );
  assert.equal(mathTextToPlain(""), "");
  // Display maths and \(...\) delimiters work too.
  assert.equal(
    mathTextToPlain("$$a \\times b$$ done"),
    "a × b done"
  );
  assert.equal(
    mathTextToPlain("Solve \\(7 \\times 8\\) now."),
    "Solve 7 × 8 now."
  );
}

// --- (3b) Homework Helper: hint replies stop repeating themselves ----
{
  // The exact Dec 10 garbled hint: the same question twice, once
  // as "figuring out (7 times 8)" and again as "working out
  // (7 times 8)". It collapses to one question.
  const garbled =
    "What have you tried so far, and where are you getting stuck? " +
    "If you haven't started, what's your first idea for figuring out (7 times 8)? " +
    "What have you tried so far? " +
    "If you haven't started, what's your first idea for working out (7 times 8)?";
  assert.equal(
    dedupeTutorReply(garbled),
    "What have you tried so far, and where are you getting stuck? " +
      "If you haven't started, what's your first idea for figuring out (7 times 8)?",
    "the repeated question collapses to its first copy"
  );
  // An exact repeat collapses too.
  assert.equal(
    dedupeTutorReply("Try the first step. Try the first step."),
    "Try the first step.",
    "an exact repeat collapses"
  );
  // Distinct sentences survive — different hints, different
  // numbers, different questions.
  const clean =
    "First, try 7 × 8. Then check your answer against the times table. What did you get?";
  assert.equal(dedupeTutorReply(clean), clean, "a clean reply is unchanged");
  assert.equal(dedupeTutorReply(""), "", "empty stays empty");
  assert.equal(
    dedupeTutorReply("Well done! Well done!"),
    "Well done! Well done!",
    "short chunks are never dedupe candidates"
  );
  // The prompt itself now forbids the repeat and the LaTeX.
  assert.ok(
    HOMEWORK_SYSTEM_PROMPT.includes("Never repeat yourself"),
    "rule 9 forbids repeating a question"
  );
  assert.ok(
    HOMEWORK_SYSTEM_PROMPT.includes("never LaTeX"),
    "rule 10 forbids LaTeX in replies"
  );
  assert.ok(
    HOMEWORK_SYSTEM_PROMPT.includes("ONE short question"),
    "rule 2 asks one question, not both branches"
  );
  assert.ok(
    HOMEWORK_SYSTEM_PROMPT.startsWith(
      "You are StudySMART's Homework Helper."
    ),
    "the prompt opening is unchanged"
  );
  const system = buildChatSystemPrompt({
    guideContext: "",
    extraContext: "",
    homeworkMode: true,
  });
  assert.ok(
    system.includes("Never repeat yourself"),
    "homework mode carries the no-repeat rule"
  );
}

console.log("w33-job-e: all assertions passed");
