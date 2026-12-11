/**
 * Tests for Wave 36 Job A (Dec 11 2026) — cumulative test
 * question-count formula, user correction.
 *
 * The user overrode the Wave 34/35 clamp(topics * 8, 20, 60)
 * sizing (7 topics -> 56) with an exact pattern: 2 topics -> 15
 * questions, 3 -> 25, 4 -> 35, continuing to ten — that is
 * questions = 10 * topics - 5, capped at 10 topics / 95
 * questions. A single-topic Graded Final Test stays 20 (never
 * the formula's 5, min 20).
 *
 * Pinned here:
 *  - the full cumulative table 2->15 … 10->95 and the >10 cap;
 *  - single-topic / single-guide counts keep the 20 floor;
 *  - round-robin evenness (15/2 = 8+7, 25/3 = 9+8+8) with
 *    per-question source labels;
 *  - >10 handling: builders take the first 10 guides, the
 *    Mega-Merge UI states the limit and disables an 11th pick,
 *    /api/mega-merge refuses >10 plainly;
 *  - honest shortfall: a thin pool returns fewer than target
 *    (never invented questions), MegaMerge tops up first then
 *    names the exact shortfall, and the /final-test page treats
 *    the cumulative target (15 included) as its minimum;
 *  - a stashed payload's target is recomputed by the formula,
 *    so an old 56-for-7 stash cannot promise the old count.
 *
 * Run: npx tsx lib/w36-job-a.test.ts
 * (Plain node:assert, no network, no live database.)
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  MAX_CUMULATIVE_TOPICS,
  MAX_FINAL_TEST_QUESTIONS,
  MIN_FINAL_TEST_QUESTIONS,
  buildCumulativeTest,
  cumulativeTestQuestionCount,
  finalTestTargetCount,
  pickCumulativeFinalTestQuestions,
  pickFinalTestQuestions,
  readCumulativeTestForFinalTest,
  saveCumulativeTestForFinalTest,
  testQuestionCountForTopics,
} from "./finalTest";
import { mergeGuides } from "./panic";

let checks = 0;
function check(name: string, fn: () => void) {
  fn();
  checks += 1;
  console.log(`ok - ${name}`);
}

function mcq(question: string) {
  return { question, options: ["a", "b", "c", "d"], correctAnswer: "a", explanation: "why" };
}

/** One single-topic guide holding `mcqs` auto-gradeable questions. */
function topicGuide(title: string, mcqs: number) {
  return {
    title,
    guide: {
      guideTitle: `${title} Study Guide`,
      modules: [
        {
          title,
          practice: [
            {
              problems: Array.from({ length: mcqs }, (_, i) =>
                mcq(`${title} question ${i + 1}`)
              ),
            },
          ],
          checkpoint: { questions: [] as ReturnType<typeof mcq>[] },
        },
      ],
    },
  };
}

function perSource(questions: { source: string }[], titles: string[]): number[] {
  return titles.map((t) => questions.filter((q) => q.source === t).length);
}

check("cumulative formula table: 2->15, 3->25, 4->35 … 10->95", () => {
  const table: Record<number, number> = {
    2: 15,
    3: 25,
    4: 35,
    5: 45,
    6: 55,
    7: 65,
    8: 75,
    9: 85,
    10: 95,
  };
  for (const [topics, expected] of Object.entries(table)) {
    assert.strictEqual(
      cumulativeTestQuestionCount(Number(topics)),
      expected,
      `${topics} topics -> ${expected}`
    );
  }
});

check("cumulative cap: >10 topics stays 95, never a bigger test", () => {
  assert.strictEqual(MAX_CUMULATIVE_TOPICS, 10);
  assert.strictEqual(MAX_FINAL_TEST_QUESTIONS, 95);
  assert.strictEqual(cumulativeTestQuestionCount(11), 95);
  assert.strictEqual(cumulativeTestQuestionCount(25), 95);
});

check("single-topic test stays 20, never 5", () => {
  assert.strictEqual(MIN_FINAL_TEST_QUESTIONS, 20);
  assert.strictEqual(cumulativeTestQuestionCount(1), 20);
  assert.strictEqual(cumulativeTestQuestionCount(0), 20);
  assert.strictEqual(testQuestionCountForTopics(1), 20);
  assert.strictEqual(finalTestTargetCount(topicGuide("Solo", 30).guide), 20);
  assert.strictEqual(pickFinalTestQuestions(topicGuide("Solo", 30).guide).length, 20);
});

