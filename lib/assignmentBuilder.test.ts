/**
 * Logic tests for the Assignment Builder pure helpers
 * (lib/assignmentBuilder.ts + lib/symbolPalettes.ts).
 *
 * Run: npx tsc lib/assignmentBuilder.test.ts --outDir /tmp/assignment-test \
 *        --module commonjs --target es2020 --esModuleInterop --skipLibCheck \
 *        && node /tmp/assignment-test/assignmentBuilder.test.js
 * (No test runner in package.json; plain node:assert, no network, no DB.
 *  Relative imports only — the @/ alias does not resolve when a test
 *  file is compiled standalone.)
 */
import assert from "node:assert";
import {
  ASSIGNMENT_SUBJECTS,
  paletteForSubject,
} from "./symbolPalettes";
import {
  adjustQuestionCount,
  assignmentToGameData,
  blankQuestion,
  decodeAssignmentDescription,
  encodeAssignmentDescription,
  isAssignmentDescription,
  validateAssignmentDoc,
  type AssignmentDoc,
} from "./assignmentBuilder";

// ---------------------------------------------------------------------------
// Symbol palettes
// ---------------------------------------------------------------------------

for (const subject of ASSIGNMENT_SUBJECTS) {
  const palette = paletteForSubject(subject);
  assert.ok(
    palette.length > 0,
    `palette for ${subject} must not be empty`
  );
  const inserts = palette.map((s) => s.insert);
  assert.strictEqual(
    new Set(inserts).size,
    inserts.length,
    `palette for ${subject} must not contain duplicate inserts`
  );
}

assert.ok(
  paletteForSubject("Mandarin").some((s) => s.insert === "ā"),
  "Mandarin palette must include tone-marked vowels"
);
assert.ok(
  paletteForSubject("Music Theory").some((s) => s.insert === "♯") &&
    paletteForSubject("Music Theory").some((s) => s.insert === "♭"),
  "Music palette must include sharps and flats"
);
assert.ok(
  paletteForSubject("Algebra").some((s) => s.insert === "▢/▢"),
  "Math palette must include a fraction template with placeholder slots"
);
assert.ok(
  paletteForSubject("Spanish").some((s) => s.insert === "ñ") &&
    paletteForSubject("Spanish").some((s) => s.insert === "¿"),
  "Spanish palette must include ñ and ¿"
);
assert.ok(
  paletteForSubject("Latin").some((s) => s.insert === "ā"),
  "Latin palette must include macrons"
);
assert.deepStrictEqual(paletteForSubject(""), [], "no subject → empty palette");

// ---------------------------------------------------------------------------
// Question-count generator
// ---------------------------------------------------------------------------

{
  const five = adjustQuestionCount([], 5);
  assert.strictEqual(five.length, 5, "generating 5 cards yields exactly 5");
  five[0].prompt = "Keep me";
  five[4].prompt = "Keep me too";

  const ten = adjustQuestionCount(five, 10);
  assert.strictEqual(ten.length, 10, "raising 5 → 10 yields exactly 10");
  assert.strictEqual(ten[0].prompt, "Keep me", "raising keeps earlier typed text");
  assert.strictEqual(ten[4].prompt, "Keep me too", "raising keeps the last kept card's text");
  assert.strictEqual(ten[9].prompt, "", "appended cards start blank");

  const three = adjustQuestionCount(ten, 3);
  assert.strictEqual(three.length, 3, "lowering 10 → 3 yields exactly 3");
  assert.strictEqual(three[0].prompt, "Keep me", "lowering keeps the first cards' text");

  assert.strictEqual(adjustQuestionCount([], 0).length, 1, "count clamps to at least 1");
  assert.strictEqual(
    adjustQuestionCount([], 500).length,
    100,
    "count clamps to the 100-card cap"
  );
}

// ---------------------------------------------------------------------------
// Arena conversion
// ---------------------------------------------------------------------------

