/**
 * AI Video Explainer (Batch 3, item 10) — pure logic.
 *
 * The explainer video is built from SCENES the provider chain writes
 * (see /api/video-explainer): each scene has narration text, on-screen
 * text and a visual direction. The player renders the scenes as
 * animated Canvas-style slides with kinetic text and speaks the
 * narration with the browser's speech synthesis (live TTS — no
 * server key, no audio file). Scene timing is computed from the
 * narration at ~150 words per minute, so captions stay in sync with
 * the voice; a scene never claims a duration its narration cannot fill.
 * Practice scenes (Wave 11 Job 3) add answer time on top — the video
 * waits for the student's answer instead of auto-advancing.
 *
 * Every concept scene is drawn as a visual, not just a text card:
 * the narration is split into short steps (visualStepsForScene)
 * revealed one at a time, and the visual direction picks the
 * diagram shape (visualKindForScene). Narration is spoken with the
 * browser's most natural voice — see lib/explainerVoice.ts.
 *
 * Wave 17 (Jobs 2+3, user Dec 8 — "much more human" + "animations
 * actually existing"): the script is humanised before it is
 * spoken (humanizeNarration — contractions, no stiff openers,
 * applied to fresh and cached scripts alike in the route), the
 * player speaks it one sentence at a time with a real pause
 * between ideas (lib/explainerVoice.ts), and the animation timing
 * the player and the download canvas share lives here as pure
 * functions (revealedStepsForProgress, equalizerBarHeights,
 * downloadFrameAt) so the motion is pinned by tests, not by
 * watching a render.
 */

export type ExplainerStyle = "quick" | "deep-dive" | "story";

export const EXPLAINER_STYLES: Array<{ id: ExplainerStyle; label: string; description: string }> = [
  { id: "quick", label: "Quick 60-Second Recap", description: "Hook, the essentials with visual gags, recap — about a minute." },
  { id: "deep-dive", label: "Deep-Dive Explainer", description: "Hook, step by step with worked examples, recap and closing question." },
  { id: "story", label: "Story-Analogy Mode", description: "The idea as a story you can picture, hook to closing question." },
];

export type ExplainerSceneKind = "concept" | "practice";

/**
 * The scene's job in the Psychology-of-People-style script shape
 * (Wave 41 Job B, user Dec 12): a scroll-stopper HOOK first
 * (surprising question/claim from the topic itself), TEACH scenes
 * (one key idea each, with a visual gag), a visual-gag RECAP, and
 * a CLOSING question for the student. Absent means "teach" —
 * scripts written before roles existed are all teach scenes, and
 * ensureScriptStructure() in lib/videoStyle.ts wraps them with a
 * hook/recap/closing built only from their own words.
 */
export type SceneRole = "hook" | "teach" | "recap" | "closing";

export type ExplainerScene = {
  title: string;
  narration: string;
  onScreenText: string;
  visual: string;
  /** Script-shape role (Wave 41). Only "teach" scenes get a
   *  practice check after them — the hook, recap and closing
   *  never do. Absent means "teach". */
  role?: SceneRole;
  /** One visual-gag direction tied to this scene's idea (Wave 41
   *  FUN RULE): what the big expressive character does that gets
   *  a laugh while it teaches. STAGE DIRECTION ONLY (Wave 42): it
   *  picks the gag animation and must NEVER render as on-screen
   *  copy — the visible burst label is a fixed short phrase per
   *  role (lib/videoStyle.ts gagForScene). Absent = the player
   *  derives a generic reaction gag from the role. */
  gag?: string;
  /** "concept" teaches one idea; "practice" is the small check
   *  after a concept (Wave 11 Job 3). Absent means "concept" —
   *  scripts written before practice scenes still play. */
  kind?: ExplainerSceneKind;
  /** Which concept this scene belongs to ("concept-1", …). A
   *  practice scene's conceptId must equal the conceptId of the
   *  concept scene right before it — that is what ties the
   *  question to the idea just learned. */
  conceptId?: string;
  /** Practice scenes only: the question about the concept just
   *  learned. When `options` is absent the scene is a recall
   *  check instead: the student tries to answer in their head,
   *  then taps to reveal `correctAnswer`. */
  question?: string;
  /** Practice scenes only: answer choices (exactly one of them
   *  is `correctAnswer`). */
  options?: string[];
  /** Practice scenes only: the right answer. For a recall check
   *  this is the key idea the student should have said. */
  correctAnswer?: string;
  /** Practice scenes only: one sentence saying why the answer
   *  is right, in the concept's own words. */
  explanation?: string;
  /** Extra silent seconds baked into this scene's duration
   *  (thinking time). Practice scenes get
   *  PRACTICE_ANSWER_SECONDS unless the script sets its own. */
  pauseSeconds?: number;
};

export const WORDS_PER_MINUTE = 150;

