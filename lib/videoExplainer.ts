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
 */

export type ExplainerStyle = "quick" | "deep-dive" | "story";

export const EXPLAINER_STYLES: Array<{ id: ExplainerStyle; label: string; description: string }> = [
  { id: "quick", label: "Quick 60-Second Recap", description: "The essentials in about a minute." },
  { id: "deep-dive", label: "Deep-Dive Whiteboard Explainer", description: "Step by step, with worked examples." },
  { id: "story", label: "Story-Analogy Mode", description: "The idea as a story you can picture." },
];

export type ExplainerScene = {
  title: string;
  narration: string;
  onScreenText: string;
  visual: string;
};

export const WORDS_PER_MINUTE = 150;

/** Seconds a narration takes to speak at 150 wpm (min 3s, max 45s). */
export function sceneDurationSeconds(narration: string): number {
  const words = narration.trim().split(/\s+/).filter(Boolean).length;
  const seconds = (words / WORDS_PER_MINUTE) * 60;
  return Math.min(45, Math.max(3, Math.ceil(seconds)));
}

export function totalVideoSeconds(scenes: ExplainerScene[]): number {
  return scenes.reduce((n, s) => n + sceneDurationSeconds(s.narration), 0);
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
    const dur = sceneDurationSeconds(s.narration);
    const cue = { start: t, end: t + dur, text: s.onScreenText || s.narration };
    t += dur;
    return cue;
  });
}

export const EXPLAINER_SPEEDS = [0.75, 1, 1.25, 1.5] as const;
