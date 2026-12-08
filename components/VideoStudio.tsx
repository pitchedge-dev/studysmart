"use client";

import { useEffect, useRef, useState } from "react";
import { BookOpen, Clapperboard, Download, Loader2, Play, Swords, Upload } from "lucide-react";
import type { AgeTierId } from "@/lib/ageTier";
import ExplainerPlayer from "@/components/ExplainerPlayer";
import { processHomeworkFile } from "@/lib/homeworkUploads";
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
 * Import notes / a topic / PDF text / photos (photos are read by the
 * syllabus/vision path only when the student pastes text — the
 * explainer itself is built from text), pick an education level and
 * a style, and generate a playable narrated animated explainer:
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
 * Photos cannot be read into a video — the explainer is built from
 * text — so an image picked here is refused with a plain message
 * rather than silently ignored.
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
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  async function generate() {
    if ((!topic.trim() && !notes.trim()) || loading) return;
    setLoading(true);
    setError(null);
    setScenes(null);
    setFlashcards(null);
    setDownloadUrl(null);
    setDownloadNote(null);
    try {
      const res = await fetch("/api/video-explainer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ topic: topic.trim(), notes: notes.trim(), educationLevel: educationLevel || undefined, style, ageTier }),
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

  /** Import a notes file: PDF text is extracted in the browser via
   *  the homework-file path (lib/homeworkUploads.ts —
   *  processHomeworkFile), .txt / .md are read as text. A PDF with
   *  no extractable text is refused with a plain message, and a
   *  photo is refused too — the explainer is built from text, so
   *  an image has nothing to contribute here. */
  async function handleFile(file: File | undefined) {
    if (!file || importBusy) return;
    setImportBusy(true);
    setError(null);
    try {
      const result = await processHomeworkFile(file);
      if ("error" in result) {
        setError(result.error);
        return;
      }
      const attachment = result.attachment;
      if (attachment.kind === "image") {
        setError(
          "Photos can't be read into a video — the explainer is built from text. Attach a PDF or a .txt / .md file, or paste the text."
        );
        return;
      }
      const text = attachment.text ?? "";
      setNotes((prev) =>
        [
          prev.trim(),
          `--- From file: ${attachment.name}${attachment.truncated ? " (text trimmed to the first 20,000 characters)" : ""} ---\n${text}`,
        ]
          .filter(Boolean)
          .join("\n\n")
      );
    } finally {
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
   *  the UI says so, honestly. */
  async function downloadVideo() {
    if (!scenes || scenes.length === 0 || recording) return;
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
      const blob = new Blob(chunks, { type: "video/webm" });
      const url = URL.createObjectURL(blob);
      setDownloadUrl(url);
      setDownloadNote("Downloaded video is silent — the browser can't record the spoken narration. Captions are baked into the animation. It saves as .webm only — the browser can't convert the recording to .mp4.");
      setRecording(false);
    };
    setRecording(true);
    setDownloadNote("Recording the animation… play the video to capture it.");
    recorder.start();
    // Draw each scene onto the canvas for its spoken duration —
    // one genuinely animated frame per tick (see drawSceneFrame),
    // paced by the same timing the player uses.
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      recorder.stop();
      return;
    }
    const conceptTitleBefore = (index: number): string => {
      for (let i = index - 1; i >= 0; i -= 1) {
        if (!isPracticeScene(scenes[i])) return scenes[i].title;
      }
      return title;
    };
    for (let s = 0; s < scenes.length; s += 1) {
      const scene = scenes[s];
      const dur = sceneDurationSeconds(scene.narration, scene) * 1000;
      const started = Date.now();
      const label = isPracticeScene(scene)
        ? `Quick check · after "${conceptTitleBefore(s)}"`
        : `Scene ${s + 1} of ${scenes.length} · ${scene.title}`;
      while (Date.now() - started < dur) {
        drawSceneFrame(ctx, scene, downloadFrameAt(scene, Date.now() - started), label);
        await new Promise((r) => window.setTimeout(r, 100));
      }
    }
    recorder.stop();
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
    return () => {
      if (downloadUrl) URL.revokeObjectURL(downloadUrl);
    };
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
          <button type="button" onClick={generate} disabled={loading || (!topic.trim() && !notes.trim())} className="btn-primary">
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
            {loading ? "Making your video…" : "Generate explainer video"}
          </button>
          <button type="button" onClick={() => fileInputRef.current?.click()} className="btn-secondary" disabled={importBusy}>
            <Upload className="h-4 w-4" /> {importBusy ? "Reading file…" : "Import notes file (.txt / .md / .pdf)"}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".txt,.md,.pdf"
            className="hidden"
            onChange={(e) => {
              void handleFile(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </div>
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
          <ExplainerPlayer title={title} scenes={scenes} onWatchComplete={onWatchComplete} />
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
            <button type="button" onClick={downloadVideo} disabled={recording} className="btn-secondary text-xs">
              <Download className="h-4 w-4" /> {recording ? "Recording…" : "Download Video (.webm)"}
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