/** Seconds a student gets to answer a practice problem before
 *  the video moves on — the question is spoken, then the video
 *  waits for the answer instead of auto-advancing. */
export const PRACTICE_ANSWER_SECONDS = 20;

/** Seconds a narration takes to speak at 150 wpm (min 3s, max
 *  45s for a concept scene). A practice scene adds its answer
 *  time on top (max 60s total), because the student needs time
 *  to think and answer — the duration math stays honest: the
 *  total is still the sum of the scenes' spoken + thinking time. */
export function sceneDurationSeconds(
  narration: string,
  scene?: Pick<ExplainerScene, "kind" | "pauseSeconds">
): number {
  const words = narration.trim().split(/\s+/).filter(Boolean).length;
  const spoken = (words / WORDS_PER_MINUTE) * 60;
  if (scene?.kind === "practice") {
    const think = scene.pauseSeconds ?? PRACTICE_ANSWER_SECONDS;
    return Math.min(60, Math.max(3, Math.ceil(spoken) + think));
  }
  return Math.min(45, Math.max(3, Math.ceil(spoken)));
}

export function totalVideoSeconds(scenes: ExplainerScene[]): number {
  return scenes.reduce((n, s) => n + sceneDurationSeconds(s.narration, s), 0);
}

/** True when this scene is the practice check after a concept. */
export function isPracticeScene(scene: ExplainerScene): boolean {
  return scene.kind === "practice";
}

/** True when this scene teaches a concept (kind absent counts
 *  as a concept scene — older scripts have no kind field). */
export function isConceptScene(scene: ExplainerScene): boolean {
  return scene.kind !== "practice";
}

/** The concept scenes of a script, in order. */
export function conceptScenes(scenes: ExplainerScene[]): ExplainerScene[] {
  return scenes.filter(isConceptScene);
}

/** The scene's script-shape role. Practice scenes have no role;
 *  a concept scene with no role is a teach scene (older scripts). */
export function roleOf(scene: ExplainerScene): SceneRole {
  return scene.role ?? "teach";
}

/** True when this scene teaches one key idea — the only scenes
 *  that get a practice check after them (Wave 41: the hook,
 *  recap and closing are framing, not new concepts to test). */
export function isTeachScene(scene: ExplainerScene): boolean {
  return isConceptScene(scene) && roleOf(scene) === "teach";
}

/** The teach scenes of a script, in order. */
export function teachScenes(scenes: ExplainerScene[]): ExplainerScene[] {
  return scenes.filter(isTeachScene);
}

/** The practice scenes of a script, in order. */
export function practiceScenes(scenes: ExplainerScene[]): ExplainerScene[] {
  return scenes.filter(isPracticeScene);
}

// ---------------------------------------------------------------------------
// Practice problems — one small check after EVERY concept scene
// (Wave 11 Job 3, user Dec 6).
//
// The route asks the model for a practice scene after each concept
// scene, but a model reply can drop one, or tie a question to the
// wrong concept. ensurePracticeAfterEachConcept() is the safety
// net the route runs on every script (fresh and cached): it
// assigns concept ids, keeps a practice scene only when it belongs
// to the concept right before it, and fills any gap with a recall
// check built ONLY from that concept scene's own words — the
// question asks for the scene's key idea and the answer IS the
// scene's on-screen text, so nothing is ever invented.
// ---------------------------------------------------------------------------

/** Concept id for the nth concept scene (1-based). */
export function conceptIdFor(n: number): string {
  return `concept-${n}`;
}

/**
 * A recall-check practice scene for a concept, built only from
 * the concept scene's own words: the question asks for the key
 * idea, the answer is the scene's on-screen text, and the
 * explanation restates it. No options — the student answers in
 * their head and taps to reveal. Never invents a question about
 * another concept, because there is nothing here but this scene.
 */
export function fallbackPracticeForConcept(concept: ExplainerScene): ExplainerScene {
  const keyIdea = concept.onScreenText || concept.title;
  return {
    title: `Quick check: ${concept.title}`,
    narration: `Quick check. In your own words, what is the key idea of ${concept.title}? Take a moment to answer in your head, then check yourself.`,
    onScreenText: `Quick check: ${concept.title}`,
    visual: "A question card with the answer hidden until you try it yourself.",
    kind: "practice",
    conceptId: concept.conceptId,
    question: `In your own words, what is the key idea of ${concept.title}?`,
    correctAnswer: keyIdea,
    explanation: `The key idea is: ${keyIdea}.`,
  };
}

