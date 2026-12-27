/** Wave 81 voice/photo guide inputs logic. Run: npx tsx lib/voicePhotoGuide.test.ts */
import assert from "node:assert";
import {
  appendNotesBlock,
  canUseExtractedText,
  cameraErrorMessage,
  checkPhotoPick,
  formatRecordTime,
  isImageFile,
  MAX_TEXTBOOK_PAGES,
  MAX_VOICE_NOTE_SECONDS,
  micErrorMessage,
  textbookPhotoBlock,
  transcribePayload,
  voiceNoteAtCap,
  voiceNoteBlock,
} from "./voicePhotoGuide";

// Timer
assert.equal(formatRecordTime(0), "0:00");
assert.equal(formatRecordTime(9), "0:09");
assert.equal(formatRecordTime(75), "1:15");
assert.equal(formatRecordTime(300), "5:00");
assert.equal(formatRecordTime(-4), "0:00");
assert.equal(voiceNoteAtCap(MAX_VOICE_NOTE_SECONDS - 1), false);
assert.equal(voiceNoteAtCap(MAX_VOICE_NOTE_SECONDS), true);

// Blocks + append (never clobbers existing notes)
assert.ok(voiceNoteBlock("  mitochondria make ATP ").includes("mitochondria make ATP"));
assert.ok(voiceNoteBlock("x").startsWith("--- Voice note transcript"));
assert.ok(textbookPhotoBlock("  page text ").includes("page text"));
assert.equal(appendNotesBlock("", "block"), "block");
assert.equal(appendNotesBlock("my notes", "block"), "my notes\n\nblock");
assert.equal(appendNotesBlock("my notes", "   "), "my notes");
assert.equal(appendNotesBlock("  my notes  ", " block "), "my notes\n\nblock");

// Honest permission copy
assert.ok(micErrorMessage("NotAllowedError").includes("blocked"));
assert.ok(micErrorMessage("NotFoundError").includes("No microphone"));
assert.ok(micErrorMessage("NotReadableError").includes("busy"));
assert.ok(micErrorMessage(undefined).includes("upload an audio file"));
assert.ok(cameraErrorMessage("NotAllowedError").includes("upload a photo"));
assert.ok(cameraErrorMessage("NotFoundError").includes("No camera"));

// Photo cap: nothing silently dropped
assert.deepEqual(checkPhotoPick(0, 3), { accepted: 3, message: null });
assert.equal(checkPhotoPick(0, MAX_TEXTBOOK_PAGES + 2).accepted, MAX_TEXTBOOK_PAGES);
assert.ok(checkPhotoPick(0, MAX_TEXTBOOK_PAGES + 2).message?.includes("weren't added"));
assert.equal(checkPhotoPick(MAX_TEXTBOOK_PAGES, 1).accepted, 0);
assert.equal(isImageFile({ type: "image/jpeg", name: "page" }), true);
assert.equal(isImageFile({ type: "", name: "page.HEIC" }), true);
assert.equal(isImageFile({ type: "application/pdf", name: "page.pdf" }), false);

// Transcribe payload matches /api/transcribe's contract
assert.deepEqual(transcribePayload("data:audio/webm;base64,AA", "audio/webm", "voice note"), {
  audio: "data:audio/webm;base64,AA",
  mimeType: "audio/webm",
  fileName: "voice note",
});
assert.equal(transcribePayload("data:audio/mp4;base64,AA", "", "").mimeType, "audio/webm");

// Short text guard
assert.equal(canUseExtractedText("too short"), false);
assert.equal(canUseExtractedText("a full sentence of real notes here"), true);

console.log("voicePhotoGuide: all assertions passed");
