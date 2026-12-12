/**
 * Client side of chunked image extraction (Wave 41 Job A).
 *
 * Sends staged images to /api/extract-images in planned chunks
 * (lib/imageBatch100.ts planExtractionChunks), sequentially, with
 * progress after every chunk ("Reading group x of y"). The combined
 * extracted text feeds the final generation on every surface, so
 * 100+ photos all contribute without one giant request or one
 * vision call holding the whole batch.
 *
 * No silent drops: a chunk that fails (provider quota, network,
 * plain server refusal) records a named error for EVERY image in
 * that chunk and the remaining chunks still run. The caller gets
 * included + errored = picked accounting and must show it.
 */

import { authedFetch } from "./authedFetch";
import { dedupeDuplicateParagraphs } from "./imageHardening";
import {
  planExtractionChunks,
  type ExtractionPurpose,
  type ImageAccounting,
  type StagedImage,
} from "./imageBatch100";

export type ExtractionProgress = {
  /** Chunks finished so far. */
  doneChunks: number;
  totalChunks: number;
  /** Images read successfully so far. */
  includedSoFar: number;
  totalImages: number;
  percent: number;
};

export type ExtractionResult = {
  /** Combined extracted text, chunk by chunk, in upload order. */
  text: string;
  accounting: ImageAccounting;
  chunks: number;
  /** Duplicate paragraphs stripped from the combined text (Wave 43 Job T):
   *  the same page photographed twice must not double-weight generation.
   *  First occurrence + its citation is always kept. */
  duplicateParagraphsRemoved: number;
};

/** One chunk POST. Injectable so tests can simulate provider
 *  failures without a network. Resolves with the chunk's extracted
 *  text; throws with a plain message when the chunk could not be
 *  read. */
export type ChunkPoster = (chunk: {
  images: StagedImage[];
  purpose: ExtractionPurpose;
  chunkIndex: number;
  chunkCount: number;
}) => Promise<string>;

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
    throw new Error(
      typeof data?.error === "string" && data.error
        ? data.error
        : "Those photos couldn't be read right now — the helpers may be busy. Try again in a moment.",
    );
  }
  return data.text;
}

/**
 * Read every staged image in chunks. Always resolves (never throws
 * for a chunk failure): failures land in accounting.errors, named
 * per file, and the text carries only what was actually read.
 */
export async function extractImagesInChunks(
  images: readonly StagedImage[],
  opts: {
    purpose: ExtractionPurpose;
    onProgress?: (progress: ExtractionProgress) => void;
    postChunk?: ChunkPoster;
  },
): Promise<ExtractionResult> {
  const postChunk = opts.postChunk ?? postChunkToRoute;
  const chunks = planExtractionChunks(images);
  const texts: string[] = [];
  const errors: { name: string; error: string }[] = [];
  let included = 0;

  const report = (doneChunks: number) =>
    opts.onProgress?.({
      doneChunks,
      totalChunks: chunks.length,
      includedSoFar: included,
      totalImages: images.length,
      percent:
        chunks.length === 0
          ? 100
          : Math.round((doneChunks / chunks.length) * 100),
    });
  report(0);

  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    try {
      const text = await postChunk({
        images: chunk,
        purpose: opts.purpose,
        chunkIndex: i,
        chunkCount: chunks.length,
      });
      texts.push(
        // Wave 42: name the photos this chunk was read from, so
        // generation can attribute honestly per group instead of
        // grabbing the first filename for every concept.
        `--- Read from photos: ${chunk.map((image) => image.name).join(", ")} ---\n${text.trim()}`
      );
      included += chunk.length;
    } catch (err) {
      const reason =
        err instanceof Error && err.message
          ? err.message
          : "Those photos couldn't be read right now.";
      for (const image of chunk) {
        errors.push({
          name: image.name,
          error: `"${image.name}" was not read — ${reason}`,
        });
      }
    }
    report(i + 1);
  }

  const deduped = dedupeDuplicateParagraphs(texts.filter(Boolean).join("\n\n"));
  return {
    text: deduped.text,
    accounting: { picked: images.length, included, errors },
    chunks: chunks.length,
    duplicateParagraphsRemoved: deduped.removedCount,
  };
}
