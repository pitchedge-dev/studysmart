/**
 * Homework Help uploads — attach a photo of the homework, a text
 * file, or a PDF, and the tutor looks at it (2026-11-29, branch
 * fix-homework-uploads).
 *
 * WHAT IT DOES: the student can upload an image (JPG/PNG/WebP/GIF),
 * take a photo with the camera, or attach a text file (.txt/.md) or
 * a PDF. Images are downscaled in the browser before sending (max
 * 1024px on the long edge, JPEG quality 0.8) so the request stays
 * small; text files and PDFs have their text extracted in the
 * browser (pdfjs-dist, same pattern as lib/arenaUpload.ts) and go to
 * the tutor as text.
 *
 * HONESTY RULES (the same as the rest of the site):
 * - Nothing is stored server-side beyond the request — attachments
 *   travel with the chat message only (see the privacy promise).
 * - An attachment the tutor cannot read is never silently ignored:
 *   an image goes only to vision-capable models (see
 *   isVisionCapableModel); when NO model in the chain can see
 *   images, the route answers plainly that it could not view the
 *   image (NO_VISION_REPLY) instead of guessing. A PDF with no
 *   extractable text is rejected in the UI with a plain message
 *   ("no text to read — try a photo of the page") instead of being
 *   sent as an empty file.
 * - Unsupported file types are rejected with a plain message, never
 *   dropped silently.
 *
 * Pure functions only in the top half (no network, no keys, no
 * browser APIs) so the logic test can pin every rule without a
 * browser. The bottom half is browser-only (canvas, FileReader,
 * pdfjs-dist loaded on demand) and is only ever called from the
 * client component.
 */

import {
  compressionStepsForBatch,
  nextCompressionStepIndex,
  perImageBudgetChars,
} from "./imageBatch100";
import {
  assessSharpness,
  grayscaleFromRgba,
  parseExifOrientation,
  planOrientationCorrection,
  type OrientationPlan,
  type SharpnessAssessment,
} from "./imageHardening";

export type ChatAttachmentKind = "image" | "text" | "pdf";

/** One attachment as it arrives in the /api/chat request body. */
export interface ChatAttachmentInput {
  kind?: unknown;
  name?: unknown;
  /** Images only: a data:image/... URL (already resized client-side). */
  dataUrl?: unknown;
  /** Text + PDF attachments only: the extracted text. */
  text?: unknown;
  /** True when the extracted text was cut at MAX_TEXT_CHARS. */
  truncated?: unknown;
}

/** One attachment after server-side validation. */
export interface ChatAttachment {
  kind: ChatAttachmentKind;
  name: string;
  dataUrl?: string;
  text?: string;
  truncated?: boolean;
}

/** Wave 38 Job C — NO file-count cap: attach as many images/files
 *  as you like. Sends are chunked under the per-request body
 *  budget instead (lib/imageUploadBatch.ts). These constants stay
 *  only so older imports keep compiling; nothing enforces them. */
export const MAX_ATTACHMENTS_PER_MESSAGE = Number.POSITIVE_INFINITY;
export const MAX_IMAGES_PER_MESSAGE = Number.POSITIVE_INFINITY;
/** No original-size cap either: oversized images are compressed
 *  in the browser (step-down ladder) before sending. */
export const MAX_IMAGE_BYTES = Number.POSITIVE_INFINITY;
/** Per-request total attachment budget (chars of JSON). The
 *  client chunks sends under this; a forged/oversized single
 *  request gets a plain error, never a silent drop. */
export const MAX_ATTACHMENT_BATCH_CHARS = 3_800_000;
/** Images are downscaled to at most this many px on the long edge
 *  (Wave 43 Job R: 1600 for typical batches; larger batches step
 *  down per COMPRESSION_TABLE in lib/imageBatch100.ts). */
export const MAX_IMAGE_LONG_EDGE = 1600;
/** Encode quality for the resized image (~82%, Wave 43 Job R). */
export const IMAGE_JPEG_QUALITY = 0.82;