/**
 * Guarantee the invariant every player relies on: after every
 * TEACH scene there is exactly one practice scene, tied to that
 * same concept, and no practice scene appears before the first
 * teach scene or after a concept it does not belong to.
 * (Wave 41: hook/recap/closing scenes are framing — they never
 * get a practice check, and a practice scene the model put after
 * one of them is dropped, not shown.)
 *
 * - Teach scenes keep their order and get ids (concept-1, …)
 *   when they have none.
 * - A practice scene is kept only when its conceptId matches the
 *   teach scene right before it (a practice with no id matches by
 *   position); a mismatched one is replaced by the fallback recall
 *   check for that concept, so a wrong-concept question can never
 *   reach the student.
 * - A missing practice is filled with the fallback recall check.
 * - Practice scenes before the first teach scene are dropped.
 * Returns a new array; the input is never mutated.
 */
export function ensurePracticeAfterEachConcept(scenes: ExplainerScene[]): ExplainerScene[] {
  const out: ExplainerScene[] = [];
  let conceptCount = 0;
  let lastConcept: ExplainerScene | null = null;
  let practicePendingFor: ExplainerScene | null = null;

  const flushPending = () => {
    if (practicePendingFor) {
      out.push(fallbackPracticeForConcept(practicePendingFor));
      practicePendingFor = null;
    }
  };

  for (const raw of scenes) {
    if (isConceptScene(raw)) {
      flushPending();
      if (!isTeachScene(raw)) {
        // Hook / recap / closing: framing, no practice after it.
        out.push({ ...raw, kind: "concept", role: roleOf(raw) });
        lastConcept = null;
        practicePendingFor = null;
        continue;
      }
      conceptCount += 1;
      const concept: ExplainerScene = {
        ...raw,
        kind: "concept",
        role: "teach",
        conceptId: raw.conceptId || conceptIdFor(conceptCount),
      };
      out.push(concept);
      lastConcept = concept;
      practicePendingFor = concept;
    } else {
      // A practice scene: keep it only if it belongs to the
      // concept right before it.
      if (!lastConcept || !practicePendingFor) continue;
      const matches =
        !raw.conceptId || raw.conceptId === lastConcept.conceptId;
      if (matches) {
        out.push({
          ...raw,
          kind: "practice",
          conceptId: lastConcept.conceptId,
          question: raw.question || fallbackPracticeForConcept(lastConcept).question,
          correctAnswer: raw.correctAnswer ?? fallbackPracticeForConcept(lastConcept).correctAnswer,
        });
      } else {
        out.push(fallbackPracticeForConcept(lastConcept));
      }
      practicePendingFor = null;
    }
  }
  flushPending();
  return out;
}

/**
 * Check the practice invariant on a finished script. Returns a
 * list of problems (empty = the script is good): a practice scene
 * before the first teach scene, a teach scene with no practice
 * after it, or a practice whose conceptId does not match the
 * teach scene right before it. Hook/recap/closing scenes need no
 * practice (Wave 41).
 */
export function validatePracticePlacement(scenes: ExplainerScene[]): string[] {
  const problems: string[] = [];
  let seenConcept = false;
  for (let i = 0; i < scenes.length; i += 1) {
    const s = scenes[i];
    if (isTeachScene(s)) {
      seenConcept = true;
      const next = scenes[i + 1];
      if (!next || !isPracticeScene(next)) {
        problems.push(`concept "${s.title}" has no practice scene after it`);
      } else if (
        s.conceptId &&
        next.conceptId &&
        s.conceptId !== next.conceptId
      ) {
        problems.push(
          `practice after "${s.title}" belongs to "${next.conceptId}", not "${s.conceptId}"`
        );
      }
    } else if (isPracticeScene(s) && !seenConcept) {
      problems.push("a practice scene appears before the first concept scene");
    } else if (
      isPracticeScene(s) &&
      !(i > 0 && isTeachScene(scenes[i - 1]))
    ) {
      problems.push(
        `practice scene "${s.title}" does not follow a teach scene`
      );
    }
  }
  return problems;
}

// ---------------------------------------------------------------------------
// Visual representations — what the player draws per concept scene
// (Wave 11 Job 3, user Dec 6).
//
// Every concept scene shows something visual, not just narration
// + a caption: the narration is split into short steps (one idea
// at a time, revealed in order), and the visual direction picks
// the diagram shape — a step chain, a cycle, a comparison, a
// worked formula, or a labeled diagram. All of it is derived
// from the scene's own words; nothing is invented.
// ---------------------------------------------------------------------------

export type SceneVisualKind = "steps" | "cycle" | "compare" | "formula" | "diagram";

/**
 * Which visual shape fits this scene, from its visual direction
 * (and title as a fallback). Keyword-matched, in priority order:
 * a cycle beats a plain step list, a comparison beats steps, a
 * formula/equation gets the worked-example layout.
 */
export function visualKindForScene(scene: ExplainerScene): SceneVisualKind {
  const text = `${scene.visual} ${scene.title}`.toLowerCase();
  if (/\b(cycle|circular|loop|round|repeat|back to the start)\b/.test(text)) return "cycle";
  if (/\b(versus|vs\.?|compare|comparison|before and after|two sides|contrast)\b/.test(text)) return "compare";
  if (/\b(formula|equation|calculation|solve|worked example|plug in)\b/.test(text)) return "formula";
  if (/\b(diagram|label|map|chart|graph|parts of|anatomy|structure)\b/.test(text)) return "diagram";
  return "steps";
}

