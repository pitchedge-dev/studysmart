"use client";

/**
 * Wave 81 — voice notes + textbook photo, INSIDE the generate-a-guide
 * section (ideas 3 + 4; Aarav: "Implement 3, 4 in the generate a
 * guide section").
 *
 * Voice: record yourself explaining the topic (timer, playback,
 * re-record) → the existing /api/transcribe AI route turns it into
 * text → the transcript lands in an editable box → Add to notes, or
 * Add & generate through the normal guide pipeline (20+ questions).
 * If the AI providers can't take audio, the route says so honestly
 * and we offer the browser's own speech recognition, labelled as
 * exactly that. Nothing is ever faked from silence.
 *
 * Photo: take/upload a photo of a textbook page → the existing
 * vision extraction chain (/api/extract-images, same one the 100+
 * photo upload uses) reads the text → shown editable → Add to
 * notes, or Add & generate. Unreadable pages are named, not guessed.
 */

import { useEffect, useRef, useState } from "react";
import {
  Camera,
  ImagePlus,
  Loader2,
  Mic,
  Plus,
  RotateCcw,
  Square,
  Upload,
  Wand2,
  X,
} from "lucide-react";
import { extractImagesInChunks } from "@/lib/extractImagesClient";
import { resizeImageToDataUrl } from "@/lib/homeworkUploads";
import {
  appendNotesBlock,
  canUseExtractedText,
  checkPhotoPick,
  formatRecordTime,
  isImageFile,
  MAX_TEXTBOOK_PAGES,
  MAX_VOICE_NOTE_SECONDS,
  micErrorMessage,
  SHORT_TEXT_HINT,
  textbookPhotoBlock,
  transcribePayload,
  voiceNoteAtCap,
  voiceNoteBlock,
  type VoiceNotePhase,
} from "@/lib/voicePhotoGuide";

interface Props {
  disabled?: boolean;
  /** Append a labelled block to the notes field above. */
  onAddNotes: (block: string) => void;
  /** Append the block AND generate through the normal pipeline. */
  onGenerateWith: (block: string) => void;
}

interface StagedPage {
  name: string;
  dataUrl: string;
}

type SpeechRecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  onresult:
    | ((event: {
        resultIndex: number;
        results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
      }) => void)
    | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
};