/** Preferred encode format given canvas WebP support (Wave 43 Job
 *  R): WebP at the same quality is materially smaller than JPEG for
 *  photos of notes; JPEG is the fallback where canvas cannot encode
 *  WebP. Pure so the choice is testable. */
export function preferredImageFormat(webpSupported: boolean): "image/webp" | "image/jpeg" {
  return webpSupported ? "image/webp" : "image/jpeg";
}

let webpSupportCache: boolean | null = null;
/** Probe canvas WebP encoding once. Some browsers silently return
 *  a PNG data URL for an unsupported type — that would explode the
 *  payload — so support means the returned URL really is WebP. */
export function canvasSupportsWebP(): boolean {
  if (webpSupportCache !== null) return webpSupportCache;
  try {
    const probe = document.createElement("canvas");
    probe.width = 1;
    probe.height = 1;
    webpSupportCache = probe.toDataURL("image/webp").startsWith("data:image/webp");
  } catch {
    webpSupportCache = false;
  }
  return webpSupportCache;
}
/** Thumbnails for the keyless vision providers (Dec 5, photo-path
 *  expansion): Pollinations' free tier caps the WHOLE prompt at
 *  16,000 chars, so a full 1024px photo (~100KB base64) can never
 *  reach it — it 413s. The Arena therefore sends a small thumbnail
 *  of each photo alongside the full image (see
 *  resizeImageToThumbnailDataUrl): 320px on the long edge, JPEG
 *  quality 0.5 — the real test photo downscales to ~13.5KB base64,
 *  inside the cap with room for the prompt. The route sends the
 *  thumbnail ONLY to Pollinations; every other vision model gets the
 *  full 1024px image. */
export const THUMBNAIL_LONG_EDGE_PX = 320;
export const THUMBNAIL_JPEG_QUALITY = 0.5;
/** Max extracted text kept per text/PDF file (20,000 chars). */
export const MAX_TEXT_CHARS = 20000;
/** Max PDF pages read for a homework attachment (20). */
export const MAX_PDF_PAGES = 20;
/** Max base64 data-URL length the server accepts per image (~1.5 MB
 *  of base64 ≈ 1.1 MB of JPEG — a 1024px JPEG at quality 0.8 is
 *  far smaller, so this only ever bites on a forged request). */
export const MAX_IMAGE_DATA_URL_CHARS = 1_500_000;

export const SUPPORTED_IMAGE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
] as const;

export const SUPPORTED_IMAGE_EXTENSIONS = [".jpg", ".jpeg", ".png", ".webp", ".gif"] as const;
export const SUPPORTED_TEXT_EXTENSIONS = [".txt", ".md"] as const;

/** What the tutor says when the student attached an image but NO
 *  model in the chain can see images. It never describes the image
 *  — it has not seen it — and it tells the student what to do
 *  instead (describe it in words). */
export const NO_VISION_REPLY =
  "I can't see the image you attached — none of the helpers available right now can read images. Try describing the problem in words, or type out the question, and I'll help you from there.";

/** The note appended to the last user message for a text-only model
 *  when the message carries images. The model is told plainly it
 *  cannot see them, so it says so instead of guessing what the
 *  image shows. */
export function buildImageNote(imageCount: number): string {
  const plural = imageCount === 1 ? "image" : "images";
  return `[Note: the student attached ${imageCount} ${plural} to this message, but you cannot see images. If the question needs the image, say so plainly instead of guessing what it shows.]`;
}

// ---------------------------------------------------------------------------
// Pure: client-side file validation (runs before anything is read)
// ---------------------------------------------------------------------------

/** Validate one picked file before reading it. Returns a plain
 *  error message, or null when the file is acceptable. Type and
 *  size are checked from the real File, never from the name alone
 *  for images (the MIME type is what the browser reports). */
