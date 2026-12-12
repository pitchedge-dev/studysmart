/**
 * Client side of chunked image extraction (Wave 41 Job A; parallel
 * pool Wave 43 Job R).
 *
 * Sends staged images to /api/extract-images in planned chunks
 * (lib/imageBatch100.ts planExtractionChunks) through a bounded
 * concurrency pool — EXTRACTION_PARALLELISM (3) chunks at once,
 * matching the image-extraction service queue cap server-side, so
 * reads fill the quota-safe limit without 429 storms. A chunk that
 * fails retryably (429/502/503/network) backs off exponentially
 * with jitter and retries up to MAX_CHUNK_RETRIES times; provider
 * rotation itself stays in the existing AI layer server-side.
 *
 * Order + honesty invariants (unchanged, now under parallelism):
 *  - Combined text is assembled in PICKED order, not completion
 *    order, and each chunk header maps its photos to real
 *    [Page N] labels by upload position.
 *  - No silent drops: a chunk that still fails after retries
 *    records a named error for EVERY image in it; other chunks
 *    still run. included + errored = picked, always.
 *  - Progress reports real counts only (chunks done, photos read,
 *    chunks in flight) — never elapsed-time estimates.
 *  - Overlapping-photo duplicates are deduped semantically
 *    (dedupeExtractedText); the dropped-block count is reported.
 */

import { authedFetch } from "./authedFetch";
import { dedupeDuplicateParagraphs } from "./imageHardening";
import {
  chunkPhotoHeader,
  dedupeExtractedText,
  EXTRACTION_PARALLELISM,
  planExtractionChunks,
  type ExtractionPurpose,
  type ImageAccounting,
  type StagedImage,
} from "./imageBatch100";

export type ExtractionProgress = {
  /** Chunks finished so far (succeeded or finally failed). */
  doneChunks: number;
  totalChunks: number;
  /** Images read successfully so far. */
  includedSoFar: number;
  totalImages: number;
  /** Chunks being read right now (real pool occupancy). */
  inFlight: number;
  percent: number;
};

export type ExtractionResult = {
  /** Combined extracted text, in upload order, deduped. */
  text: string;
  accounting: ImageAccounting;
  chunks: number;
  /** Near-duplicate blocks dropped from overlapping photos (Job R). */
  dedupedBlocks: number;
  /** Exact duplicate paragraphs stripped (Job T), first + citation kept. */
  duplicateParagraphsRemoved: number;
};

/** One chunk POST. Injectable so tests can simulate provider
 *  failures without a network. Resolves with the chunk's extracted
 *  text; throws (optionally with a numeric `status`) when the chunk
 *  could not be read. */
export type ChunkPoster = (chunk: {
  images: StagedImage[];
  purpose: ExtractionPurpose;
  chunkIndex: number;
  chunkCount: number;
}) => Promise<string>;

/** Retries per chunk after the first attempt (retryable failures). */
export const MAX_CHUNK_RETRIES = 2;
/** First backoff delay; doubles each retry, plus jitter. */
export const CHUNK_BACKOFF_BASE_MS = 800;

/** True when a chunk failure is worth a backed-off retry: rate
 *  limit / busy / bad gateway / network (no status). A 4xx refusal
 *  (oversized, moderated) would fail identically — never retried. */
export function isRetryableChunkError(err: unknown): boolean {
  const status = (err as { status?: unknown } | null)?.status;
  if (typeof status !== "number") return true;
  return status === 429 || status === 502 || status === 503;
}

/** Backoff before retry `attempt` (0-based): base * 2^attempt +
 *  jitter in [0, base). Pure given the random source. */
export function chunkBackoffMs(attempt: number, random: () => number): number {
  return CHUNK_BACKOFF_BASE_MS * 2 ** attempt + Math.floor(random() * CHUNK_BACKOFF_BASE_MS);
}

async function postChunkToRoute(chunk: {
  images: StagedImage[];
  purpose: ExtractionPurpose;
  chunkIndex: number;
  chunkCount: number;
}): Promise<string> {
  const res = await authedFetch("/api/extract-images", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(chunk),
  });
  const data = (await res.json().catch(() => null)) as {
    text?: unknown;
    error?: unknown;
  } | null;
  if (!res.ok || typeof data?.text !== "string" || !data.text.trim()) {
    const err = new Error(
      typeof data?.error === "string" && data.error
        ? data.error
        : "Those photos couldn't be read right now — the helpers may be busy. Try again in a moment.",
    ) as Error & { status: number };
    err.status = res.status;
    throw err;
  }
  return data.text;
}

