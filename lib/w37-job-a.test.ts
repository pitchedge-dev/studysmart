/**
 * Tests for Wave 37 Job A (Dec 11 2026) — cumulative test
 * exactness, after the Wave 36 re-test failed four ways:
 *
 *  1. A first 2-guide cumulative test served 20, not 15. Root
 *     cause: a payload stashed under the old sizing kept its
 *     20 questions while its target was recomputed to 15 —
 *     nothing cut the questions to the target. Save/read/serve
 *     now de-duplicate and slice to the exact formula count.
 *  2. A 7-guide combo refused at 56 of 65. Root cause:
 *     Mega-Merge topped up only guides below the 20 floor, once
 *     each, to 20 — overlapping pools already >= 20 generated
 *     nothing, partial adds were never retried, and the top-up
 *     route clamped every per-guide target up to 20 and gave
 *     up after one zero batch. Now planCumulativeTopUp sizes
 *     bounded, re-planned passes from the real unique
 *     shortfall, the route honours explicit sub-20 shares and
 *     retries across models.
 *  3. An 11th guide was blocked silently: its checkbox was
 *     disabled, so the click never reached the limit message.
 *     The box stays clickable and the attempt shows the
 *     10-guide limit plainly.
 *  4. A 3-module Volcanoes guide promised a "25-question"
 *     final while 20 were served: module count was mistaken
 *     for topic count. One guide is one topic — exactly 20 on
 *     every surface, however many modules it has.
 *
 * Run: npx tsx lib/w37-job-a.test.ts
 * (Plain node:assert, no network, no live database.)
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CUMULATIVE_TOPUP_MAX_PASSES,
  buildCumulativeTest,
  countAutoGradeableQuestions,
  cumulativeTestQuestionCount,
  exactCumulativeQuestions,
  finalTestTargetCount,
  pickCumulativeFinalTestQuestions,
  pickFinalTestQuestions,
  planCumulativeTopUp,
  readCumulativeTestForFinalTest,
  saveCumulativeTestForFinalTest,
  type CumulativeGuideInput,
} from "./finalTest";

let checks = 0;
function check(name: string, fn: () => void) {
  fn();
  checks += 1;
  console.log(`ok - ${name}`);
}

function mcq(question: string) {
  return { question, options: ["a", "b", "c", "d"], correctAnswer: "a", explanation: "why" };
}

/** A guide with many modules and many questions — the shape
 *  that used to inflate counts. */
function bigGuide(title: string, modules = 6, perModule = 10): CumulativeGuideInput {
  return {
    title,
    guide: {
      modules: Array.from({ length: modules }, (_, m) => ({
        title: `${title} module ${m + 1}`,
        practice: [
          {
            problems: Array.from({ length: perModule }, (_, i) =>
              mcq(`${title} module ${m + 1} question ${i + 1}`)
            ),
          },
        ],
        checkpoint: {
          questions: Array.from({ length: 5 }, (_, i) =>
            mcq(`${title} module ${m + 1} checkpoint ${i + 1}`)
          ),
        },
      })),
    },
  };
}

check("exact counts 2..10 with many-module, many-question guides", () => {
  const expected: Record<number, number> = {
    2: 15, 3: 25, 4: 35, 5: 45, 6: 55, 7: 65, 8: 75, 9: 85, 10: 95,
  };
  for (let n = 2; n <= 10; n++) {
    const guides = Array.from({ length: n }, (_, i) => bigGuide(`Guide${i + 1}`));
    const payload = buildCumulativeTest(guides);
    assert.strictEqual(payload.target, expected[n], `${n} guides target`);
    assert.strictEqual(payload.questions.length, expected[n], `${n} guides served`);
    assert.strictEqual(
      pickCumulativeFinalTestQuestions(guides).length,
      expected[n],
      `${n} guides picked`
    );
    // Every guide represented, counts differ by at most one.
    const perGuide = guides.map(
      (g) => payload.questions.filter((q) => q.source === g.title).length
    );
    assert.ok(Math.min(...perGuide) > 0, `${n} guides all represented`);
    assert.ok(
      Math.max(...perGuide) - Math.min(...perGuide) <= 1,
      `${n} guides even: ${perGuide}`
    );
  }
});

check("2 guides serve exactly 15, never the 20 floor", () => {
  const payload = buildCumulativeTest([bigGuide("Cellular"), bigGuide("Volcanoes")]);
  assert.strictEqual(payload.questions.length, 15);
  assert.strictEqual(cumulativeTestQuestionCount(2), 15);
});

