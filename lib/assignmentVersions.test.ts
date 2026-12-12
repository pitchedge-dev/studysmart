/**
 * Logic tests for Assignment Version A/B (lib/assignmentVersions.ts).
 * Run: npx tsx lib/assignmentVersions.test.ts
 * Plain node:assert, relative imports only, no network, no DB.
 */
import assert from "node:assert";
import {
  blankQuestion,
  decodeAssignmentDescription,
  encodeAssignmentDescription,
  type AssignmentDoc,
  type AssignmentQuestion,
} from "./assignmentBuilder";
import {
  buildAssignmentVersions,
  buildVersionPrintHtml,
  defaultNumericSwapValidator,
  evaluateExpression,
  numericSkeleton,
  parseNumericText,
  planPeriodVersions,
  validateVersionEquivalence,
} from "./assignmentVersions";

function mc(id: string, prompt: string, options: string[], correct: number, key = ""): AssignmentQuestion {
  const q = blankQuestion("multiple-choice");
  q.id = id;
  q.prompt = prompt;
  q.options = options;
  q.correctOption = correct;
  q.answerKey = key;
  return q;
}
function free(id: string, prompt: string, key: string): AssignmentQuestion {
  const q = blankQuestion("free-response");
  q.id = id;
  q.prompt = prompt;
  q.answerKey = key;
  return q;
}

const algebraDoc: AssignmentDoc = {
  title: "Unit 4 Quiz",
  subject: "Algebra",
  hintOnly: false,
  studyMode: false,
  questions: [
    mc("q1", "What is 24 + 18?", ["32", "42", "44", "52"], 1, "24 + 18 = 42"),
    mc("q2", "Solve for x: x + 7 = 15", ["6", "7", "8", "9"], 2),
    free("q3", "A car travels 60 km in 2 hours. What is its average speed in km/h?", "30 km/h"),
    mc("q4", "What is 20% of 50?", ["5", "10", "15", "20"], 1),
    free("q5", "Explain why the graph of y = 2x + 3 crosses the y-axis at 3.", "The intercept is the constant term."),
    (() => {
      const q = blankQuestion("matching");
      q.id = "q6";
      q.prompt = "Match each term to its definition.";
      q.pairs = [
        { left: "Slope", right: "Steepness of a line" },
        { left: "Intercept", right: "Where the line crosses an axis" },
        { left: "Vertex", right: "Turning point of a parabola" },
      ];
      return q;
    })(),
    mc("q7", "Which of these is a prime number?", ["21", "29", "33", "39"], 1),
    free("q8", "Compute 12 × 3 + 5.", "41"),
  ],
};

// ---------------------------------------------------------------------------
// Expression evaluator + numeric parsing
// ---------------------------------------------------------------------------

assert.strictEqual(evaluateExpression("2 + 3 * 4"), 14);
assert.strictEqual(evaluateExpression("(2 + 3) * 4"), 20);
assert.strictEqual(evaluateExpression("2^3 + 1"), 9);
assert.strictEqual(evaluateExpression("50% * 80"), 40);
assert.strictEqual(evaluateExpression("10 / 0"), null);
assert.strictEqual(evaluateExpression("2x + 3"), null, "variables are not evaluated");
assert.strictEqual(evaluateExpression("3, 4"), null, "lists are not expressions");
assert.strictEqual(parseNumericText("30 km/h")?.value, 30);
assert.strictEqual(parseNumericText("x = 8")?.value, 8);
assert.strictEqual(parseNumericText("7/8")?.value, 0.875);
assert.strictEqual(parseNumericText("about 42"), null);
assert.strictEqual(parseNumericText("42 or 43"), null);

// ---------------------------------------------------------------------------
// Equivalence: same concept set, A byte-identical, B numbers-only
// ---------------------------------------------------------------------------