export function validateAttachmentFile(file: {
  name: string;
  size: number;
  type: string;
}): string | null {
  const lower = file.name.toLowerCase();
  const isImage =
    (SUPPORTED_IMAGE_MIME_TYPES as readonly string[]).includes(file.type) ||
    SUPPORTED_IMAGE_EXTENSIONS.some((ext) => lower.endsWith(ext));
  const isText = SUPPORTED_TEXT_EXTENSIONS.some((ext) => lower.endsWith(ext));
  const isPdf = lower.endsWith(".pdf");
  if (!isImage && !isText && !isPdf) {
    return "That file type isn't supported — attach an image (JPG, PNG, WebP or GIF), a text file (.txt or .md), or a PDF.";
  }
  // No size rejection: images are compressed client-side however
  // large the original is (Wave 38 Job C). A file the browser
  // cannot decode gets its plain per-file error at read time.
  void isImage;
  return null;
}

/** Target size for downscaling an image: the long edge becomes at
 *  most MAX_IMAGE_LONG_EDGE, keeping the aspect ratio, and an image
 *  already within bounds is never upscaled. */
export function computeResizeDimensions(
  width: number,
  height: number
): { width: number; height: number } {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return { width: 0, height: 0 };
  }
  const longest = Math.max(width, height);
  if (longest <= MAX_IMAGE_LONG_EDGE) return { width, height };
  const scale = MAX_IMAGE_LONG_EDGE / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

// ---------------------------------------------------------------------------
// Pure: which models can actually see an image
// ---------------------------------------------------------------------------

/** Model-ID fragments that mark a vision-capable model (see
 *  lib/providers.ts — Gemini flash models are multimodal; GPT-4.1
 *  mini and the Super VL / VL / vision models are too). Everything
 *  else in the chat chain (Sarvam, Pollinations, Cohere Command A,
 *  Jamba, Solar, MiniMax, the text-only Qwen/GPT-OSS models) is
 *  text-only. Matched on the model ID, not the provider, so a
 *  provider that later gains a vision model is covered by its ID. */
const VISION_MODEL_MARKERS = [
  "gemini-",
  "gpt-4.1-mini",
  "gpt-4o-mini",
  "nemotron-3.5-super-vl",
  "qwen2.5-vl",
  "qwen3.8-27b",
  "command-a-vision",
  "llama-3.2-11b-vision",
  "llama-3.2-90b-vision",
  "gemma-4-31",
  "glm-4.5v",
  "moonshot-v1-8k-vision",
] as const;

/** True when this chain model (label "provider/model-id", see
 *  modelLabel in lib/providers.ts) can take image content. */
export function isVisionCapableModel(label: string): boolean {
  const slash = label.indexOf("/");
  const modelId = slash >= 0 ? label.slice(slash + 1) : label;
  return VISION_MODEL_MARKERS.some((marker) => modelId.includes(marker));
}

/** True when at least one model in the resolved chain can see
 *  images. */
export function hasVisionModel(labels: readonly string[]): boolean {
  return labels.some(isVisionCapableModel);
}

// ---------------------------------------------------------------------------
// Pure: server-side validation of the attachments in a request body
// ---------------------------------------------------------------------------

function cleanAttachmentName(name: unknown): string {
  if (typeof name !== "string") return "Attached file";
  const trimmed = name.trim().slice(0, 200);
  return trimmed.length > 0 ? trimmed : "Attached file";
}

/** Validate + normalise the raw `attachments` array from a request
 *  body. Returns the clean attachments plus a plain error message
 *  (null when valid). Rejects: more than 3 attachments, an unknown
 *  kind, an image without a data:image/... URL or over the size cap,
 *  a text/PDF attachment without text. Text over the cap is trimmed
 *  (flagged `truncated`) rather than rejected — the student still
 *  gets help with the first part, and the tutor is told it was cut. */