check("single guide follows 10 * topics - 5 above the 20 floor", () => {
  const guideWithModules = (modules: number) => ({
    modules: Array.from({ length: modules }, (_, m) => ({ title: `Topic ${m + 1}` })),
  });
  assert.strictEqual(finalTestTargetCount(guideWithModules(2)), 20);
  assert.strictEqual(finalTestTargetCount(guideWithModules(3)), 25);
  assert.strictEqual(finalTestTargetCount(guideWithModules(4)), 35);
  assert.strictEqual(finalTestTargetCount(guideWithModules(7)), 65);
  assert.strictEqual(finalTestTargetCount(guideWithModules(10)), 95);
  assert.strictEqual(finalTestTargetCount(guideWithModules(14)), 95);
});

check("2 topics -> 15 questions, round-robin 8 + 7 with source labels", () => {
  const payload = buildCumulativeTest([topicGuide("Alpha", 20), topicGuide("Beta", 20)]);
  assert.strictEqual(payload.target, 15);
  assert.strictEqual(payload.questions.length, 15);
  assert.deepStrictEqual(perSource(payload.questions, ["Alpha", "Beta"]), [8, 7]);
  // Round-robin order: one per topic per round.
  assert.deepStrictEqual(
    payload.questions.slice(0, 4).map((q) => q.source),
    ["Alpha", "Beta", "Alpha", "Beta"]
  );
});

check("3 topics -> 25 questions, round-robin 9 + 8 + 8", () => {
  const titles = ["Alpha", "Beta", "Gamma"];
  const payload = buildCumulativeTest(titles.map((t) => topicGuide(t, 20)));
  assert.strictEqual(payload.target, 25);
  assert.strictEqual(payload.questions.length, 25);
  assert.deepStrictEqual(perSource(payload.questions, titles), [9, 8, 8]);
});

check("7 topics -> 65 and 10 topics -> 95, every topic represented", () => {
  const seven = ["A", "B", "C", "D", "E", "F", "G"];
  const p7 = buildCumulativeTest(seven.map((t) => topicGuide(t, 20)));
  assert.strictEqual(p7.target, 65);
  assert.strictEqual(p7.questions.length, 65);
  assert.deepStrictEqual(perSource(p7.questions, seven), [10, 10, 9, 9, 9, 9, 9]);

  const ten = [...seven, "H", "I", "J"];
  const p10 = buildCumulativeTest(ten.map((t) => topicGuide(t, 20)));
  assert.strictEqual(p10.target, 95);
  assert.strictEqual(p10.questions.length, 95);
  assert.deepStrictEqual(
    perSource(p10.questions, ten),
    [10, 10, 10, 10, 10, 9, 9, 9, 9, 9]
  );
});

check(">10 guides: builders take the first 10 only, target 95", () => {
  const titles = Array.from({ length: 12 }, (_, i) => `Topic ${i + 1}`);
  const payload = buildCumulativeTest(titles.map((t) => topicGuide(t, 20)));
  assert.strictEqual(payload.topics.length, 10);
  assert.deepStrictEqual(payload.topics, titles.slice(0, 10));
  assert.strictEqual(payload.target, 95);
  assert.strictEqual(payload.questions.length, 95);
  assert.strictEqual(
    payload.questions.some((q) => q.source === "Topic 11" || q.source === "Topic 12"),
    false
  );
  const picked = pickCumulativeFinalTestQuestions(titles.map((t) => topicGuide(t, 20)));
  assert.strictEqual(picked.length, 95);
});

check("mergeGuides defaults to the formula and caps at 10 guides", () => {
  const guides = Array.from({ length: 12 }, (_, i) => ({
    title: `G${i + 1}`,
    accuracy: null,
    questions: Array.from({ length: 20 }, (_, q) => `G${i + 1} q${q + 1}`),
  }));
  const merged = mergeGuides(guides);
  assert.strictEqual(merged.length, 95);
  assert.strictEqual(merged.some((q) => q.startsWith("G11 ") || q.startsWith("G12 ")), false);
  assert.strictEqual(mergeGuides(guides.slice(0, 2)).length, 15);
  assert.strictEqual(mergeGuides(guides.slice(0, 3)).length, 25);
});