const result = buildAssignmentVersions(algebraDoc, { seed: "test-seed-1" });
assert.ok(result.equivalence.ok, `equivalence: ${result.equivalence.problems.join("; ")}`);
assert.deepStrictEqual(
  result.versionA.questions.map((q) => q.id).sort(),
  algebraDoc.questions.map((q) => q.id).sort(),
  "Version A contains exactly the source concept set"
);
assert.deepStrictEqual(
  result.versionB.questions.map((q) => q.id).sort(),
  algebraDoc.questions.map((q) => q.id).sort(),
  "Version B contains exactly the source concept set"
);
assert.notDeepStrictEqual(
  result.versionA.questions.map((q) => q.id),
  result.versionB.questions.map((q) => q.id),
  "question order differs between versions"
);
for (const src of algebraDoc.questions) {
  const a = result.versionA.questions.find((q) => q.id === src.id)!;
  const b = result.versionB.questions.find((q) => q.id === src.id)!;
  assert.strictEqual(a.prompt, src.prompt, `A keeps exact wording for ${src.id}`);
  assert.strictEqual(
    numericSkeleton(b.prompt),
    numericSkeleton(src.prompt),
    `B changes only numbers for ${src.id}`
  );
  if (src.type === "multiple-choice") {
    assert.notStrictEqual(
      a.correctOption,
      b.correctOption,
      `correct letter differs A vs B for ${src.id}`
    );
  }
}

// Numeric swaps happened where recomputable; scramble-only elsewhere.
const transform = (id: string) => result.transforms.find((t) => t.sourceQuestionId === id)!;
for (const id of ["q1", "q2", "q3", "q4", "q8"]) {
  assert.ok(transform(id).numericSwapped, `${id} numbers swapped (${transform(id).note})`);
}
for (const id of ["q5", "q6", "q7"]) {
  assert.ok(!transform(id).numericSwapped, `${id} scramble-only (${transform(id).note})`);
  const src = algebraDoc.questions.find((q) => q.id === id)!;
  const b = result.versionB.questions.find((q) => q.id === id)!;
  assert.strictEqual(b.prompt, src.prompt, `${id} wording untouched in B`);
}

// ---------------------------------------------------------------------------
// Key correctness per version (recompute independently)
// ---------------------------------------------------------------------------

for (const [label, version, key] of [
  ["A", result.versionA, result.keyA],
  ["B", result.versionB, result.keyB],
] as const) {
  assert.strictEqual(key.length, version.questions.length, `key ${label} covers every question`);
  version.questions.forEach((q, i) => {
    assert.strictEqual(key[i].position, i + 1);
    assert.strictEqual(key[i].sourceQuestionId, q.id, `key ${label} entry ${i + 1} matches position`);
    if (q.type === "multiple-choice" && q.correctOption !== null) {
      assert.strictEqual(key[i].correctLetter, "ABCD"[q.correctOption]);
      assert.ok(
        key[i].answer.startsWith(`${"ABCD"[q.correctOption]} — ${q.options[q.correctOption]}`),
        `key ${label} Q${i + 1} names the correct option`
      );
    }
  });
}
// Version B answers are genuinely recomputed, not copied:
{
  const b1 = result.versionB.questions.find((q) => q.id === "q1")!;
  const m = b1.prompt.match(/(\d+) \+ (\d+)/)!;
  const expected = Number(m[1]) + Number(m[2]);
  assert.strictEqual(
    b1.options[b1.correctOption!],
    String(expected),
    "B q1 correct option equals the recomputed sum"
  );
  assert.notStrictEqual(b1.prompt, "What is 24 + 18?", "B q1 operands changed");
  assert.ok(b1.answerKey.includes(String(expected)), "B q1 explanation key updated");
  const distractors = b1.options.filter((_, i) => i !== b1.correctOption);
  assert.strictEqual(new Set(distractors).size, 3, "B q1 distractors distinct");
  assert.ok(!distractors.includes(String(expected)), "no distractor equals the answer");

  const b2 = result.versionB.questions.find((q) => q.id === "q2")!;
  const m2 = b2.prompt.match(/x \+ (\d+) = (\d+)/)!;
  assert.strictEqual(
    b2.options[b2.correctOption!],
    String(Number(m2[2]) - Number(m2[1])),
    "B q2 solution recomputed from the swapped equation"
  );

  const b3 = result.versionB.questions.find((q) => q.id === "q3")!;
  const m3 = b3.prompt.match(/(\d+) km in (\d+) hours/)!;
  assert.strictEqual(
    b3.answerKey,
    `${Number(m3[1]) / Number(m3[2])} km/h`,
    "B q3 speed recomputed with unit preserved"
  );
  assert.ok(Number(m3[1]) % 10 === 0, "round operand stays round (same difficulty)");

  const b8 = result.versionB.questions.find((q) => q.id === "q8")!;
  const m8 = b8.prompt.match(/(\d+) × (\d+) \+ (\d+)/)!;
  assert.strictEqual(
    b8.answerKey,
    String(Number(m8[1]) * Number(m8[2]) + Number(m8[3])),
    "B q8 expression answer recomputed"
  );
}
// Version A key still holds the original answers.
{
  const a1 = result.versionA.questions.find((q) => q.id === "q1")!;
  assert.strictEqual(a1.options[a1.correctOption!], "42");
}

