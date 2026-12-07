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
 */

export type ExplainerStyle = "quick" | "deep-dive" | "story";

export const EXPLAINER_STYLES: Array<{ id: ExplainerStyle; label: string; description: string }> = [
  { id: "quick", label: "Quick 60-Second Recap", description: "The essentials in about a minute." },
  { id: "deep-dive", label: "Deep-Dive Whiteboard Explainer", description: "Step by step, with worked examples." },
  { id: "story", label: "Story-Analogy Mode", description: "The idea as a story you can picture." },
];

export type ExplainerSceneKind = "concept" | "practice";

export type ExplainerScene = {
  title: string;
  narration: string;
  onScreenText: string;
  visual: string;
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
 * concept scene there is exactly one practice scene, tied to that
 * same concept, and no practice scene appears before the first
 * concept or after a concept it does not belong to.
 *
 * - Concept scenes keep their order and get ids (concept-1, …)
 *   when they have none.
 * - A practice scene is kept only when its conceptId matches the
 *   concept right before it (a practice with no id matches by
 *   position); a mismatched one is replaced by the fallback recall
 *   check for that concept, so a wrong-concept question can never
 *   reach the student.
 * - A missing practice is filled with the fallback recall check.
 * - Practice scenes before the first concept are dropped.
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
      conceptCount += 1;
      const concept: ExplainerScene = {
        ...raw,
        kind: "concept",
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
 * before the first concept, a concept with no practice after it,
 * or a practice whose conceptId does not match the concept right
 * before it.
 */
export function validatePracticePlacement(scenes: ExplainerScene[]): string[] {
  const problems: string[] = [];
  let seenConcept = false;
  for (let i = 0; i < scenes.length; i += 1) {
    const s = scenes[i];
    if (isConceptScene(s)) {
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
    } else if (!seenConcept) {
      problems.push("a practice scene appears before the first concept scene");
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

/**
 * Cap a mini-video's scenes to MINI_VIDEO_MAX_SECONDS by dropping
 * trailing scenes, whole, until the total fits. At least one scene
 * is always kept (a single scene is at most 45s — see
 * sceneDurationSeconds — so one scene always fits). Returns the
 * kept scenes, their total, and how many were dropped. A video
 * that is already within range comes back unchanged; a video under
 * the minimum is NOT lengthened — there is nothing honest to pad
 * it with, so the UI shows its real (shorter) length.
 *
 * Practice scenes (Wave 11 Job 3): the cap drops whole trailing
 * scenes, so a practice scene is always dropped BEFORE the
 * concept it belongs to — a capped video can lose a concept's
 * practice check, but never keeps a practice whose concept was
 * dropped. The practice invariant still holds on what remains.
 */
export function capMiniVideoScenes(scenes: ExplainerScene[]): {
  scenes: ExplainerScene[];
  totalSeconds: number;
  dropped: number;
} {
  let kept = [...scenes];
  let total = totalVideoSeconds(kept);
  while (kept.length > 1 && total > MINI_VIDEO_MAX_SECONDS) {
    kept = kept.slice(0, -1);
    total = totalVideoSeconds(kept);
  }
  return { scenes: kept, totalSeconds: total, dropped: scenes.length - kept.length };
}

// ---------------------------------------------------------------------------
// Mini-video auto-open — fires ONCE, on the 2nd miss in a module.
//
// The parent (GuideBatch3Tools / GuideView — NOT this file) owns the
// decision: it counts misses per module from the error records
// (lib/errorTracking: weakConcepts → misses >= 2) and keeps the
// dismissed / already-opened module keys in its own state. This
// module only answers the pure question, so the rule is pinned by
// a test and can never drift between the two parents.
// ---------------------------------------------------------------------------

/** A mini-video auto-opens on this many misses in one module. */
export const MINI_VIDEO_AUTO_OPEN_MISSES = 2;

/**
 * Dismiss / already-opened tracking for mini-video auto-open. The
 * parent keeps this in its own state (useState in GuideBatch3Tools
 * / GuideView) — there is no global store for it, and the keys are
 * module keys (module title, or the concept title for a
 * concept-level offer), never invented ids.
 */
export type MiniVideoAutoOpenState = {
  /** Module keys the student closed (dismissed) the auto-opened
   *  mini-video for — it must never auto-open for them again. */
  dismissed: string[];
  /** Module keys already auto-opened once — auto-open fires once
   *  per module, even if the student misses more questions there. */
  autoOpened: string[];
};

export function emptyMiniVideoAutoOpenState(): MiniVideoAutoOpenState {
  return { dismissed: [], autoOpened: [] };
}

/**
 * Should the mini-video for this module auto-open now? True only
 * when the student has missed at least MINI_VIDEO_AUTO_OPEN_MISSES
 * questions in the module AND the module was neither dismissed nor
 * already auto-opened. A single miss never opens it; a dismissed
 * module never re-opens, however many more misses follow.
 */
export function shouldAutoOpenMiniVideo(
  missCount: number,
  moduleKey: string,
  state: MiniVideoAutoOpenState
): boolean {
  if (!moduleKey) return false;
  if (!Number.isFinite(missCount) || missCount < MINI_VIDEO_AUTO_OPEN_MISSES) {
    return false;
  }
  if (state.dismissed.includes(moduleKey)) return false;
  if (state.autoOpened.includes(moduleKey)) return false;
  return true;
}

/** Record that the mini-video for this module auto-opened (so it
 *  never auto-opens for the module again). Returns a new state. */
export function markMiniVideoAutoOpened(
  state: MiniVideoAutoOpenState,
  moduleKey: string
): MiniVideoAutoOpenState {
  if (!moduleKey || state.autoOpened.includes(moduleKey)) return state;
  return { ...state, autoOpened: [...state.autoOpened, moduleKey] };
}

/** Record that the student dismissed (closed) the auto-opened
 *  mini-video for this module. Returns a new state. */
export function dismissMiniVideoAutoOpen(
  state: MiniVideoAutoOpenState,
  moduleKey: string
): MiniVideoAutoOpenState {
  if (!moduleKey || state.dismissed.includes(moduleKey)) return state;
  return { ...state, dismissed: [...state.dismissed, moduleKey] };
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
