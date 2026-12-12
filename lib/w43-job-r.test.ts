/**
 * Wave 43 Job R tests — guide generation speed.
 * Run: npx tsx lib/w43-job-r.test.ts
 * Mocked providers only (injected chunk poster / sleep / random):
 * no network, no live DB. Covers compression table + payload bound,
 * parallel pool cap/backoff/partial failure + order preservation,
 * semantic dedupe, [Page N] citation mapping, 20-question floor +
 * 2 multi-step Application + key verification, streaming stage
 * order, and real-count progress copy.
 */
import assert from "node:assert";
import {
  COMPRESSION_TABLE,
  compressionStepsForBatch,
  dedupeExtractedText,
  EXTRACTION_PARALLELISM,
  nextCompressionStepIndex,
  pageCitationLabel,
  perImageBudgetChars,
} from "./imageBatch100";
import {
  chunkBackoffMs,
  extractImagesInChunks,
  isRetryableChunkError,
  MAX_CHUNK_RETRIES,
} from "./extractImagesClient";
import { preferredImageFormat } from "./homeworkUploads";
import { normalizeConceptSourceRefs } from "./sourceGrounding";
import {
  labelCurveballs,
  multiStepApplicationCount,
  MULTI_STEP_APPLICATION_LABEL,
} from "./curveball";
import { arithmeticClaimsHold, questionKeyVerifies, sanitizeGuide } from "./guideQuality";
import { applyProgressEvent, initialProgressState } from "./generationProgress";
import { parseProgressChunk } from "./generationStream";
import { depthFloor } from "./studyTime";
import { countGuideQuestions, missingQuestionCount } from "./questionCount";

let passed = 0;
async function check(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed++;
  console.log(`  ok ${name}`);
}

const img = (name: string, chars = 1000) => ({
  name,
  dataUrl: "data:image/jpeg;base64," + "a".repeat(chars),
});
const noSleep = async () => {};