// ---------------------------------------------------------------------------
// Seed determinism
// ---------------------------------------------------------------------------

{
  const again = buildAssignmentVersions(algebraDoc, { seed: "test-seed-1" });
  assert.deepStrictEqual(again, result, "same seed → identical versions");
  const other = buildAssignmentVersions(algebraDoc, { seed: "test-seed-2" });
  assert.notDeepStrictEqual(
    other.versionB.questions.map((q) => `${q.id}:${q.prompt}`),
    result.versionB.questions.map((q) => `${q.id}:${q.prompt}`),
    "different seed → different scramble/swap"
  );
  const defaulted1 = buildAssignmentVersions(algebraDoc);
  const defaulted2 = buildAssignmentVersions(algebraDoc);
  assert.deepStrictEqual(defaulted1, defaulted2, "default content seed is deterministic");
}

// ---------------------------------------------------------------------------
// Non-math/science: scramble only, meaning never changes
// ---------------------------------------------------------------------------

{
  const history: AssignmentDoc = {
    title: "History Quiz",
    subject: "History",
    hintOnly: false,
    studyMode: false,
    questions: [
      mc("h1", "In what year did World War II end?", ["1943", "1945", "1947", "1950"], 1),
      mc("h2", "How many colonies declared independence in 1776?", ["10", "12", "13", "15"], 2),
      free("h3", "Name 2 causes of the war.", "Any two valid causes."),
    ],
  };
  const r = buildAssignmentVersions(history, { seed: "hist" });
  assert.ok(r.equivalence.ok);
  assert.ok(r.transforms.every((t) => !t.numericSwapped), "history numbers never swapped");
  for (const src of history.questions) {
    assert.strictEqual(
      r.versionB.questions.find((q) => q.id === src.id)!.prompt,
      src.prompt,
      "history wording byte-identical in B"
    );
  }
}

// Chemistry subscripts are labels, never operands.
{
  const chem: AssignmentDoc = {
    title: "Chem",
    subject: "Chemistry",
    hintOnly: false,
    studyMode: false,
    questions: [free("c1", "How many oxygen atoms are in 2 molecules of CO2?", "4")],
  };
  const r = buildAssignmentVersions(chem, { seed: "chem" });
  assert.ok(!r.transforms[0].numericSwapped, "formula numbers untouched");
  assert.strictEqual(r.versionB.questions[0].prompt, chem.questions[0].prompt);
}