/**
 * The scene's narration as short steps — one idea at a time, in
 * order, at most 3. The player reveals them one by one instead of
 * showing the whole caption at once, so the student follows the
 * idea step by step. Sentences are kept whole (never cut
 * mid-sentence); a one-sentence narration yields one step.
 */
export function visualStepsForScene(scene: ExplainerScene): string[] {
  const sentences = scene.narration
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const steps = sentences.length > 0 ? sentences : [scene.onScreenText || scene.title];
  return steps.slice(0, 3).map((s) => (s.length > 110 ? `${s.slice(0, 107)}…` : s));
}

// ---------------------------------------------------------------------------
// Human narration — the script sounds spoken, not read (Wave 17
// Job 2, user Dec 8: "fix the podcast tone, make it sound much
// more human. Same with the videos tone".)
//
// Two layers, both in this file so they are pure and pinned by
// tests:
//
// 1. HUMAN_NARRATION_TONE_INSTRUCTION — appended to the system
//    prompt by the route, so NEW scripts are written the human
//    way: contractions, direct address, one idea per sentence,
//    no stiff openers. It says nothing about simplifying — the
//    age-tier vocabulary stands, the tone changes, not the level.
// 2. humanizeNarration() — a deterministic rewrite the route
//    runs over EVERY scene (fresh and cached alike), so even a
//    script written before this wave, or one where the model
//    ignored the tone instruction, still speaks human: stiff
//    phrases swapped for spoken ones, expansions contracted.
//    It never touches facts, numbers, names, or the on-screen
//    text — only the spoken narration — and it is idempotent, so
//    running it over an already-human script changes nothing.
// ---------------------------------------------------------------------------

/** Appended to the video-explainer system prompt by the route. */
export const HUMAN_NARRATION_TONE_INSTRUCTION =
  "Write the narration like a friendly tutor talking to ONE student out loud, not like a textbook page. " +
  "Use contractions (don't, it's, you're), talk to the student directly ('you'), keep sentences short — one idea per sentence — " +
  "and vary the rhythm so it sounds spoken, never a flat list read aloud. " +
  "Never open a scene with a stiff phrase like 'It is important to note that' or 'In conclusion'. " +
  "Keep the vocabulary for this student's age tier — sound human, not simpler.";

/** One phrase swap: stiff written English → spoken English. A
 *  match that starts a sentence keeps its capital. */
function replacePhrase(text: string, pattern: RegExp, replacement: string): string {
  return text.replace(pattern, (match) => {
    if (/^[A-Z]/.test(match)) {
      return replacement.charAt(0).toUpperCase() + replacement.slice(1);
    }
    return replacement;
  });
}

/**
 * Rewrite one narration so it sounds spoken: stiff openers and
 * textbook phrasing become conversational, and formal expansions
 * become contractions. Nothing else changes — no fact, number,
 * name or example is added, removed or reworded, and the text
 * keeps its sentences in order. Idempotent: humanising an
 * already-human narration returns it unchanged.
 *
 * Before: "It is important to note that plants do not make food
 * without light. Furthermore, they cannot grow in the dark."
 * After:  "Here's the thing — plants don't make food without
 * light. And they can't grow in the dark."
 */