async function main() {
  await check("compression table: <=20 full spec, step-down, legibility floor", () => {
    for (const n of [1, 8, 12, 20]) {
      const first = compressionStepsForBatch(n)[0];
      assert.strictEqual(first.maxLongEdge, 1600);
      assert.strictEqual(first.quality, 0.82);
      const steps = compressionStepsForBatch(n);
      assert.ok(steps[steps.length - 1].maxLongEdge >= 768, "legibility guard");
    }
    assert.strictEqual(compressionStepsForBatch(21)[0].maxLongEdge, 1280);
    assert.strictEqual(compressionStepsForBatch(100)[0].maxLongEdge, 1024);
    assert.strictEqual(compressionStepsForBatch(101)[0].maxLongEdge, 896);
    // Table and functions agree; payload bounded by batch x budget.
    for (const row of COMPRESSION_TABLE) {
      const n = Math.min(row.maxBatch, 500);
      assert.strictEqual(perImageBudgetChars(n), row.budgetChars);
      assert.strictEqual(compressionStepsForBatch(n)[0].maxLongEdge, row.maxLongEdge);
    }
    assert.ok(20 * perImageBudgetChars(20) <= 9_000_000);
    assert.strictEqual(preferredImageFormat(true), "image/webp");
    assert.strictEqual(preferredImageFormat(false), "image/jpeg");
    // Ladder jump: a 1600px encode 4x over budget jumps near 800px,
    // not one rung at a time; never past the floor, always forward.
    const steps = compressionStepsForBatch(12);
    const jumped = nextCompressionStepIndex(steps, 0, 1_800_000, 450_000);
    assert.ok(steps[jumped].maxLongEdge <= 896 && jumped > 1);
    assert.strictEqual(nextCompressionStepIndex(steps, steps.length - 1, 9e9, 1), steps.length - 1);
  });

  await check("pool cap: never more than EXTRACTION_PARALLELISM in flight", async () => {
    let inFlight = 0;
    let peak = 0;
    const images = Array.from({ length: 40 }, (_, i) => img(`p${i + 1}.jpg`));
    const result = await extractImagesInChunks(images, {
      purpose: "notes",
      sleep: noSleep,
      postChunk: async (chunk) => {
        inFlight++;
        peak = Math.max(peak, inFlight);
        await new Promise((r) => setTimeout(r, 5));
        inFlight--;
        return chunk.images.map((i) => `text of ${i.name}`).join("\n");
      },
    });
    assert.strictEqual(peak, EXTRACTION_PARALLELISM);
    assert.strictEqual(result.accounting.included, 40);
    assert.strictEqual(result.accounting.errors.length, 0);
  });

  await check("order preserved + [Page N] mapping under out-of-order completion", async () => {
    const images = Array.from({ length: 20 }, (_, i) => img(`notes-${i + 1}.jpg`));
    const result = await extractImagesInChunks(images, {
      purpose: "notes",
      sleep: noSleep,
      postChunk: async (chunk) => {
        // Later chunks finish first.
        await new Promise((r) => setTimeout(r, (3 - chunk.chunkIndex) * 5));
        return `body ${chunk.chunkIndex}`;
      },
    });
    assert.ok(result.text.indexOf("[Page 1]") < result.text.indexOf("[Page 9]"));
    assert.ok(result.text.indexOf("[Page 9]") < result.text.indexOf("[Page 17]"));
    assert.ok(result.text.includes('[Page 20] "notes-20.jpg"'));
    assert.strictEqual(pageCitationLabel(2), "[Page 3]");
  });

  await check("backoff: retryable 503 retries with growing delay, then succeeds", async () => {
    const delays: number[] = [];
    let attempts = 0;
    const result = await extractImagesInChunks([img("a.jpg")], {
      purpose: "notes",
      random: () => 0,
      sleep: async (ms) => { delays.push(ms); },
      postChunk: async () => {
        attempts++;
        if (attempts <= MAX_CHUNK_RETRIES) {
          const e = new Error("busy") as Error & { status: number };
          e.status = 503;
          throw e;
        }
        return "read ok";
      },
    });
    assert.strictEqual(result.accounting.included, 1);
    assert.deepStrictEqual(delays, [800, 1600]);
    assert.strictEqual(chunkBackoffMs(2, () => 0), 3200);
    assert.ok(isRetryableChunkError(Object.assign(new Error(), { status: 429 })));
    assert.ok(!isRetryableChunkError(Object.assign(new Error(), { status: 422 })));
  });

  await check("partial failure: named errors, included+errored=picked, rest proceeds", async () => {
    const images = Array.from({ length: 16 }, (_, i) => img(`p${i + 1}.jpg`));
    const progress: number[] = [];
    const result = await extractImagesInChunks(images, {
      purpose: "notes",
      sleep: noSleep,
      onProgress: (p) => progress.push(p.includedSoFar),
      postChunk: async (chunk) => {
        if (chunk.chunkIndex === 0) {
          const e = new Error("too large") as Error & { status: number };
          e.status = 400; // non-retryable: no retry storm
          throw e;
        }
        return "second chunk text";
      },
    });
    assert.strictEqual(result.accounting.included, 8);
    assert.strictEqual(result.accounting.errors.length, 8);
    assert.strictEqual(
      result.accounting.included + result.accounting.errors.length,
      result.accounting.picked,
    );
    assert.ok(result.accounting.errors[0].error.includes('"p1.jpg" was not read'));
    assert.ok(result.text.includes("second chunk text"));
    assert.strictEqual(progress[progress.length - 1], 8);
  });

  await check("semantic dedupe: overlapping paragraph dropped once, short lines kept", () => {
    const para =
      "Photosynthesis converts light energy into chemical energy stored in glucose, " +
      "using carbon dioxide and water while releasing oxygen as a byproduct in chloroplasts.";
    const nearDup = para.replace("stored in glucose", "stored as glucose");
    const { text, droppedBlocks } = dedupeExtractedText(
      [para, "Step 1", nearDup, "Step 1", "A different paragraph about respiration and mitochondria releasing energy from glucose molecules in cells during aerobic conditions."].join("\n\n"),
    );
    assert.strictEqual(droppedBlocks, 1);
    assert.strictEqual(text.split("Step 1").length - 1, 2);
    assert.ok(text.includes("respiration"));
  });

  await check("citation mapping: valid [Page N] kept, invented page -> collective", () => {
    const resources = Array.from({ length: 20 }, (_, i) => ({
      name: `notes-${i + 1}.jpg`,
      kind: "image",
    }));
    const modules = [{
      concepts: [
        { title: "A", sourceRef: "[Page 3]" },
        { title: "B", sourceRef: "[Page 99]" },
        { title: "C", sourceRef: "[Uploaded Note #7]" },
        { title: "D", sourceRef: "invented.jpg" },
      ],
    }];
    const out = normalizeConceptSourceRefs(modules, resources);
    assert.strictEqual(out[0].concepts[0].sourceRef, "[Page 3]");
    assert.strictEqual(out[0].concepts[1].sourceRef, "your 20 uploaded photos");
    assert.strictEqual(out[0].concepts[2].sourceRef, "[Uploaded Note #7]");
    assert.strictEqual(out[0].concepts[3].sourceRef, "your 20 uploaded photos");
    // Single-page grab on every concept -> collective (Wave 42 rule).
    const grab = normalizeConceptSourceRefs(
      [{ concepts: [{ sourceRef: "[Page 1]" }, { sourceRef: "[Page 1]" }] }],
      resources,
    );
    assert.strictEqual(grab[0].concepts[0].sourceRef, "your 20 uploaded photos");
  });

  await check("floor + 2 multi-step Application + depth floors", () => {
    const curveballs = labelCurveballs([
      { question: "Q1", skill: "s", answer: "a", explanation: "First find the rate. Then multiply by the time to get the total." },
      { question: "Q2", skill: "s", answer: "a", explanation: "Step 1: convert units. Step 2: apply the formula." },
      { question: "Q3", skill: "s", answer: "a", explanation: "It just is." },
    ]);
    assert.strictEqual(multiStepApplicationCount(curveballs), 2);
    assert.strictEqual(curveballs[0].label, MULTI_STEP_APPLICATION_LABEL);
    assert.strictEqual(curveballs[2].label, undefined);
    // Study-duration depth floors still hold (floors win).
    assert.ok(depthFloor("2").minModules >= depthFloor("0.5").minModules);
    const thin = { modules: [], quiz: [], curveballQuestions: curveballs.slice(0, 2) };
    assert.ok(missingQuestionCount(thin as never) > 0);
    assert.strictEqual(countGuideQuestions(thin as never).total, 2);
  });

  await check("key verification: wrong arithmetic / ambiguous key dropped", () => {
    assert.ok(arithmeticClaimsHold("6 × 7 = 42 and 10% of 500 = 50"));
    assert.ok(!arithmeticClaimsHold("6 × 7 = 41"));
    assert.ok(!arithmeticClaimsHold("10% of 500 = 60"));
    assert.ok(arithmeticClaimsHold("1799 − 1789 = 10 years"));
    const good = {
      question: "What is 6 × 7?",
      options: ["42", "41", "36"],
      correctAnswer: "42",
      explanation: "6 × 7 = 42.",
    };
    assert.ok(questionKeyVerifies(good));
    assert.ok(!questionKeyVerifies({ ...good, explanation: "6 × 7 = 41, so 42." }));
    assert.ok(!questionKeyVerifies({ ...good, options: ["42", "42", "36"] }));
    // sanitizeGuide drops the wrong-key question (top-up replaces it).
    const guide = sanitizeGuide({
      guideTitle: "Multiplication Study Guide",
      studyGuide: "x",
      summary: "y",
      keyConcepts: [],
      modules: [],
      quiz: [good, { ...good, question: "What is 8 × 8?", options: ["64", "56", "72"], correctAnswer: "64", explanation: "8 × 8 = 63." }],
      curveballQuestions: [],
    } as never) as { quiz: unknown[] };
    assert.strictEqual(guide.quiz.length, 1);
  });

  await check("streaming stage order + real-count progress copy", () => {
    const frames = [
      { type: "attempt-start", attempt: 1, totalAttempts: 3, model: "x/y", shape: "full" },
      { type: "partial-guide", guide: { modules: [{}] }, modules: 3, questions: 14 },
      { type: "topup-start", model: "x/y", questionsSoFar: 14 },
      { type: "topup-done", added: 6, questionsSoFar: 20 },
      { type: "done", guide: {}, cache: { hit: null, sharedTier: "stored" } },
    ];
    const wire = frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join("");
    const { events, rest } = parseProgressChunk(wire);
    assert.strictEqual(rest, "");
    assert.deepStrictEqual(events.map((e) => e.type), [
      "attempt-start", "partial-guide", "topup-start", "topup-done", "done",
    ]);
    let state = initialProgressState();
    const labels: string[] = [];
    for (const e of events) {
      state = applyProgressEvent(state, e);
      labels.push(state.label);
    }
    assert.ok(labels[0].includes("building modules"));
    assert.ok(labels[1].includes("Module 1 is ready"));
    assert.ok(labels[2].includes("generating 20+ questions"));
    assert.strictEqual(state.percent, 100);
    // Percent monotonic through the staged sequence.
    let prev = 0;
    state = initialProgressState();
    for (const e of events) {
      state = applyProgressEvent(state, e);
      assert.ok(state.percent >= prev);
      prev = state.percent;
    }
  });

  console.log(`\nw43-job-r: ${passed} checks passed`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