// Ambiguous word problem: 2 and 2 (2+2 = 2×2) must not be guessed.
{
  const ambiguous: AssignmentDoc = {
    title: "Ambiguous",
    subject: "Algebra",
    hintOnly: false,
    studyMode: false,
    questions: [free("a1", "A box holds 2 rows of 2 pens. How many pens are there?", "4")],
  };
  const r = buildAssignmentVersions(ambiguous, { seed: "amb" });
  assert.ok(!r.transforms[0].numericSwapped, "ambiguous relation is scramble-only");
}

// ---------------------------------------------------------------------------
// Validator interface: rejects bad swaps, injectable
// ---------------------------------------------------------------------------

{
  const original = algebraDoc.questions[0];
  const good = { ...original, prompt: "What is 25 + 18?", options: ["33", "43", "45", "53"], answerKey: "25 + 18 = 43" };
  assert.ok(
    defaultNumericSwapValidator.validate(original, good, {
      expectedAnswer: 43,
      originalAnswer: 42,
      fixedPromptLiteralIndexes: [],
    }).ok,
    "validator accepts a same-difficulty recomputed swap"
  );
  const reworded = { ...good, prompt: "Compute 25 + 18 please?" };
  assert.ok(
    !defaultNumericSwapValidator.validate(original, reworded, {
      expectedAnswer: 43,
      originalAnswer: 42,
      fixedPromptLiteralIndexes: [],
    }).ok,
    "validator rejects rewording"
  );
  const wrongAnswer = { ...good, options: ["33", "44", "45", "53"] };
  assert.ok(
    !defaultNumericSwapValidator.validate(original, wrongAnswer, {
      expectedAnswer: 43,
      originalAnswer: 42,
      fixedPromptLiteralIndexes: [],
    }).ok,
    "validator rejects a non-recomputed answer"
  );
  const harder = { ...good, prompt: "What is 247 + 18?", options: ["255", "265", "267", "275"], answerKey: "247 + 18 = 265" };
  assert.ok(
    !defaultNumericSwapValidator.validate(original, harder, {
      expectedAnswer: 265,
      originalAnswer: 42,
      fixedPromptLiteralIndexes: [],
    }).ok,
    "validator rejects digit-length / magnitude jumps"
  );
  // An injected reject-everything validator forces scramble-only.
  const strict = buildAssignmentVersions(algebraDoc, {
    seed: "strict",
    validator: { validate: () => ({ ok: false, reasons: ["no"] }) },
  });
  assert.ok(strict.transforms.every((t) => !t.numericSwapped), "injected validator is honoured");
  assert.ok(strict.equivalence.ok);
}

// Equivalence checker catches tampering.
{
  const tampered = {
    ...result.versionB,
    questions: result.versionB.questions.slice(1),
  };
  assert.ok(!validateVersionEquivalence(algebraDoc, result.versionA, tampered).ok);
}

// ---------------------------------------------------------------------------
// Period plan + persistence round-trip (existing school_tasks encoding)
// ---------------------------------------------------------------------------

assert.deepStrictEqual(
  planPeriodVersions([{ id: "p1" }, { id: "p2" }, { id: "p3" }, { id: "p4" }]).map((x) => x.label),
  ["A", "B", "A", "B"],
  "periods alternate A/B"
);
for (const version of [result.versionA, result.versionB]) {
  const decoded = decodeAssignmentDescription(encodeAssignmentDescription(version));
  assert.ok(decoded, "version encodes into the existing task description format");
  assert.strictEqual(decoded!.title, version.title);
  assert.strictEqual(decoded!.questions.length, version.questions.length);
  assert.deepStrictEqual(
    decoded!.questions.map((q) => q.id),
    version.questions.map((q) => q.id)
  );
}

// ---------------------------------------------------------------------------
// Printable HTML: page-break-safe, separate keys, escaped
// ---------------------------------------------------------------------------

