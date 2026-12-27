/**
 * Wave 81 — voice notes + textbook photo inside the guide generator
 * (ideas 3 + 4, Aarav's placement: in the generate-a-guide section).
 *
 * Pure state/payload logic for components/VoicePhotoGuideInputs.tsx.
 * The AI itself is never faked here: voice goes to the existing
 * /api/transcribe route (real provider chain, honest 502 when no
 * provider accepts audio), photos go to the existing
 * /api/extract-images vision chain via extractImagesInChunks. This
 * module only decides labels, blocks appended to the notes field,
 * timer formatting, and honest permission/error copy.
 */

/** A voice note is "explain it in your own words" — 5 minutes is
 *  plenty and keeps the recording well under /api/transcribe's
 *  20 MB cap. Recording auto-stops at the cap; the UI says so. */
export const MAX_VOICE_NOTE_SECONDS = 300;

/** Textbook pages per read. The chunked extractor can do far more,
 *  but this panel is "photo of a page" — a small, legible set. The
 *  main Upload files button still takes 100+ photos. */
export const MAX_TEXTBOOK_PAGES = 8;

export type VoiceNotePhase =
  | "idle"
  | "recording"
  | "recorded"
  | "transcribing"
  | "transcribed"
  | "dictating"
  | "error";

export function formatRecordTime(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(s / 60);
  const rest = s % 60;
  return `${m}:${String(rest).padStart(2, "0")}`;
}

/** True when the recording timer has hit the cap and must stop. */
export function voiceNoteAtCap(elapsedSeconds: number): boolean {
  return elapsedSeconds >= MAX_VOICE_NOTE_SECONDS;
}

/** The labelled block appended to the notes field, so the student
 *  (and the guide's Sources) can see where the text came from. */
export function voiceNoteBlock(transcript: string): string {
  return `--- Voice note transcript (check it — transcription can mishear words) ---\n${transcript.trim()}`;
}

export function textbookPhotoBlock(extractedText: string): string {
  return `--- Read from textbook photo(s) (check it against the page) ---\n${extractedText.trim()}`;
}

/** Append a block to existing notes without clobbering or doubling
 *  blank lines. Empty block = notes unchanged. */
export function appendNotesBlock(existing: string, block: string): string {
  const cleanBlock = block.trim();
  if (!cleanBlock) return existing;
  const cleanExisting = existing.trim();
  return cleanExisting ? `${cleanExisting}\n\n${cleanBlock}` : cleanBlock;
}

/** Honest microphone error copy per DOMException name. Never claims
 *  a recording happened when it didn't. */
export function micErrorMessage(errorName: string | undefined): string {
  switch (errorName) {
    case "NotAllowedError":
    case "SecurityError":
      return "Microphone permission was blocked. Allow the microphone in your browser's site settings, then tap Record again — or upload an audio file instead.";
    case "NotFoundError":
    case "OverconstrainedError":
      return "No microphone was found on this device. Plug one in, or upload an audio file instead.";
    case "NotReadableError":
      return "The microphone is busy in another app or tab. Close that, then tap Record again.";
    default:
      return "Couldn't start the microphone. Check the browser permission, or upload an audio file instead.";
  }
}

export function cameraErrorMessage(errorName: string | undefined): string {
  switch (errorName) {
    case "NotAllowedError":
    case "SecurityError":
      return "Camera permission was blocked. Allow the camera in your browser's site settings, or upload a photo of the page instead.";
    case "NotFoundError":
      return "No camera was found on this device. Upload a photo of the page instead.";
    default:
      return "Couldn't open the camera. Upload a photo of the page instead.";
  }
}

export interface PhotoPickCheck {
  accepted: number;
  message: string | null;
}

/** How many of the newly picked pages fit under the cap, with plain
 *  copy when some don't. Nothing is silently dropped. */
export function checkPhotoPick(
  alreadyStaged: number,
  picked: number,
): PhotoPickCheck {
  const room = Math.max(0, MAX_TEXTBOOK_PAGES - alreadyStaged);
  const accepted = Math.min(room, Math.max(0, picked));
  if (accepted < picked) {
    return {
      accepted,
      message: `This panel reads up to ${MAX_TEXTBOOK_PAGES} pages at a time, so ${picked - accepted} photo(s) weren't added. Use Upload files below for a bigger set.`,
    };
  }
  return { accepted, message: null };
}

export function isImageFile(file: { type: string; name: string }): boolean {
  return (
    file.type.startsWith("image/") ||
    /\.(png|jpe?g|webp|gif|heic|heif)$/i.test(file.name)
  );
}

/** Payload for the existing /api/transcribe route. */
export function transcribePayload(
  audioDataUrl: string,
  mimeType: string,
  fileName: string,
): { audio: string; mimeType: string; fileName: string } {
  return {
    audio: audioDataUrl,
    mimeType: mimeType.startsWith("audio/") ? mimeType : "audio/webm",
    fileName: fileName || "voice note",
  };
}

/** Can the student send this text into the guide yet? */
export function canUseExtractedText(text: string): boolean {
  return text.trim().length >= 20;
}

export const SHORT_TEXT_HINT =
  "That's very short — add a bit more (or check the reading) so the guide has enough to build from.";
