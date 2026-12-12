/**
 * Uploader hardening (Wave 43 Job T): EXIF auto-rotate math, blurry-shot
 * warning, duplicate-paragraph stripping. Pure cores only.
 *
 * Integration contract (Job R owns compression/parallel extraction — this
 * module deliberately does not touch lib/homeworkUploads.ts or the
 * compression ladder):
 *   1. EXIF: read the file bytes once at staging, `parseExifOrientation`,
 *      then `planOrientationCorrection` BEFORE drawing to canvas. Today's
 *      loader (lib/homeworkUploads.ts loadImage) uses an <img>, and modern
 *      browsers already apply EXIF orientation to <img>/canvas — so the
 *      plan's no-double-rotate rule is the point: only rotate manually when
 *      the decoder provably did not (e.g. a future createImageBitmap with
 *      imageOrientation:"none", or raw pixel buffers). Rotating an
 *      already-oriented photo sideways is the bug this prevents.
 *   2. Blur: downscale to a small grayscale sample (<=256px long edge),
 *      `assessSharpness` per named file, show `blurWarningsForBatch`
 *      messages with Retake / Use anyway. It NEVER blocks an upload.
 *   3. Dedupe: `dedupeDuplicateParagraphs` on combined extracted text
 *      (wired in lib/extractImagesClient.ts) so photographing the same page
 *      twice does not double-weight it in generation.
 *
 * Honest limits: blur thresholds are tuned on synthetic fixtures, not a
 * labelled photo set — the warn bar is deliberately conservative (only
 * clearly-soft shots warn) and the student can always use the photo anyway.
 */

/* ---------------- EXIF orientation ---------------- */

/**
 * Parse the EXIF Orientation tag (0x0112) from JPEG bytes. Returns 1..8,
 * or null when there is no readable EXIF orientation (PNG/WebP screenshots,
 * stripped metadata, truncated file). Never throws on malformed input.
 */
export function parseExifOrientation(bytes: Uint8Array): number | null {
  try {
    if (!bytes || bytes.length < 4) return null;
    // JPEG SOI.
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
    let offset = 2;
    while (offset + 4 <= bytes.length) {
      if (bytes[offset] !== 0xff) return null;
      const marker = bytes[offset + 1];
      // SOS / EOI: metadata is over.
      if (marker === 0xda || marker === 0xd9) return null;
      const segLen = (bytes[offset + 2] << 8) | bytes[offset + 3];
      if (segLen < 2 || offset + 2 + segLen > bytes.length) return null;
      // APP1 with "Exif\0\0" header.
      if (
        marker === 0xe1 &&
        segLen >= 8 &&
        bytes[offset + 4] === 0x45 && // E
        bytes[offset + 5] === 0x78 && // x
        bytes[offset + 6] === 0x69 && // i
        bytes[offset + 7] === 0x66 && // f
        bytes[offset + 8] === 0x00 &&
        bytes[offset + 9] === 0x00
      ) {
        return readTiffOrientation(bytes, offset + 10, offset + 2 + segLen);
      }
      offset += 2 + segLen;
    }
    return null;
  } catch {
    return null;
  }
}

