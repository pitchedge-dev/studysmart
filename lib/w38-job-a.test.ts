/**
 * Tests for Wave 38 Job A (Dec 11 2026) — cumulative top-up
 * must reach the exact target, every topic represented.
 *
 * Wave 37 re-test failures this pins:
 *  - Needing 34 refused at 50; needing 21 refused at 62;
 *    needing only 5 refused at 62 twice. Root causes: the
 *    client loop REPLACED its excluded set each pass (two
 *    failing thin guides ping-ponged, other guides never
 *    tried, 5-pass budget exhausted), the planner asked for
 *    exactly the shortfall (ordinary duplicate/filter loss
 *    landed every pass short), and cross-topic duplicates
 *    grew pools without growing the unique draw.
 *  - Seven thin game guides refused at 0: a saved game row
 *    stores guide={guideTitle,gameTitle} with questions in
 *    the quiz/game columns; Mega-Merge read only guide JSON
 *    (pool 0) and the top-up route 400-rejected the
 *    module-less guide, so generation never ran. The top-up
 *    prompt also carried no topic/source for such guides and
 *    forbade facts beyond the (empty) concepts.
 *  - Zero-question topics (Solar System Race, Photosynthesis
 *    Speed Drill) unrepresented in a 65 drawn from a
 *    sufficient total pool: top-up only ran while the TOTAL
 *    was short; representation was never assessed.
 *
 * The generator seam (runCumulativeTopUp) is simulated here —
 * partial yield, provider failure, duplicate stems — without
 * faking live provider success in production code.
 *
 * Run: npx tsx lib/w38-job-a.test.ts
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  assessCumulativeReadiness,
  buildCumulativeTest,
  countAutoGradeableQuestions,
  cumulativeInputFromSavedGuide,
  cumulativeTestQuestionCount,
  finalTestTargetCount,
  pickFinalTestQuestions,
  planCumulativeTopUp,
  runCumulativeTopUp,
  type CumulativeGuideInput,
  type CumulativeTopUpGenerator,
} from "./finalTest";
import {
  appendTopUpQuestions,
  filterTopUpQuestions,
  topUpPrompt,
} from "./questionTopUp";

let checks = 0;
function check(name: string, fn: () => void) {
  fn();
  checks += 1;
  console.log(`ok - ${name}`);
}
async function checkAsync(name: string, fn: () => Promise<void>) {
  await fn();
  checks += 1;
  console.log(`ok - ${name}`);
}

function mcq(question: string) {
  return { question, options: ["a", "b", "c", "d"], correctAnswer: "a", explanation: "why" };
}

/** A guide whose pool is exactly `n` unique questions. */
function guideWith(title: string, n: number): CumulativeGuideInput {
  return {
    title,
    topic: title,
    guide: {
      guideTitle: `${title} Study Guide`,
      modules: [
        {
          title,
          practice: [
            { problems: Array.from({ length: n }, (_, i) => mcq(`${title} question ${i + 1}`)) },
          ],
        },
      ],
    },
  };
}

let freshCounter = 0;
/** Simulated generator: appends `yieldOf(ask)` fresh unique
 *  questions to the guide's quiz (route placement shape). */
function simulatedGenerator(
  yieldOf: (ask: number, index: number, attempt: number) => number
): { generate: CumulativeTopUpGenerator; calls: number[] } {
  const calls: number[] = [];
  const attempts = new Map<number, number>();
  const generate: CumulativeTopUpGenerator = async ({ index, input, ask }) => {
    calls.push(index);
    const attempt = (attempts.get(index) ?? 0) + 1;
    attempts.set(index, attempt);
    const n = yieldOf(ask, index, attempt);
    if (n < 0) return null; // provider failure
    const guide = JSON.parse(JSON.stringify(input.guide)) as {
      quiz?: unknown[];
      modules?: unknown[];
    };
    guide.quiz = [
      ...(guide.quiz ?? []),
      ...Array.from({ length: n }, () => mcq(`Fresh ${++freshCounter} for ${input.title}`)),
    ];
    return guide as CumulativeGuideInput["guide"];
  };
  return { generate, calls };
}

function assertExact65AllRepresented(
  result: Awaited<ReturnType<typeof runCumulativeTopUp>>,
  label: string
) {
  assert.strictEqual(result.payload.target, 65, `${label} target`);
  assert.strictEqual(result.payload.questions.length, 65, `${label} exactly 65 served`);
  assert.strictEqual(
    new Set(result.payload.questions.map((q) => q.question.toLowerCase())).size,
    65,
    `${label} all unique`
  );
  assert.ok(result.readiness.ready, `${label} ready`);
  assert.deepStrictEqual(result.readiness.unrepresented, [], `${label} none unrepresented`);
  assert.ok(
    Math.min(...result.readiness.contributions) > 0,
    `${label} every topic represented: ${result.readiness.contributions}`
  );
}