export function humanizeNarration(narration: string): string {
  let out = narration;

  // Stiff phrasing first — some of these contain "it is", which
  // the contractions below would otherwise catch first.
  const stiff: Array<[RegExp, string]> = [
    [/it is important to note that/gi, "here's the thing —"],
    [/it is important to remember that/gi, "remember —"],
    [/in conclusion,?/gi, "so, to wrap it up,"],
    [/furthermore,?/gi, "and"],
    [/moreover,?/gi, "also"],
    [/therefore,?/gi, "so"],
    [/in addition,?/gi, "plus"],
    [/as a result,?/gi, "so"],
    [/in other words,?/gi, "put simply"],
    [/it is clear that/gi, "clearly"],
    [/first of all,?/gi, "first"],
    [/in order to/gi, "to"],
    [/one must/gi, "you need to"],
    [/utilizes/gi, "uses"],
    [/utilize/gi, "use"],
    [/demonstrates/gi, "shows"],
    [/demonstrate/gi, "show"],
    [/however,?/gi, "but"],
    [/additionally,?/gi, "also"],
    [/subsequently,?/gi, "then"],
    [/approximately/gi, "about"],
    [/numerous/gi, "many"],
    [/assist/gi, "help"],
    [/purchase/gi, "buy"],
    [/require/gi, "need"],
    [/obtain/gi, "get"],
    [/observe/gi, "see"],
    [/contains/gi, "has"],
    [/it should be noted that/gi, ""],
    [/due to the fact that/gi, "because"],
    [/in the event that/gi, "if"],
    [/a large number of/gi, "lots of"],
  ];
  for (const [pattern, replacement] of stiff) {
    out = replacePhrase(out, pattern, replacement);
  }

  // Contractions — the single biggest "sounds human" change.
  const contractions: Array<[RegExp, string]> = [
    [/\bwill not\b/gi, "won't"],
    [/\bcan not\b/gi, "can't"],
    [/\bcannot\b/gi, "can't"],
    [/\bdo not\b/gi, "don't"],
    [/\bdoes not\b/gi, "doesn't"],
    [/\bdid not\b/gi, "didn't"],
    [/\bis not\b/gi, "isn't"],
    [/\bare not\b/gi, "aren't"],
    [/\bwas not\b/gi, "wasn't"],
    [/\bwere not\b/gi, "weren't"],
    [/\bhave not\b/gi, "haven't"],
    [/\bhas not\b/gi, "hasn't"],
    [/\bhad not\b/gi, "hadn't"],
    [/\bwould not\b/gi, "wouldn't"],
    [/\bshould not\b/gi, "shouldn't"],
    [/\bcould not\b/gi, "couldn't"],
    [/\bmust not\b/gi, "mustn't"],
    [/\bit is\b/gi, "it's"],
    [/\bthat is\b/gi, "that's"],
    [/\bthere is\b/gi, "there's"],
    [/\bwhat is\b/gi, "what's"],
    [/\bwhat will\b/gi, "what'll"],
    [/\bwho is\b/gi, "who's"],
    [/\bhere is\b/gi, "here's"],
    [/\bhe is\b/gi, "he's"],
    [/\bshe is\b/gi, "she's"],
    [/\byou are\b/gi, "you're"],
    [/\bwe are\b/gi, "we're"],
    [/\bthey are\b/gi, "they're"],
    [/\bI am\b/gi, "I'm"],
    [/\blet us\b/gi, "let's"],
    [/\bit will\b/gi, "it'll"],
    [/\byou will\b/gi, "you'll"],
    [/\bwe will\b/gi, "we'll"],
    [/\bthey will\b/gi, "they'll"],
    [/\bI will\b/gi, "I'll"],
    [/\bI have\b/gi, "I've"],
    [/\byou have\b/gi, "you've"],
    [/\bwe have\b/gi, "we've"],
    [/\bthey have\b/gi, "they've"],
  ];
  for (const [pattern, replacement] of contractions) {
    out = replacePhrase(out, pattern, replacement);
  }
  return out;
}

/**
 * Humanise every scene's narration in a script. Returns a new
 * array; the input is never mutated. Only `narration` changes —
 * title, on-screen text, visual direction, question, options
 * and answers are returned exactly as they were.
 */
export function humanizeExplainerScenes(scenes: ExplainerScene[]): ExplainerScene[] {
  return scenes.map((scene) => ({
    ...scene,
    narration: humanizeNarration(scene.narration),
  }));
}

// ---------------------------------------------------------------------------
// Animation timing — the motion the player and the download canvas
// share, as pure functions (Wave 17 Job 3).
//
// What was static before this wave, audited Dec 8:
// - The player had exactly ONE motion: a 0.45s fade-up when the
//   scene changed. Step reveals were a `transition-colors` class
//   only — an instant colour swap, no movement. The gradient
//   backdrop never moved, and nothing moved continuously while a
//   scene played.
// - The Video Studio download canvas redrew the IDENTICAL frame
//   every 100ms (same gradient, same text, same position) — the
//   downloaded .webm was a static slide per scene, not an
//   animation at all.
// What animates now: steps slide + fade in one at a time (the
// player), the current step pulses, the backdrop drifts across
// each scene, a speaking equalizer moves while the narration
// plays, and the download canvas draws a real frame per tick
// (key phrase slides in, steps fade in one by one, an accent
// sweeps across, a progress bar fills). Every timing rule below
// is pure, so it is pinned by tests in lib/videoAnimation.test.ts.
// ---------------------------------------------------------------------------

/**
 * How many of a scene's steps are revealed at this point in the
 * scene — the rule the player used inline before this wave, now
 * shared with the download canvas: the first step shows from the
 * start, the rest arrive evenly across the scene, and all of
 * them are showing by the end. A scene with no steps reveals
 * none; a zero/negative duration reveals them all at once.
 */
export function revealedStepsForProgress(
  sceneElapsedSeconds: number,
  sceneDurationSecondsValue: number,
  stepCount: number
): number {
  if (stepCount <= 0) return 0;
  if (sceneDurationSecondsValue <= 0) return stepCount;
  return Math.min(
    stepCount,
    Math.floor((Math.max(0, sceneElapsedSeconds) / sceneDurationSecondsValue) * stepCount) + 1
  );
}

