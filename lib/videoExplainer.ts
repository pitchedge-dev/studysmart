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
