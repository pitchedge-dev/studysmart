/**
 * Wave 41 Job A tests (Dec 12 2026) — 100+ images for ANY
 * generation surface.
 * Run: npx tsx lib/w41-job-a.test.ts
 *
 * Simulation/unit tests only (no network, no real photos): staged
 * images are synthetic data URLs of controlled length; the chunk
 * poster is injected so provider failures can be simulated.
 * Covers: chunking math, per-image budget at 10/100/200 images,
 * no-drop accounting (included + errored = picked, including
 * injected failures), payload estimate after compression, the
 * server chunk validator, and the included-count copy.
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  accountingHolds,
  compressionStepsForBatch,
  DIRECT_MAX_IMAGES,
  estimateBatchCost,
  EXTRACTION_CHUNK_CHAR_BUDGET,
  extractionPrompt,
  includedImagesCopy,
  MAX_IMAGES_PER_EXTRACTION_CHUNK,
  needsChunkedExtraction,
  perImageBudgetChars,
  planExtractionChunks,
  splitExtractedTextAttachments,
  stagedImagesSummary,
  totalImageChars,
  validateExtractionChunk,
  type StagedImage,
} from "./imageBatch100";
import { extractImagesInChunks } from "./extractImagesClient";
import { processFilesInBatch } from "./imageUploadBatch";

let passed = 0;
function check(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed++;
      console.log(`ok - ${name}`);
    })
    .catch((e) => {
      console.error(`FAIL - ${name}\n  ${(e as Error).message}`);
      process.exitCode = 1;
    });
}

/** Synthetic staged image whose data URL is exactly `chars` long. */
function fakeImage(name: string, chars: number): StagedImage {
  const prefix = "data:image/jpeg;base64,";
  return { name, dataUrl: prefix + "A".repeat(Math.max(0, chars - prefix.length)) };
}

function fakeBatch(count: number, charsEach: number): StagedImage[] {
  return Array.from({ length: count }, (_, i) =>
    fakeImage(`page-${i + 1}.jpg`, charsEach),
  );
}

