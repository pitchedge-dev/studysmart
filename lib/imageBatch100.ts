/**
 * 100+ images for ANY generation surface (Wave 41 Job A, Dec 12 2026).
 *
 * User request: "make it so you can upload at least a 100 images for
 * any generation."
 *
 * The engineering reality this module is built around:
 *  - One hosted request body caps out around ~4.5 MB, and one vision
 *    call should not be handed an unbounded image count. So a large
 *    batch NEVER travels as one request and NEVER goes to a vision
 *    model in one call.
 *  - Instead: (1) each image is compressed in the browser to a
 *    per-image budget that shrinks as the batch grows, (2) images are
 *    read in chunks (at most MAX_IMAGES_PER_EXTRACTION_CHUNK at a
 *    time, each chunk request under the body budget) by the existing
 *    vision provider chain via /api/extract-images, and (3) the
 *    combined extracted text feeds the final generation, so every
 *    image contributes. Small batches keep the existing direct path
 *    (images inline in the generation request).
 *  - No silent drops, ever: included + plainly-errored = picked, and
 *    every error names its file. Generation copy states how many
 *    images were actually included.
 *
 * Pure helpers only — tested in lib/w41-job-a.test.ts. The browser
 * side (canvas compression, chunk POSTs) lives in
 * lib/homeworkUploads.ts and lib/extractImagesClient.ts; the server
 * side is app/api/extract-images/route.ts.
 */

import type { CompressionStep } from "./imageUploadBatch";

/** Images sent inline in ONE generation/vision request at most.
 *  Above this (or above DIRECT_IMAGE_CHAR_BUDGET) the chunked
 *  extraction path runs instead. 8 is deliberately conservative:
 *  every vision provider in the chain accepts that many image parts,
 *  and 8 compressed photos stay far under the request body limit. */
export const DIRECT_MAX_IMAGES = 8;

/** Total data-URL chars allowed on the direct inline path
 *  (~3.2 MB of JSON, safely under the ~4.5 MB hosted body limit). */
export const DIRECT_IMAGE_CHAR_BUDGET = 3_200_000;

/** Max images in one extraction chunk request (= one vision call). */
export const MAX_IMAGES_PER_EXTRACTION_CHUNK = 8;

/** Max data-URL chars in one extraction chunk request. */
export const EXTRACTION_CHUNK_CHAR_BUDGET = 3_000_000;

/** Server-side hard caps for one extraction chunk request. A chunk
 *  over these is refused plainly (never partially read in silence);
 *  the client planner never produces one. */
export const EXTRACTION_MAX_IMAGES_PER_REQUEST = MAX_IMAGES_PER_EXTRACTION_CHUNK;
export const EXTRACTION_MAX_TOTAL_CHARS = 3_800_000;
export const EXTRACTION_MAX_IMAGE_CHARS = 1_500_000;

/** Chunks read at once by the client pool (Wave 43 Job R). Matches
 *  the image-extraction service queue concurrency (lib/ai/services.ts
 *  concurrency: 3), so parallel reads fill the quota-safe cap without
 *  queueing past it or storming providers with 429s. */
export const EXTRACTION_PARALLELISM = 3;

/**
 * Per-image compression budget (data-URL chars) for a batch of
 * `batchCount` images. The budget shrinks as the batch grows so the
 * staged payload and every chunk request stay bounded, while a
 * small batch keeps the full-quality 600k target from Wave 38.
 * The floor (120k chars ≈ 90 KB JPEG) still holds a legible
 * 640–768px photo of notes; below that, text stops being readable,
 * so the budget never goes lower — chunking absorbs the rest.
 */
export function perImageBudgetChars(batchCount: number): number {
  const n = Math.max(1, Math.floor(batchCount) || 1);
  if (n <= 8) return 600_000;
  if (n <= 20) return 450_000;
  if (n <= 50) return 300_000;
  if (n <= 100) return 220_000;
  if (n <= 200) return 160_000;
  return 120_000;
}