/**
 * Read every staged image in chunks, EXTRACTION_PARALLELISM at a
 * time. Always resolves (never throws for a chunk failure):
 * failures land in accounting.errors, named per file, and the text
 * carries only what was actually read, in upload order.
 */
export async function extractImagesInChunks(
  images: readonly StagedImage[],
  opts: {
    purpose: ExtractionPurpose;
    onProgress?: (progress: ExtractionProgress) => void;
    postChunk?: ChunkPoster;
    /** Pool size override (tests); defaults to EXTRACTION_PARALLELISM. */
    concurrency?: number;
    /** Injectable sleep/random so backoff is testable without waiting. */
    sleep?: (ms: number) => Promise<void>;
    random?: () => number;
  },
): Promise<ExtractionResult> {
  const postChunk = opts.postChunk ?? postChunkToRoute;
  const sleep =
    opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const random = opts.random ?? Math.random;
  const chunks = planExtractionChunks(images);
  // Start index of each chunk in the picked set (for [Page N]).
  const chunkStarts: number[] = [];
  {
    let at = 0;
    for (const chunk of chunks) {
      chunkStarts.push(at);
      at += chunk.length;
    }
  }
  const texts: (string | null)[] = chunks.map(() => null);
  const errors: { name: string; error: string }[] = [];
  let included = 0;
  let doneChunks = 0;
  let inFlight = 0;

  const report = () =>
    opts.onProgress?.({
      doneChunks,
      totalChunks: chunks.length,
      includedSoFar: included,
      totalImages: images.length,
      inFlight,
      percent:
        chunks.length === 0
          ? 100
          : Math.round((doneChunks / chunks.length) * 100),
    });
  report();

  async function runChunk(i: number): Promise<void> {
    const chunk = chunks[i];
    inFlight++;
    report();
    try {
      let lastErr: unknown = null;
      for (let attempt = 0; attempt <= MAX_CHUNK_RETRIES; attempt++) {
        try {
          const text = await postChunk({
            images: chunk,
            purpose: opts.purpose,
            chunkIndex: i,
            chunkCount: chunks.length,
          });
          texts[i] =
            `${chunkPhotoHeader(chunk.map((image) => image.name), chunkStarts[i])}\n${text.trim()}`;
          included += chunk.length;
          return;
        } catch (err) {
          lastErr = err;
          if (attempt < MAX_CHUNK_RETRIES && isRetryableChunkError(err)) {
            await sleep(chunkBackoffMs(attempt, random));
            continue;
          }
          break;
        }
      }
      const reason =
        lastErr instanceof Error && lastErr.message
          ? lastErr.message
          : "Those photos couldn't be read right now.";
      for (const image of chunk) {
        errors.push({
          name: image.name,
          error: `"${image.name}" was not read — ${reason}`,
        });
      }
    } finally {
      inFlight--;
      doneChunks++;
      report();
    }
  }

  // Bounded pool: `concurrency` workers pull chunk indexes in
  // order. Results land in texts[i], so assembly order is picked
  // order however completion interleaves.
  const concurrency = Math.max(
    1,
    Math.min(opts.concurrency ?? EXTRACTION_PARALLELISM, chunks.length || 1),
  );
  let next = 0;
  async function worker(): Promise<void> {
    while (next < chunks.length) {
      const i = next++;
      await runChunk(i);
    }
  }
  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  const combined = texts.filter((t): t is string => Boolean(t)).join("\n\n");
  // Job R semantic near-dupe blocks first, then Job T exact
  // duplicate paragraphs (complementary, first occurrence kept).
  const semantic = dedupeExtractedText(combined);
  const deduped = dedupeDuplicateParagraphs(semantic.text);
  return {
    text: deduped.text,
    accounting: { picked: images.length, included, errors },
    chunks: chunks.length,
    dedupedBlocks: semantic.droppedBlocks,
    duplicateParagraphsRemoved: deduped.removedCount,
  };
}