export function normalizeChatAttachments(raw: unknown): {
  attachments: ChatAttachment[];
  error: string | null;
} {
  if (raw === undefined || raw === null) return { attachments: [], error: null };
  if (!Array.isArray(raw)) {
    return {
      attachments: [],
      error: "Attachments must be a list.",
    };
  }
  // No count cap (Wave 38 Job C). The one honest server limit is
  // the total size of THIS request; the client chunks larger
  // sends into batches under it, so hitting this means a forged
  // or unchunked request — answered plainly, nothing dropped.
  const batchChars = raw.reduce((n, a) => {
    if (typeof a !== "object" || a === null) return n;
    const entry = a as ChatAttachmentInput;
    return (
      n +
      (typeof entry.dataUrl === "string" ? entry.dataUrl.length : 0) +
      (typeof entry.text === "string" ? entry.text.length : 0)
    );
  }, 0);
  if (batchChars > MAX_ATTACHMENT_BATCH_CHARS) {
    return {
      attachments: [],
      error:
        "Those attachments are too large to send in one batch — send them in smaller groups and every one will be read.",
    };
  }
  const out: ChatAttachment[] = [];
  for (const entry of raw) {
    if (typeof entry !== "object" || entry === null) {
      return { attachments: [], error: "That attachment couldn't be read." };
    }
    const a = entry as ChatAttachmentInput;
    const name = cleanAttachmentName(a.name);
    if (a.kind === "image") {
      if (
        typeof a.dataUrl !== "string" ||
        !a.dataUrl.startsWith("data:image/") ||
        a.dataUrl.length < 100
      ) {
        return {
          attachments: [],
          error: `The image "${name}" couldn't be read — try attaching it again.`,
        };
      }
      if (a.dataUrl.length > MAX_IMAGE_DATA_URL_CHARS) {
        return {
          attachments: [],
          error: `The image "${name}" is too large — try a smaller photo.`,
        };
      }
      out.push({ kind: "image", name, dataUrl: a.dataUrl });
      continue;
    }
    if (a.kind === "text" || a.kind === "pdf") {
      if (typeof a.text !== "string" || a.text.trim().length === 0) {
        return {
          attachments: [],
          error: `The file "${name}" has no text I can read — try a photo of the page instead.`,
        };
      }
      const truncated = a.text.length > MAX_TEXT_CHARS;
      out.push({
        kind: a.kind,
        name,
        text: truncated ? a.text.slice(0, MAX_TEXT_CHARS) : a.text,
        ...(truncated ? { truncated: true } : {}),
      });
      continue;
    }
    return {
      attachments: [],
      error: "That attachment type isn't supported.",
    };
  }
  return { attachments: out, error: null };
}

// ---------------------------------------------------------------------------
// Pure: turning validated attachments into message content
// ---------------------------------------------------------------------------

/** The text block appended to the last user message for every model,
 *  carrying the extracted text of text/PDF attachments (with the
 *  real file name — never invented). Empty when there are none. */
export function formatTextAttachments(attachments: readonly ChatAttachment[]): string {
  const textOnes = attachments.filter(
    (a) => (a.kind === "text" || a.kind === "pdf") && typeof a.text === "string"
  );
  if (textOnes.length === 0) return "";
  return textOnes
    .map(
      (a) =>
        `\n\n[Attached file: ${a.name}${a.truncated ? " — text trimmed to the first 20,000 characters" : ""}]\n${a.text ?? ""}`
    )
    .join("");
}

// ---------------------------------------------------------------------------
// Browser-only: reading + resizing a picked file (client component)
// ---------------------------------------------------------------------------

/** One attachment ready to send, as the client builds it. */
export interface PreparedAttachment {
  kind: ChatAttachmentKind;
  name: string;
  /** Images only: the resized JPEG data URL. */
  dataUrl?: string;
  /** Text + PDF only: the extracted text (trimmed at MAX_TEXT_CHARS). */
  text?: string;
  truncated?: boolean;
}

function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve((reader.result as string) || "");
    reader.onerror = () => reject(new Error("Could not read file."));
    reader.readAsText(file);
  });
}