function speechRecognitionCtor(): (new () => SpeechRecognitionLike) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export default function VoicePhotoGuideInputs({
  disabled,
  onAddNotes,
  onGenerateWith,
}: Props) {
  // ---- Voice note state ----
  const [phase, setPhase] = useState<VoiceNotePhase>("idle");
  const [elapsed, setElapsed] = useState(0);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [transcript, setTranscript] = useState("");
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  const [offerDictation, setOfferDictation] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const blobRef = useRef<Blob | null>(null);
  const blobNameRef = useRef("voice note");
  const timerRef = useRef<number | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);

  // ---- Textbook photo state ----
  const [pages, setPages] = useState<StagedPage[]>([]);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoText, setPhotoText] = useState("");
  const [photoNote, setPhotoNote] = useState<string | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
      streamRef.current?.getTracks().forEach((t) => t.stop());
      recognitionRef.current?.stop();
      if (audioUrl) URL.revokeObjectURL(audioUrl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function stopTimer() {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }

  function discardRecording() {
    stopTimer();
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    recorderRef.current = null;
    chunksRef.current = [];
    blobRef.current = null;
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    setAudioUrl(null);
    setElapsed(0);
  }

  async function startRecording() {
    setVoiceNote(null);
    setOfferDictation(false);
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      setPhase("error");
      setVoiceNote(
        "This browser can't record audio here. Upload an audio file instead" +
          (speechRecognitionCtor()
            ? ", or use browser dictation below."
            : "."),
      );
      setOfferDictation(Boolean(speechRecognitionCtor()));
      return;
    }
    discardRecording();
    setTranscript("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const rec = new MediaRecorder(stream);
      chunksRef.current = [];
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      rec.onstop = () => {
        stopTimer();
        stream.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        const blob = new Blob(chunksRef.current, {
          type: rec.mimeType || "audio/webm",
        });
        if (blob.size === 0) {
          setPhase("error");
          setVoiceNote(
            "That recording came out empty — nothing was captured. Try recording again, a little closer to the microphone.",
          );
          return;
        }
        blobRef.current = blob;
        blobNameRef.current = "voice note";
        setAudioUrl(URL.createObjectURL(blob));
        setPhase("recorded");
      };
      recorderRef.current = rec;
      rec.start();
      setElapsed(0);
      setPhase("recording");
      const startedAt = Date.now();
      timerRef.current = window.setInterval(() => {
        const secs = Math.floor((Date.now() - startedAt) / 1000);
        setElapsed(secs);
        if (voiceNoteAtCap(secs)) {
          setVoiceNote(
            `Stopped at ${formatRecordTime(MAX_VOICE_NOTE_SECONDS)} — that's the voice-note limit. Play it back, then transcribe it.`,
          );
          recorderRef.current?.stop();
        }
      }, 250);
    } catch (err) {
      setPhase("error");
      setVoiceNote(
        micErrorMessage(err instanceof DOMException ? err.name : undefined),
      );
      setOfferDictation(Boolean(speechRecognitionCtor()));
    }
  }

  function stopRecording() {
    recorderRef.current?.stop();
  }

  async function transcribeBlob(blob: Blob, name: string) {
    setPhase("transcribing");
    setVoiceNote(null);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () =>
          reject(new Error("Could not read the audio file."));
        reader.readAsDataURL(blob);
      });
      const res = await fetch("/api/transcribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          transcribePayload(dataUrl, blob.type || "audio/webm", name),
        ),
      });
      const data = (await res.json().catch(() => null)) as {
        transcript?: string;
        note?: string;
        error?: string;
      } | null;
      if (!res.ok) {
        throw new Error(
          data?.error ?? "Couldn't transcribe that recording right now.",
        );
      }
      if (!data?.transcript?.trim()) {
        setPhase("recorded");
        setVoiceNote(
          data?.note ??
            "The recording came back empty — it may be silent, or too quiet to hear. Play it back to check, then re-record if needed.",
        );
        return;
      }
      setTranscript(data.transcript.trim());
      setPhase("transcribed");
      setVoiceNote(
        "Here's what we heard — fix any misheard words, then add it to your notes.",
      );
    } catch (err) {
      setPhase(blobRef.current ? "recorded" : "error");
      setVoiceNote(
        err instanceof Error
          ? err.message
          : "Couldn't transcribe that recording right now.",
      );
      // Honest fallback: the browser's own speech recognition,
      // labelled as such — never passed off as the AI route.
      setOfferDictation(Boolean(speechRecognitionCtor()));
    }
  }

  function startDictation() {
    const Ctor = speechRecognitionCtor();
    if (!Ctor) return;
    setVoiceNote(null);
    setOfferDictation(false);
    const recognition = new Ctor();
    recognition.lang = navigator.language || "en-US";
    recognition.continuous = true;
    recognition.interimResults = false;
    recognition.onresult = (event) => {
      let added = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (result.isFinal) added += `${result[0].transcript.trim()} `;
      }
      if (added.trim()) {
        setTranscript((prev) => appendNotesBlock(prev, added.trim()).replace(/\n\n/g, " "));
      }
    };
    recognition.onerror = (event) => {
      setPhase("error");
      setVoiceNote(
        event.error === "not-allowed" || event.error === "service-not-allowed"
          ? micErrorMessage("NotAllowedError")
          : "Browser dictation stopped with an error. Your text so far is kept below — you can type the rest, or upload an audio file.",
      );
    };
    recognition.onend = () => {
      setPhase((prev) => (prev === "dictating" ? "transcribed" : prev));
    };
    recognitionRef.current = recognition;
    try {
      recognition.start();
      setPhase("dictating");
      setVoiceNote(
        "Listening with your browser's speech recognition (not StudySMART's AI — it can mishear). Speak, then tap Stop dictating.",
      );
    } catch {
      setPhase("error");
      setVoiceNote("Browser dictation couldn't start. Upload an audio file instead.");
    }
  }

  function stopDictation() {
    recognitionRef.current?.stop();
    setPhase("transcribed");
  }

  // ---- Textbook photo ----
  async function addPages(files: FileList | null) {
    if (!files || files.length === 0) return;
    setPhotoNote(null);
    const picked = Array.from(files);
    const images = picked.filter(isImageFile);
    if (images.length < picked.length) {
      setPhotoNote(
        "Only photos can be read here — the other file(s) weren't added. Use Upload files below for PDFs and documents.",
      );
    }
    const check = checkPhotoPick(pages.length, images.length);
    if (check.message) setPhotoNote(check.message);
    const accepted = images.slice(0, check.accepted);
    if (accepted.length === 0) return;
    setPhotoBusy(true);
    try {
      const staged: StagedPage[] = [];
      const blurNotes: string[] = [];
      for (const file of accepted) {
        const dataUrl = await resizeImageToDataUrl(
          file,
          pages.length + accepted.length,
          (assessment) => {
            if (assessment.warn && assessment.message) {
              blurNotes.push(assessment.message);
            }
          },
        );
        staged.push({ name: file.name, dataUrl });
      }
      setPages((prev) => [...prev, ...staged]);
      if (blurNotes.length > 0) {
        setPhotoNote(
          `${blurNotes.join(" ")} You can still try reading it, or remove it and retake the photo.`,
        );
      }
    } catch {
      setPhotoNote(
        "That photo couldn't be opened. Try a JPG or PNG photo of the page.",
      );
    } finally {
      setPhotoBusy(false);
    }
  }

  async function readPages() {
    if (pages.length === 0 || photoBusy) return;
    setPhotoBusy(true);
    setPhotoNote(null);
    try {
      const result = await extractImagesInChunks(pages, { purpose: "notes" });
      if (result.accounting.included === 0 || !result.text.trim()) {
        setPhotoNote(
          "That page couldn't be read — it may be blurry, cropped, or the reading helpers are busy. Retake it flat and well-lit, or try again in a moment. Nothing was guessed.",
        );
        return;
      }
      setPhotoText(result.text.trim());
      const unread = result.accounting.errors.map((e) => e.name);
      setPhotoNote(
        unread.length > 0
          ? `Read ${result.accounting.included} of ${pages.length} page(s). Couldn't read: ${unread.join(", ")}. Check the text against the page, fix anything wrong, then add it to your notes.`
          : "Here's the text we read — check it against the page, fix anything wrong, then add it to your notes.",
      );
    } catch (err) {
      setPhotoNote(
        err instanceof Error
          ? err.message
          : "That page couldn't be read right now. Try again in a moment.",
      );
    } finally {
      setPhotoBusy(false);
    }
  }

  const voiceBusy = phase === "transcribing";
  const transcriptReady = canUseExtractedText(transcript);
  const photoReady = canUseExtractedText(photoText);

  return (
    <div className="mt-4 grid gap-3 md:grid-cols-2">
      {/* ---- Voice note ---- */}
      <section id="voice-note-guide"
        aria-label="Voice note to study guide"
        className="rounded-2xl border border-ink-100 bg-white p-4 shadow-sm"
      >
        <h3 className="flex items-center gap-2 text-sm font-extrabold tracking-tight text-ink-900">
          <Mic className="h-4 w-4 text-brand-600" aria-hidden />
          🎙️ Voice note → guide
        </h3>
        <p className="mt-1 text-xs leading-relaxed text-ink-500">
          Explain the topic out loud in your own words. We transcribe it,
          you check it, and it becomes your notes for the guide + quiz.
        </p>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          {phase === "recording" ? (
            <button
              type="button"
              onClick={stopRecording}
              className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2 text-sm font-bold text-rose-700 shadow-sm transition hover:bg-rose-100"
            >
              <Square className="h-4 w-4" aria-hidden />
              Stop · {formatRecordTime(elapsed)} / {formatRecordTime(MAX_VOICE_NOTE_SECONDS)}
            </button>
          ) : phase === "dictating" ? (
            <button
              type="button"
              onClick={stopDictation}
              className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2 text-sm font-bold text-rose-700 shadow-sm transition hover:bg-rose-100"
            >
              <Square className="h-4 w-4" aria-hidden />
              Stop dictating
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void startRecording()}
              disabled={disabled || voiceBusy}
              className="btn-secondary min-h-10 px-3.5 py-2 text-sm disabled:opacity-60"
            >
              <Mic className="h-4 w-4 text-brand-600" aria-hidden />
              {phase === "recorded" || phase === "transcribed"
                ? "Re-record"
                : "Record voice note"}
            </button>
          )}
          <input
            ref={audioInputRef}
            type="file"
            accept="audio/*,.mp3,.wav,.m4a,.ogg,.webm"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              discardRecording();
              blobRef.current = file;
              blobNameRef.current = file.name;
              setAudioUrl(URL.createObjectURL(file));
              setPhase("recorded");
              setVoiceNote(`Loaded “${file.name}” — play it back, then transcribe it.`);
            }}
          />
          <button
            type="button"
            onClick={() => audioInputRef.current?.click()}
            disabled={disabled || voiceBusy || phase === "recording"}
            className="btn-secondary min-h-10 px-3.5 py-2 text-sm disabled:opacity-60"
          >
            <Upload className="h-4 w-4 text-brand-600" aria-hidden />
            Upload audio
          </button>
          {phase === "recording" && (
            <span className="text-xs font-bold text-rose-600" role="status">
              ● Recording… explain it like you're teaching a friend.
            </span>
          )}
        </div>

        {audioUrl && phase !== "recording" && (
          <div className="mt-3">
            {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
            <audio controls src={audioUrl} className="w-full" aria-label="Play back your voice note" />
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() =>
                  blobRef.current &&
                  void transcribeBlob(blobRef.current, blobNameRef.current)
                }
                disabled={disabled || voiceBusy}
                className="btn-primary min-h-10 px-3.5 py-2 text-sm disabled:opacity-60"
              >
                {voiceBusy ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                ) : (
                  <Wand2 className="h-4 w-4" aria-hidden />
                )}
                {voiceBusy ? "Transcribing…" : "Transcribe it"}
              </button>
              <button
                type="button"
                onClick={() => {
                  discardRecording();
                  setTranscript("");
                  setPhase("idle");
                  setVoiceNote(null);
                }}
                disabled={voiceBusy}
                className="btn-secondary min-h-10 px-3.5 py-2 text-sm disabled:opacity-60"
              >
                <RotateCcw className="h-4 w-4" aria-hidden />
                Discard
              </button>
            </div>
          </div>
        )}

        {offerDictation && phase !== "dictating" && (
          <button
            type="button"
            onClick={startDictation}
            disabled={disabled}
            className="btn-secondary mt-3 min-h-10 px-3.5 py-2 text-sm disabled:opacity-60"
          >
            <Mic className="h-4 w-4 text-brand-600" aria-hidden />
            Use browser dictation instead
          </button>
        )}

        {(phase === "transcribed" || phase === "dictating" || transcript) && (
          <div className="mt-3">
            <label
              htmlFor="voice-note-transcript"
              className="text-xs font-bold text-ink-700"
            >
              Your transcript (editable)
            </label>
            <textarea
              id="voice-note-transcript"
              value={transcript}
              onChange={(e) => setTranscript(e.target.value)}
              rows={4}
              placeholder="Your words will appear here…"
              className="input mt-1 resize-y leading-relaxed"
            />
            {transcript.trim() && !transcriptReady && (
              <p className="mt-1 text-xs font-medium text-ink-500">{SHORT_TEXT_HINT}</p>
            )}
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={disabled || !transcriptReady}
                onClick={() => {
                  onAddNotes(voiceNoteBlock(transcript));
                  setVoiceNote("Added to your notes above. Press Generate when you're ready.");
                }}
                className="btn-secondary min-h-10 px-3.5 py-2 text-sm disabled:opacity-60"
              >
                <Plus className="h-4 w-4" aria-hidden />
                Add to notes
              </button>
              <button
                type="button"
                disabled={disabled || !transcriptReady}
                onClick={() => onGenerateWith(voiceNoteBlock(transcript))}
                className="btn-primary min-h-10 px-3.5 py-2 text-sm disabled:opacity-60"
              >
                <Wand2 className="h-4 w-4" aria-hidden />
                Add &amp; generate guide
              </button>
            </div>
          </div>
        )}
        {voiceNote && (
          <p className="mt-2 text-xs font-medium leading-relaxed text-ink-600" role="status">
            {voiceNote}
          </p>
        )}
      </section>

      {/* ---- Textbook photo ---- */}
      <section
        id="textbook-photo-guide" aria-label="Photo of a textbook page to study guide"
        className="rounded-2xl border border-ink-100 bg-white p-4 shadow-sm"
      >
        <h3 className="flex items-center gap-2 text-sm font-extrabold tracking-tight text-ink-900">
          <Camera className="h-4 w-4 text-brand-600" aria-hidden />
          📖 Textbook photo → guide
        </h3>
        <p className="mt-1 text-xs leading-relaxed text-ink-500">
          Snap a page of your textbook (up to {MAX_TEXTBOOK_PAGES} pages). We
          read the text, you check it, and it becomes your notes.
        </p>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => {
              void addPages(e.target.files);
              e.target.value = "";
            }}
          />
          <button
            type="button"
            onClick={() => cameraInputRef.current?.click()}
            disabled={disabled || photoBusy}
            className="btn-secondary min-h-10 px-3.5 py-2 text-sm disabled:opacity-60"
          >
            <Camera className="h-4 w-4 text-brand-600" aria-hidden />
            Take photo
          </button>
          <input
            ref={photoInputRef}
            type="file"
            accept="image/*,.png,.jpg,.jpeg,.webp,.heic"
            multiple
            className="hidden"
            onChange={(e) => {
              void addPages(e.target.files);
              e.target.value = "";
            }}
          />
          <button
            type="button"
            onClick={() => photoInputRef.current?.click()}
            disabled={disabled || photoBusy}
            className="btn-secondary min-h-10 px-3.5 py-2 text-sm disabled:opacity-60"
          >
            <ImagePlus className="h-4 w-4 text-brand-600" aria-hidden />
            Upload photo
          </button>
          {pages.length > 0 && (
            <button
              type="button"
              onClick={() => void readPages()}
              disabled={disabled || photoBusy}
              className="btn-primary min-h-10 px-3.5 py-2 text-sm disabled:opacity-60"
            >
              {photoBusy ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <Wand2 className="h-4 w-4" aria-hidden />
              )}
              {photoBusy
                ? "Reading page…"
                : `Read text from ${pages.length} page${pages.length === 1 ? "" : "s"}`}
            </button>
          )}
        </div>

        {pages.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2">
            {pages.map((page, i) => (
              <div key={`${page.name}-${i}`} className="relative">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={page.dataUrl}
                  alt={`Textbook page ${i + 1}: ${page.name}`}
                  className="h-20 w-20 rounded-xl border border-ink-200 object-cover shadow-sm"
                />
                <button
                  type="button"
                  aria-label={`Remove page ${i + 1}`}
                  onClick={() =>
                    setPages((prev) => prev.filter((_, idx) => idx !== i))
                  }
                  className="absolute -right-1.5 -top-1.5 rounded-full bg-ink-900 p-2 text-white shadow-md transition hover:bg-rose-600"
                >
                  <X className="h-3.5 w-3.5" aria-hidden />
                </button>
              </div>
            ))}
          </div>
        )}

        {photoText && (
          <div className="mt-3">
            <label
              htmlFor="textbook-photo-text"
              className="text-xs font-bold text-ink-700"
            >
              Text we read (editable)
            </label>
            <textarea
              id="textbook-photo-text"
              value={photoText}
              onChange={(e) => setPhotoText(e.target.value)}
              rows={5}
              className="input mt-1 resize-y leading-relaxed"
            />
            {!photoReady && (
              <p className="mt-1 text-xs font-medium text-ink-500">{SHORT_TEXT_HINT}</p>
            )}
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={disabled || !photoReady}
                onClick={() => {
                  onAddNotes(textbookPhotoBlock(photoText));
                  setPhotoNote("Added to your notes above. Press Generate when you're ready.");
                }}
                className="btn-secondary min-h-10 px-3.5 py-2 text-sm disabled:opacity-60"
              >
                <Plus className="h-4 w-4" aria-hidden />
                Add to notes
              </button>
              <button
                type="button"
                disabled={disabled || !photoReady}
                onClick={() => onGenerateWith(textbookPhotoBlock(photoText))}
                className="btn-primary min-h-10 px-3.5 py-2 text-sm disabled:opacity-60"
              >
                <Wand2 className="h-4 w-4" aria-hidden />
                Add &amp; generate guide
              </button>
            </div>
          </div>
        )}
        {photoNote && (
          <p className="mt-2 text-xs font-medium leading-relaxed text-ink-600" role="status">
            {photoNote}
          </p>
        )}
      </section>
    </div>
  );
}