async function main() {
  // --- Saved-row normalisation: game guides are not zero-question ---
  check("game row: quiz/game questions enter the pool, topic carried", () => {
    const input = cumulativeInputFromSavedGuide({
      topic: "the solar system",
      guide: { guideTitle: "Solar System Race", gameTitle: "Solar System Race" },
      quiz: Array.from({ length: 5 }, (_, i) => mcq(`Race question ${i + 1}`)),
      game: {
        title: "Solar System Race",
        questions: Array.from({ length: 5 }, (_, i) => mcq(`Race question ${i + 1}`)),
      },
    });
    assert.strictEqual(input.title, "Solar System Race");
    assert.strictEqual(input.topic, "the solar system");
    assert.ok(Array.isArray(input.guide.modules), "modules normalised to an array");
    assert.strictEqual(countAutoGradeableQuestions(input.guide), 5, "de-duplicated pool");
  });

  check("seven 20-question game guides: exact 65, no generation needed", () => {
    const inputs = Array.from({ length: 7 }, (_, g) =>
      cumulativeInputFromSavedGuide({
        topic: `topic ${g + 1}`,
        guide: { guideTitle: `Game ${g + 1}`, gameTitle: `Game ${g + 1}` },
        quiz: Array.from({ length: 20 }, (_, i) => mcq(`Game ${g + 1} question ${i + 1}`)),
        game: { title: `Game ${g + 1}`, questions: [] },
      })
    );
    const readiness = assessCumulativeReadiness(inputs);
    assert.ok(readiness.ready);
    assert.strictEqual(buildCumulativeTest(inputs).questions.length, 65);
  });

  // --- Planner contract ---
  check("planner over-asks, spreads, and plans for unrepresented topics", () => {
    // Needing 5: ask more than 5, spread over several guides.
    const plan = planCumulativeTopUp([9, 9, 9, 9, 8, 8, 8], 60, 65);
    assert.ok(plan.reduce((a, b) => a + b, 0) > 5, "over-asks the shortfall");
    assert.ok(plan.filter((n) => n > 0).length >= 3, "spread across guides");
    assert.ok(plan.every((n) => n <= 6), "batch-capped per guide");
    // Exact total but two topics unrepresented: only they generate.
    const rep = planCumulativeTopUp(
      [20, 20, 20, 20, 20, 0, 0],
      65,
      65,
      new Set(),
      [13, 13, 13, 13, 13, 0, 0]
    );
    assert.deepStrictEqual(rep.slice(0, 5), [0, 0, 0, 0, 0], "rich guides not padded");
    assert.ok(rep[5] > 0 && rep[6] > 0, "zero topics planned for");
    // Ready: no generation. All excluded: empty plan (caller retries).
    assert.deepStrictEqual(planCumulativeTopUp([20, 20], 15, 15, new Set(), [8, 7]), [0, 0]);
    assert.deepStrictEqual(
      planCumulativeTopUp([8, 8], 10, 15, new Set([0, 1]), [5, 5]),
      [0, 0]
    );
  });

  // --- The retest shortfalls, simulated ---
  await checkAsync("needing only 5 at 62: reaches exactly 65, all represented", async () => {
    // Two zero-question topics + five rich guides = 62 unique.
    const inputs = [
      guideWith("Solar System Race", 0),
      guideWith("Photosynthesis Speed Drill", 0),
      guideWith("Cells", 13),
      guideWith("Volcanoes", 13),
      guideWith("Fractions", 12),
      guideWith("Rivers", 12),
      guideWith("Atoms", 12),
    ];
    assert.strictEqual(buildCumulativeTest(inputs).questions.length, 62);
    // Zero-topic generation fails its first attempt each
    // (provider hiccup), then lands; others land what is asked.
    const { generate } = simulatedGenerator((ask, index, attempt) =>
      index < 2 && attempt === 1 ? -1 : ask
    );
    const result = await runCumulativeTopUp(inputs, generate);
    assertExact65AllRepresented(result, "needing 5");
  });

  await checkAsync("needing 5, first guides always fail: no ping-pong, others fill", async () => {
    const inputs = [9, 9, 9, 9, 8, 8, 8].map((n, i) => guideWith(`G${i + 1}`, n));
    assert.strictEqual(buildCumulativeTest(inputs).questions.length, 60);
    // Guides 1-4 never answer; 5-7 do. The old loop alternated
    // exclusions and never reached the working guides in time.
    const { generate, calls } = simulatedGenerator((ask, index) =>
      index < 4 ? -1 : ask
    );
    const result = await runCumulativeTopUp(inputs, generate);
    assertExact65AllRepresented(result, "failing guides");
    assert.ok(calls.some((i) => i >= 4), "working guides were tried");
  });

  await checkAsync("needing 34: partial yield still reaches exactly 65", async () => {
    const inputs = [5, 5, 5, 4, 4, 4, 4].map((n, i) => guideWith(`T${i + 1}`, n));
    assert.strictEqual(buildCumulativeTest(inputs).questions.length, 31);
    // Only ~60% of each ask survives filtering, every call.
    const { generate } = simulatedGenerator((ask) => Math.max(1, Math.floor(ask * 0.6)));
    const result = await runCumulativeTopUp(inputs, generate);
    assertExact65AllRepresented(result, "needing 34");
  });

  await checkAsync("needing 21 with a zero-question topic: exactly 65 represented", async () => {
    const inputs = [0, 8, 8, 7, 7, 7, 7].map((n, i) => guideWith(`U${i + 1}`, n));
    assert.strictEqual(buildCumulativeTest(inputs).questions.length, 44);
    // Every call loses one question to duplicate filtering.
    const { generate } = simulatedGenerator((ask) => Math.max(0, ask - 1));
    const result = await runCumulativeTopUp(inputs, generate);
    assertExact65AllRepresented(result, "needing 21");
  });

  await checkAsync("seven thin game guides at 0: generates to exactly 65", async () => {
    const inputs = Array.from({ length: 7 }, (_, g) =>
      cumulativeInputFromSavedGuide({
        topic: `game topic ${g + 1}`,
        guide: { guideTitle: `Thin Game ${g + 1}`, gameTitle: `Thin Game ${g + 1}` },
        quiz: [],
        game: { title: `Thin Game ${g + 1}`, questions: [] },
      })
    );
    assert.strictEqual(buildCumulativeTest(inputs).questions.length, 0);
    const { generate } = simulatedGenerator((ask) => ask);
    const result = await runCumulativeTopUp(inputs, generate);
    assertExact65AllRepresented(result, "seven game guides");
  });

  await checkAsync("sufficient total, zero topics unrepresented: generates for them only", async () => {
    const inputs = [
      guideWith("Rich A", 20),
      guideWith("Rich B", 20),
      guideWith("Rich C", 20),
      guideWith("Rich D", 20),
      guideWith("Rich E", 20),
      guideWith("Solar System Race", 0),
      guideWith("Photosynthesis Speed Drill", 0),
    ];
    const before = assessCumulativeReadiness(inputs);
    assert.strictEqual(before.unique, 65, "total already exact");
    assert.deepStrictEqual(before.unrepresented, [5, 6]);
    assert.ok(!before.ready, "exact but unrepresented is not ready");
    const { generate, calls } = simulatedGenerator((ask) => ask);
    const result = await runCumulativeTopUp(inputs, generate);
    assertExact65AllRepresented(result, "representation");
    assert.ok(calls.every((i) => i >= 5), "only zero topics generated");
  });

  await checkAsync("cross-topic duplicates do not stall the merge", async () => {
    const inputs = [9, 9, 9, 9, 8, 8, 8].map((n, i) => guideWith(`D${i + 1}`, n));
    // Guide 1's generator only ever returns another topic's stems.
    const generate: CumulativeTopUpGenerator = async ({ index, input, ask, avoidQuestions }) => {
      const guide = JSON.parse(JSON.stringify(input.guide)) as { quiz?: unknown[] };
      guide.quiz = [
        ...(guide.quiz ?? []),
        ...(index === 0
          ? avoidQuestions.slice(0, ask).map((q) => mcq(q))
          : Array.from({ length: ask }, () => mcq(`Fresh ${++freshCounter} for ${input.title}`))),
      ];
      return guide as CumulativeGuideInput["guide"];
    };
    const result = await runCumulativeTopUp(inputs, generate);
    assertExact65AllRepresented(result, "cross duplicates");
  });

  await checkAsync("genuine failure: honest refusal after real retries", async () => {
    const inputs = [9, 9, 9, 9, 8, 8, 8].map((n, i) => guideWith(`F${i + 1}`, n));
    const { generate } = simulatedGenerator(() => -1);
    const result = await runCumulativeTopUp(inputs, generate);
    assert.ok(!result.readiness.ready);
    assert.strictEqual(result.readiness.shortfall, 5, "shortfall named exactly");
    assert.strictEqual(result.payload.questions.length, 60, "never silently padded");
    assert.ok(
      result.attempts.every((n) => n >= 2),
      `every guide genuinely retried: ${result.attempts}`
    );
  });

  // --- Generation-side repairs ---
  check("filter repairs near-miss keys, drops dup options and avoid stems", () => {
    const placed = filterTopUpQuestions(
      { modules: [], quiz: [] },
      [
        {
          question: "Which planet is known as the Red Planet?",
          options: ["Venus", "Mars", "Jupiter", "Saturn"],
          correctAnswer: "B) mars.",
          explanation: "Mars looks red from iron oxide dust.",
        },
        {
          question: "Duplicate option question?",
          options: ["Same", "same", "Other"],
          correctAnswer: "Other",
          explanation: "why",
        },
        {
          question: "Already in another topic?",
          options: ["a", "b", "c"],
          correctAnswer: "a",
          explanation: "why",
        },
      ],
      { avoidTexts: ["Already in another topic?"] }
    );
    assert.strictEqual(placed.length, 2); // dup-option stem converts to open-ended; avoid stem dropped
    assert.strictEqual(placed[0].correctAnswer, "mars", "letter prefix stripped from model answer");
  });

  check("append places questions for a module-less game guide", () => {
    const gameGuide = {
      guideTitle: "Solar System Race",
      modules: [] as never[],
      quiz: [] as Array<{ question: string; options: string[]; correctAnswer: string; explanation: string }>,
    };
    const result = appendTopUpQuestions(
      gameGuide,
      Array.from({ length: 4 }, (_, i) => ({
        question: `Solar question ${i + 1}?`,
        options: ["a", "b", "c", "d"],
        correctAnswer: "a",
        explanation: "why",
      })),
      { includeQuiz: true }
    );
    assert.strictEqual(result.added, 4);
    assert.strictEqual(countAutoGradeableQuestions(result.guide as never), 4);
  });

  check("prompt carries the topic when the guide has no source material", () => {
    const { system, user } = topUpPrompt(
      { guideTitle: "Solar System Race", modules: [], quiz: [] },
      3,
      {
        topic: "the solar system",
        avoidQuestions: Array.from({ length: 40 }, (_, i) => `Other topic stem ${i + 1}?`),
      }
    );
    assert.ok(system.includes("the solar system"), "subject named in system");
    assert.ok(user.includes("Topic: the solar system"));
    assert.ok(!system.includes("beyond the material below"), "no empty-source ban");
    assert.ok(user.includes("Other topic stem 40?"), "avoid list not truncated at 30");
  });

  // --- Preserved exactness ---
  check("formula and single-topic counts preserved", () => {
    assert.strictEqual(cumulativeTestQuestionCount(2), 15);
    assert.strictEqual(cumulativeTestQuestionCount(7), 65);
    assert.strictEqual(cumulativeTestQuestionCount(10), 95);
    assert.strictEqual(finalTestTargetCount({ modules: [{}, {}, {}] }), 20);
    const single = guideWith("Volcanoes", 30);
    assert.strictEqual(pickFinalTestQuestions(single.guide).length, 20);
  });

  // --- Wiring ---
  const megaMerge = readFileSync(join(process.cwd(), "components", "MegaMerge.tsx"), "utf8");
  const route = readFileSync(
    join(process.cwd(), "app", "api", "final-test-topup", "route.ts"),
    "utf8"
  );
  check("wiring: normalisation, orchestrator, honest refusal, 11th limit", () => {
    assert.ok(megaMerge.includes("cumulativeInputFromSavedGuide(g)"));
    assert.ok(megaMerge.includes("runCumulativeTopUp("));
    assert.ok(megaMerge.includes("avoidQuestions"));
    assert.ok(megaMerge.includes("so it's ${shortfall} short"), "shortfall named");
    assert.ok(megaMerge.includes("contributed none of them"), "unrepresented named");
    assert.ok(megaMerge.includes("-guide limit:"), "11th guide limit message kept");
    assert.ok(!route.includes("!Array.isArray((guide as"), "module-less guide not rejected");
    assert.ok(route.includes("remainingMs"), "attempts bounded by remaining deadline");
    assert.ok(route.includes("rejectedStems"), "retry feedback wired");
  });

  console.log(`\nw38-job-a: ${checks} checks passed`);
}

void main();