/**
 * Wave 43 Job R compression table (documented, tested):
 *   batch      first step        per-image budget   ladder floor
 *   1-8        1600px q0.82      600k chars         768px q0.60
 *   9-20       1600px q0.82      450k chars         768px q0.60
 *   21-50      1280px q0.80      300k chars         640px q0.55
 *   51-100     1024px q0.80      220k chars         576px q0.52
 *   101-200    896px  q0.76      160k chars         512px q0.48
 *   201+       768px  q0.72      120k chars         448px q0.44
 * Typical batches (<=20) get the full 1600px/~82% spec (WebP where
 * canvas supports it, JPEG fallback — lib/homeworkUploads.ts);
 * larger batches step the starting edge down so the staged payload
 * stays bounded (batch x budget) while chunking bounds each request.
 * Legibility guard: a <=20 batch never steps below 768px — if even
 * that exceeds the budget the 768px output is sent as-is and the
 * chunk planner/server caps handle it plainly, never a silent drop
 * and never an unreadable thumbnail of dense notes.
 */
export const COMPRESSION_TABLE = [
  { maxBatch: 8, maxLongEdge: 1600, quality: 0.82, budgetChars: 600_000, floorLongEdge: 768 },
  { maxBatch: 20, maxLongEdge: 1600, quality: 0.82, budgetChars: 450_000, floorLongEdge: 768 },
  { maxBatch: 50, maxLongEdge: 1280, quality: 0.8, budgetChars: 300_000, floorLongEdge: 640 },
  { maxBatch: 100, maxLongEdge: 1024, quality: 0.8, budgetChars: 220_000, floorLongEdge: 576 },
  { maxBatch: 200, maxLongEdge: 896, quality: 0.76, budgetChars: 160_000, floorLongEdge: 512 },
  { maxBatch: Number.POSITIVE_INFINITY, maxLongEdge: 768, quality: 0.72, budgetChars: 120_000, floorLongEdge: 448 },
] as const;

/**
 * Compression ladder for a batch of `batchCount` images: the first
 * step is tried first, stepping down until the data URL fits
 * perImageBudgetChars(batchCount). See COMPRESSION_TABLE.
 */
export function compressionStepsForBatch(
  batchCount: number,
): CompressionStep[] {
  const n = Math.max(1, Math.floor(batchCount) || 1);
  if (n <= 20) {
    return [
      { maxLongEdge: 1600, quality: 0.82 },
      { maxLongEdge: 1400, quality: 0.8 },
      { maxLongEdge: 1200, quality: 0.78 },
      { maxLongEdge: 1024, quality: 0.74 },
      { maxLongEdge: 896, quality: 0.68 },
      { maxLongEdge: 768, quality: 0.6 },
    ];
  }
  if (n <= 50) {
    return [
      { maxLongEdge: 1280, quality: 0.8 },
      { maxLongEdge: 1100, quality: 0.76 },
      { maxLongEdge: 960, quality: 0.7 },
      { maxLongEdge: 832, quality: 0.64 },
      { maxLongEdge: 640, quality: 0.55 },
    ];
  }
  if (n <= 100) {
    return [
      { maxLongEdge: 1024, quality: 0.8 },
      { maxLongEdge: 896, quality: 0.74 },
      { maxLongEdge: 768, quality: 0.66 },
      { maxLongEdge: 640, quality: 0.58 },
      { maxLongEdge: 576, quality: 0.52 },
    ];
  }
  if (n <= 200) {
    return [
      { maxLongEdge: 896, quality: 0.76 },
      { maxLongEdge: 768, quality: 0.68 },
      { maxLongEdge: 640, quality: 0.6 },
      { maxLongEdge: 512, quality: 0.48 },
    ];
  }
  return [
    { maxLongEdge: 768, quality: 0.72 },
    { maxLongEdge: 640, quality: 0.64 },
    { maxLongEdge: 512, quality: 0.54 },
    { maxLongEdge: 448, quality: 0.44 },
  ];
}

