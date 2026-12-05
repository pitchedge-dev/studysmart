"use client";

import { useEffect, useRef, useState } from "react";
import { Captions, Pause, Play, SkipForward } from "lucide-react";
import {
  EXPLAINER_SPEEDS,
  sceneCaptions,
  sceneDurationSeconds,
  totalVideoSeconds,
  type ExplainerScene,
} from "@/lib/videoExplainer";

/**
 * ExplainerPlayer — shared player for the Video Studio (Batch 3,
 * item 10) and in-guide mini-videos.
 *
 * Renders each scene as an animated slide (kinetic text + callout),
 * speaks the narration with the browser's speech synthesis (live
 * TTS — no audio file, no server key), and shows closed captions
 * synced to the scene timing. Play/Pause, speeds 0.75×/1×/1.25×/1.5×,
 * clickable scene chapters. `onWatchComplete` fires only when the
 * last scene finishes — that is when XP is awarded by the caller.
 *
 * Download (MediaRecorder canvas capture) lives in VideoStudio,
 * which owns the script; this player is playback-only.
 */
export default function ExplainerPlayer({
  title,
  scenes,
  onWatchComplete,
}: {
  title: string;
  scenes: ExplainerScene[];
  onWatchComplete?: () => void;
}) {
  const [sceneIndex, setSceneIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<number>(1);
  const [showCaptions, setShowCaptions] = useState(true);
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const sceneTimerRef = useRef<number | null>(null);
  const progressTimerRef = useRef<number | null>(null);
  const doneRef = useRef(false);
  const onWatchCompleteRef = useRef(onWatchComplete);
  onWatchCompleteRef.current = onWatchComplete;

  const total = totalVideoSeconds(scenes);
  const captions = sceneCaptions(scenes);
  const scene = scenes[Math.min(sceneIndex, scenes.length - 1)];

  function stopTimers() {
    if (sceneTimerRef.current !== null) window.clearTimeout(sceneTimerRef.current);
    if (progressTimerRef.current !== null) window.clearInterval(progressTimerRef.current);
    sceneTimerRef.current = null;
    progressTimerRef.current = null;
  }

  function speakScene(index: number, rate: number) {
    if (!("speechSynthesis" in window)) {
      setVoiceNote("This browser has no speech synthesis, so the video plays silently — the captions still show the narration.");
      return;
    }
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(scenes[index].narration);
    utter.rate = rate;
    window.speechSynthesis.speak(utter);
  }

  function playFrom(index: number) {
    if (scenes.length === 0) return;
    doneRef.current = false;
    setSceneIndex(index);
    setPlaying(true);
    speakScene(index, speed);
    const startElapsed = captions[index].start;
    const startedAt = Date.now();
    setProgress(startElapsed);
    stopTimers();
    progressTimerRef.current = window.setInterval(() => {
      const elapsed = startElapsed + (Date.now() - startedAt) / 1000;
      setProgress(Math.min(total, elapsed));
      if (elapsed >= total) {
        stopTimers();
        window.speechSynthesis?.cancel();
        setPlaying(false);
        if (!doneRef.current) {
          doneRef.current = true;
          onWatchCompleteRef.current?.();
        }
      }
    }, 250);
    const dur = sceneDurationSeconds(scenes[index].narration) * 1000;
    sceneTimerRef.current = window.setTimeout(() => {
      if (index + 1 < scenes.length) playFrom(index + 1);
      else {
        stopTimers();
        window.speechSynthesis?.cancel();
        setPlaying(false);
        if (!doneRef.current) {
          doneRef.current = true;
          onWatchCompleteRef.current?.();
        }
      }
    }, dur);
  }

  function pause() {
    stopTimers();
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    setPlaying(false);
  }

  useEffect(() => {
    return () => {
      stopTimers();
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (scenes.length === 0) return null;

  const currentCaption = captions[Math.min(sceneIndex, captions.length - 1)];

  return (
    <div className="overflow-hidden rounded-2xl border border-ink-200 bg-ink-900 text-white dark:border-ink-700">
      {/* Animated scene slide */}
      <div
        key={sceneIndex}
        className="relative flex min-h-[240px] flex-col items-center justify-center gap-3 px-6 py-8 text-center"
        style={{ background: "linear-gradient(135deg, #4f46e5 0%, #7c3aed 55%, #db2777 100%)" }}
      >
        <p className="animate-fade-up text-[11px] font-bold uppercase tracking-[0.2em] text-white/70">
          Scene {sceneIndex + 1} of {scenes.length} · {scene.title}
        </p>
        <p className="animate-fade-up max-w-md text-2xl font-extrabold leading-tight sm:text-3xl">
          {scene.onScreenText}
        </p>
        <p className="animate-fade-up max-w-md rounded-full bg-black/25 px-4 py-1.5 text-sm font-semibold text-white/90">
          🎬 {scene.visual}
        </p>
      </div>

      {/* Captions */}
      {showCaptions && (
        <div className="bg-black/80 px-4 py-3 text-center text-sm font-medium leading-relaxed text-white">
          {currentCaption.text}
        </div>
      )}
      {voiceNote && <p className="bg-amber-500/20 px-4 py-2 text-center text-xs font-medium text-amber-200">{voiceNote}</p>}

      {/* Controls */}
      <div className="flex flex-wrap items-center gap-2 bg-ink-950 px-4 py-3">
        {playing ? (
          <button type="button" onClick={pause} className="rounded-full bg-white px-4 py-2 text-sm font-bold text-ink-900" aria-label="Pause">
            <Pause className="inline h-4 w-4" /> Pause
          </button>
        ) : (
          <button type="button" onClick={() => playFrom(sceneIndex)} className="rounded-full bg-white px-4 py-2 text-sm font-bold text-ink-900" aria-label="Play">
            <Play className="inline h-4 w-4" /> Play
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            if (sceneIndex + 1 < scenes.length) {
              pause();
              playFrom(sceneIndex + 1);
            }
          }}
          className="rounded-full bg-white/10 px-3 py-2 text-xs font-bold text-white"
        >
          <SkipForward className="inline h-3.5 w-3.5" /> Next scene
        </button>
        <div className="flex items-center gap-1" role="group" aria-label="Playback speed">
          {EXPLAINER_SPEEDS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => {
                setSpeed(s);
                if (playing) playFrom(sceneIndex);
              }}
              className={`rounded-full px-2.5 py-1 text-xs font-bold ${speed === s ? "bg-white text-ink-900" : "bg-white/10 text-white"}`}
            >
              {s}×
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => setShowCaptions((v) => !v)}
          className={`ml-auto rounded-full px-3 py-1.5 text-xs font-bold ${showCaptions ? "bg-white text-ink-900" : "bg-white/10 text-white"}`}
          aria-pressed={showCaptions}
        >
          <Captions className="inline h-4 w-4" /> Captions
        </button>
      </div>

      {/* Progress + chapters */}
      <div className="bg-ink-950 px-4 pb-4">
        <div className="h-1.5 overflow-hidden rounded-full bg-white/15" aria-hidden>
          <div className="h-full rounded-full bg-white transition-all" style={{ width: `${total > 0 ? (progress / total) * 100 : 0}%` }} />
        </div>
        <p className="mt-1 text-[11px] font-medium text-white/60">
          {title} · about {Math.round(total)}s · {playing ? "Playing" : "Paused"}
        </p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {scenes.map((s, i) => (
            <button
              key={i}
              type="button"
              onClick={() => {
                pause();
                playFrom(i);
              }}
              className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${
                i === sceneIndex ? "bg-white text-ink-900" : "bg-white/10 text-white hover:bg-white/20"
              }`}
            >
              {i + 1}. {s.title}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
