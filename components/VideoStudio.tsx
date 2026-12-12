"use client";

import { useEffect, useRef, useState } from "react";
import { BookOpen, Clapperboard, Download, Loader2, Play, Swords, Upload } from "lucide-react";
import type { AgeTierId } from "@/lib/ageTier";
import ExplainerPlayer from "@/components/ExplainerPlayer";
import {
  processHomeworkFile,
  type PreparedAttachment,
} from "@/lib/homeworkUploads";
import {
  batchErrorMessage,
  processFilesInBatch,
  type BatchProgress,
} from "@/lib/imageUploadBatch";
import UploadProgressBar from "@/components/UploadProgressBar";
import {
  ExtractionProgressBar,
  StagedImagesSummary,
} from "@/components/ImageBatchStatus";
import {
  extractImagesInChunks,
  type ExtractionProgress,
} from "@/lib/extractImagesClient";
import { includedImagesCopy } from "@/lib/imageBatch100";
import {
  downloadFrameAt,
  EXPLAINER_STYLES,
  isConceptScene,
  isPracticeScene,
  sceneDurationSeconds,
  totalVideoSeconds,
  visualStepsForScene,
  type DownloadFrame,
  type ExplainerScene,
  type ExplainerStyle,
} from "@/lib/videoExplainer";

/**
 * Video Studio (Batch 3, item 10) — standalone nav section.
 *
 * Import notes / a topic / PDF text / photos (photos are read in
 * chunks and their extracted text joins the notes), pick an
 * education level and a style, and generate a playable narrated animated explainer:
 * animated scenes, kinetic text, callouts, synced AI voiceover via
 * the browser's speech synthesis (live TTS), Chromebook-friendly
 * (no install, no heavy files).
 *
 * Importing a file reuses the homework-file path
 * (lib/homeworkUploads.ts — processHomeworkFile): a PDF's text is
 * extracted in the browser with pdfjs-dist (first 20 pages,
 * 20,000 chars), a .txt / .md file is read as text, and a PDF with
 * no extractable text (e.g. a scanned page) is refused with a plain
 * message telling the student to take a photo of the page instead.
 * Photos ARE read into a video (Wave 41 Job A): 100+ images are
 * staged, read in chunks via /api/extract-images, and the combined
 * extracted text joins the notes the explainer is built from —
 * every photo contributes, failures are named.
 * (Wave 11 Job 3): each concept scene is drawn step by step with
 * a labeled visual, narration uses the browser's most natural
 * voice (with a picker in the player when the browser offers a
 * choice of voices — see ExplainerPlayer), and after every concept
 * there is a small practice problem the student answers before
 * the next concept begins.
 *
 * Download Video (.webm): MediaRecorder captures the animated
 * canvas. Honest limit, stated in the UI: the download captures the
 * ANIMATION only — the spoken narration cannot be recorded from
 * speech synthesis by the browser, so the downloaded video is
 * silent — and it saves as .webm only: the browser cannot convert
 * the recording to .mp4, so no .mp4 download is offered or
 * promised anywhere in this file. (Wave 17 Job 3: before this
 * wave the canvas loop redrew the IDENTICAL static frame every
 * 100ms, so the downloaded video was a static slide per scene —
 * now each tick draws a real frame from downloadFrameAt(): the
 * key phrase slides in, steps fade in one at a time, an accent
 * glow sweeps across, and a progress bar fills.)
 *
 * (Wave 17 Job 2): the narration speaks human — the script is
 * written and rewritten for spoken delivery (contractions,
 * direct address, no stiff openers) and the player speaks it
 * one sentence at a time with a real pause between ideas.
 * "Turn Video Into Flashcards"
 * builds flip cards from the scenes; "Launch Battle Arena From
 * This Video" hands the script to the Arena via the parent. XP on
 * watch-to-end, via onWatchComplete.
 *
 * Live provider APIs only — no custom video model is built here.
 */