/**
 * Next ladder step after an encode that missed the budget (Wave 43
 * Job R): encoded size scales roughly with pixel count, so jump
 * straight to the largest step predicted to fit instead of encoding
 * every rung — dense 3000px photos otherwise encode 4x in the
 * browser before fitting. Always moves at least one step down and
 * never past the ladder floor. Pure; tested.
 */
export function nextCompressionStepIndex(
  steps: readonly CompressionStep[],
  currentIndex: number,
  actualChars: number,
  targetChars: number,
): number {
  const last = steps.length - 1;
  if (currentIndex >= last) return last;
  if (!(actualChars > targetChars) || targetChars <= 0) return currentIndex + 1;
  const scale = Math.sqrt(targetChars / actualChars);
  const targetEdge = steps[currentIndex].maxLongEdge * scale;
  for (let i = currentIndex + 1; i <= last; i++) {
    if (steps[i].maxLongEdge <= targetEdge) return i;
  }
  return last;
}

/** Real-order citation label for the image at 0-based `index` in the
 *  picked set: "[Page 3]" (Wave 43 Job R). The number is the file's
 *  actual position in upload order — never invented, never renumbered
 *  when a neighbour fails to read. */
export function pageCitationLabel(index: number): string {
  return `[Page ${Math.max(0, Math.floor(index) || 0) + 1}]`;
}

/** Header mapping a chunk's photos to their real page labels, e.g.
 *  `--- Read from photos: [Page 9] "a.jpg", [Page 10] "b.jpg" ---`.
 *  `startIndex` is the chunk's first image position in the whole
 *  picked set, so labels survive parallel completion order. */
export function chunkPhotoHeader(
  names: readonly string[],
  startIndex: number,
): string {
  const parts = names.map(
    (name, i) => `${pageCitationLabel(startIndex + i)} "${name}"`,
  );
  return `--- Read from photos: ${parts.join(", ")} ---`;
}

function dedupeTokens(block: string): Set<string> {
  return new Set(
    block.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean),
  );
}

/**
 * Semantic dedupe of overlapping photos (Wave 43 Job R): students
 * photograph overlapping pages, so the same paragraph is transcribed
 * twice. Blocks (blank-line separated, >=120 chars) whose token sets
 * are >=92% Jaccard-similar to an earlier kept block are dropped —
 * first occurrence (earliest page) wins, order is preserved, and the
 * dropped count is returned so callers can report it honestly.
 * Headings and short blocks are never dropped: repeated short lines
 * (choruses, repeated problem stems) are real content.
 */
export function dedupeExtractedText(text: string): {
  text: string;
  droppedBlocks: number;
} {
  const blocks = text.split(/\n{2,}/);
  const kept: string[] = [];
  const keptTokens: Set<string>[] = [];
  let droppedBlocks = 0;
  for (const block of blocks) {
    const trimmed = block.trim();
    if (trimmed.length < 120 || trimmed.startsWith("#") || trimmed.startsWith("---")) {
      if (trimmed) kept.push(block);
      continue;
    }
    const tokens = dedupeTokens(trimmed);
    let duplicate = false;
    for (const prev of keptTokens) {
      let inter = 0;
      for (const t of tokens) if (prev.has(t)) inter++;
      const union = tokens.size + prev.size - inter;
      if (union > 0 && inter / union >= 0.92) { duplicate = true; break; }
    }
    if (duplicate) { droppedBlocks++; continue; }
    kept.push(block);
    keptTokens.push(tokens);
  }
  return { text: kept.join("\n\n"), droppedBlocks };
}

/** One staged image, as every surface hands it to the pipeline. */
export type StagedImage = {
  name: string;
  dataUrl: string;
  /** Small thumbnail for the keyless vision provider (Arena). */
  thumbUrl?: string;
};