function readTiffOrientation(bytes: Uint8Array, tiffStart: number, tiffEnd: number): number | null {
  if (tiffStart + 8 > tiffEnd) return null;
  const byteOrder = String.fromCharCode(bytes[tiffStart], bytes[tiffStart + 1]);
  const little = byteOrder === "II";
  if (!little && byteOrder !== "MM") return null;
  const u16 = (at: number) =>
    little ? bytes[at] | (bytes[at + 1] << 8) : (bytes[at] << 8) | bytes[at + 1];
  const u32 = (at: number) =>
    little
      ? (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0
      : ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;
  if (u16(tiffStart + 2) !== 42) return null;
  const ifd0 = tiffStart + u32(tiffStart + 4);
  if (ifd0 + 2 > tiffEnd) return null;
  const entries = u16(ifd0);
  for (let i = 0; i < entries; i++) {
    const entry = ifd0 + 2 + i * 12;
    if (entry + 12 > tiffEnd) return null;
    const tag = u16(entry);
    if (tag !== 0x0112) continue;
    const type = u16(entry + 2);
    const count = u32(entry + 4);
    if (type !== 3 || count < 1) return null; // SHORT, at least one
    // SHORT value lives in the first two bytes of the 4-byte value field,
    // in file byte order.
    const value = u16(entry + 8);
    return value >= 1 && value <= 8 ? value : null;
  }
  return null;
}

export type OrientationTransform = {
  orientation: number;
  /** Clockwise rotation to apply to stored pixels to display upright. */
  rotateDeg: 0 | 90 | 180 | 270;
  flipX: boolean;
  flipY: boolean;
  /** True for orientations 5-8: width/height swap when upright. */
  swapsDimensions: boolean;
};

const TRANSFORMS: Record<number, Omit<OrientationTransform, "orientation">> = {
  1: { rotateDeg: 0, flipX: false, flipY: false, swapsDimensions: false },
  2: { rotateDeg: 0, flipX: true, flipY: false, swapsDimensions: false },
  3: { rotateDeg: 180, flipX: false, flipY: false, swapsDimensions: false },
  4: { rotateDeg: 0, flipX: false, flipY: true, swapsDimensions: false },
  5: { rotateDeg: 90, flipX: true, flipY: false, swapsDimensions: true },
  6: { rotateDeg: 90, flipX: false, flipY: false, swapsDimensions: true },
  7: { rotateDeg: 270, flipX: true, flipY: false, swapsDimensions: true },
  8: { rotateDeg: 270, flipX: false, flipY: false, swapsDimensions: true },
};

export function orientationTransform(orientation: number | null | undefined): OrientationTransform {
  const o = orientation && TRANSFORMS[orientation] ? orientation : 1;
  return { orientation: o, ...TRANSFORMS[o] };
}

export function orientedDimensions(
  width: number,
  height: number,
  orientation: number | null | undefined,
): { width: number; height: number } {
  return orientationTransform(orientation).swapsDimensions
    ? { width: height, height: width }
    : { width, height };
}

export type OrientationPlan = {
  /** Apply the transform manually before use. */
  apply: boolean;
  reason:
    | "no-exif-orientation"
    | "already-upright"
    | "decoder-already-oriented"
    | "dimensions-already-oriented"
    | "manual-correction-needed";
  transform: OrientationTransform;
  /** Dimensions of the upright image. */
  outputWidth: number;
  outputHeight: number;
};

/**
 * Decide whether stored pixels still need rotating — the no-double-rotate
 * guard. `decoderAppliedExif` is true when the decode path already honours
 * EXIF (<img> in modern browsers, createImageBitmap "from-image"). When the
 * caller knows both stored and decoded dimensions and they already match
 * the oriented size (and differ from stored), the decoder clearly did it.
 */
export function planOrientationCorrection(input: {
  orientation: number | null | undefined;
  storedWidth: number;
  storedHeight: number;
  decodedWidth?: number;
  decodedHeight?: number;
  decoderAppliedExif?: boolean;
}): OrientationPlan {
  const transform = orientationTransform(input.orientation);
  const upright = orientedDimensions(input.storedWidth, input.storedHeight, input.orientation);
  const base = { transform, outputWidth: upright.width, outputHeight: upright.height };
  if (!input.orientation) return { apply: false, reason: "no-exif-orientation", ...base };
  if (input.orientation === 1) return { apply: false, reason: "already-upright", ...base };
  if (input.decoderAppliedExif) {
    return { apply: false, reason: "decoder-already-oriented", ...base };
  }
  if (
    transform.swapsDimensions &&
    input.decodedWidth === upright.width &&
    input.decodedHeight === upright.height &&
    (input.decodedWidth !== input.storedWidth || input.decodedHeight !== input.storedHeight)
  ) {
    return { apply: false, reason: "dimensions-already-oriented", ...base };
  }
  return { apply: true, reason: "manual-correction-needed", ...base };
}

/* ---------------- Blur / sharpness ---------------- */

/** RGBA pixels -> 0..255 grayscale (Rec. 601 luma). */
export function grayscaleFromRgba(
  rgba: ArrayLike<number>,
  width: number,
  height: number,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(Math.max(0, width * height));
  for (let i = 0; i < out.length; i++) {
    const p = i * 4;
    out[i] = 0.299 * (rgba[p] ?? 0) + 0.587 * (rgba[p + 1] ?? 0) + 0.114 * (rgba[p + 2] ?? 0);
  }
  return out;
}

/**
 * Variance of the Laplacian — the standard focus measure. Sharp text edges
 * produce large positive/negative responses (high variance); a blurred or
 * blank shot produces near-zero. Returns 0 for images too small to judge.
 */
export function laplacianVariance(
  gray: ArrayLike<number>,
  width: number,
  height: number,
): number {
  if (width < 3 || height < 3 || gray.length < width * height) return 0;
  let sum = 0;
  let sumSq = 0;
  let n = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const lap =
        (gray[i - width] ?? 0) + (gray[i + width] ?? 0) + (gray[i - 1] ?? 0) + (gray[i + 1] ?? 0) - 4 * (gray[i] ?? 0);
      sum += lap;
      sumSq += lap * lap;
      n++;
    }
  }
  if (n === 0) return 0;
  const mean = sum / n;
  return Math.max(0, sumSq / n - mean * mean);
}