{
  const mc = blankQuestion("multiple-choice");
  mc.prompt = "What is 2 + 2?";
  mc.options = ["3", "4", "5", "6"];
  mc.correctOption = 1;
  mc.answerKey = "2 + 2 = 4.";

  const incomplete = blankQuestion("multiple-choice");
  incomplete.prompt = "Unfinished";
  incomplete.options = ["A", "", "", ""];

  const free = blankQuestion("free-response");
  free.prompt = "Explain photosynthesis.";

  const doc: AssignmentDoc = {
    title: "Quiz",
    subject: "Algebra",
    questions: [mc, incomplete, free],
    hintOnly: false,
    studyMode: false,
  };
  const { game, converted, skipped } = assignmentToGameData(doc);
  assert.strictEqual(converted, 1, "only the finished MC question converts");
  assert.strictEqual(skipped, 2, "incomplete + non-MC questions are skipped, not guessed");
  assert.strictEqual(game.questions.length, 1);
  assert.strictEqual(game.questions[0].question, "What is 2 + 2?");
  assert.strictEqual(game.questions[0].correctAnswer, "4", "correct answer is the picked option");
  assert.strictEqual(game.questions[0].explanation, "2 + 2 = 4.");
  assert.strictEqual(game.questions[0].points, 10);
}

// ---------------------------------------------------------------------------
// Encode / decode round-trip (school_tasks.description payload)
// ---------------------------------------------------------------------------

{
  const mc = blankQuestion("multiple-choice");
  mc.prompt = "Capital of France?";
  mc.options = ["London", "Paris", "Rome", "Madrid"];
  mc.correctOption = 1;
  const doc: AssignmentDoc = {
    title: "Geography Quiz",
    subject: "History",
    questions: [mc],
    hintOnly: true,
    studyMode: false,
  };
  const encoded = encodeAssignmentDescription(doc);
  assert.ok(isAssignmentDescription(encoded), "encoded payload carries the marker");
  const decoded = decodeAssignmentDescription(encoded);
  assert.ok(decoded, "encoded payload decodes");
  assert.strictEqual(decoded!.title, "Geography Quiz");
  assert.strictEqual(decoded!.subject, "History");
  assert.strictEqual(decoded!.hintOnly, true);
  assert.strictEqual(decoded!.questions.length, 1);
  assert.strictEqual(decoded!.questions[0].prompt, "Capital of France?");
  assert.strictEqual(decoded!.questions[0].correctOption, 1);

  assert.strictEqual(
    decodeAssignmentDescription("Just a plain task description."),
    null,
    "plain text is not an assignment payload"
  );
  assert.strictEqual(
    decodeAssignmentDescription("__ASSIGNMENT_BUILDER_V1__\n{not json"),
    null,
    "a corrupt payload decodes to null, never throws"
  );
  assert.strictEqual(decodeAssignmentDescription(null), null);
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

{
  const empty: AssignmentDoc = {
    title: "",
    subject: "Algebra",
    questions: [],
    hintOnly: false,
    studyMode: false,
  };
  assert.ok(validateAssignmentDoc(empty).length >= 2, "empty doc reports title + questions");

  const noAnswer = blankQuestion("multiple-choice");
  noAnswer.prompt = "Pick one.";
  noAnswer.options = ["A", "B", "", ""];
  const noCorrect: AssignmentDoc = {
    title: "T",
    subject: "",
    questions: [noAnswer],
    hintOnly: false,
    studyMode: false,
  };
  assert.ok(
    validateAssignmentDoc(noCorrect).some((p) => p.includes("correct answer")),
    "an MC question with no picked answer is a problem"
  );

  const good = blankQuestion("multiple-choice");
  good.prompt = "Pick one.";
  good.options = ["A", "B", "C", "D"];
  good.correctOption = 2;
  const valid: AssignmentDoc = {
    title: "T",
    subject: "",
    questions: [good],
    hintOnly: false,
    studyMode: false,
  };
  assert.deepStrictEqual(validateAssignmentDoc(valid), [], "a finished doc validates clean");
}

console.log("assignmentBuilder.test: all checks passed");