check("stale stash: 20 stored questions serve exactly 15", () => {
  const store = new Map<string, string>();
  Object.assign(globalThis, {
    window: {
      sessionStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
      },
    },
  });
  // A payload as stashed under the old sizing: 2 topics,
  // target 20, 20 questions (with a duplicate for good measure).
  const questions = Array.from({ length: 20 }, (_, i) => ({
    ...mcq(`Stale question ${i + 1}`),
    source: i % 2 ? "Beta" : "Alpha",
  }));
  questions[19] = { ...questions[0] };
  store.set(
    "studysmart-final-test:cumulative-stale",
    JSON.stringify({
      title: "Cumulative final — Alpha · Beta",
      topics: ["Alpha", "Beta"],
      target: 20,
      questions,
    })
  );
  const read = readCumulativeTestForFinalTest("cumulative-stale");
  assert.strictEqual(read?.target, 15);
  assert.strictEqual(read?.questions.length, 15, "cut to target, de-duplicated");
  assert.strictEqual(
    new Set(read?.questions.map((q) => q.question.toLowerCase())).size,
    15
  );
});

check("save normalises an oversized payload before stashing", () => {
  const payload = buildCumulativeTest([bigGuide("Alpha"), bigGuide("Beta")]);
  const oversized = {
    ...payload,
    target: 20,
    questions: [
      ...payload.questions,
      ...Array.from({ length: 5 }, (_, i) => ({ ...mcq(`Extra ${i}`), source: "Alpha" })),
    ],
  };
  const id = saveCumulativeTestForFinalTest(oversized);
  assert.ok(id);
  const read = readCumulativeTestForFinalTest(id as string);
  assert.strictEqual(read?.target, 15);
  assert.strictEqual(read?.questions.length, 15);
});

check("exactCumulativeQuestions dedupes and slices, never pads", () => {
  const qs = ["One", "one", "Two", "Three"].map((q) => ({ ...mcq(q), source: "S" }));
  assert.strictEqual(exactCumulativeQuestions(qs, 15).length, 3);
  assert.strictEqual(exactCumulativeQuestions(qs, 2).length, 2);
});

check("planner: overlapping pools >= 20 still generate the shortfall", () => {
  // The 7-guide refusal: each pool 20, only 56 unique of 65.
  // Wave 38 Job A: the plan over-asks (9 missing -> ask 12) so
  // duplicate/filter loss still lands the shortfall in one
  // pass; the pool may overshoot, the served test never does.
  const plan = planCumulativeTopUp([20, 20, 20, 20, 20, 20, 20], 56, 65);
  assert.ok(plan.reduce((a, b) => a + b, 0) > 9, "over-asks the 9 missing");
  assert.ok(plan.every((n) => n >= 0 && n <= 6), "bounded per guide");
  assert.ok(plan.filter((n) => n > 0).length >= 3, "spread across guides");
});

check("planner: thin guides first, over-asks the shortfall (Wave 38)", () => {
  const plan = planCumulativeTopUp([2, 18, 9], 20, 25);
  assert.ok(plan.reduce((a, b) => a + b, 0) > 5, "over-asks so filtering loss lands");
  assert.ok(plan[0] >= 3, "thinnest guide asked first");
  assert.ok(plan[1] < plan[0], "richest guide asked last and least");
  // Already exact and represented: no generation at all.
  assert.deepStrictEqual(planCumulativeTopUp([20, 20], 15, 15, new Set(), [8, 7]), [0, 0]);
  // Huge shortfall: one pass is capped per guide, caller re-plans.
  const capped = planCumulativeTopUp([0, 0], 0, 15);
  assert.ok(capped.every((n) => n <= 6), "per-guide batch cap");
  assert.ok(capped.reduce((a, b) => a + b, 0) >= 10, "large shortfall asks at scale");
});

check("planner: failed guides are excluded so others can fill", () => {
  const plan = planCumulativeTopUp([8, 8, 8, 8, 8, 8, 8], 56, 65, new Set([0, 1, 2]));
  assert.deepStrictEqual(plan.slice(0, 3), [0, 0, 0]);
  assert.ok(plan.reduce((a, b) => a + b, 0) > 9, "remaining guides over-asked (Wave 38)");
});

