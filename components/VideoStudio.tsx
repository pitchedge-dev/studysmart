"use client";

import { useEffect, useRef, useState } from "react";
import { BookOpen, Clapperboard, Download, Loader2, Play, Swords, Upload } from "lucide-react";
import type { AgeTierId } from "@/lib/ageTier";
import ExplainerPlayer from "@/components/ExplainerPlayer";
import {
  EXPLAINER_STYLES,
  sceneDurationSeconds,
  totalVideoSeconds,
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
 * Download Video (.webm): MediaRecorder captures the animated
 * canvas. Honest limit, stated in the UI: the download captures the
 * ANIMATION only — the spoken narration cannot be recorded from
 * speech synthesis by the browser, so the downloaded video is
 * silent. "Turn Video Into Flashcards" builds flip cards from the
 * scenes; "Launch Battle Arena From This Video" hands the script to
 * the Arena via the parent. XP on watch-to-end, via onWatchComplete.
 *
 * Live provider APIs only — no custom video model is built here.
 */
export default function VideoStudio({
  onWatchComplete,
  onLaunchArena,
  /** Age & grade tier (Batch 4, B8) — shapes the narration tone. */
  ageTier,
}: {
  onWatchComplete?: () => void;
  onLaunchArena?: (topic: string, content: string) => void;
  ageTier?: AgeTierId;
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

  function handleFile(file: File | undefined) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result ?? "");
      setNotes((prev) => [prev.trim(), `--- From file: ${file.name} ---\n${text.slice(0, 20000)}`].filter(Boolean).join("\n\n"));
    };
    reader.onerror = () => setError(`Could not read ${file.name}.`);
    if (/\.pdf$/i.test(file.name)) {
      setError("PDFs need text extraction — paste the text, or upload a .txt / .md file.");
      return;
    }
    reader.readAsText(file);
  }

  function turnIntoFlashcards() {
    if (!scenes) return;
    setFlashcards(
      scenes.map((s) => ({ front: s.title, back: s.onScreenText || s.narration }))
    );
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
      setDownloadNote("Downloaded video is silent — the browser can't record the spoken narration. Captions are baked into the animation.");
      setRecording(false);
    };
    setRecording(true);
    setDownloadNote("Recording the animation… play the video to capture it.");
    recorder.start();
    // Draw each scene onto the canvas for its spoken duration.
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      recorder.stop();
      return;
    }
    const W = canvas.width;
    const H = canvas.height;
    for (const scene of scenes) {
      const dur = sceneDurationSeconds(scene.narration) * 1000;
      const started = Date.now();
      while (Date.now() - started < dur) {
        const grad = ctx.createLinearGradient(0, 0, W, H);
        grad.addColorStop(0, "#4f46e5");
        grad.addColorStop(0.55, "#7c3aed");
        grad.addColorStop(1, "#db2777");
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = "#ffffff";
        ctx.textAlign = "center";
        ctx.font = "bold 34px sans-serif";
        wrapText(ctx, scene.onScreenText || scene.title, W / 2, H / 2 - 20, W - 80, 42);
        ctx.font = "20px sans-serif";
        ctx.fillStyle = "rgba(255,255,255,0.85)";
        wrapText(ctx, scene.title, W / 2, H - 60, W - 80, 26);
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
          <button type="button" onClick={() => fileInputRef.current?.click()} className="btn-secondary">
            <Upload className="h-4 w-4" /> Import notes file (.txt / .md)
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".txt,.md"
            className="hidden"
            onChange={(e) => handleFile(e.target.files?.[0])}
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
            About {Math.round(totalVideoSeconds(scenes))}s · {scenes.length} scenes · Voice: your browser's speech
            synthesis (live TTS) · Watch to the end to earn XP.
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
