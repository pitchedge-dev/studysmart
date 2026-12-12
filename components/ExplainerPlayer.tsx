"use client";

import { useEffect, useRef, useState } from "react";
import { Captions, Check, Pause, Play, SkipForward, Volume2, VolumeX, X } from "lucide-react";
import {
  describeVoiceChoice,
  naturalVoiceSettings,
  pickBestVoice,
  SPEECH_PAUSE_BETWEEN_SENTENCES_MS,
  splitNarrationForSpeech,
  voiceRowState,
} from "@/lib/explainerVoice";
import {
  equalizerBarHeights,
  EXPLAINER_SPEEDS,
  isPracticeScene,
  revealedStepsForProgress,
  roleOf,
  sceneCaptions,
  sceneDurationSeconds,
  totalVideoSeconds,
  visualKindForScene,
  visualStepsForScene,
  type ExplainerScene,
} from "@/lib/videoExplainer";
import { eyebrowForScene, styledFrameAt } from "@/lib/videoStyle";
import { VideoAudioEngine } from "@/lib/videoAudio";
import { ExplainerCharacterArt, ExplainerSetArt } from "@/components/ExplainerArt";

/**
 * ExplainerPlayer — shared player for the Video Studio (Batch 3,
 * item 10) and in-guide mini-videos.
 *
 * (a) CLEAR ANIMATIONS (Wave 11 Job 3, made real in Wave 17
 * Job 3): each concept scene shows one clear visual — the
 * narration split into short steps (visualStepsForScene),
 * revealed ONE AT A TIME as the narration reaches them, as
 * numbered nodes joined by arrows, with the current step
 * highlighted. Before Wave 17 the only motion was one 0.45s
 * fade-up per scene change and the step reveal was a
 * `transition-colors` class — an instant colour swap, no
 * movement — the backdrop never moved and nothing moved
 * continuously while a scene played. Now the steps genuinely
 * slide + fade in (transition-all, one at a time), the current
 * step pops in and its number badge pulses, the key phrase pops
 * in just after the scene, the gradient backdrop drifts across
 * each scene, and a speaking equalizer moves while the narration
 * plays (driven by the progress clock, so it freezes the moment
 * the student pauses). The timing rules are pure functions in
 * lib/videoExplainer.ts (revealedStepsForProgress,
 * equalizerBarHeights), pinned by tests — the motion is state
 * changing over time, not a class that never runs.
 *
 * (b) REALISTIC HUMAN VOICE (Wave 11 Job 3, made human in Wave
 * 17 Job 2): narration uses the browser's most natural voice
 * (lib/explainerVoice.ts ranks the voices the device actually
 * offers — Google US English / Microsoft natural voices first)
 * at its own pace, with a voice picker when several good voices
 * exist. Honest limit, shown under the player: there is no
 * server TTS and no paid voice service, so on a device with no
 * natural voice the clearest voice available is used and the
 * label says so. Wave 17 adds the delivery: the script itself
 * is written human (contractions, direct address, no stiff
 * openers — see humanizeNarration in lib/videoExplainer.ts)
 * and the player speaks it ONE SENTENCE AT A TIME with a real
 * 300ms beat between ideas, instead of one long utterance read
 * as a flat run-on. A session token stops a chained sentence
 * from speaking after the student pauses, skips, or the scene
 * changes.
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
 *
 * (e) PSYCHOLOGY-OF-PEOPLE STYLE (Wave 41 Job B, user Dec 12):
 * the script shape is hook → teach → recap → closing question
 * (lib/videoStyle.ts ensureScriptStructure, applied in the
 * route); frame 1 is a scroll-stopper (bold key phrase + big
 * shocked character at full opacity — a cut, never a fade from
 * blank); every scene plays on a DRESSED set with the big
 * expressive character reacting, one visual gag per key idea
 * (gag chip + burst), punch-in zooms, crossfade-or-cut
 * transitions only (the outgoing scene shows underneath the
 * 300ms crossfade — never a flash frame), bold burned-in
 * captions synced sentence by sentence, and generated music bed
 * + SFX (lib/videoAudio.ts — oscillators only, no copyrighted
 * audio; mute toggle in the controls). Both surfaces share this
 * player, so Video Studio and the in-guide popup get the style
 * together. prefers-reduced-motion disables the zoom.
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
  /** Music bed + SFX on/off (Wave 41). On by default — the style
   *  includes sound — with a mute toggle in the controls. */
  const [soundOn, setSoundOn] = useState(true);
  const soundOnRef = useRef(true);
  soundOnRef.current = soundOn;
  /** Generated-audio engine (music bed + SFX), created lazily on
   *  the first Play press so the browser's autoplay rules allow it. */
  const audioRef = useRef<VideoAudioEngine | null>(null);
  /** Outgoing scene kept under the 300ms crossfade (Wave 41) —
   *  the screen never flashes blank between scenes. */
  const [prevScene, setPrevScene] = useState<{ scene: ExplainerScene; index: number } | null>(null);
  const prevSceneTimerRef = useRef<number | null>(null);
  /** Step count at last render, for the step-reveal pop SFX. */
  const prevRevealedRef = useRef(0);
  /** Punch-in zooms off for students who prefer reduced motion. */
  const [reducedMotion] = useState(
    () =>
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
  const sceneTimerRef = useRef<number | null>(null);
  const progressTimerRef = useRef<number | null>(null);
  /** Speaking session: bumped every time speech is stopped, so
   *  a chained sentence from an old scene can never speak after
   *  the student paused, skipped, or moved on (Wave 17 Job 2). */
  const speechSessionRef = useRef(0);
  /** The gap timer between spoken sentences, if one is pending. */
  const speechGapRef = useRef<number | null>(null);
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

  /** Stop any speech in flight — the pending gap timer and the
   *  utterance queue — and invalidate the speaking session. */
  function stopSpeech() {
    speechSessionRef.current += 1;
    if (speechGapRef.current !== null) {
      window.clearTimeout(speechGapRef.current);
      speechGapRef.current = null;
    }
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  }

  function speakText(text: string, rate: number) {
    if (!("speechSynthesis" in window)) {
      setVoiceNote("This browser has no speech synthesis, so the video plays silently — the captions still show the narration.");
      return;
    }
    // Speak one sentence at a time with a real beat between them
    // (Wave 17 Job 2): a single long utterance is read as a flat
    // run-on, and on Chrome a long utterance can stall outright —
    // chunking is what makes the narration breathe like a person
    // talking. Each chunk is its own utterance, chained onend
    // with a 300ms gap; the session token is what stops the chain
    // when the student pauses or the scene changes.
    stopSpeech();
    const session = speechSessionRef.current + 1;
    speechSessionRef.current = session;
    const chunks = splitNarrationForSpeech(text);
    if (chunks.length === 0) return;
    const voice = voiceRef.current;
    const settings = naturalVoiceSettings(voice);
    const speakChunk = (index: number) => {
      if (speechSessionRef.current !== session) return;
      if (index >= chunks.length) return;
      const utter = new SpeechSynthesisUtterance(chunks[index]);
      if (voice) utter.voice = voice;
      // Playback speed multiplies the voice's own natural pace (1×
      // for a natural voice — slowing it would make it sound less
      // human).
      utter.rate = rate * settings.rate;
      utter.pitch = settings.pitch;
      utter.onend = () => {
        if (speechSessionRef.current !== session) return;
        if (index + 1 >= chunks.length) return;
        speechGapRef.current = window.setTimeout(
          () => speakChunk(index + 1),
          SPEECH_PAUSE_BETWEEN_SENTENCES_MS
        );
      };
      // An error on one chunk ends the chain quietly — the video
      // keeps playing and the captions carry the narration.
      utter.onerror = () => undefined;
      window.speechSynthesis.speak(utter);
    };
    speakChunk(0);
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

  /** The generated-audio engine, created on first use (a Play
   *  press is the user gesture WebAudio needs to start). */
  function audio(): VideoAudioEngine {
    if (!audioRef.current) audioRef.current = new VideoAudioEngine();
    audioRef.current.setMuted(!soundOnRef.current);
    return audioRef.current;
  }

  /** Music bed + the beat's SFX for a scene starting now. */
  function startSceneAudio(index: number) {
    const engine = audio();
    engine.startMusic();
    const s = scenes[index];
    const frame = styledFrameAt(s, index, 0);
    if (frame.role === "hook") engine.playSfx("pop");
    else if (frame.role === "recap") engine.playSfx("confetti");
    else if (frame.role === "closing") engine.playSfx("ding");
    else if (frame.transition === "crossfade") engine.playSfx("whoosh");
  }

  function finishVideo() {
    stopTimers();
    stopSpeech();
    audioRef.current?.stopMusic();
    setPlaying(false);
    if (!doneRef.current) {
      doneRef.current = true;
      onWatchCompleteRef.current?.();
    }
  }

  function playFrom(index: number) {
    if (scenes.length === 0) return;
    doneRef.current = false;
    // Crossfade: keep the outgoing scene under the incoming one
    // for 300ms (cuts — hook, practice — swap instantly). The
    // screen never flashes blank between scenes.
    if (index !== sceneIndex && styledFrameAt(scenes[index], index, 0).transition === "crossfade") {
      setPrevScene({ scene: scenes[sceneIndex], index: sceneIndex });
      if (prevSceneTimerRef.current !== null) window.clearTimeout(prevSceneTimerRef.current);
      prevSceneTimerRef.current = window.setTimeout(() => setPrevScene(null), 400);
    } else {
      setPrevScene(null);
    }
    prevRevealedRef.current = 1;
    startSceneAudio(index);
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
    // 100ms ticks: captions, crossfade and zoom stay smooth
    // (CSS transitions interpolate between ticks).
    progressTimerRef.current = window.setInterval(() => {
      const elapsed = startElapsed + (Date.now() - startedAt) / 1000;
      setProgress(Math.min(total, elapsed));
      if (elapsed >= total) finishVideo();
    }, 100);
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
    stopSpeech();
    audioRef.current?.stopMusic();
    setPlaying(false);
  }

  useEffect(() => {
    return () => {
      stopTimers();
      stopSpeech();
      if (prevSceneTimerRef.current !== null) window.clearTimeout(prevSceneTimerRef.current);
      audioRef.current?.dispose();
      audioRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (scenes.length === 0) return null;

  const currentCaption = captions[Math.min(sceneIndex, captions.length - 1)];
  // Steps revealed so far in this concept scene — one idea at a
  // time, paced by the narration. At the start of a scene the
  // first step is already showing. (Wave 17: the rule lives in
  // lib/videoExplainer.ts now, shared with the download canvas.)
  const steps = isPractice ? [] : visualStepsForScene(scene);
  const kind = isPractice ? null : visualKindForScene(scene);
  const sceneDur = sceneDurationSeconds(scene.narration, scene);
  const sceneElapsed = isPractice ? 0 : Math.max(0, progress - currentCaption.start);
  const revealedSteps = revealedStepsForProgress(sceneElapsed, sceneDur, steps.length);
  const conceptTitle = isPractice ? conceptBefore(sceneIndex)?.title : null;
  const correct = selectedOption !== null && selectedOption === scene.correctAnswer;
  const voiceLabel = describeVoiceChoice(chosenVoice);
  /** What the voice row under the controls shows (Wave 12 Fix 5)
   *  — a real picker when there is a choice, never a silently
   *  missing row. */
  const voiceRow = voiceRowState(speechSupported, voicesReady, voices);
  /** The Wave 41 styled frame for this instant: dressed set,
   *  expression, gag, punch-in zoom, crossfade alpha, and the
   *  burned-in caption sentence synced to the narration. */
  const frame = styledFrameAt(scene, sceneIndex, sceneElapsed * 1000);
  const role = isPractice ? "practice" : roleOf(scene);
  // Eyebrow deduped in one shared helper (Wave 42): a framing
  // scene titled with its own role label shows it once.
  const eyebrow = eyebrowForScene(scene, sceneIndex, scenes.length);
  const burnedCaption = isPractice
    ? practiceDone
      ? scene.explanation ?? frame.caption
      : "Take your time — answer the question above, then continue."
    : frame.caption;

  // Step-reveal pop SFX (one laugh-beat per idea landing).
  useEffect(() => {
    if (playing && !isPractice && revealedSteps > prevRevealedRef.current) {
      audioRef.current?.playSfx("pop");
    }
    prevRevealedRef.current = revealedSteps;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealedSteps, playing, isPractice]);

  return (
    <div className="overflow-hidden rounded-2xl border border-ink-200 bg-ink-900 text-white dark:border-ink-700">
      {/* Wave 41 stage: dressed set + big expressive character +
          visual gag + punch-in zoom, crossfade-or-cut only. The
          outgoing scene stays underneath the 300ms crossfade so
          the screen never flashes; the hook cuts in at full
          opacity (scroll-stopper frame 1). The burned-in caption
          bar sits inside the stage, synced sentence by sentence. */}
      <div className="relative min-h-[360px] overflow-hidden bg-ink-900 text-center">
        <style>{`@keyframes explainer-confetti { 0% { transform: translateY(-12%) rotate(0deg); } 100% { transform: translateY(430px) rotate(560deg); } } @keyframes explainer-qbounce { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-16px); } }`}</style>
        {prevScene && (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0"
            style={{ opacity: 1 - frame.alpha, transition: "opacity 100ms linear" }}
          >
            <ExplainerSetArt set={styledFrameAt(prevScene.scene, prevScene.index, 0).set} />
            <div className="relative z-10 flex h-full items-center justify-center px-6">
              <p className="max-w-lg text-3xl font-extrabold leading-tight text-white">
                {prevScene.scene.onScreenText || prevScene.scene.title}
              </p>
            </div>
          </div>
        )}
        <div
          key={sceneIndex}
          className="relative"
          style={{ opacity: frame.alpha, transition: "opacity 100ms linear" }}
        >
          <div
            className="relative"
            style={{
              transform: `scale(${reducedMotion ? 1 : frame.zoom})`,
              transition: "transform 100ms linear",
            }}
          >
            <ExplainerSetArt set={frame.set} />
            {/* Sweeping accent glow (Wave 19 Job D), kept: the
                element that keeps moving for the whole scene. */}
            <div aria-hidden className="pointer-events-none absolute inset-0 z-0 overflow-hidden">
              <div
                className="absolute top-0 h-full w-[320px] animate-explainer-sweep"
                style={{
                  background:
                    "radial-gradient(ellipse 320px 320px at center, rgba(255,255,255,0.14), rgba(255,255,255,0))",
                  animationPlayState: playing ? "running" : "paused",
                }}
              />
            </div>
            {/* Gag bursts: starburst behind the hook character,
                confetti on the recap, bouncing question mark on
                the closing / practice. */}
            {frame.gag.kind === "starburst" && (
              <svg aria-hidden viewBox="0 0 200 200" className="pointer-events-none absolute bottom-16 right-0 z-0 h-56 w-56 opacity-60 sm:right-4">
                {Array.from({ length: 12 }).map((_, i) => {
                  const a = (i / 12) * Math.PI * 2;
                  return (
                    <path
                      key={i}
                      d={`M100 100 L${100 + Math.cos(a - 0.09) * 98} ${100 + Math.sin(a - 0.09) * 98} L${100 + Math.cos(a + 0.09) * 98} ${100 + Math.sin(a + 0.09) * 98} Z`}
                      fill="#fde047"
                    />
                  );
                })}
              </svg>
            )}
            {frame.gag.kind === "confetti" && playing && (
              <div aria-hidden className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
                {Array.from({ length: 28 }).map((_, i) => (
                  <span
                    key={i}
                    className="absolute top-0 block h-2.5 w-1.5 rounded-[2px]"
                    style={{
                      left: `${(i * 137) % 100}%`,
                      backgroundColor: ["#ef4444", "#f59e0b", "#22c55e", "#3b82f6", "#ec4899", "#fde047"][i % 6],
                      animation: `explainer-confetti ${2.2 + ((i * 29) % 10) / 6}s linear ${((i * 53) % 100) / 60}s infinite`,
                    }}
                  />
                ))}
              </div>
            )}
            {frame.gag.kind === "question-bounce" && (
              <span
                aria-hidden
                className="pointer-events-none absolute bottom-44 right-24 z-10 text-7xl font-black text-yellow-300 drop-shadow-[0_3px_0_rgba(0,0,0,0.4)] sm:right-36"
                style={playing && !reducedMotion ? { animation: "explainer-qbounce 0.85s ease-in-out infinite" } : undefined}
              >
                ?
              </span>
            )}
            {/* The big expressive character, reacting on the set. */}
            <ExplainerCharacterArt
              expression={frame.expression}
              playing={playing && !reducedMotion}
              className={`pointer-events-none absolute bottom-10 right-1 z-10 sm:right-5 ${
                role === "hook" || role === "closing" || role === "recap"
                  ? "h-44 w-36 sm:h-56 sm:w-48"
                  : "h-36 w-28 sm:h-44 sm:w-36"
              }`}
            />
            <div className="relative z-10 flex min-h-[360px] w-full flex-col items-center justify-center gap-4 px-6 py-8 pb-24 pr-28 text-center sm:pr-44">
        {isPractice ? (
          <>
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-amber-200">
              Quick check · after “{conceptTitle ?? scene.title}”
            </p>
            <p className="max-w-lg text-2xl font-extrabold leading-tight drop-shadow-[0_3px_0_rgba(0,0,0,0.4)] sm:text-3xl">
              {scene.question ?? scene.onScreenText}
            </p>
            <p className="animate-pop max-w-md rounded-full bg-amber-400 px-4 py-1.5 text-sm font-extrabold text-amber-950 shadow">
              {frame.gag.label}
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
                        audio().playSfx(right ? "ding" : "boing");
                        speakText(
                          right
                            ? `Correct! ${scene.explanation ?? ""}`
                            : `Not quite — the answer is ${scene.correctAnswer ?? ""}. ${scene.explanation ?? ""}`,
                          speed
                        );
                      }}
                      className={`flex items-center gap-2 rounded-xl px-4 py-3 text-left text-base font-bold transition-all duration-300 ${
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
                  <p className="animate-pop rounded-xl bg-emerald-400 px-4 py-3 text-base font-bold text-emerald-950">
                    {scene.correctAnswer}
                  </p>
                )}
              </div>
            )}
            {answered && (
              <p className={`animate-pop max-w-md rounded-xl px-4 py-3 text-base font-bold ${correct ? "bg-emerald-400 text-emerald-950" : "bg-amber-300 text-amber-950"}`}>
                {correct ? "Correct — nice work!" : `Not quite — the answer is ${scene.correctAnswer}.`}
                {scene.explanation ? ` ${scene.explanation}` : ""}
              </p>
            )}
            {revealed && scene.explanation && (
              <p className="animate-pop max-w-md rounded-xl bg-white/15 px-4 py-3 text-base font-semibold text-white">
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
            <div className="flex items-center gap-2">
              <p className="text-xs font-bold uppercase tracking-[0.2em] text-white/70">
                {eyebrow}
              </p>
              {/* Speaking equalizer — moves while the narration
                  plays, frozen while paused (it is driven by the
                  progress clock, so pausing stops it). */}
              {playing && (
                <span className="flex h-4 items-end gap-[3px]" aria-hidden>
                  {equalizerBarHeights(sceneElapsed).map((h, i) => (
                    <span
                      key={i}
                      className="w-[3px] rounded-full bg-white/80 transition-all duration-200"
                      style={{ height: `${Math.round(h * 16)}px` }}
                    />
                  ))}
                </span>
              )}
            </div>
            <p
              className={
                role === "hook"
                  ? "max-w-lg text-4xl font-black uppercase leading-tight tracking-tight drop-shadow-[0_4px_0_rgba(0,0,0,0.45)] sm:text-5xl"
                  : "animate-pop max-w-lg text-3xl font-extrabold leading-tight drop-shadow-[0_3px_0_rgba(0,0,0,0.4)] sm:text-4xl"
              }
              style={role === "hook" ? undefined : { animationDelay: "80ms" }}
            >
              {scene.onScreenText}
            </p>
            {/* Gag burst label — fixed short copy per role; the
                model's gag stage direction drives the animation
                only and never renders as text (Wave 42). */}
            <p className="animate-pop max-w-md rounded-full bg-amber-400 px-4 py-1.5 text-sm font-extrabold text-amber-950 shadow">
              {frame.gag.label}
            </p>
            {/* Labeled visual: the steps as numbered nodes joined by
                arrows, revealed one at a time, current step lit up.
                The shape follows the visual direction — cycle,
                comparison, worked example, or labeled diagram. */}
            {(role === "teach" || role === "recap") && (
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
                      className={`flex-1 rounded-xl px-3 py-2.5 text-sm font-semibold leading-snug transition-all duration-500 ${
                        i < revealedSteps
                          ? "translate-y-0 bg-white text-ink-900 opacity-100"
                          : "translate-y-1 bg-white/10 text-white/40 opacity-70"
                      } ${i === revealedSteps - 1 ? "animate-pop" : ""}`}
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
                      className={`flex items-start gap-2.5 rounded-xl px-3 py-2.5 text-left text-base font-semibold leading-snug transition-all duration-500 ${
                        i < revealedSteps
                          ? "translate-y-0 scale-100 bg-white text-ink-900 opacity-100"
                          : "translate-y-1 scale-[0.99] bg-white/10 text-white/40 opacity-70"
                      } ${i === revealedSteps - 1 ? "animate-pop" : ""}`}
                    >
                      <span
                        className={`mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-extrabold ${
                          i < revealedSteps ? "bg-brand-600 text-white" : "bg-white/20 text-white/60"
                        } ${i === revealedSteps - 1 ? "animate-pulse" : ""}`}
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
                    <li className="animate-pop flex items-center gap-2.5 rounded-xl bg-white/10 px-3 py-2 text-sm font-bold text-white/80">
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
            )}
          </>
        )}
            </div>
          </div>
        </div>
        {/* Burned-in captions (Wave 41): bold, inside the stage,
            synced to the narration sentence by sentence — readable
            sound-off, like the channel. The Captions toggle hides
            the bar; it never moves or flickers between cues. */}
        {showCaptions && burnedCaption && (
          <div className="pointer-events-none absolute inset-x-3 bottom-3 z-30 rounded-2xl bg-black/80 px-4 py-2.5 text-center text-base font-extrabold leading-snug text-white sm:inset-x-8 sm:text-lg">
            {burnedCaption}
          </div>
        )}
      </div>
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
          onClick={() => {
            const next = !soundOn;
            setSoundOn(next);
            soundOnRef.current = next;
            audioRef.current?.setMuted(!next);
            if (next && playing) audio().startMusic();
          }}
          className={`ml-auto rounded-full px-3 py-1.5 text-xs font-bold ${soundOn ? "bg-white text-ink-900" : "bg-white/10 text-white"}`}
          aria-pressed={soundOn}
          aria-label={soundOn ? "Mute music and sound effects" : "Unmute music and sound effects"}
        >
          {soundOn ? <Volume2 className="inline h-4 w-4" /> : <VolumeX className="inline h-4 w-4" />} Sound
        </button>
        <button
          type="button"
          onClick={() => setShowCaptions((v) => !v)}
          className={`rounded-full px-3 py-1.5 text-xs font-bold ${showCaptions ? "bg-white text-ink-900" : "bg-white/10 text-white"}`}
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
              {isPracticeScene(s)
                ? `Practice: ${conceptBefore(i)?.title ?? s.title}`
                : roleOf(s) === "hook"
                  ? `Hook: ${s.title}`
                  : roleOf(s) === "recap"
                    ? `Recap: ${s.title}`
                    : roleOf(s) === "closing"
                      ? `Your turn: ${s.title}`
                      : `${i + 1}. ${s.title}`}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