check("thin pools return fewer than target — never invented questions", () => {
  // 3 topics need 25; the guides hold 4 + 4 + 4 = 12.
  const payload = buildCumulativeTest([
    topicGuide("Alpha", 4),
    topicGuide("Beta", 4),
    topicGuide("Gamma", 4),
  ]);
  assert.strictEqual(payload.target, 25);
  assert.strictEqual(payload.questions.length, 12);
  assert.strictEqual(payload.target - payload.questions.length, 13, "exact shortfall");
});

check("stashed payload target is recomputed by the formula", () => {
  const store = new Map<string, string>();
  Object.assign(globalThis, {
    window: {
      sessionStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
      },
    },
  });
  // A payload stashed under the old rule: 7 topics, target 56.
  const seven = ["A", "B", "C", "D", "E", "F", "G"];
  const stale = buildCumulativeTest(seven.map((t) => topicGuide(t, 20)));
  const id = saveCumulativeTestForFinalTest({ ...stale, target: 56 });
  assert.ok(id);
  const read = readCumulativeTestForFinalTest(id as string);
  assert.strictEqual(read?.target, 65, "old 56 target recomputed to 65");
  // A 2-topic payload keeps its 15 — not clamped up to 20.
  const two = buildCumulativeTest([topicGuide("Alpha", 20), topicGuide("Beta", 20)]);
  const id2 = saveCumulativeTestForFinalTest(two);
  assert.ok(id2);
  assert.strictEqual(readCumulativeTestForFinalTest(id2 as string)?.target, 15);
});

// --- Wiring: UI promises and API limits match the formula -----------

const megaMergeSource = readFileSync(
  join(process.cwd(), "components", "MegaMerge.tsx"),
  "utf8"
);
const megaMergeRoute = readFileSync(
  join(process.cwd(), "app", "api", "mega-merge", "route.ts"),
  "utf8"
);
const finalTestPage = readFileSync(
  join(process.cwd(), "app", "final-test", "[id]", "page.tsx"),
  "utf8"
);
const topUpRoute = readFileSync(
  join(process.cwd(), "app", "api", "final-test-topup", "route.ts"),
  "utf8"
);
const finalTestCard = readFileSync(
  join(process.cwd(), "components", "FinalTestCard.tsx"),
  "utf8"
);

check("MegaMerge UI promises the formula count and states the 10 limit", () => {
  assert.ok(megaMergeSource.includes("cumulativeTestQuestionCount(selected.size)"));
  assert.ok(megaMergeSource.includes("2 guides"));
  assert.ok(megaMergeSource.includes("make a 15-question test, 3 make 25"));
  assert.ok(megaMergeSource.includes("disabled={atLimit}"), "11th guide cannot be picked");
  assert.ok(megaMergeSource.includes("limited to ${MAX_CUMULATIVE_TOPICS} guides"));
  assert.ok(!megaMergeSource.includes("56 questions"), "no old 56 count promised");
  assert.ok(!megaMergeSource.includes("-> 56"), "no old 56 sizing rule");
});

check("MegaMerge tops up thin guides first, then names the exact shortfall", () => {
  assert.ok(megaMergeSource.includes("/api/final-test-topup"));
  assert.ok(megaMergeSource.includes("payload.questions.length < payload.target"));
  assert.ok(megaMergeSource.includes("so it's ${shortfall} short"));
});

check("/api/mega-merge refuses >10 guides and reports target + shortfall", () => {
  assert.ok(megaMergeRoute.includes("guides.length > MAX_CUMULATIVE_TOPICS"));
  assert.ok(megaMergeRoute.includes("cumulativeTestQuestionCount(guides.length)"));
  assert.ok(megaMergeRoute.includes("shortfall: Math.max(0, target - questions.length)"));
  assert.ok(!megaMergeRoute.includes("testQuestionCountForTopics"));
});

check("/final-test page: cumulative minimum is its exact target", () => {
  assert.ok(
    finalTestPage.includes("const minimum = cumulative ? target : MIN_FINAL_TEST_QUESTIONS;")
  );
  assert.ok(finalTestPage.includes("so it&apos;s {target - questions.length} short"));
  assert.ok(!finalTestPage.includes("7 topics -> 56"));
});

check("top-up route clamp reaches the 95 cap; card promises the target", () => {
  assert.ok(topUpRoute.includes("Math.min(MAX_FINAL_TEST_QUESTIONS"));
  assert.ok(topUpRoute.includes("20–95 band"));
  assert.ok(finalTestCard.includes("finalTestTargetCount(result)"));
  assert.ok(finalTestCard.includes("{questionCount}-question final test"));
});

console.log(`\nw36-job-a: ${checks} checks passed`);