/**
 * The speaking equalizer's bar heights (0.2–1) at this moment in
 * a scene — one slow sine per bar, each with its own speed and
 * phase, so the bars never move in lockstep like a metronome.
 * Deterministic: the same elapsed time always gives the same
 * heights, and the player drives it from its progress clock, so
 * the bars move while the narration plays and freeze the moment
 * the student pauses. `barCount` is 5 in the player.
 */
export function equalizerBarHeights(elapsedSeconds: number, barCount = 5): number[] {
  const t = Math.max(0, elapsedSeconds);
  return Array.from({ length: barCount }, (_, i) => {
    const wave = 0.5 + 0.5 * Math.sin(t * (1.6 + i * 0.9) + i * 1.3);
    return 0.2 + 0.8 * wave;
  });
}

/** One frame of the download canvas's animation for a scene. All
 *  values are 0–1 unless noted — the canvas in VideoStudio turns
 *  them into pixels, this function only decides the timing. */
export type DownloadFrame = {
  /** 0 at the scene's start, 1 at its end. */
  progress: number;
  /** The key phrase's opacity: 0 → 1 over the first 600ms. */
  keyPhraseAlpha: number;
  /** The key phrase's slide-in offset in px: +64 → 0 over the
   *  first 600ms (ease-out), so it glides in from the right. */
  keyPhraseSlideX: number;
  /** The scene title's opacity: 0 → 1 between 400–800ms. */
  titleAlpha: number;
  /** Steps revealed so far, paced exactly like the player. */
  visibleSteps: number;
  /** Per-step opacity: each step fades 0 → 1 over 400ms from
   *  the moment it is revealed. */
  stepAlphas: number[];
  /** The accent sweep's position, 0 → 1, looping every 2.4s —
   *  the one element that keeps moving for the whole scene. */
  accentX: number;
};

function easeOutCubic(t: number): number {
  const clamped = Math.min(1, Math.max(0, t));
  return 1 - Math.pow(1 - clamped, 3);
}

/**
 * The download frame for a scene at `elapsedMs` into it. At 0ms
 * the key phrase is invisible and off to the right, the first
 * step is already revealed (fading in), and the accent starts
 * its sweep; by the end everything is fully in and progress is
 * 1. Practice scenes have no steps — the frame still animates
 * the key phrase (the question), the title and the accent.
 */
export function downloadFrameAt(scene: ExplainerScene, elapsedMs: number): DownloadFrame {
  const durMs = sceneDurationSeconds(scene.narration, scene) * 1000;
  const elapsed = Math.max(0, elapsedMs);
  const progress = durMs > 0 ? Math.min(1, elapsed / durMs) : 1;
  const keyT = easeOutCubic(elapsed / 600);
  const steps = isPracticeScene(scene) ? [] : visualStepsForScene(scene);
  const visibleSteps = revealedStepsForProgress(elapsed / 1000, durMs / 1000, steps.length);
  const stepAlphas = steps.map((_, i) => {
    // Step 0 is revealed from the start; step i (i ≥ 1) is
    // revealed when the player's pacing reaches it.
    const revealAtMs = i === 0 ? 0 : (i / steps.length) * durMs;
    return easeOutCubic((elapsed - revealAtMs) / 400);
  });
  return {
    progress,
    keyPhraseAlpha: keyT,
    keyPhraseSlideX: 64 * (1 - keyT),
    titleAlpha: easeOutCubic((elapsed - 400) / 400),
    visibleSteps,
    stepAlphas,
    accentX: (elapsed % 2400) / 2400,
  };
}

// ---------------------------------------------------------------------------
// Mini-video length — 20–45s (Batch 3, item 10, Dec 5 gap closure).
//
// A "quick" script from /api/video-explainer is 3 scenes × 25–60
// words = 30–72s at 150 wpm, so a mini-video can come back LONGER
// than the 20–45s the UI promises. The cap below is applied in
// MiniExplainer after the fetch (the route itself is owned by
// another job and is not touched): trailing scenes are dropped
// whole — narration is never cut mid-sentence and nothing is
// invented to pad a short video, so a script that comes back short
// stays short and the UI shows its real length instead.
// ---------------------------------------------------------------------------

/** A mini-video is 20–45 seconds long. */
export const MINI_VIDEO_MIN_SECONDS = 20;
export const MINI_VIDEO_MAX_SECONDS = 45;

/** Thinking time counted per practice scene inside a mini-video
 *  (the player still waits indefinitely for the answer). */
export const MINI_PRACTICE_PAUSE_SECONDS = 6;