async function main() {
  // --- Per-image budget scales down as the batch grows ----------
  await check("per-image budget at 1/10/100/200/500 images", () => {
    assert.strictEqual(perImageBudgetChars(1), 600_000);
    assert.strictEqual(perImageBudgetChars(8), 600_000);
    assert.strictEqual(perImageBudgetChars(10), 450_000);
    assert.strictEqual(perImageBudgetChars(20), 450_000); // Wave 43 Job R table
    assert.strictEqual(perImageBudgetChars(25), 300_000);
    assert.strictEqual(perImageBudgetChars(50), 300_000);
    assert.strictEqual(perImageBudgetChars(100), 220_000);
    assert.strictEqual(perImageBudgetChars(200), 160_000);
    assert.strictEqual(perImageBudgetChars(500), 120_000);
    // Monotonically non-increasing, never below the legibility floor.
    let prev = Number.POSITIVE_INFINITY;
    for (const n of [1, 5, 10, 30, 75, 100, 150, 200, 400, 1000]) {
      const b = perImageBudgetChars(n);
      assert.ok(b <= prev && b >= 120_000, `budget at ${n}: ${b}`);
      prev = b;
    }
  });

  await check("compression ladder starts smaller for larger batches", () => {
    // Wave 43 Job R: <=20 full 1600px/~82% spec, larger step down.
    assert.strictEqual(compressionStepsForBatch(1)[0].maxLongEdge, 1600);
    assert.strictEqual(compressionStepsForBatch(20)[0].quality, 0.82);
    assert.strictEqual(compressionStepsForBatch(50)[0].maxLongEdge, 1280);
    assert.strictEqual(compressionStepsForBatch(100)[0].maxLongEdge, 1024);
    assert.strictEqual(compressionStepsForBatch(200)[0].maxLongEdge, 896);
    assert.strictEqual(compressionStepsForBatch(500)[0].maxLongEdge, 768);
    for (const n of [1, 10, 50, 100, 200, 500]) {
      const steps = compressionStepsForBatch(n);
      for (let i = 1; i < steps.length; i++) {
        assert.ok(steps[i].maxLongEdge < steps[i - 1].maxLongEdge);
        assert.ok(steps[i].quality < steps[i - 1].quality);
      }
    }
  });

  // --- Direct vs chunked decision --------------------------------
  await check("small sets stay direct, 100+ always chunk", () => {
    assert.strictEqual(needsChunkedExtraction(fakeBatch(1, 200_000)), false);
    assert.strictEqual(
      needsChunkedExtraction(fakeBatch(DIRECT_MAX_IMAGES, 200_000)),
      false,
    );
    assert.strictEqual(
      needsChunkedExtraction(fakeBatch(DIRECT_MAX_IMAGES + 1, 50_000)),
      true,
    );
    assert.strictEqual(needsChunkedExtraction(fakeBatch(100, 100_000)), true);
    assert.strictEqual(needsChunkedExtraction(fakeBatch(200, 100_000)), true);
    // Few but huge images also chunk (body budget).
    assert.strictEqual(needsChunkedExtraction(fakeBatch(6, 600_000)), true);
  });

  // --- Chunking math ---------------------------------------------
  await check("100 images -> 13 chunks of at most 8, order preserved", () => {
    const images = fakeBatch(100, perImageBudgetChars(100));
    const chunks = planExtractionChunks(images);
    assert.strictEqual(chunks.length, 13);
    assert.strictEqual(chunks[12].length, 4);
    for (const chunk of chunks) {
      assert.ok(chunk.length <= MAX_IMAGES_PER_EXTRACTION_CHUNK);
      assert.ok(totalImageChars(chunk) <= EXTRACTION_CHUNK_CHAR_BUDGET);
    }
    assert.deepStrictEqual(
      chunks.flat().map((i) => i.name),
      images.map((i) => i.name),
    );
  });

  await check("200 images -> 25 chunks; payload estimate is bounded", () => {
    const images = fakeBatch(200, perImageBudgetChars(200));
    const chunks = planExtractionChunks(images);
    assert.strictEqual(chunks.length, 25);
    // Worst-case staged payload at budget: 200 x 160k = 32M chars,
    // but no single request ever carries more than the chunk budget.
    assert.strictEqual(totalImageChars(images), 200 * 160_000);
    for (const chunk of chunks) {
      assert.ok(totalImageChars(chunk) <= EXTRACTION_CHUNK_CHAR_BUDGET);
    }
    const cost100 = estimateBatchCost(100);
    assert.strictEqual(cost100.chunks, 13);
    assert.strictEqual(cost100.minProviderCalls, 13);
    assert.strictEqual(cost100.maxStagedChars, 100 * 220_000);
    assert.deepStrictEqual(cost100.estimatedSeconds, [25, 75]); // Wave 43: 3 chunks in parallel
    const cost200 = estimateBatchCost(200);
    assert.strictEqual(cost200.chunks, 25);
    assert.strictEqual(cost200.maxStagedChars, 200 * 160_000);
    assert.deepStrictEqual(cost200.estimatedSeconds, [45, 135]);
  });

  await check("chunk planner splits on chars too; oversized gets own chunk", () => {
    // 4 x 1M chars: three fit the 3M chunk budget exactly, then one.
    const chunks = planExtractionChunks(fakeBatch(4, 1_000_000));
    assert.deepStrictEqual(chunks.map((c) => c.length), [3, 1]);
    // One image bigger than the whole budget: own chunk, not dropped.
    const big = planExtractionChunks([
      fakeImage("a.jpg", 100_000),
      fakeImage("huge.jpg", 4_000_000),
      fakeImage("b.jpg", 100_000),
    ]);
    assert.strictEqual(big.flat().length, 3);
    assert.ok(big.some((c) => c.length === 1 && c[0].name === "huge.jpg"));
    assert.deepStrictEqual(planExtractionChunks([]), []);
  });

  // --- Full pipeline simulation: 104 images, all read ------------
  await check("104 images through the pipeline: all included, progress per chunk", async () => {
    const images = fakeBatch(104, perImageBudgetChars(104));
    const progress: number[] = [];
    let calls = 0;
    const result = await extractImagesInChunks(images, {
      purpose: "notes",
      onProgress: (p) => progress.push(p.doneChunks),
      postChunk: async ({ images: chunk, chunkIndex }) => {
        calls++;
        assert.ok(chunk.length <= MAX_IMAGES_PER_EXTRACTION_CHUNK);
        return chunk.map((i) => `## "${i.name}"\nread (chunk ${chunkIndex})`).join("\n");
      },
    });
    assert.strictEqual(calls, 13);
    assert.strictEqual(result.chunks, 13);
    assert.strictEqual(result.accounting.picked, 104);
    assert.strictEqual(result.accounting.included, 104);
    assert.strictEqual(result.accounting.errors.length, 0);
    assert.ok(accountingHolds(result.accounting));
    for (const img of images) {
      assert.ok(result.text.includes(img.name), `${img.name} in extracted text`);
    }
    assert.strictEqual(progress[0], 0);
    assert.strictEqual(progress[progress.length - 1], 13);
    assert.strictEqual(
      includedImagesCopy(result.accounting),
      "Built from your 104 photos.",
    );
  });

  // --- No-drop accounting with injected failures -----------------
  await check("injected chunk failures: included + errored = picked, errors named", async () => {
    const images = fakeBatch(100, 150_000);
    const result = await extractImagesInChunks(images, {
      purpose: "homework",
      sleep: async () => {}, // Wave 43 retries: no real backoff in tests
      postChunk: async ({ images: chunk, chunkIndex }) => {
        if (chunkIndex === 2 || chunkIndex === 7) {
          throw new Error("The helpers are busy right now (quota).");
        }
        return chunk.map((i) => `## "${i.name}"\nread`).join("\n");
      },
    });
    // 13 chunks; chunks 2 and 7 (8 images each) failed.
    assert.strictEqual(result.accounting.picked, 100);
    assert.strictEqual(result.accounting.included, 84);
    assert.strictEqual(result.accounting.errors.length, 16);
    assert.ok(accountingHolds(result.accounting));
    for (const e of result.accounting.errors) {
      assert.ok(e.error.includes(e.name), `error names ${e.name}`);
      assert.ok(e.error.includes("was not read"));
    }
    const copy = includedImagesCopy(result.accounting);
    assert.ok(copy.startsWith("Built from 84 of your 100 photos."));
    assert.ok(copy.includes("16 could not be read"));
    // Failed images' names do not appear as read content headings.
    assert.ok(!result.text.includes('## "page-17.jpg"'));
    assert.ok(result.text.includes('## "page-1.jpg"'));
  });

  await check("every chunk fails: included 0, honest copy, no fake text", async () => {
    const result = await extractImagesInChunks(fakeBatch(20, 100_000), {
      purpose: "notes",
      sleep: async () => {},
      postChunk: async () => {
        throw new Error("quota exhausted");
      },
    });
    assert.strictEqual(result.accounting.included, 0);
    assert.strictEqual(result.accounting.errors.length, 20);
    assert.ok(accountingHolds(result.accounting));
    assert.strictEqual(result.text, "");
    assert.ok(
      includedImagesCopy(result.accounting).startsWith(
        "None of your 20 photos could be read:",
      ),
    );
  });

  await check("staging batch: 120 files, injected unreadable ones named", async () => {
    const files = Array.from({ length: 120 }, (_, i) => ({
      name: `img-${i + 1}.jpg`,
    }));
    const { values, errors } = await processFilesInBatch(files, async (f) => {
      const n = Number(f.name.match(/\d+/)![0]);
      if (n % 40 === 0) return { error: `The file "${f.name}" couldn't be read — try it again.` };
      return { value: fakeImage(f.name, perImageBudgetChars(120)) };
    });
    assert.strictEqual(values.length + errors.length, 120);
    assert.strictEqual(values.length, 117);
    assert.deepStrictEqual(
      errors.map((e) => e.name),
      ["img-40.jpg", "img-80.jpg", "img-120.jpg"],
    );
  });

  // --- Server chunk validator ------------------------------------
  await check("validateExtractionChunk accepts a planned chunk, refuses over-caps plainly", () => {
    const ok = validateExtractionChunk({
      images: fakeBatch(8, 220_000),
      purpose: "music",
    });
    assert.strictEqual(ok.error, null);
    assert.strictEqual(ok.images.length, 8);
    assert.strictEqual(ok.purpose, "music");

    const tooMany = validateExtractionChunk({ images: fakeBatch(9, 100_000) });
    assert.ok(tooMany.error?.includes("at most 8"));

    const tooBig = validateExtractionChunk({
      images: [fakeImage("huge.jpg", 1_600_000)],
    });
    assert.ok(tooBig.error?.includes('"huge.jpg"'));
    assert.ok(tooBig.error?.includes("too large"));

    const notImage = validateExtractionChunk({
      images: [{ name: "x.txt", dataUrl: "hello" }],
    });
    assert.ok(notImage.error?.includes('"x.txt"'));

    const empty = validateExtractionChunk({ images: [] });
    assert.ok(empty.error);
    // Unknown purpose falls back to notes, never crashes.
    assert.strictEqual(
      validateExtractionChunk({ images: fakeBatch(1, 100_000), purpose: "bogus" })
        .purpose,
      "notes",
    );
  });

  // --- Prompt + copy ---------------------------------------------
  await check("extraction prompt names every file and forbids invention", () => {
    const prompt = extractionPrompt("snap", ["a.jpg", "b.jpg"], 1, 13);
    assert.ok(prompt.includes('"a.jpg"') && prompt.includes('"b.jpg"'));
    assert.ok(prompt.includes("part 2 of 13"));
    assert.ok(prompt.includes("never invent"));
    assert.ok(prompt.includes("teacher mark"));
    const music = extractionPrompt("music", ["score.jpg"], 0, 1);
    assert.ok(music.includes("key signature"));
  });

  await check("staged summary states count, size and chunk plan", () => {
    const summary = stagedImagesSummary(fakeBatch(104, 175_000));
    assert.ok(summary.startsWith("104 photos ready (18.2 MB after compression)"));
    assert.ok(summary.includes("read in 13 groups of up to 8"));
    assert.ok(summary.includes("every photo will be used"));
    assert.strictEqual(
      stagedImagesSummary(fakeBatch(2, 100_000)),
      "2 photos ready (0.2 MB after compression).",
    );
    assert.strictEqual(stagedImagesSummary([]), "");
  });

  await check("extracted text splits into <=19k attachments, nothing trimmed", () => {
    const text = Array.from({ length: 500 }, (_, i) => `Line ${i} ${"x".repeat(90)}`).join("\n");
    const parts = splitExtractedTextAttachments(text, "Read from your 100 photos");
    assert.ok(parts.length > 1);
    for (const part of parts) {
      assert.ok(part.text.length <= 19_000);
      assert.strictEqual(part.kind, "text");
    }
    // Rejoined content loses nothing but whitespace at the cuts.
    const rejoined = parts.map((p) => p.text).join("\n");
    assert.strictEqual(rejoined.replace(/\s+/g, " "), text.replace(/\s+/g, " "));
    assert.deepStrictEqual(splitExtractedTextAttachments("  ", "x"), []);
    assert.strictEqual(splitExtractedTextAttachments("short", "x").length, 1);
  });

  // --- Wiring: every named surface uses the pipeline -------------
  await check("all generation surfaces wire chunked extraction + accounting", () => {
    const root = join(__dirname, "..");
    const surfaces: Record<string, string> = {
      "Study Hub": "app/page.tsx",
      "Homework Help": "components/HomeworkHelp.tsx",
      "Battle Arena": "components/BattleArena.tsx",
      "Music Studio": "components/MusicStudio.tsx",
      "Video Studio": "components/VideoStudio.tsx",
      "/import": "app/import/page.tsx",
      "Snap-to-Solve": "components/SnapToSolve.tsx",
      "Syllabus Scanner": "components/SyllabusScanner.tsx",
    };
    for (const [name, path] of Object.entries(surfaces)) {
      const src = readFileSync(join(root, path), "utf8");
      assert.ok(src.includes("extractImagesInChunks"), `${name} extracts in chunks`);
      assert.ok(src.includes("includedImagesCopy"), `${name} shows accounting`);
      assert.ok(src.includes("ExtractionProgressBar"), `${name} shows chunk progress`);
      assert.ok(src.includes("multiple"), `${name} picker is multi-select`);
    }
    // The old hard rejections are gone from the client surfaces.
    const page = readFileSync(join(root, "app/page.tsx"), "utf8");
    assert.ok(!page.includes("remove a few photos and generate again"));
    const arena = readFileSync(join(root, "components/BattleArena.tsx"), "utf8");
    assert.ok(!arena.includes("up to 6 images"));
    const video = readFileSync(join(root, "components/VideoStudio.tsx"), "utf8");
    assert.ok(!video.includes("Photos can't be read into a video"));
    // Extraction route exists and goes through the service chain.
    const route = readFileSync(
      join(root, "app/api/extract-images/route.ts"),
      "utf8",
    );
    assert.ok(route.includes("serviceVisionModels"));
    assert.ok(route.includes("attemptWithService"));
    assert.ok(route.includes("validateExtractionChunk"));
  });

  console.log(`\nw41-job-a.test: ${passed} checks passed`);
  if (process.exitCode) console.error("w41-job-a.test: FAILURES above");
}

void main();
