/**
 * Unlimited-count image uploads, honestly batched
 * (Wave 38 Job C, Dec 11 2026 — critical fix 4).
 *
 * There is no file-count cap anywhere in the upload UIs any more
 * (Study Hub, Homework Help, Battle Arena, Music Studio). What
 * free tiers DO cap is one request body (~4.5 MB on the hosted
 * platform) and one vision-model payload, so:
 *  - every image is compressed in the browser (stepping down
 *    size/quality until it fits the per-image budget),
 *  - files are processed in a batch with a progress bar, and a
 *    file that cannot be read gets a plain per-file error —
 *    never a silent drop,
 *  - sends are chunked into request batches under the body
 *    budget (chunkByCharBudget), so N images travel as
 *    ceil(N / batch) requests instead of one doomed request.
 * Pure helpers only — tested in lib/w38-job-c.test.ts.
 */

/** Per-request attachment budget in characters (~3.2 MB of JSON,
 *  safely under the ~4.5 MB hosted body limit with the rest of
 *  the request around it). */
export const ATTACHMENT_BATCH_CHAR_BUDGET = 3_200_000;

/** Compression target per image (base64 chars). A 1024px JPEG at
 *  quality 0.8 is normally well under this; the step-down ladder
 *  only bites on dense photos/screenshots. */
export const IMAGE_TARGET_DATA_URL_CHARS = 600_000;

export type CompressionStep = { maxLongEdge: number; quality: number };

/** Step-down ladder: try each until the data URL fits the target. */
export const IMAGE_COMPRESSION_STEPS: CompressionStep[] = [
  { maxLongEdge: 1024, quality: 0.8 },
  { maxLongEdge: 896, quality: 0.72 },
  { maxLongEdge: 768, quality: 0.64 },
  { maxLongEdge: 640, quality: 0.55 },
  { maxLongEdge: 512, quality: 0.45 },
];

/** The step to use given the sizes tried so far: first fit wins,
 *  else the last (smallest) step — its output is still sent, and
 *  the server's per-image cap error names the file if even that
 *  is too large. Pure decision, browser does the canvas work. */
export function pickCompressionStep(
  triedDataUrlLengths: readonly number[],
  targetChars: number = IMAGE_TARGET_DATA_URL_CHARS,
): { step: CompressionStep; index: number; fits: boolean } {
  for (let i = 0; i < triedDataUrlLengths.length; i++) {
    if (triedDataUrlLengths[i] <= targetChars) {
      return { step: IMAGE_COMPRESSION_STEPS[i], index: i, fits: true };
    }
  }
  const next = Math.min(
    triedDataUrlLengths.length,
    IMAGE_COMPRESSION_STEPS.length - 1,
  );
  return {
    step: IMAGE_COMPRESSION_STEPS[next],
    index: next,
    fits: false,
  };
}

/**
 * Chunk items into batches whose total size stays within budget.
 * Order is preserved; a single item larger than the whole budget
 * gets its own batch (the server then answers with its plain
 * per-image error — the item is never silently dropped here).
 */
export function chunkByCharBudget<T>(
  items: readonly T[],
  sizeOf: (item: T) => number,
  budget: number = ATTACHMENT_BATCH_CHAR_BUDGET,
): T[][] {
  const batches: T[][] = [];
  let current: T[] = [];
  let currentSize = 0;
  for (const item of items) {
    const size = Math.max(0, sizeOf(item) || 0);
    if (current.length > 0 && currentSize + size > budget) {
      batches.push(current);
      current = [];
      currentSize = 0;
    }
    current.push(item);
    currentSize += size;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

export type BatchProgress = {
  done: number;
  total: number;
  percent: number;
  currentName: string | null;
};

export function batchProgressPercent(done: number, total: number): number {
  if (total <= 0) return 100;
  return Math.min(100, Math.round((done / total) * 100));
}

/**
 * Process every file, in order, reporting progress after each.
 * Every file ends as exactly one success or one plain per-file
 * error — the caller shows all errors, nothing is dropped.
 */
export async function processFilesInBatch<F extends { name: string }, R>(
  files: readonly F[],
  processOne: (file: F) => Promise<{ value: R } | { error: string }>,
  onProgress?: (progress: BatchProgress) => void,
): Promise<{ values: R[]; errors: { name: string; error: string }[] }> {
  const values: R[] = [];
  const errors: { name: string; error: string }[] = [];
  const total = files.length;
  onProgress?.({
    done: 0,
    total,
    percent: batchProgressPercent(0, total),
    currentName: files[0]?.name ?? null,
  });
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    try {
      const result = await processOne(file);
      if ("error" in result) {
        errors.push({ name: file.name, error: result.error });
      } else {
        values.push(result.value);
      }
    } catch {
      errors.push({
        name: file.name,
        error: `The file "${file.name}" couldn't be read — try it again.`,
      });
    }
    onProgress?.({
      done: i + 1,
      total,
      percent: batchProgressPercent(i + 1, total),
      currentName: files[i + 1]?.name ?? null,
    });
    // Yield a frame so the progress bar actually paints between
    // files — without this, fast batches finish before React
    // renders any intermediate progress (Wave 39 check: bar
    // never observed even with 12 large photos).
    if (i + 1 < files.length && typeof requestAnimationFrame === "function") {
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve()),
      );
    }
  }
  return { values, errors };
}

/** One plain line naming every file that failed, or null. */
export function batchErrorMessage(
  errors: readonly { name: string; error: string }[],
): string | null {
  if (errors.length === 0) return null;
  return errors.map((e) => e.error).join(" ");
}