{
  const html = buildVersionPrintHtml(result, { versions: ["A", "B"], includeKeys: true });
  assert.ok(html.includes("page-break-inside:avoid"), "question blocks do not split");
  assert.ok(html.includes('class="av-q"'), "scoped av- classes");
  assert.ok(html.includes("Version A") && html.includes("Version B"));
  assert.ok(html.includes("Answer Key — Unit 4 Quiz (Version A)"));
  assert.ok(html.includes("Answer Key — Unit 4 Quiz (Version B)"));
  assert.ok(html.includes("Period:"), "period line for alternating handout");
  const onlyA = buildVersionPrintHtml(result, { versions: ["A"], includeKeys: false });
  assert.ok(!onlyA.includes("Answer Key"), "keys omitted when not requested");
  assert.ok(!onlyA.includes("Version B"), "single-version print has no B");

  const evil: AssignmentDoc = {
    title: "<script>alert(1)</script>",
    subject: "Algebra",
    hintOnly: false,
    studyMode: false,
    questions: [free("e1", "What is <b>2 + 2</b>?", "4")],
  };
  const evilHtml = buildVersionPrintHtml(buildAssignmentVersions(evil, { seed: "e" }), {
    versions: ["A"],
    includeKeys: true,
  });
  assert.ok(!evilHtml.includes("<script>alert"), "teacher text is escaped in print HTML");
}

// Fraction / decimal answers and scramble-only types stay correct.
{
  const mixed: AssignmentDoc = {
    title: "Mixed",
    subject: "Algebra",
    hintOnly: false,
    studyMode: false,
    questions: [
      mc("f1", "What is 3/4 + 1/8?", ["5/8", "7/8", "4/12", "1/2"], 1),
      free("d1", "Compute 4.5 + 2.25.", "6.75"),
      (() => {
        const q = blankQuestion("multi-part");
        q.id = "m1";
        q.prompt = "A rectangle is 8 cm by 5 cm.";
        q.parts = ["Find the perimeter.", "Find the area.", ""];
        return q;
      })(),
      (() => {
        const q = blankQuestion("diagram");
        q.id = "g1";
        q.prompt = "How many sides does the shape in the diagram have?";
        q.imageDataUrl = "data:image/png;base64,iVBORw0KGgo=";
        q.imageName = "shape.png";
        q.answerKey = "5";
        return q;
      })(),
    ],
  };
  const r = buildAssignmentVersions(mixed, { seed: "mixed-1" });
  assert.ok(r.equivalence.ok, r.equivalence.problems.join("; "));
  const t = (id: string) => r.transforms.find((x) => x.sourceQuestionId === id)!;
  assert.ok(!t("m1").numericSwapped && !t("g1").numericSwapped, "multi-part/diagram scramble-only");
  const bFrac = r.versionB.questions.find((q) => q.id === "f1")!;
  if (t("f1").numericSwapped) {
    const m = bFrac.prompt.match(/(\d+)\/(\d+) \+ (\d+)\/(\d+)/)!;
    const expected = Number(m[1]) / Number(m[2]) + Number(m[3]) / Number(m[4]);
    const correct = parseNumericText(bFrac.options[bFrac.correctOption!])!;
    assert.ok(Math.abs(correct.value - expected) < 1e-9, "fraction answer recomputed");
  }
  const bDec = r.versionB.questions.find((q) => q.id === "d1")!;
  if (t("d1").numericSwapped) {
    const m = bDec.prompt.match(/(\d+(?:\.\d+)?) \+ (\d+(?:\.\d+)?)/)!;
    assert.ok(
      Math.abs(parseNumericText(bDec.answerKey)!.value - (Number(m[1]) + Number(m[2]))) < 1e-9,
      "decimal answer recomputed"
    );
    assert.ok(/\.\d\d$/.test(bDec.answerKey), "decimal places preserved");
  }
  const html = buildVersionPrintHtml(r, { versions: ["A", "B"], includeKeys: true });
  assert.ok(html.includes("av-diagram"), "diagram prints in both versions");
}

console.log("assignmentVersions.test: all checks passed");