check("bounded passes of planned generation reach exactly 65", () => {
  // Simulate the MegaMerge loop with a generator that adds
  // exactly what was asked (fresh unique questions appended to
  // the guide): 7 guides x 8 unique = 56, target 65.
  const inputs: CumulativeGuideInput[] = Array.from({ length: 7 }, (_, g) => ({
    title: `G${g + 1}`,
    guide: {
      modules: [
        {
          title: `G${g + 1}`,
          practice: [
            { problems: Array.from({ length: 8 }, (_, i) => mcq(`G${g + 1} q${i + 1}`)) },
          ],
        },
      ],
    },
  }));
  let payload = buildCumulativeTest(inputs);
  assert.strictEqual(payload.questions.length, 56);
  let fresh = 0;
  for (let pass = 0; pass < CUMULATIVE_TOPUP_MAX_PASSES; pass++) {
    if (payload.questions.length >= payload.target) break;
    const pools = inputs.map((i) => countAutoGradeableQuestions(i.guide));
    const plan = planCumulativeTopUp(pools, payload.questions.length, payload.target);
    plan.forEach((ask, i) => {
      const guide = inputs[i].guide as { modules: { practice: { problems: unknown[] }[] }[] };
      for (let k = 0; k < ask; k++) {
        fresh += 1;
        guide.modules[0].practice[0].problems.push(mcq(`Fresh ${fresh} for G${i + 1}`));
      }
    });
    payload = buildCumulativeTest(inputs);
  }
  assert.strictEqual(payload.questions.length, 65, "exact after top-up passes");
  assert.ok(fresh >= 9, "generated at least the shortfall (Wave 38 over-ask)");
});

check("single guide is exactly 20 however many modules/questions", () => {
  for (const modules of [1, 3, 6, 10]) {
    const { guide } = bigGuide("Volcanoes", modules, 20);
    assert.strictEqual(finalTestTargetCount(guide), 20, `${modules} modules target`);
    assert.strictEqual(pickFinalTestQuestions(guide).length, 20, `${modules} modules served`);
  }
});

// --- Wiring: copy and UI state ---------------------------------------------

const megaMerge = readFileSync(join(process.cwd(), "components", "MegaMerge.tsx"), "utf8");
const finalTestPage = readFileSync(
  join(process.cwd(), "app", "final-test", "[id]", "page.tsx"),
  "utf8"
);
const finalTestCard = readFileSync(join(process.cwd(), "components", "FinalTestCard.tsx"), "utf8");
const topUpRoute = readFileSync(
  join(process.cwd(), "app", "api", "final-test-topup", "route.ts"),
  "utf8"
);

check("11th guide: clickable, limit message on attempt", () => {
  assert.ok(!megaMerge.includes("disabled={atLimit}"), "checkbox not disabled at limit");
  assert.ok(megaMerge.includes("setLimitNotice("), "attempt sets the notice");
  assert.ok(megaMerge.includes("-guide limit:"), "plain 10-guide limit wording");
  assert.ok(megaMerge.includes('role="alert"'), "notice is announced");
  assert.ok(megaMerge.includes("aria-disabled={atLimit"), "state still conveyed");
});

check("MegaMerge top-up loop is planned, bounded, exact-target", () => {
  // Wave 38 Job A: the loop lives in runCumulativeTopUp
  // (lib/finalTest.ts, planned by planCumulativeTopUp there);
  // Mega-Merge wires it to the route with topic + avoid stems.
  assert.ok(megaMerge.includes("runCumulativeTopUp("));
  assert.ok(megaMerge.includes("cumulativeInputFromSavedGuide(g)"));
  assert.ok(megaMerge.includes("target: targetPool"));
  assert.ok(!megaMerge.includes("MIN_FINAL_TEST_QUESTIONS"), "no 20-floor gate left");
  assert.ok(megaMerge.includes("so it's ${shortfall} short"), "honest shortfall kept");
});

check("top-up route honours sub-20 shares and retries", () => {
  assert.ok(topUpRoute.includes("Math.max(1, Math.floor(target))"));
  assert.ok(!topUpRoute.includes("Math.max(MIN_FINAL_TEST_QUESTIONS"));
  assert.ok(topUpRoute.includes("zeroBatchStreak"), "zero batch does not end the pass");
  assert.ok(topUpRoute.includes("rotated.slice(0, 4)"), "more models tried per batch");
});

check("every single-topic surface promises exactly 20", () => {
  assert.ok(finalTestCard.includes("finalTestTargetCount(result)"));
  assert.ok(finalTestCard.includes("exactly 20"));
  assert.ok(finalTestPage.includes("const topicCount = cumulative ? cumulative.topics.length : 1;"));
  assert.ok(!finalTestPage.includes("countGuideTopics"), "modules never counted as topics");
  assert.ok(
    finalTestPage.includes("exactCumulativeQuestions(cumulative.questions, target)"),
    "served cumulative count cut to target"
  );
  for (const source of [finalTestCard, finalTestPage, topUpRoute]) {
    assert.ok(!source.includes("3 topics -> 25"), "no module-scaled single-guide promise");
    assert.ok(!source.includes("3 topics 25"), "no module-scaled single-guide promise");
  }
});

console.log(`\nw37-job-a: ${checks} checks passed`);