/**
 * Conservative warn bar: only clearly-soft shots warn. (Common literature
 * uses ~100 on full-resolution frames; our samples are downscaled, which
 * lowers variance, so 40 avoids nagging about readable photos. Synthetic-
 * fixture tuned — see module header.)
 */
export const BLUR_WARN_VARIANCE = 40;
/** Between warn and this: soft but usable, no warning shown. */
export const BLUR_SOFT_VARIANCE = 120;

export type SharpnessVerdict = "sharp" | "soft" | "blurry" | "unjudgeable";

export type SharpnessAssessment = {
  name: string;
  variance: number;
  verdict: SharpnessVerdict;
  /** Show the retake/use-anyway warning for this file. Never blocks. */
  warn: boolean;
  message: string | null;
};

export function assessSharpness(input: {
  name: string;
  gray: ArrayLike<number>;
  width: number;
  height: number;
}): SharpnessAssessment {
  const name = input.name || "This photo";
  if (input.width < 8 || input.height < 8) {
    // Too small to judge — never warn on no evidence.
    return { name, variance: 0, verdict: "unjudgeable", warn: false, message: null };
  }
  const variance = laplacianVariance(input.gray, input.width, input.height);
  if (variance < BLUR_WARN_VARIANCE) {
    return {
      name,
      variance,
      verdict: "blurry",
      warn: true,
      message: `"${name}" looks blurry — the writing might be hard to read. Retake it, or use it anyway.`,
    };
  }
  if (variance < BLUR_SOFT_VARIANCE) {
    return { name, variance, verdict: "soft", warn: false, message: null };
  }
  return { name, variance, verdict: "sharp", warn: false, message: null };
}

/** Batch helper: only the named warnings, in pick order. */
export function blurWarningsForBatch(
  samples: readonly { name: string; gray: ArrayLike<number>; width: number; height: number }[],
): SharpnessAssessment[] {
  return samples.map(assessSharpness).filter((a) => a.warn);
}

/* ---------------- Duplicate-paragraph stripping ---------------- */

const CITATION_RE =
  /^\s*(?:\[(?:page|uploaded note|photo|image|source)[^\]]*\]|---\s*read from photos:[^-]*---)\s*/i;

/** Normal form for duplicate comparison: citation stripped, case/space/
 *  punctuation folded. The kept copy is never rewritten — only compared. */
export function normalizeParagraphForDedupe(paragraph: string): string {
  return paragraph
    .replace(CITATION_RE, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export type DedupeResult = {
  text: string;
  removedCount: number;
  /** Citations of the kept first occurrences that had duplicates removed. */
  keptCitations: string[];
};

/**
 * Remove later duplicate paragraphs (same page photographed twice, chunk
 * overlap), keeping the FIRST occurrence verbatim — including its
 * [Page N] / [Uploaded Note #N] citation, so attribution survives.
 * Short paragraphs (< `minChars` normalized, default 40) are never removed:
 * headings and labels repeat legitimately.
 */
export function dedupeDuplicateParagraphs(
  text: string,
  opts: { minChars?: number } = {},
): DedupeResult {
  const minChars = opts.minChars ?? 40;
  const paragraphs = String(text ?? "").split(/\n\s*\n/);
  const seen = new Map<string, string>(); // normalized -> kept citation
  const kept: string[] = [];
  const keptCitations: string[] = [];
  let removedCount = 0;

  for (const paragraph of paragraphs) {
    const trimmed = paragraph.trim();
    if (!trimmed) continue;
    const normalized = normalizeParagraphForDedupe(trimmed);
    if (normalized.length >= minChars && seen.has(normalized)) {
      removedCount++;
      const citation = seen.get(normalized) ?? "";
      if (citation && !keptCitations.includes(citation)) keptCitations.push(citation);
      continue;
    }
    if (normalized.length >= minChars) {
      const match = trimmed.match(CITATION_RE);
      seen.set(normalized, match ? match[0].trim() : "");
    }
    kept.push(trimmed);
  }
  return { text: kept.join("\n\n"), removedCount, keptCitations };
}