/** Total data-URL chars of a staged set. */
export function totalImageChars(images: readonly { dataUrl: string }[]): number {
  return images.reduce((n, i) => n + i.dataUrl.length, 0);
}

/**
 * True when this set must go through chunked extraction instead of
 * riding inline in one generation request: too many images for one
 * vision call, or too many chars for one request body.
 */
export function needsChunkedExtraction(
  images: readonly { dataUrl: string }[],
): boolean {
  if (images.length > DIRECT_MAX_IMAGES) return true;
  return totalImageChars(images) > DIRECT_IMAGE_CHAR_BUDGET;
}

/**
 * Split staged images into extraction chunks: at most
 * MAX_IMAGES_PER_EXTRACTION_CHUNK images and at most
 * EXTRACTION_CHUNK_CHAR_BUDGET chars per chunk, order preserved.
 * A single image larger than the whole chunk budget gets its own
 * chunk — the server then answers with its plain per-image error
 * naming the file; it is never dropped here.
 */
export function planExtractionChunks<T extends { dataUrl: string }>(
  images: readonly T[],
): T[][] {
  const chunks: T[][] = [];
  let current: T[] = [];
  let currentChars = 0;
  for (const image of images) {
    const chars = image.dataUrl.length;
    if (
      current.length > 0 &&
      (current.length >= MAX_IMAGES_PER_EXTRACTION_CHUNK ||
        currentChars + chars > EXTRACTION_CHUNK_CHAR_BUDGET)
    ) {
      chunks.push(current);
      current = [];
      currentChars = 0;
    }
    current.push(image);
    currentChars += chars;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

/** What the extraction read is for — shapes the vision prompt so
 *  the right details survive (sheet-music notation, teacher marks,
 *  syllabus dates) instead of a generic description. */
export type ExtractionPurpose =
  | "notes"
  | "homework"
  | "music"
  | "syllabus"
  | "snap";

export const EXTRACTION_PURPOSES: readonly ExtractionPurpose[] = [
  "notes",
  "homework",
  "music",
  "syllabus",
  "snap",
];

export function isExtractionPurpose(v: unknown): v is ExtractionPurpose {
  return (
    typeof v === "string" &&
    (EXTRACTION_PURPOSES as readonly string[]).includes(v)
  );
}

const PURPOSE_INSTRUCTIONS: Record<ExtractionPurpose, string> = {
  notes:
    "Transcribe everything readable: headings, body text, formulas, definitions, worked examples, diagram labels and what each diagram shows. Keep the order of the pages.",
  homework:
    "Transcribe each problem exactly as written, including numbers, units, diagrams and what they show, and any work the student has already written. Keep the order of the pages.",
  music:
    "Transcribe the sheet music as faithfully as text allows: title, key signature, time signature, tempo markings, and for each staff/system the notes in order (pitch and rhythm), lyrics under the staff, chord symbols, dynamics and articulations. If a passage cannot be read note-for-note, say so plainly for that passage instead of inventing notes.",
  syllabus:
    "Transcribe every date with the words around it — quizzes, tests, exams, projects and due dates — plus course titles and headings. Never guess a date that is not written.",
  snap:
    "Transcribe each question, the student's written work, and every teacher mark (ticks, crosses, circles, corrections and comments) exactly as they appear, question by question. If a mark or word cannot be read, say so plainly instead of guessing.",
};

/**
 * The vision prompt for one extraction chunk. The model is told
 * exactly which files it is reading (real names, in order) and must
 * report per file, so a chunk's text can be attributed and an
 * unreadable file is named rather than silently skipped.
 */
export function extractionPrompt(
  purpose: ExtractionPurpose,
  names: readonly string[],
  chunkIndex: number,
  chunkCount: number,
): string {
  const list = names.map((n, i) => `${i + 1}. "${n}"`).join("\n");
  return [
    `You are reading ${names.length} photo${names.length === 1 ? "" : "s"} a student uploaded (part ${chunkIndex + 1} of ${chunkCount}). The photos, in order, are:`,
    list,
    PURPOSE_INSTRUCTIONS[purpose],
    "Report under a heading for each photo, using its exact file name from the list above (for example: ## \"page1.jpg\"). If a photo is blank, blurry or unreadable, write that plainly under its heading — never invent content for it, and never skip a photo. Return only what is actually visible; add no topics, facts or explanations of your own.",
  ].join("\n\n");
}

/** Validate one extraction chunk request body (server side, also
 *  used by tests). Returns the clean images or a plain error that
 *  names the offending file where one exists. */
export function validateExtractionChunk(raw: unknown): {
  images: StagedImage[];
  purpose: ExtractionPurpose;
  error: string | null;
} {
  const fail = (error: string) => ({
    images: [] as StagedImage[],
    purpose: "notes" as ExtractionPurpose,
    error,
  });
  if (typeof raw !== "object" || raw === null) {
    return fail("Send the images to read as a list.");
  }
  const body = raw as { images?: unknown; purpose?: unknown };
  const purpose = isExtractionPurpose(body.purpose) ? body.purpose : "notes";
  if (!Array.isArray(body.images) || body.images.length === 0) {
    return fail("No images were sent to read.");
  }
  if (body.images.length > EXTRACTION_MAX_IMAGES_PER_REQUEST) {
    return fail(
      `One read can take at most ${EXTRACTION_MAX_IMAGES_PER_REQUEST} images — this batch of ${body.images.length} needs splitting into smaller groups, and every group will be read.`,
    );
  }
  const images: StagedImage[] = [];
  let total = 0;
  for (const entry of body.images) {
    if (typeof entry !== "object" || entry === null) {
      return fail("One of the images couldn't be read — try attaching it again.");
    }
    const e = entry as { name?: unknown; dataUrl?: unknown; thumbUrl?: unknown };
    const name =
      typeof e.name === "string" && e.name.trim()
        ? e.name.trim().slice(0, 200)
        : "Attached image";
    if (
      typeof e.dataUrl !== "string" ||
      !e.dataUrl.startsWith("data:image/") ||
      e.dataUrl.length < 100
    ) {
      return fail(`The image "${name}" couldn't be read — try attaching it again.`);
    }
    if (e.dataUrl.length > EXTRACTION_MAX_IMAGE_CHARS) {
      return fail(
        `The image "${name}" is too large to read (${Math.round(e.dataUrl.length / 1000)}k characters after compression; the per-image limit is ${Math.round(EXTRACTION_MAX_IMAGE_CHARS / 1000)}k) — try a smaller or clearer photo of that page.`,
      );
    }
    total += e.dataUrl.length;
    images.push({
      name,
      dataUrl: e.dataUrl,
      ...(typeof e.thumbUrl === "string" && e.thumbUrl.startsWith("data:image/")
        ? { thumbUrl: e.thumbUrl }
        : {}),
    });
  }
  if (total > EXTRACTION_MAX_TOTAL_CHARS) {
    return fail(
      `Those ${images.length} images are too large to read in one batch (${Math.round(total / 1000)}k characters; the per-batch limit is ${Math.round(EXTRACTION_MAX_TOTAL_CHARS / 1000)}k) — they need splitting into smaller groups, and every group will be read.`,
    );
  }
  return { images, purpose, error: null };
}

/** The no-drop accounting every surface reports. Invariant:
 *  included + errored = picked. */
export type ImageAccounting = {
  picked: number;
  included: number;
  errors: { name: string; error: string }[];
};

export function accountingHolds(a: ImageAccounting): boolean {
  return a.included + a.errors.length === a.picked && a.included >= 0;
}

/**
 * Plain generation copy stating how many images were actually
 * included — e.g. "Built from your 104 photos." When some failed,
 * they are counted and named; success is never claimed for an
 * image that was not read.
 */
export function includedImagesCopy(
  a: ImageAccounting,
  verb: string = "Built",
): string {
  const photo = (n: number) => (n === 1 ? "photo" : "photos");
  if (a.picked === 0) return "";
  if (a.errors.length === 0) {
    return `${verb} from your ${a.included} ${photo(a.included)}.`;
  }
  if (a.included === 0) {
    return `None of your ${a.picked} ${photo(a.picked)} could be read: ${a.errors.map((e) => e.error).join(" ")}`;
  }
  return `${verb} from ${a.included} of your ${a.picked} ${photo(a.picked)}. ${a.errors.length} could not be read: ${a.errors.map((e) => e.error).join(" ")}`;
}

/** Staged-set summary shown before generation: count + compressed
 *  size, and what will happen when generating (direct vs chunked
 *  reads, with the chunk count). */
export function stagedImagesSummary(
  images: readonly { dataUrl: string }[],
): string {
  if (images.length === 0) return "";
  const chars = totalImageChars(images);
  const mb = (chars / 1_000_000).toFixed(1);
  const base = `${images.length} photo${images.length === 1 ? "" : "s"} ready (${mb} MB after compression)`;
  if (!needsChunkedExtraction(images)) return `${base}.`;
  const chunks = planExtractionChunks(images).length;
  return `${base} — they will be read in ${chunks} group${chunks === 1 ? "" : "s"} of up to ${MAX_IMAGES_PER_EXTRACTION_CHUNK}, and every photo will be used.`;
}

/**
 * Honest cost estimate for a batch, for copy and reporting:
 * compressed payload at the per-image budget, extraction chunk
 * count (= minimum vision provider calls; a failed chunk retries
 * down the existing fallback chain), and a rough wall-clock range
 * assuming 5–15s per chunk read, EXTRACTION_PARALLELISM chunks at once (Wave 43 Job R).
 */
export function estimateBatchCost(batchCount: number): {
  perImageBudgetChars: number;
  maxStagedChars: number;
  chunks: number;
  minProviderCalls: number;
  estimatedSeconds: [number, number];
} {
  const n = Math.max(0, Math.floor(batchCount) || 0);
  const budget = perImageBudgetChars(Math.max(1, n));
  const chunks =
    n === 0 ? 0 : Math.ceil(n / MAX_IMAGES_PER_EXTRACTION_CHUNK);
  return {
    perImageBudgetChars: budget,
    maxStagedChars: n * budget,
    chunks,
    minProviderCalls: chunks,
    estimatedSeconds: [Math.ceil(chunks / EXTRACTION_PARALLELISM) * 5, Math.ceil(chunks / EXTRACTION_PARALLELISM) * 15],
  };
}

/** Max chars in one text attachment (server trims above 20,000 —
 *  see MAX_TEXT_CHARS in lib/homeworkUploads.ts). Extracted text
 *  from a 100-photo batch is far longer, so it travels as several
 *  text attachments instead of being silently trimmed to 20k. */
export const EXTRACTED_TEXT_ATTACHMENT_CHARS = 19_000;

export function splitExtractedTextAttachments(
  text: string,
  label: string,
): { kind: "text"; name: string; text: string }[] {
  const clean = text.trim();
  if (!clean) return [];
  const parts: string[] = [];
  let rest = clean;
  while (rest.length > EXTRACTED_TEXT_ATTACHMENT_CHARS) {
    // Prefer a paragraph/line break near the limit so a page's
    // transcription is not cut mid-sentence when avoidable.
    const window = rest.slice(0, EXTRACTED_TEXT_ATTACHMENT_CHARS);
    const cut = Math.max(window.lastIndexOf("\n\n"), window.lastIndexOf("\n"));
    const at = cut > EXTRACTED_TEXT_ATTACHMENT_CHARS / 2 ? cut : EXTRACTED_TEXT_ATTACHMENT_CHARS;
    parts.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) parts.push(rest);
  return parts.map((part, i) => ({
    kind: "text" as const,
    name: parts.length === 1 ? label : `${label} (part ${i + 1} of ${parts.length})`,
    text: part,
  }));
}