export default function VideoStudio({
  onWatchComplete,
  onLaunchArena,
  /** Age & grade tier (Batch 4, B8) — shapes the narration tone. */
  ageTier,
  /** Wave 15 Job 4 — imported text from the bookmarklet (/import):
   *  pre-fill the topic and notes once per new import. The guard ref
   *  below means a later re-render with the same values never wipes
   *  the student's own edits. */
  initialTopic,
  initialNotes,
}: {
  onWatchComplete?: () => void;
  onLaunchArena?: (topic: string, content: string) => void;
  ageTier?: AgeTierId;
  initialTopic?: string;
  initialNotes?: string;
}) {
  const [topic, setTopic] = useState("");
  const [notes, setNotes] = useState("");
  const [educationLevel, setEducationLevel] = useState("");
  const [style, setStyle] = useState<ExplainerStyle>("quick");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [scenes, setScenes] = useState<ExplainerScene[] | null>(null);
  const [notesOnly, setNotesOnly] = useState(false);
  const [flashcards, setFlashcards] = useState<Array<{ front: string; back: string }> | null>(null);
  const [flipped, setFlipped] = useState<number | null>(null);
  const [recording, setRecording] = useState(false);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [downloadNote, setDownloadNote] = useState<string | null>(null);
  /** Wave 21 Job C — the recording lifecycle, and why it is refs
   *  and not just the `recording` state:
   *
   *  THE BREAK (Dec 8 re-test): the download never materialised.
   *  downloadVideo() started a MediaRecorder and then ran its own
   *  fixed-duration draw loop (~139s for the Photosynthesis video)
   *  that had NOTHING to do with the player. The .webm was gated
   *  on recorder.onstop, which only fires via recorder.stop(),
   *  which only ran at the END of that loop. Watching the video to
   *  the end — or tapping the player's "Finish video" — could never
   *  reach it: the player and the recorder ran on separate clocks,
   *  so a playthrough with skipped scenes finished long before the
   *  loop did, the button sat on "Recording…" with nothing the
   *  student could do, and any throw in the loop (or an unmount)
   *  stranded it there forever — recorder.stop() never ran, no
   *  download, no recovery.
   *
   *  The fix couples the recorder to the video instead of the wall
   *  clock: the loop is abortable (stopRecordingRef, checked every
   *  tick), the recorder is always stopped in a finally (so a throw
   *  can never strand it on "Recording…"), and THREE finish paths
   *  all land on the same stop — the player ending or "Finish
   *  video" (handleWatchComplete below), the Download button while
   *  recording (now "Finish recording & save .webm", enabled — it
   *  finishes the recording instead of sitting disabled), and the
   *  loop's own end. Skipping scenes cannot break it any more:
   *  skipping only moves the player, and the player finishing is
   *  itself a finish path. recordingRef mirrors the state so the
   *  async loop and the player callback can read it without a
   *  stale closure; recorderRef owns the live MediaRecorder so
   *  any path can stop it exactly once. */
  const recorderRef = useRef<MediaRecorder | null>(null);
  const stopRecordingRef = useRef(false);
  const recordingRef = useRef(false);
  const aliveRef = useRef(true);
  /** Wave 15 Job 4 — apply a bookmarklet import once per new value. */
  const appliedInitialRef = useRef({ topic: "", notes: "" });
  useEffect(() => {
    const nextTopic = initialTopic ?? "";
    const nextNotes = initialNotes ?? "";
    if (
      nextTopic === appliedInitialRef.current.topic &&
      nextNotes === appliedInitialRef.current.notes
    ) {
      return;
    }
    appliedInitialRef.current = { topic: nextTopic, notes: nextNotes };
    if (nextTopic) setTopic(nextTopic);
    if (nextNotes) setNotes(nextNotes);
  }, [initialTopic, initialNotes]);
  /** A picked file is being read (PDF text extraction is async). */
  const [importBusy, setImportBusy] = useState(false);
  // Wave 41 Job A — staged photos (100+), read in chunks at
  // generate time; progress + accounting shown plainly.
  const [stagedImages, setStagedImages] = useState<
    Array<{ name: string; dataUrl: string }>
  >([]);
  const [uploadProgress, setUploadProgress] = useState<BatchProgress | null>(null);
  const [extractionProgress, setExtractionProgress] =
    useState<ExtractionProgress | null>(null);
  const [imageIncludedNote, setImageIncludedNote] = useState<string | null>(null);
  const extractionCacheRef = useRef<{
    key: string;
    text: string;
    note: string;
    included: number;
  } | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  async function generate() {
    if ((!topic.trim() && !notes.trim() && stagedImages.length === 0) || loading) return;
    setLoading(true);
    setError(null);
    setScenes(null);
    setFlashcards(null);
    setDownloadUrl(null);
    setDownloadNote(null);
    try {
      // Wave 41 Job A: read every staged photo in chunks; the
      // combined text joins the notes. Cached so regenerating the
      // same set doesn't re-read 100 photos.
      let effectiveNotes = notes.trim();
      if (stagedImages.length > 0) {
        const cacheKey = stagedImages
          .map((i) => `${i.name}:${i.dataUrl.length}`)
          .join("|");
        let cached = extractionCacheRef.current;
        if (cached?.key !== cacheKey) {
          const extracted = await extractImagesInChunks(stagedImages, {
            purpose: "notes",
            onProgress: setExtractionProgress,
          });
          setExtractionProgress(null);
          cached = {
            key: cacheKey,
            text: extracted.text,
            note: includedImagesCopy(extracted.accounting),
            included: extracted.accounting.included,
          };
          extractionCacheRef.current = cached;
        }
        setImageIncludedNote(cached.note);
        if (cached.included === 0 && !topic.trim() && !effectiveNotes) {
          setError(cached.note);
          return;
        }
        effectiveNotes = [effectiveNotes, cached.text]
          .filter(Boolean)
          .join("\n\n--- Read from your photos ---\n");
      }
      const res = await fetch("/api/video-explainer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ topic: topic.trim(), notes: effectiveNotes, educationLevel: educationLevel || undefined, style, ageTier }),
      });
      const data = (await res.json()) as { title?: string; scenes?: ExplainerScene[]; notesOnly?: boolean; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Couldn't make the video.");
      setTitle(data.title ?? topic.trim());
      setScenes(data.scenes ?? []);
      setNotesOnly(Boolean(data.notesOnly));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't make the video.");
    } finally {
      setLoading(false);
    }
  }

  /** Import notes files and/or photos (Wave 41 Job A): PDF/.txt/.md
   *  text joins the notes; photos (100+ welcome) are staged and read
   *  in chunks at generate time. Every picked file is staged or
   *  plainly errored — none silently dropped. */
  async function handleFiles(files: FileList | null) {
    if (!files || files.length === 0 || importBusy) return;
    setImportBusy(true);
    setError(null);
    try {
      const incoming = Array.from(files);
      const batchCount =
        stagedImages.length +
        incoming.filter((f) => f.type.startsWith("image/")).length;
      const { values, errors } = await processFilesInBatch<
        File,
        PreparedAttachment
      >(
        incoming,
        async (file) => {
          const result = await processHomeworkFile(file, batchCount);
          return "error" in result
            ? { error: result.error }
            : { value: result.attachment };
        },
        setUploadProgress,
      );
      setUploadProgress(null);
      const newImages = values
        .filter((a) => a.kind === "image" && a.dataUrl)
        .map((a) => ({ name: a.name, dataUrl: a.dataUrl as string }));
      if (newImages.length > 0) {
        setStagedImages((prev) => [...prev, ...newImages]);
      }
      const textParts = values
        .filter((a) => a.kind !== "image" && a.text)
        .map(
          (a) =>
            `--- From file: ${a.name}${a.truncated ? " (text trimmed to the first 20,000 characters)" : ""} ---\n${a.text}`,
        );
      if (textParts.length > 0) {
        setNotes((prev) => [prev.trim(), ...textParts].filter(Boolean).join("\n\n"));
      }
      const notice = batchErrorMessage(errors);
      if (notice) setError(notice);
    } finally {
      setUploadProgress(null);
      setImportBusy(false);
    }
  }

  /** Flashcards come from the concept scenes only — the practice
   *  scenes are questions the student answers in the player, not
   *  cards to flip. */
  function turnIntoFlashcards() {
    if (!scenes) return;
    setFlashcards(
      scenes.filter(isConceptScene).map((s) => ({ front: s.title, back: s.onScreenText || s.narration }))
    );
  }

  /** Draw one animated frame of a scene onto the download canvas
   *  (Wave 17 Job 3). The frame comes from downloadFrameAt() in
   *  lib/videoExplainer.ts — the key phrase slides in from the
   *  right, steps fade in one at a time, an accent glow sweeps
   *  across the scene, and a progress bar fills along the bottom.
   *  Before this wave the loop redrew the identical static frame
   *  every 100ms, so the downloaded .webm was a static slide per
   *  scene; now the pixels genuinely change every tick. */
  function drawSceneFrame(
    ctx: CanvasRenderingContext2D,
    scene: ExplainerScene,
    frame: DownloadFrame,
    sceneLabel: string
  ) {
    const W = ctx.canvas.width;
    const H = ctx.canvas.height;
    const grad = ctx.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, "#4f46e5");
    grad.addColorStop(0.55, "#7c3aed");
    grad.addColorStop(1, "#db2777");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
    // Sweeping accent glow — the element that keeps moving for
    // the whole scene, looping every 2.4s.
    const glowX = frame.accentX * W;
    const glow = ctx.createRadialGradient(glowX, H * 0.45, 0, glowX, H * 0.45, 320);
    glow.addColorStop(0, "rgba(255,255,255,0.14)");
    glow.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
    // Scene label.
    ctx.globalAlpha = 1;
    ctx.fillStyle = "rgba(255,255,255,0.7)";
    ctx.textAlign = "center";
    ctx.font = "bold 20px sans-serif";
    ctx.fillText(sceneLabel, W / 2, 84);
    // Key phrase — slides in from the right and fades in over
    // the first 600ms. A practice scene shows its question.
    const keyText = isPracticeScene(scene)
      ? scene.question ?? scene.onScreenText
      : scene.onScreenText || scene.title;
    ctx.globalAlpha = frame.keyPhraseAlpha;
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 40px sans-serif";
    wrapText(ctx, keyText, W / 2 + frame.keyPhraseSlideX, H / 2 - 90, W - 160, 48);
    // Steps — one idea at a time, each fading in as it is
    // revealed, paced exactly like the player.
    const steps = isPracticeScene(scene) ? [] : visualStepsForScene(scene);
    ctx.font = "600 24px sans-serif";
    ctx.textAlign = "center";
    steps.slice(0, frame.visibleSteps).forEach((step, i) => {
      ctx.globalAlpha = frame.stepAlphas[i] ?? 0;
      ctx.fillStyle = "#ffffff";
      wrapText(ctx, `${i + 1}. ${step}`, W / 2, H / 2 + 10 + i * 64, W - 240, 32);
    });
    // Scene title, fading in just after the key phrase.
    ctx.globalAlpha = frame.titleAlpha;
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    ctx.font = "20px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(scene.title, W / 2, H - 76);
    // Progress bar across the scene.
    ctx.globalAlpha = 1;
    ctx.fillStyle = "rgba(255,255,255,0.25)";
    ctx.fillRect(80, H - 48, W - 160, 8);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(80, H - 48, (W - 160) * frame.progress, 8);
    ctx.globalAlpha = 1;
  }

  /** Download the animation as a silent .webm (MediaRecorder canvas
   *  capture). Narration cannot be captured from speech synthesis —
   *  the UI says so, honestly.
   *
   *  Wave 21 Job C — the recording FINISHES instead of running out
   *  a fixed clock (see the refs above): the draw loop aborts the
   *  moment stopRecordingRef is set, and the recorder is stopped in
   *  a finally, so the download is produced by any finish path —
   *  the video ending, "Finish video", the Finish-recording button,
   *  or the loop's own end — and never strands on "Recording…". */
  async function downloadVideo() {
    if (!scenes || scenes.length === 0 || recordingRef.current) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const stream = canvas.captureStream(30);
    let mime = "video/webm";
    if (typeof MediaRecorder !== "undefined" && !MediaRecorder.isTypeSupported(mime)) mime = "";
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    } catch {
      setDownloadNote("This browser can't record video — try Chrome on a Chromebook or computer.");
      return;
    }
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    recorder.onstop = () => {
      recorderRef.current = null;
      recordingRef.current = false;
      // The component may have unmounted while the recorder
      // stopped — never set state on a dead component.
      if (!aliveRef.current) return;
      if (chunks.length === 0) {
        setDownloadNote("The recording stopped before any frames were captured — press Download Video (.webm) and let it record for a moment, then finish it.");
      } else {
        const blob = new Blob(chunks, { type: "video/webm" });
        const url = URL.createObjectURL(blob);
        setDownloadUrl(url);
        setDownloadNote("Downloaded video is silent — the browser can't record the spoken narration. Captions are baked into the animation. It saves as .webm only — the browser can't convert the recording to .mp4.");
      }
      setRecording(false);
    };
    recorder.onerror = () => {
      // A recorder error must never strand the button on
      // "Recording…": abort the loop and clear the state; the
      // finally in the draw loop below stops the recorder.
      stopRecordingRef.current = true;
      recordingRef.current = false;
      if (aliveRef.current) {
        setDownloadNote("The recording hit a browser error and stopped — press Download Video (.webm) to try again.");
        setRecording(false);
      }
    };
    recorderRef.current = recorder;
    stopRecordingRef.current = false;
    recordingRef.current = true;
    setRecording(true);
    setDownloadNote("Recording the animation… it finishes when the video ends — or tap “Finish recording” below to save it now.");
    // A 250ms timeslice flushes data as it is captured, so a
    // stop at any moment still has the frames recorded so far.
    try {
      recorder.start(250);
    } catch {
      // start() itself refused (e.g. the stream ended) — clear
      // the state at once instead of stranding "Recording…".
      recorderRef.current = null;
      recordingRef.current = false;
      setRecording(false);
      setDownloadNote("This browser couldn't start recording video — try Chrome on a Chromebook or computer.");
      return;
    }
    try {
      // Draw each scene onto the canvas for its spoken duration —
      // one genuinely animated frame per tick (see drawSceneFrame),
      // paced by the same timing the player uses. The loop checks
      // the abort flag every tick: finishing the video (or the
      // Finish-recording button) stops the recording at once
      // instead of waiting out the whole video's length.
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const conceptTitleBefore = (index: number): string => {
        for (let i = index - 1; i >= 0; i -= 1) {
          if (!isPracticeScene(scenes[i])) return scenes[i].title;
        }
        return title;
      };
      for (let s = 0; s < scenes.length && !stopRecordingRef.current; s += 1) {
        const scene = scenes[s];
        const dur = sceneDurationSeconds(scene.narration, scene) * 1000;
        const started = Date.now();
        const label = isPracticeScene(scene)
          ? `Quick check · after "${conceptTitleBefore(s)}"`
          : `Scene ${s + 1} of ${scenes.length} · ${scene.title}`;
        while (!stopRecordingRef.current && Date.now() - started < dur) {
          drawSceneFrame(ctx, scene, downloadFrameAt(scene, Date.now() - started), label);
          await new Promise((r) => window.setTimeout(r, 100));
        }
      }
    } finally {
      // The one place the recorder is stopped: the loop ending, an
      // abort, or a throw in the draw code all land here, so the
      // download is produced (onstop) and "Recording…" can never
      // stick. stopRecorderSafely is a no-op when another finish
      // path already stopped it.
      stopRecorderSafely();
    }
  }

  /** Stop the live recorder, if one is recording — exactly once.
   *  onstop (above) is what produces the download and clears the
   *  state, so this only ever calls stop(); it never touches state
   *  itself. Safe to call from any finish path. */
  function stopRecorderSafely() {
    const recorder = recorderRef.current;
    if (!recorder) return;
    recorderRef.current = null;
    try {
      if (recorder.state === "recording") recorder.stop();
    } catch {
      // Already stopped, or the browser refused — the finally in
      // downloadVideo and the onstop handler still clear the state.
    }
  }

  /** Finish the recording NOW and produce the .webm from the frames
   *  captured so far: the Download button's job while recording,
   *  and what the player ending calls. The draw loop sees the abort
   *  flag on its next tick and its finally no-ops on the recorder
   *  this already stopped. */
  function finishRecording() {
    if (!recordingRef.current) return;
    stopRecordingRef.current = true;
    stopRecorderSafely();
  }

  /** The player ended — watched to the end, or "Finish video"
   *  tapped (ExplainerPlayer calls this exactly once). A recording
   *  in progress finishes with it: the .webm is produced instead
   *  of the recorder running on alone. Then the parent's own
   *  watch-complete (XP) runs as before. */
  function handleWatchComplete() {
    if (recordingRef.current) finishRecording();
    onWatchComplete?.();
  }

  function wrapText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxWidth: number, lineHeight: number) {
    const words = text.split(/\s+/);
    const lines: string[] = [];
    let line = "";
    for (const w of words) {
      const test = line ? `${line} ${w}` : w;
      if (ctx.measureText(test).width > maxWidth && line) {
        lines.push(line);
        line = w;
      } else {
        line = test;
      }
    }
    if (line) lines.push(line);
    lines.forEach((l, i) => ctx.fillText(l, x, y + i * lineHeight));
  }

  // Hidden render canvas for the download capture.
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      // Unmounting mid-recording: stop the recorder so it does
      // not keep capturing a detached canvas. onstop is guarded
      // by aliveRef, so no state is set on the dead component.
      stopRecorderSafely();
      if (downloadUrl) URL.revokeObjectURL(downloadUrl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [downloadUrl]);

  return (
    <div className="space-y-5">
      <div>
        <h2 className="flex items-center gap-2 text-xl font-extrabold tracking-tight text-ink-900">
          <Clapperboard className="h-6 w-6 text-brand-600" /> Video Studio
        </h2>
        <p className="mt-1 text-sm font-medium text-ink-500">
          Turn your notes into a narrated animated explainer — Quick 60-Second Recap, Deep-Dive Whiteboard, or
          Story-Analogy. Everything is generated fresh from your own notes; nothing is premade.
        </p>
      </div>

      <div className="card space-y-3 p-4 sm:p-5">
        <label className="block">
          <span className="text-sm font-bold text-ink-900">Topic</span>
          <input
            type="text"
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            placeholder="e.g. Photosynthesis, the French Revolution, quadratic equations…"
            className="mt-1 w-full rounded-xl border border-ink-200 px-3 py-2 text-sm font-medium"
          />
        </label>
        <label className="block">
          <span className="text-sm font-bold text-ink-900">Your notes (optional — the video is better with them)</span>
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={4}
            placeholder="Paste your class notes here…"
            className="mt-1 w-full rounded-xl border border-ink-200 px-3 py-2 text-sm font-medium"
          />
        </label>
        <div className="flex flex-wrap gap-3">
          <label className="flex-1">
            <span className="text-sm font-bold text-ink-900">Education level</span>
            <input
              type="text"
              value={educationLevel}
              onChange={(e) => setEducationLevel(e.target.value)}
              placeholder="e.g. 8th grade, AP Biology"
              className="mt-1 w-full rounded-xl border border-ink-200 px-3 py-2 text-sm font-medium"
            />
          </label>
          <label className="flex-1">
            <span className="text-sm font-bold text-ink-900">Style</span>
            <select
              value={style}
              onChange={(e) => setStyle(e.target.value as ExplainerStyle)}
              className="mt-1 w-full rounded-xl border border-ink-200 px-3 py-2 text-sm font-medium"
            >
              {EXPLAINER_STYLES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="text-xs font-medium text-ink-400">
          {EXPLAINER_STYLES.find((s) => s.id === style)?.description}
        </p>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={generate} disabled={loading || (!topic.trim() && !notes.trim() && stagedImages.length === 0)} className="btn-primary">
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
            {loading ? "Making your video…" : "Generate explainer video"}
          </button>
          <button type="button" onClick={() => fileInputRef.current?.click()} className="btn-secondary" disabled={importBusy}>
            <Upload className="h-4 w-4" /> {importBusy ? "Reading files…" : "Import notes or photos (.txt / .md / .pdf / images, 100+ OK)"}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".txt,.md,.pdf,image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              void handleFiles(e.target.files);
              e.target.value = "";
            }}
          />
        </div>
        <UploadProgressBar progress={uploadProgress} />
        <ExtractionProgressBar progress={extractionProgress} />
        <StagedImagesSummary images={stagedImages} />
        {stagedImages.length > 0 && (
          <p className="text-xs font-medium text-ink-500">
            {stagedImages.length} photo{stagedImages.length === 1 ? "" : "s"} staged
            {" — "}
            <button
              type="button"
              className="font-bold text-brand-700 underline-offset-2 hover:underline"
              onClick={() => setStagedImages([])}
            >
              remove all
            </button>
          </p>
        )}
        {imageIncludedNote && (
          <p className="text-xs font-semibold text-ink-600" role="status">
            {imageIncludedNote}
          </p>
        )}
        {error && <p className="text-sm font-medium text-red-600">{error}</p>}
      </div>

      {scenes && (
        <div className="space-y-4">
          {notesOnly && (
            <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm font-medium text-amber-800">
              No notes were supplied, so this video explains the topic at a general level — add your class notes for
              a video that matches your lesson.
            </p>
          )}
          {/* Wave 21 Job C: the player's watch-complete finishes an
              in-progress recording (handleWatchComplete) — watching
              to the end, or tapping "Finish video", produces the
              .webm instead of leaving the recorder running on its
              own clock. */}
          <ExplainerPlayer title={title} scenes={scenes} onWatchComplete={handleWatchComplete} />
          <p className="text-xs font-medium text-ink-400">
            About {Math.round(totalVideoSeconds(scenes))}s · {scenes.filter(isConceptScene).length} concepts, each
            followed by a quick practice question · Voice: your browser's most natural voice (change it in the
            player, when your browser offers a choice) · Watch to the end to earn XP.
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={turnIntoFlashcards} className="btn-secondary text-xs">
              <BookOpen className="h-4 w-4" /> Turn Video Into Flashcards
            </button>
            {onLaunchArena && (
              <button
                type="button"
                onClick={() =>
                  onLaunchArena(title, scenes.map((s) => `${s.title}: ${s.narration}`).join("\n"))
                }
                className="btn-secondary text-xs"
              >
                <Swords className="h-4 w-4" /> Launch Battle Arena From This Video
              </button>
            )}
            {/* Wave 21 Job C: while recording, this button FINISHES
                the recording and produces the .webm — it used to sit
                disabled as "Recording…" with nothing the student
                could do while the recorder ran out its own clock,
                and "Finish video" in the player could not reach it
                at all. */}
            <button
              type="button"
              onClick={recording ? finishRecording : downloadVideo}
              className="btn-secondary text-xs"
            >
              <Download className="h-4 w-4" /> {recording ? "Finish recording & save .webm" : "Download Video (.webm)"}
            </button>
          </div>
          {downloadNote && <p className="text-xs font-medium text-ink-500">{downloadNote}</p>}
          {downloadUrl && (
            <a href={downloadUrl} download={`${title || "explainer"}.webm`} className="btn-primary inline-flex text-xs">
              <Download className="h-4 w-4" /> Save your .webm video
            </a>
          )}
          {/* Hidden canvas the download recorder draws on. */}
          <canvas ref={canvasRef} width={1280} height={720} className="hidden" aria-hidden />
          {flashcards && (
            <div className="card p-4">
              <p className="text-sm font-bold text-ink-900">Flashcards from this video</p>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {flashcards.map((c, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => setFlipped(flipped === i ? null : i)}
                    className="rounded-xl border border-ink-200 p-3 text-left text-sm font-semibold text-ink-800 hover:border-brand-300"
                  >
                    {flipped === i ? c.back : c.front}
                    <span className="mt-1 block text-[11px] font-medium text-ink-400">
                      {flipped === i ? "Tap to see the question" : "Tap to flip"}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