/**
 * Cap a mini-video's scenes to MINI_VIDEO_MAX_SECONDS by dropping
 * whole scenes until the total fits — narration is never cut
 * mid-sentence. At least one scene is always kept (a single scene
 * is at most 45s — see sceneDurationSeconds — so one scene always
 * fits). Returns the kept scenes, their total, and how many were
 * dropped. A video already within range comes back unchanged; a
 * video under the minimum is NOT lengthened — there is nothing
 * honest to pad it with, so the UI shows its real length.
 *
 * First, practice thinking time is counted as
 * MINI_PRACTICE_PAUSE_SECONDS instead of the full
 * PRACTICE_ANSWER_SECONDS: the player waits for the student's
 * answer as long as they need either way (there is no
 * auto-advance timer), so the 20s is only duration bookkeeping —
 * and at 20s a popup could never fit hook + teach + check +
 * closing inside 45s. The heading still shows the real counted
 * length.
 *
 * Drop order (Wave 41 — the popup keeps the hook → teach → recap
 * → closing shape whenever it can): the recap goes first (its key
 * phrases were just taught), then whole teach+practice pairs from
 * the end (a practice is never orphaned from its teach scene, so
 * the practice invariant still holds), then the closing, and only
 * as a last resort trailing scenes. The hook — frame 1, the
 * scroll-stopper — is dropped only if it is the last scene left.
 * Role-less scripts (all teach, no practice) behave exactly as
 * before: trailing scenes drop one by one.
 */
export function capMiniVideoScenes(scenes: ExplainerScene[]): {
  scenes: ExplainerScene[];
  totalSeconds: number;
  dropped: number;
} {
  let kept = [...scenes];
  let total = totalVideoSeconds(kept);
  if (total > MINI_VIDEO_MAX_SECONDS) {
    kept = kept.map((s) =>
      isPracticeScene(s) && (s.pauseSeconds ?? PRACTICE_ANSWER_SECONDS) > MINI_PRACTICE_PAUSE_SECONDS
        ? { ...s, pauseSeconds: MINI_PRACTICE_PAUSE_SECONDS }
        : s
    );
    total = totalVideoSeconds(kept);
  }
  const dropAt = (indices: number[]) => {
    const drop = new Set(indices);
    kept = kept.filter((_, i) => !drop.has(i));
    total = totalVideoSeconds(kept);
  };
  while (kept.length > 1 && total > MINI_VIDEO_MAX_SECONDS) {
    const recapIdx = kept.findIndex(
      (s) => isConceptScene(s) && roleOf(s) === "recap"
    );
    const teachIdxs = kept
      .map((s, i) => (isTeachScene(s) ? i : -1))
      .filter((i) => i >= 0);
    if (recapIdx >= 0 && teachIdxs.length >= 1) {
      dropAt([recapIdx]);
      continue;
    }
    if (teachIdxs.length > 1) {
      // Drop the last teach scene together with its practice.
      const lastTeach = teachIdxs[teachIdxs.length - 1];
      const pair = [lastTeach];
      if (kept[lastTeach + 1] && isPracticeScene(kept[lastTeach + 1])) {
        pair.push(lastTeach + 1);
      }
      dropAt(pair);
      continue;
    }
    const closingIdx = kept.findIndex(
      (s) => isConceptScene(s) && roleOf(s) === "closing"
    );
    if (closingIdx >= 0) {
      dropAt([closingIdx]);
      continue;
    }
    if (teachIdxs.length === 1 && kept.length > 2) {
      // One teach pair left plus framing: the pair goes before
      // the hook does (the recap, if it survived this far, still
      // carries the key phrases).
      const onlyTeach = teachIdxs[0];
      const pair = [onlyTeach];
      if (kept[onlyTeach + 1] && isPracticeScene(kept[onlyTeach + 1])) {
        pair.push(onlyTeach + 1);
      }
      if (pair.length < kept.length) {
        dropAt(pair);
        continue;
      }
    }
    dropAt([kept.length - 1]);
  }
  return { scenes: kept, totalSeconds: total, dropped: scenes.length - kept.length };
}

/** Caption cues: one cue per scene, with start/end in seconds. */
export function sceneCaptions(scenes: ExplainerScene[]): Array<{ start: number; end: number; text: string }> {
  let t = 0;
  return scenes.map((s) => {
    const dur = sceneDurationSeconds(s.narration, s);
    const cue = { start: t, end: t + dur, text: s.onScreenText || s.narration };
    t += dur;
    return cue;
  });
}

export const EXPLAINER_SPEEDS = [0.75, 1, 1.25, 1.5] as const;

// ---------------------------------------------------------------------------
// Style length budgets — the length option actually constrains the
// video (Wave 42, user Dec 12: "Quick 60-Second Recap" produced a
// 211s video). The prompt asks for the right size, but nothing
// enforced it: a model returning 6 teach scenes with a 20s practice
// pause after each blows any budget. capVideoScenesForStyle() is
// the deterministic backstop the route runs on every script (fresh
// and cached): narration is sentence-trimmed to a per-role word
// budget, practice thinking time is counted at the style's pause,
// and whole teach+practice pairs drop from the end until the total
// fits. Hook → teach → recap → closing always survives; narration
// is never cut mid-sentence and nothing is invented.
// ---------------------------------------------------------------------------