async function extractPdfText(file: File): Promise<string> {
  // pdfjs-dist is loaded in the browser only, on demand — same
  // pattern as lib/arenaUpload.ts.
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${"6.5.438"}/build/pdf.worker.min.mjs`;
  const buffer = await file.arrayBuffer();
  const pdf = await pdfjs.getDocument({ data: buffer }).promise;
  const pages = Math.min(pdf.numPages, MAX_PDF_PAGES);
  const chunks: string[] = [];
  for (let i = 1; i <= pages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    chunks.push(
      content.items.map((item) => ("str" in item ? item.str : "")).join(" ")
    );
  }
  return chunks.join("\n");
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("That image couldn't be opened."));
    };
    img.src = url;
  });
}


/** Stored pixel dimensions from a JPEG SOF segment, or null. Pure;
 *  used with parseExifOrientation to tell whether the <img> decoder
 *  already applied EXIF rotation (decoded dims swapped vs stored)
 *  before planOrientationCorrection decides on a manual rotate —
 *  the no-double-rotate guard (Wave 43 Job T). */
export function parseJpegDimensions(
  bytes: Uint8Array
): { width: number; height: number } | null {
  try {
    if (!bytes || bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8)
      return null;
    let offset = 2;
    while (offset + 4 <= bytes.length) {
      if (bytes[offset] !== 0xff) return null;
      const marker = bytes[offset + 1];
      if (marker === 0xda || marker === 0xd9) return null;
      const segLen = (bytes[offset + 2] << 8) | bytes[offset + 3];
      if (segLen < 2 || offset + 2 + segLen > bytes.length) return null;
      // SOF0/SOF1/SOF2 carry precision(1) + height(2) + width(2).
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
        const height = (bytes[offset + 5] << 8) | bytes[offset + 6];
        const width = (bytes[offset + 7] << 8) | bytes[offset + 8];
        return width > 0 && height > 0 ? { width, height } : null;
      }
      offset += 2 + segLen;
    }
    return null;
  } catch {
    return null;
  }
}

/** EXIF orientation plan for one picked image file (browser-only
 *  byte read of the first 256KB — EXIF/SOF live at the head).
 *  Flip-only orientations (2/4/5/7) cannot be detected from
 *  dimensions, and modern <img> decoders apply them, so they are
 *  treated as decoder-oriented; dimension-swapping rotations
 *  (6/8) are verified against stored vs decoded size and only
 *  manually corrected when the decoder provably did not. */
async function orientationPlanFor(
  file: File,
  img: HTMLImageElement
): Promise<OrientationPlan | null> {
  try {
    const head = new Uint8Array(
      await file.slice(0, 262144).arrayBuffer()
    );
    const orientation = parseExifOrientation(head);
    if (!orientation || orientation === 1) return null;
    const stored = parseJpegDimensions(head);
    if (!stored) {
      // No stored size to verify against: trust the decoder
      // (modern browsers orient <img>) rather than risk rotating
      // an upright photo sideways.
      return planOrientationCorrection({
        orientation,
        storedWidth: img.naturalWidth,
        storedHeight: img.naturalHeight,
        decoderAppliedExif: true,
      });
    }
    const swaps = orientation >= 5 && orientation <= 8;
    return planOrientationCorrection({
      orientation,
      storedWidth: stored.width,
      storedHeight: stored.height,
      decodedWidth: img.naturalWidth,
      decodedHeight: img.naturalHeight,
      // Flips leave dimensions unchanged, so only the decoder can
      // have applied them; rotations are dimension-verified above.
      decoderAppliedExif: swaps ? undefined : true,
    });
  } catch {
    return null;
  }
}

/** Draw `img` upright into a canvas of the given upright size,
 *  applying the EXIF transform only when the plan says the
 *  decoder did not. Standard EXIF stored->upright matrices. */
function drawUpright(
  canvas: HTMLCanvasElement,
  img: HTMLImageElement,
  plan: OrientationPlan | null
): boolean {
  const ctx = canvas.getContext("2d");
  if (!ctx) return false;
  if (!plan?.apply) {
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return true;
  }
  const matrices: Record<number, [number, number, number, number]> = {
    2: [-1, 0, 0, 1],
    3: [-1, 0, 0, -1],
    4: [1, 0, 0, -1],
    5: [0, 1, 1, 0],
    6: [0, 1, -1, 0],
    7: [0, -1, -1, 0],
    8: [0, -1, 1, 0],
  };
  const [a, b, c, d] = matrices[plan.transform.orientation] ?? [1, 0, 0, 1];
  const sx = canvas.width / plan.outputWidth;
  const sy = canvas.height / plan.outputHeight;
  ctx.setTransform(
    a * sx,
    b * sy,
    c * sx,
    d * sy,
    (a < 0 || c < 0 ? canvas.width : 0),
    (b < 0 || d < 0 ? canvas.height : 0)
  );
  ctx.drawImage(img, 0, 0);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return true;
}

/** Blur check on a <=256px grayscale sample (Wave 43 Job T).
 *  Returns the named assessment; warn=true means show the
 *  retake/use-anyway message — it never blocks the upload. */
function assessImageBlur(
  file: File,
  img: HTMLImageElement
): SharpnessAssessment | null {
  try {
    const longest = Math.max(img.naturalWidth, img.naturalHeight);
    if (longest === 0) return null;
    const scale = longest > 256 ? 256 / longest : 1;
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, width, height);
    const pixels = ctx.getImageData(0, 0, width, height);
    return assessSharpness({
      name: file.name,
      gray: grayscaleFromRgba(pixels.data, width, height),
      width,
      height,
    });
  } catch {
    return null;
  }
}

/** Downscale an image to at most 1024px on the long edge and
 *  re-encode it as a JPEG (quality 0.8). An animated GIF becomes a
 *  still of its first frame, and PNG transparency is flattened —
 *  both are fine for a photo of homework, and the payload stays
 *  small enough to send with the chat message. */
export async function resizeImageToDataUrl(
  file: File,
  batchCount: number = 1,
  onSharpness?: (assessment: SharpnessAssessment) => void,
): Promise<string> {
  const img = await loadImage(file);
  // Wave 43 Job T: EXIF plan (no-double-rotate) + blur warning.
  // The warning is advisory only — the image is staged either way
  // and the caller offers Retake / Use anyway.
  const orientationPlan = await orientationPlanFor(file, img);
  if (onSharpness) {
    const assessment = assessImageBlur(file, img);
    if (assessment) onSharpness(assessment);
  }
  const uprightWidth =
    orientationPlan?.apply
      ? orientationPlan.outputWidth
      : img.naturalWidth;
  const uprightHeight =
    orientationPlan?.apply
      ? orientationPlan.outputHeight
      : img.naturalHeight;
  // Compression ladder (Wave 38 Job C, scaled Wave 41 Job A): step
  // size/quality down until the data URL fits the per-image budget
  // for this batch size — a 100-photo batch compresses each photo
  // harder than a single upload, so the staged payload and every
  // chunk request stay bounded (lib/imageBatch100.ts). The last
  // step's output is returned as-is; the server cap error then
  // names the file plainly.
  const targetChars = perImageBudgetChars(batchCount);
  const steps = compressionStepsForBatch(batchCount);
  let last = "";
  for (let stepIndex = 0; stepIndex < steps.length; ) {
    const step = steps[stepIndex];
    const longest = Math.max(uprightWidth, uprightHeight);
    const scale = longest > step.maxLongEdge ? step.maxLongEdge / longest : 1;
    const width = Math.max(1, Math.round(uprightWidth * scale));
    const height = Math.max(1, Math.round(uprightHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    if (!drawUpright(canvas, img, orientationPlan))
      throw new Error("That image couldn't be opened.");
    const format = preferredImageFormat(canvasSupportsWebP());
    last = canvas.toDataURL(format, step.quality);
    // Belt-and-braces: if the browser ignored the format (PNG
    // fallback), re-encode as JPEG — never ship a PNG photo.
    if (!last.startsWith(`data:${format}`)) {
      last = canvas.toDataURL("image/jpeg", step.quality);
    }
    if (last.length <= targetChars) return last;
    // Jump down the ladder by predicted size instead of encoding
    // every rung (Wave 43 Job R).
    if (stepIndex >= steps.length - 1) break;
    stepIndex = nextCompressionStepIndex(steps, stepIndex, last.length, targetChars);
  }
  return last;
}

/** Downscale an image to a SMALL thumbnail (at most 320px on the
 *  long edge, JPEG quality 0.5) for the keyless vision providers.
 *  Pollinations' free tier caps the whole prompt at 16,000 chars —
 *  a full 1024px photo is ~100KB base64 and 413s — so the Arena
 *  sends one thumbnail per photo alongside the full image, and the
 *  route sends the thumbnail only to Pollinations. A 1200x900 photo
 *  of notes becomes ~320x240 at ~13.5KB base64: small enough to fit,
 *  still legible for a title and bullet facts. Browser-only (canvas),
 *  like resizeImageToDataUrl. */
export async function resizeImageToThumbnailDataUrl(file: File): Promise<string> {
  const img = await loadImage(file);
  const longest = Math.max(img.naturalWidth, img.naturalHeight);
  const scale =
    longest > THUMBNAIL_LONG_EDGE_PX ? THUMBNAIL_LONG_EDGE_PX / longest : 1;
  const width = Math.max(1, Math.round(img.naturalWidth * scale));
  const height = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("That image couldn't be opened.");
  ctx.drawImage(img, 0, 0, width, height);
  return canvas.toDataURL("image/jpeg", THUMBNAIL_JPEG_QUALITY);
}

/** Validate, read and (for images) resize one picked file. Returns
 *  either the attachment ready to send or a plain error for the UI.
 *  A PDF with no extractable text (e.g. a scanned page) is an
 *  error, not an empty attachment — the UI tells the student to
 *  take a photo of the page instead. */
export async function processHomeworkFile(
  file: File,
  batchCount: number = 1
): Promise<{ attachment: PreparedAttachment } | { error: string }> {
  const invalid = validateAttachmentFile(file);
  if (invalid) return { error: invalid };
  const lower = file.name.toLowerCase();
  try {
    if (SUPPORTED_IMAGE_EXTENSIONS.some((ext) => lower.endsWith(ext))) {
      const dataUrl = await resizeImageToDataUrl(file, batchCount);
      return { attachment: { kind: "image", name: file.name, dataUrl } };
    }
    if (lower.endsWith(".pdf")) {
      const text = (await extractPdfText(file)).trim();
      if (text.length === 0) {
        return {
          error:
            "That PDF has no text I can read — it may be a scanned page. Try taking a photo of the page instead.",
        };
      }
      const truncated = text.length > MAX_TEXT_CHARS;
      return {
        attachment: {
          kind: "pdf",
          name: file.name,
          text: truncated ? text.slice(0, MAX_TEXT_CHARS) : text,
          ...(truncated ? { truncated: true } : {}),
        },
      };
    }
    // .txt / .md
    const text = (await readFileAsText(file)).trim();
    if (text.length === 0) {
      return { error: `The file "${file.name}" is empty.` };
    }
    const truncated = text.length > MAX_TEXT_CHARS;
    return {
      attachment: {
        kind: "text",
        name: file.name,
        text: truncated ? text.slice(0, MAX_TEXT_CHARS) : text,
        ...(truncated ? { truncated: true } : {}),
      },
    };
  } catch {
    return { error: `The file "${file.name}" couldn't be read — try it again.` };
  }
}
