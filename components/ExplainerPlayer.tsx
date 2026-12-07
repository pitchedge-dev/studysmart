"use client";

import { useEffect, useRef, useState } from "react";
import { Captions, Check, Pause, Play, SkipForward, X } from "lucide-react";
import {
  describeVoiceChoice,
  naturalVoiceSettings,
  pickBestVoice,
  voiceRowState,
} from "@/lib/explainerVoice";
import {
  EXPLAINER_SPEEDS,
  isPracticeScene,
  sceneCaptions,
  sceneDurationSeconds,
  totalVideoSeconds,
  visualKindForScene,
  visualStepsForScene,
  type ExplainerScene,
} from "@/lib/videoExplainer";

/**
 * ExplainerPlayer — shared player for the Video Studio (Batch 3,
 * item 10) and in-guide mini-videos.
 *
 * (a) CLEAR ANIMATIONS (Wave 11 Job 3): each concept scene shows
 * one clear visual — the narration split into short steps
 * (visualStepsForScene), revealed ONE AT A TIME as the narration
 * reaches them, as numbered nodes joined by arrows, with the
 * current step highlighted. One slow fade when the scene changes
 * is the only motion; the old version animated the title, the
 * key phrase AND a "visual direction" pill all at once, and the
 * pill showed a production note ("a whiteboard sketch…") to the
 * student — that decorative noise is removed, and the key phrase
 * is bigger so it reads at a glance.
 *
 * (b) REALISTIC HUMAN VOICE (Wave 11 Job 3): narration uses the
 * browser's most natural voice (lib/explainerVoice.ts ranks the
 * voices the device actually offers — Google US English /
 * Microsoft natural voices first) at its own pace, with a voice
 * picker when several good voices exist. Honest limit, shown
 * under the player: there is no server TTS and no paid voice
 * service, so on a device with no natural voice the clearest
 * voice available is used and the label says so.
 *
 * (Wave 12 Fix 5): the voice row is ALWAYS shown — the old code
 * rendered the picker only when voices.length > 1, so on a
 * device/browser that offers one voice or none (e.g. the Linux
 * Chrome used for the preview re-test, which ships no speech
 * voices) the whole row vanished and the "pick another in the
 * player" promise in VideoStudio pointed at nothing. Now the row
 * shows a real <select> when there is a choice, the single
 * voice's name when there is only one, and an honest note while
 * voices load or when the device has none.
 *
 * (c) PRACTICE BETWEEN CONCEPTS (Wave 11 Job 3): after each
 * concept scene comes a practice scene about that same concept.
 * The video WAITS — no auto-advance — until the student answers
 * (multiple choice) or tries it and reveals the answer (recall
 * check), sees whether they were right and why, and taps
 * Continue. XP still fires only when the last scene finishes.
 *
 * (d) MORE VISUALS (Wave 11 Job 3): every concept scene draws a
 * labeled diagram from its own steps (step chain, cycle with a
 * return step, side-by-side comparison, or worked-example
 * layout for formulas) — never just narration + a caption.
 *
 * Play/Pause, speeds 0.75×/1×/1.25×/1.5×, clickable scene
 * chapters. Download (MediaRecorder canvas capture) lives in
 * VideoStudio; this player is playback-only.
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
  /** Voices the browser actually offers (loads async in Chrome). */
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  /** Whether this browser has speech synthesis at all. */
  const [speechSupported, setSpeechSupported] = useState(true);
  /** True once the browser has finished reporting its voices —
   *  needed to tell "still loading" apart from "none". */
  const [voicesReady, setVoicesReady] = useState(false);
  /** Name of the voice the student picked, or null for "best". */
  const [voiceName, setVoiceName] = useState<string | null>(null);
  /** Practice state for the current practice scene. */
  const [selectedOption, setSelectedOption] = useState<string | null>(null);
  const [answered, setAnswered] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const sceneTimerRef = useRef<number | null>(null);
  const progressTimerRef = useRef<number | null>(null);
  const doneRef = useRef(false);
  const onWatchCompleteRef = useRef(onWatchComplete);
  onWatchCompleteRef.current = onWatchComplete;

  const total = totalVideoSeconds(scenes);
  const captions = sceneCaptions(scenes);
  const scene = scenes[Math.min(sceneIndex, scenes.length - 1)];
  const isPractice = isPracticeScene(scene);
  const practiceDone = answered || revealed;

  // The voice actually speaking: the student's pick, or the most
  // natural voice the device offers.
  const chosenVoice =
    (voiceName ? voices.find((v) => v.name === voiceName) ?? null : null) ??
    pickBestVoice(voices);
  const voiceRef = useRef<SpeechSynthesisVoice | null>(null);
  voiceRef.current = chosenVoice;

  // Load voices — Chrome fills getVoices() asynchronously, so
  // listen for voiceschanged as well as reading them once. If
  // voiceschanged never fires (some headless browsers), stop
  // waiting after a short delay so the voice row can say honestly
  // that there are no voices instead of "loading" forever.
  useEffect(() => {
    if (!("speechSynthesis" in window)) {
      setSpeechSupported(false);
      return;
    }
    const load = () => {
      const list = window.speechSynthesis.getVoices();
      setVoices(list);
      if (list.length > 0) setVoicesReady(true);
    };
    load();
    const onChanged = () => {
      load();
      setVoicesReady(true);
    };
    window.speechSynthesis.addEventListener("voiceschanged", onChanged);
    const fallback = window.setTimeout(() => setVoicesReady(true), 1500);
    return () => {
      window.speechSynthesis.removeEventListener("voiceschanged", onChanged);
      window.clearTimeout(fallback);
    };
  }, []);

  function stopTimers() {
    if (sceneTimerRef.current !== null) window.clearTimeout(sceneTimerRef.current);
    if (progressTimerRef.current !== null) window.clearInterval(progressTimerRef.current);
    sceneTimerRef.current = null;
    progressTimerRef.current = null;
  }

  function speakText(text: string, rate: number) {
    if (!("speechSynthesis" in window)) {
      setVoiceNote("This browser has no speech synthesis, so the video plays silently — the captions still show the narration.");
      return;
    }
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    const voice = voiceRef.current;
    if (voice) utter.voice = voice;
    const settings = naturalVoiceSettings(voice);
    // Playback speed multiplies the voice's own natural pace (1×
    // for a natural voice — slowing it would make it sound less
    // human).
    utter.rate = rate * settings.rate;
    utter.pitch = settings.pitch;
    window.speechSynthesis.speak(utter);
  }

  function speakScene(index: number, rate: number) {
    speakText(scenes[index].narration, rate);
  }

  /** The concept scene right before a practice scene — what the
   *  practice question is about. */
  function conceptBefore(index: number): ExplainerScene | null {
    for (let i = index - 1; i >= 0; i -= 1) {
      if (!isPracticeScene(scenes[i])) return scenes[i];
    }
    return null;
  }

  function finishVideo() {
    stopTimers();
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    setPlaying(false);
    if (!doneRef.current) {
      doneRef.current = true;
      onWatchCompleteRef.current?.();
    }
  }

  function playFrom(index: number) {
    if (scenes.length === 0) return;
    doneRef.current = false;
    setSceneIndex(index);
    setSelectedOption(null);
    setAnswered(false);
    setRevealed(false);
    setPlaying(true);
    speakScene(index, speed);
    const startElapsed = captions[index].start;
    setProgress(startElapsed);
    stopTimers();
    // A practice scene WAITS for the student's answer — no
    // auto-advance timer and no progress ticking while they think.
    if (isPracticeScene(scenes[index])) return;
    const startedAt = Date.now();
    progressTimerRef.current = window.setInterval(() => {
      const elapsed = startElapsed + (Date.now() - startedAt) / 1000;
      setProgress(Math.min(total, elapsed));
      if (elapsed >= total) finishVideo();
    }, 250);
    const dur = sceneDurationSeconds(scenes[index].narration, scenes[index]) * 1000;
    sceneTimerRef.current = window.setTimeout(() => {
      if (index + 1 < scenes.length) playFrom(index + 1);
      else finishVideo();
    }, dur);
  }

  /** The student answered the practice — move to the next concept,
   *  or finish the video when it was the last scene. */
  function continueFromPractice() {
    if (sceneIndex + 1 < scenes.length) playFrom(sceneIndex + 1);
    else finishVideo();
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
  // Steps revealed so far in this concept scene — one idea at a
  // time, paced by the narration. At the start of a scene the
  // first step is already showing.
  const steps = isPractice ? [] : visualStepsForScene(scene);
  const kind = isPractice ? null : visualKindForScene(scene);
  const sceneDur = sceneDurationSeconds(scene.narration, scene);
  const sceneElapsed = isPractice ? 0 : Math.max(0, progress - currentCaption.start);
  const revealedSteps =
    steps.length === 0
      ? 0
      : Math.min(steps.length, Math.floor((sceneElapsed / sceneDur) * steps.length) + 1);
  const conceptTitle = isPractice ? conceptBefore(sceneIndex)?.title : null;
  const correct = selectedOption !== null && selectedOption === scene.correctAnswer;
  const voiceLabel = describeVoiceChoice(chosenVoice);
  /** What the voice row under the controls shows (Wave 12 Fix 5)
   *  — a real picker when there is a choice, never a silently
   *  missing row. */
  const voiceRow = voiceRowState(speechSupported, voicesReady, voices);

  return (
    <div className="overflow-hidden rounded-2xl border border-ink-200 bg-ink-900 text-white dark:border-ink-700">
      {/* Animated scene slide — one slow fade per scene; the steps
          inside reveal one at a time, nothing else moves. */}
      <div
        key={sceneIndex}
        className="animate-fade-up relative flex min-h-[280px] flex-col items-center justify-center gap-4 px-6 py-8 text-center"
        style={{ background: "linear-gradient(135deg, #4f46e5 0%, #7c3aed 55%, #db2777 100%)" }}
      >
        {isPractice ? (
          <>
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-amber-200">
              Quick check · after “{conceptTitle ?? scene.title}”
            </p>
            <p className="max-w-lg text-2xl font-extrabold leading-tight sm:text-3xl">
              {scene.question ?? scene.onScreenText}
            </p>
            {scene.options && scene.options.length > 0 ? (
              <div className="flex w-full max-w-md flex-col gap-2">
                {scene.options.map((option) => {
                  const isCorrect = option === scene.correctAnswer;
                  const isPicked = option === selectedOption;
                  return (
                    <button
                      key={option}
                      type="button"
                      disabled={answered}
                      onClick={() => {
                        setSelectedOption(option);
                        setAnswered(true);
                        const right = option === scene.correctAnswer;
                        speakText(
                          right
                            ? `Correct! ${scene.explanation ?? ""}`
                            : `Not quite — the answer is ${scene.correctAnswer ?? ""}. ${scene.explanation ?? ""}`,
                          speed
                        );
                      }}
                      className={`flex items-center gap-2 rounded-xl px-4 py-3 text-left text-base font-bold ${
                        answered
                          ? isCorrect
                            ? "bg-emerald-400 text-emerald-950"
                            : isPicked
                              ? "bg-red-400 text-red-950"
                              : "bg-white/15 text-white/70"
                          : "bg-white/15 text-white hover:bg-white/25"
                      }`}
                    >
                      {answered && isCorrect && <Check className="h-5 w-5 shrink-0" />}
                      {answered && isPicked && !isCorrect && <X className="h-5 w-5 shrink-0" />}
                      {option}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="flex w-full max-w-md flex-col items-center gap-3">
                <p className="text-base font-semibold text-white/85">
                  Try to answer in your head first — then check yourself.
                </p>
                {!revealed ? (
                  <button
                    type="button"
                    onClick={() => {
                      setRevealed(true);
                      speakText(
                        `The key idea is: ${scene.correctAnswer ?? ""}. ${scene.explanation ?? ""}`,
                        speed
                      );
                    }}
                    className="rounded-full bg-white px-5 py-2.5 text-sm font-bold text-ink-900"
                  >
                    Show the answer
                  </button>
                ) : (
                  <p className="rounded-xl bg-emerald-400 px-4 py-3 text-base font-bold text-emerald-950">
                    {scene.correctAnswer}
                  </p>
                )}
              </div>
            )}
            {answered && (
              <p className={`max-w-md rounded-xl px-4 py-3 text-base font-bold ${correct ? "bg-emerald-400 text-emerald-950" : "bg-amber-300 text-amber-950"}`}>
                {correct ? "Correct — nice work!" : `Not quite — the answer is ${scene.correctAnswer}.`}
                {scene.explanation ? ` ${scene.explanation}` : ""}
              </p>
            )}
            {revealed && scene.explanation && (
              <p className="max-w-md rounded-xl bg-white/15 px-4 py-3 text-base font-semibold text-white">
                {scene.explanation}
              </p>
            )}
            {practiceDone && (
              <button
                type="button"
                onClick={continueFromPractice}
                className="rounded-full bg-white px-5 py-2.5 text-sm font-bold text-ink-900"
              >
                {sceneIndex + 1 < scenes.length ? "Got it — next concept" : "Finish video"}
              </button>
            )}
            {!practiceDone && (
              <button
                type="button"
                onClick={continueFromPractice}
                className="text-xs font-bold text-white/70 underline"
              >
                Skip this question
              </button>
            )}
          </>
        ) : (
          <>
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-white/70">
              Scene {sceneIndex + 1} of {scenes.length} · {scene.title}
            </p>
            <p className="max-w-lg text-3xl font-extrabold leading-tight sm:text-4xl">
              {scene.onScreenText}
            </p>
            {/* Labeled visual: the steps as numbered nodes joined by
                arrows, revealed one at a time, current step lit up.
                The shape follows the visual direction — cycle,
                comparison, worked example, or labeled diagram. */}
            <div className="w-full max-w-lg rounded-2xl bg-black/25 p-4 text-left">
              <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-white/70">
                {kind === "cycle"
                  ? "The cycle, step by step"
                  : kind === "compare"
                    ? "Side by side"
                    : kind === "formula"
                      ? "Worked example"
                      : kind === "diagram"
                        ? "Labeled diagram"
                        : "Step by step"}
              </p>
              {kind === "compare" && steps.length >= 2 ? (
                <div className="mt-3 flex items-stretch gap-2">
                  {steps.slice(0, 2).map((step, i) => (
                    <div
                      key={i}
                      className={`flex-1 rounded-xl px-3 py-2.5 text-sm font-semibold leading-snug ${
                        i < revealedSteps ? "bg-white text-ink-900" : "bg-white/10 text-white/40"
                      }`}
                    >
                      <span className="mr-1.5 inline-flex h-5 w-5 items-center justify-center rounded-full bg-brand-600 text-[11px] font-extrabold text-white">
                        {i + 1}
                      </span>
                      {step}
                    </div>
                  ))}
                  <span className="self-center text-sm font-extrabold text-white/70">vs</span>
                </div>
              ) : (
                <ol className="mt-3 space-y-2">
                  {steps.map((step, i) => (
                    <li
                      key={i}
                      className={`flex items-start gap-2.5 rounded-xl px-3 py-2.5 text-left text-base font-semibold leading-snug transition-colors ${
                        i < revealedSteps ? "bg-white text-ink-900" : "bg-white/10 text-white/40"
                      }`}
                    >
                      <span
                        className={`mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-extrabold ${
                          i < revealedSteps ? "bg-brand-600 text-white" : "bg-white/20 text-white/60"
                        }`}
                      >
                        {i + 1}
                      </span>
                      <span className={kind === "formula" ? "font-mono" : undefined}>{step}</span>
                      {i < steps.length - 1 && i < revealedSteps - 1 && (
                        <span aria-hidden className="ml-auto self-center text-white/50">→</span>
                      )}
                    </li>
                  ))}
                  {kind === "cycle" && revealedSteps >= steps.length && (
                    <li className="flex items-center gap-2.5 rounded-xl bg-white/10 px-3 py-2 text-sm font-bold text-white/80">
                      <span aria-hidden>↻</span> …and back to the start — the cycle repeats.
                    </li>
                  )}
                </ol>
              )}
              {steps.length > 0 && revealedSteps < steps.length && (
                <p className="mt-2 text-center text-xs font-medium text-white/60">
                  Step {revealedSteps} of {steps.length} — keep watching, the next step appears as it is explained.
                </p>
              )}
            </div>
          </>
        )}
      </div>

      {/* Captions */}
      {showCaptions && (
        <div className="bg-black/80 px-4 py-3 text-center text-sm font-medium leading-relaxed text-white">
          {isPractice
            ? practiceDone
              ? scene.explanation ?? currentCaption.text
              : "Take your time — answer the question above, then continue."
            : currentCaption.text}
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
          disabled={isPractice && !practiceDone}
          onClick={() => {
            if (sceneIndex + 1 < scenes.length) {
              pause();
              playFrom(sceneIndex + 1);
            }
          }}
          className="rounded-full bg-white/10 px-3 py-2 text-xs font-bold text-white disabled:opacity-40"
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

      {/* Voice row — always shown, so the "pick another voice"
          promise in VideoStudio never points at an empty space.
          A real <select> (ranked the same way the narration
          ranking works) when the browser offers a choice; the
          single voice's name when there is only one; an honest
          note while voices load, when the device has none, or
          when the browser has no speech synthesis. Picking a
          voice changes the voice of the next scene's narration
          (voiceRef is read fresh for every utterance). */}
      <div className="flex flex-wrap items-center gap-2 bg-ink-950 px-4 pb-3">
        <span className="text-xs font-bold text-white/70">Voice:</span>
        {voiceRow.kind === "choice" ? (
          <select
            id="explainer-voice"
            value={voiceName ?? ""}
            onChange={(e) => setVoiceName(e.target.value || null)}
            className="max-w-full rounded-full bg-white/10 px-3 py-1.5 text-xs font-bold text-white"
            aria-label="Narration voice"
          >
            <option value="">Best voice (auto)</option>
            {voiceRow.voices.map((v) => (
              <option key={v.name} value={v.name}>
                {v.name}
              </option>
            ))}
          </select>
        ) : voiceRow.kind === "single" ? (
          <span className="text-xs font-bold text-white">
            {voiceRow.voice.name} — the only voice on this device
          </span>
        ) : (
          <span className="text-xs font-medium text-white/70">
            {voiceRow.kind === "unsupported"
              ? "This browser has no speech synthesis, so the video plays silently — the captions still show the narration."
              : voiceRow.kind === "none"
                ? "No voices on this device — the video plays silently, captions still show the narration."
                : "Loading voices…"}
          </span>
        )}
      </div>

      {/* Progress + chapters */}
      <div className="bg-ink-950 px-4 pb-4">
        <div className="h-1.5 overflow-hidden rounded-full bg-white/15" aria-hidden>
          <div className="h-full rounded-full bg-white transition-all" style={{ width: `${total > 0 ? (progress / total) * 100 : 0}%` }} />
        </div>
        <p className="mt-1 text-[11px] font-medium text-white/60">
          {title} · about {Math.round(total)}s · {playing ? "Playing" : "Paused"}
        </p>
        <p className="mt-0.5 text-[11px] font-medium text-white/50">{voiceLabel}</p>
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
              {isPracticeScene(s) ? `Practice: ${conceptBefore(i)?.title ?? s.title}` : `${i + 1}. ${s.title}`}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