export type StyleLengthBudget = {
  /** The length the option promises, in seconds. */
  targetSeconds: number;
  /** Hard ceiling the finished video must not exceed. */
  maxSeconds: number;
  /** Most teach scenes this style may carry. */
  maxTeachScenes: number;
  /** Fewest teach scenes kept while trimming to fit. */
  minTeachScenes: number;
  /** Narration word budget per role (sentence-trimmed). */
  words: Record<SceneRole | "practice", number>;
  /** Practice thinking time counted in the duration. */
  practicePauseSeconds: number;
};

export const STYLE_LENGTH_BUDGETS: Record<ExplainerStyle, StyleLengthBudget> = {
  // ~60s: hook 7s + 2×(teach 15s + practice 5s+5s) + recap 8s +
  // closing 7s ≈ 72s worst case, typically ~60s.
  quick: {
    targetSeconds: 60,
    maxSeconds: 75,
    maxTeachScenes: 2,
    minTeachScenes: 1,
    words: { hook: 16, teach: 36, recap: 20, closing: 16, practice: 12 },
    practicePauseSeconds: 5,
  },
  story: {
    targetSeconds: 180,
    maxSeconds: 210,
    maxTeachScenes: 5,
    minTeachScenes: 2,
    words: { hook: 20, teach: 50, recap: 30, closing: 20, practice: 15 },
    practicePauseSeconds: 10,
  },
  "deep-dive": {
    targetSeconds: 270,
    maxSeconds: 300,
    maxTeachScenes: 6,
    minTeachScenes: 2,
    words: { hook: 20, teach: 60, recap: 30, closing: 20, practice: 15 },
    practicePauseSeconds: 15,
  },
};

/** Trim narration to a word budget at sentence boundaries — whole
 *  sentences only, at least the first sentence always kept. */
export function trimNarrationToWords(narration: string, maxWords: number): string {
  const sentences = narration
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (sentences.length <= 1) return narration.trim();
  const kept: string[] = [];
  let words = 0;
  for (const sentence of sentences) {
    const count = sentence.split(/\s+/).filter(Boolean).length;
    if (kept.length > 0 && words + count > maxWords) break;
    kept.push(sentence);
    words += count;
  }
  return kept.join(" ");
}

/**
 * Constrain a script to its style's length budget. Teach scenes
 * beyond the style maximum drop first (with their practice), then
 * narration sentence-trims to the per-role word budget, then whole
 * teach+practice pairs drop from the end until the total fits the
 * ceiling (never below minTeachScenes; if a single huge first
 * sentence still busts the ceiling, teach narration trims harder).
 * Framing scenes are never dropped. Returns a new array.
 */
export function capVideoScenesForStyle(
  scenes: ExplainerScene[],
  style: ExplainerStyle
): ExplainerScene[] {
  const budget = STYLE_LENGTH_BUDGETS[style];
  let kept = scenes.map((scene) => {
    const role = isPracticeScene(scene) ? "practice" : roleOf(scene);
    return {
      ...scene,
      narration: trimNarrationToWords(scene.narration, budget.words[role]),
      ...(isPracticeScene(scene)
        ? {
            pauseSeconds: Math.min(
              scene.pauseSeconds ?? budget.practicePauseSeconds,
              budget.practicePauseSeconds
            ),
          }
        : {}),
    };
  });

  const dropLastTeachPair = (): boolean => {
    const teachIdxs = kept
      .map((s, i) => (isTeachScene(s) ? i : -1))
      .filter((i) => i >= 0);
    if (teachIdxs.length <= budget.minTeachScenes) return false;
    const lastTeach = teachIdxs[teachIdxs.length - 1];
    const drop = new Set([lastTeach]);
    if (kept[lastTeach + 1] && isPracticeScene(kept[lastTeach + 1])) {
      drop.add(lastTeach + 1);
    }
    kept = kept.filter((_, i) => !drop.has(i));
    return true;
  };

  while (teachScenes(kept).length > budget.maxTeachScenes) {
    if (!dropLastTeachPair()) break;
  }
  while (totalVideoSeconds(kept) > budget.maxSeconds) {
    if (dropLastTeachPair()) continue;
    // At the teach floor and still over (one giant first sentence):
    // trim teach narration harder, sentence by sentence.
    const before = totalVideoSeconds(kept);
    kept = kept.map((scene) =>
      isTeachScene(scene)
        ? {
            ...scene,
            narration: trimNarrationToWords(
              scene.narration,
              Math.max(15, Math.floor(budget.words.teach / 2))
            ),
          }
        : scene
    );
    if (totalVideoSeconds(kept) >= before) break;
  }
  return kept;
}
