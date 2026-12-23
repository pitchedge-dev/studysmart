/**
 * Psychology-of-People video style layer (Wave 41 Job B, user
 * Dec 12: "for the video generation the videos are cool animated
 * and still educational on your desired topic. I would like the
 * video style to be the same as the psychology of people who
 * channel").
 *
 * That channel's locked rules, adapted to teaching:
 * - SCROLL-STOPPER: frame 1 is a visual punch, readable sound-off
 *   (bold on-screen text + big expressive character, full opacity
 *   from the first frame — the hook is a CUT, never a fade-in
 *   from blank).
 * - FUN RULE: one visual-gag moment per key idea, big expressive
 *   faces, DRESSED sets (never an empty room), a visual-gag
 *   recap, SFX + a low music bed, punch-in zooms.
 * - Smooth crossfade or direct cut only — NEVER flash frames;
 *   no scene (or caption cue) under 0.5s.
 * - Bold burned-in captions synced to the narration, sentence
 *   by sentence.
 * - Narrated-listicle energy: hook (surprising question/claim
 *   about the topic) → key ideas taught with a visual demo/gag →
 *   recap/twist → closing question for the student.
 * - Still topic-true: every claim comes from the generated
 *   script; the structure backstop below builds a missing
 *   hook/recap/closing ONLY from the teach scenes' own words
 *   plus generic framing ("Which one surprised you most?") —
 *   it never invents a fact, study, or example. Age-tier wording
 *   and moderation keep applying in the route, unchanged.
 *
 * Everything here is pure and deterministic, so the style is
 * pinned by lib/videoStyle.test.ts. The renderers that consume
 * it: components/ExplainerPlayer.tsx (DOM/SVG live player, both
 * Video Studio and the in-guide popup) and lib/videoCanvas.ts
 * (the .webm download canvas). Audio is scheduled here and
 * played by lib/videoAudio.ts (generated oscillators only — no
 * copyrighted audio, no paid service).
 */
import {
  downloadFrameAt,
  isConceptScene,
  isPracticeScene,
  isTeachScene,
  roleOf,
  sceneDurationSeconds,
  visualStepsForScene,
  type DownloadFrame,
  type ExplainerScene,
  type SceneRole,
} from "./videoExplainer";

// ---------------------------------------------------------------------------
// Script structure — hook → teach → recap → closing question.
// ---------------------------------------------------------------------------

/**
 * Guarantee the script shape, whatever the model returned:
 * exactly one hook first, the teach/practice flow in its original
 * order, one recap, one closing question last.
 *
 * - Scenes the model already roled keep their words; extra
 *   hook/recap/closing scenes are demoted to teach scenes (they
 *   still teach, they just lose the framing slot).
 * - A missing hook/recap/closing is built ONLY from the teach
 *   scenes' own on-screen text/title plus generic framing — no
 *   new fact is ever introduced. The hook teases the first key
 *   phrase as a question; the recap restates the key phrases;
 *   the closing asks which idea surprised the student.
 * - A script with no teach scene at all is returned unchanged
 *   (there is nothing to frame); the practice safety net and the
 *   route's moderation still apply to it.
 * Idempotent: structuring a structured script returns it as-is,
 * so cached scripts can be re-structured safely.
 */
export function ensureScriptStructure(
  scenes: ExplainerScene[]
): ExplainerScene[] {
  const teachFlow: ExplainerScene[] = [];
  let hook: ExplainerScene | null = null;
  let recap: ExplainerScene | null = null;
  let closing: ExplainerScene | null = null;

  for (const scene of scenes) {
    if (isPracticeScene(scene)) {
      teachFlow.push(scene);
      continue;
    }
    const role = roleOf(scene);
    if (role === "hook" && !hook) hook = { ...scene, role };
    else if (role === "recap" && !recap) recap = { ...scene, role };
    else if (role === "closing" && !closing) closing = { ...scene, role };
    else teachFlow.push({ ...scene, role: "teach" });
  }

  const teaches = teachFlow.filter(isTeachScene);
  if (teaches.length === 0) return scenes;

  const firstTeach = teaches[0];
  const keyPhrases = teaches
    .map((s) => (s.onScreenText || s.title).replace(/[.!?]+$/, "").trim())
    .filter(Boolean)
    .slice(0, 4);

  if (!hook) {
    const tease = keyPhrases[0] || firstTeach.title;
    hook = {
      title: "Wait — really?",
      narration: `Wait. ${tease} — is that really true? Let's find out.`,
      onScreenText: tease,
      visual:
        "Scroll-stopper opening: the big expressive character stares at the camera, jaw dropped, on a dressed set, bold key phrase filling the screen.",
      role: "hook",
      gag: "The character's jaw drops and a starburst pops behind the key phrase.",
    };
  }
  if (!recap) {
    recap = {
      title: "The big ideas",
      narration: `So remember: ${keyPhrases.join(". ")}.`,
      onScreenText: "The big ideas",
      visual:
        "Visual-gag recap on a stage set: confetti falls while each key phrase pops in one at a time and the character celebrates.",
      role: "recap",
      gag: "Confetti cannons fire as each key phrase lands.",
    };
  }
  if (!closing) {
    closing = {
      title: "Your turn",
      narration:
        "Which one surprised you most? Say it out loud, or tell a friend — that's how it sticks.",
      onScreenText: "Which one surprised you?",
      visual:
        "The character points at the camera with a huge curious face; a giant question mark bounces beside them on a dressed set.",
      role: "closing",
      gag: "A giant question mark bounces in and the character points right at you.",
    };
  }

  return [hook, ...teachFlow, recap, closing];
}

/**
 * Check the script shape. Returns problems (empty = good): hook
 * first, closing last, recap right before the closing, exactly
 * one of each framing role, at least one teach scene.
 */
export function validateScriptStructure(scenes: ExplainerScene[]): string[] {
  const problems: string[] = [];
  const conceptRoles = scenes.filter(isConceptScene).map(roleOf);
  const count = (role: SceneRole) =>
    conceptRoles.filter((r) => r === role).length;
  if (scenes.length === 0 || roleOf(scenes[0]) !== "hook" || isPracticeScene(scenes[0])) {
    problems.push("the first scene is not a hook");
  }
  const last = scenes[scenes.length - 1];
  if (!last || isPracticeScene(last) || roleOf(last) !== "closing") {
    problems.push("the last scene is not a closing question");
  }
  const secondLast = scenes[scenes.length - 2];
  if (!secondLast || isPracticeScene(secondLast) || roleOf(secondLast) !== "recap") {
    problems.push("the recap does not sit right before the closing");
  }
  for (const role of ["hook", "recap", "closing"] as const) {
    if (count(role) !== 1) problems.push(`expected exactly one ${role} scene, found ${count(role)}`);
  }
  if (!scenes.some(isTeachScene)) problems.push("no teach scene");
  return problems;
}

// ---------------------------------------------------------------------------
// Dressed sets — never an empty room. The set is picked from the
// scene's own visual direction/title keywords; recap/closing play
// on the stage set (the visual-gag recap / your-turn moment).
// Both renderers (SVG player, canvas download) draw the same prop
// list, so the two surfaces dress the same set.
// ---------------------------------------------------------------------------

export type SetKind = "classroom" | "garden" | "lab" | "space" | "library" | "stage";

export type SetProp =
  | "board" | "window" | "bookshelf" | "rug" | "plant" | "poster" | "lamp"
  | "sun" | "clouds" | "fence" | "tree" | "flowers"
  | "flask" | "beaker"
  | "stars" | "planet" | "moon" | "rocket"
  | "curtain" | "spotlight";

export const SET_PROPS: Record<SetKind, SetProp[]> = {
  classroom: ["board", "window", "bookshelf", "rug", "plant", "poster", "lamp"],
  garden: ["sun", "clouds", "fence", "tree", "flowers", "plant"],
  lab: ["board", "flask", "beaker", "window", "poster", "plant"],
  space: ["stars", "planet", "moon", "rocket", "window"],
  library: ["bookshelf", "lamp", "rug", "window", "plant", "poster"],
  stage: ["curtain", "spotlight", "rug", "poster", "stars"],
};

/** Backdrop gradient + floor colour per set (shared by renderers). */
export const SET_PALETTES: Record<SetKind, { from: string; mid: string; to: string; floor: string }> = {
  classroom: { from: "#4f46e5", mid: "#7c3aed", to: "#db2777", floor: "#312e81" },
  garden: { from: "#0ea5e9", mid: "#22c55e", to: "#84cc16", floor: "#166534" },
  lab: { from: "#0f766e", mid: "#0891b2", to: "#2563eb", floor: "#134e4a" },
  space: { from: "#111827", mid: "#312e81", to: "#6d28d9", floor: "#1e1b4b" },
  library: { from: "#92400e", mid: "#b45309", to: "#db2777", floor: "#451a03" },
  stage: { from: "#7c2d12", mid: "#be185d", to: "#7c3aed", floor: "#500724" },
};

/** Which dressed set a scene plays on, from its own words. */
export function setForScene(scene: ExplainerScene): SetKind {
  const role = isPracticeScene(scene) ? "teach" : roleOf(scene);
  if (role === "recap" || role === "closing") return "stage";
  const text = `${scene.visual} ${scene.title}`.toLowerCase();
  if (/\b(space|planet|star|moon|rocket|orbit|solar|galaxy|astronaut)\b/.test(text)) return "space";
  if (/\b(garden|plant|leaf|leaves|tree|flower|photosynthesis|seed|forest|sunlight)\b/.test(text)) return "garden";
  if (/\b(lab|experiment|flask|beaker|chemical|test tube|microscope)\b/.test(text)) return "lab";
  if (/\b(library|bookshelf|reading|novel|storybook)\b/.test(text)) return "library";
  if (/\b(stage|curtain|spotlight|theatre|theater|performance)\b/.test(text)) return "stage";
  return "classroom";
}

// ---------------------------------------------------------------------------
// Big expressive character — one face per beat.
// ---------------------------------------------------------------------------

export type Expression = "wow" | "thinking" | "aha" | "proud" | "curious" | "determined";

const TEACH_EXPRESSIONS: Expression[] = ["thinking", "aha", "wow", "determined"];

/** The character's face for this scene: shocked hook, thinking →
 *  aha while teaching, proud recap, curious closing. */
export function expressionForScene(scene: ExplainerScene, sceneIndex: number): Expression {
  if (isPracticeScene(scene)) return "thinking";
  switch (roleOf(scene)) {
    case "hook":
      return "wow";
    case "recap":
      return "proud";
    case "closing":
      return "curious";
    default:
      return TEACH_EXPRESSIONS[Math.abs(sceneIndex) % TEACH_EXPRESSIONS.length];
  }
}

// ---------------------------------------------------------------------------
// Visual gags — one laugh per key idea (FUN RULE). The model's gag
// direction is a STAGE DIRECTION: it picks the animation kind and
// is NEVER rendered as visible copy (Wave 42 — directions like
// "The character's jaw drops and a starburst pops…" were showing
// verbatim in the yellow pill). The visible burst label is always
// the fixed short phrase for the role.
// ---------------------------------------------------------------------------

export type GagKind = "starburst" | "pop" | "wobble" | "zoom-face" | "confetti" | "question-bounce";

const TEACH_GAGS: GagKind[] = ["pop", "wobble", "zoom-face"];

const DEFAULT_GAG_LABELS: Record<SceneRole | "practice", string> = {
  hook: "Wait, WHAT?!",
  teach: "Aha!",
  recap: "You did it!",
  closing: "Your turn!",
  practice: "Hmm… you try!",
};

/** The animation a gag direction asks for, from its own keywords —
 *  the only thing the direction is allowed to influence. */
function gagKindFromDirection(direction: string): GagKind | null {
  const text = direction.toLowerCase();
  if (/\bconfetti\b/.test(text)) return "confetti";
  if (/\b(starburst|star burst|explod|burst)\b/.test(text)) return "starburst";
  if (/\bquestion mark\b/.test(text)) return "question-bounce";
  if (/\b(wobble|wobbles|shake|shakes|spin|spins|dizzy)\b/.test(text)) return "wobble";
  if (/\b(zoom|close[- ]?up|face fills|jaw drops?|eyes pop)\b/.test(text)) return "zoom-face";
  if (/\b(pop|pops|bounce|bounces|jump|jumps)\b/.test(text)) return "pop";
  return null;
}

export function gagForScene(
  scene: ExplainerScene,
  sceneIndex: number
): { kind: GagKind; label: string } {
  const role = isPracticeScene(scene) ? "practice" : roleOf(scene);
  const roleKind: GagKind =
    role === "hook"
      ? "starburst"
      : role === "recap"
        ? "confetti"
        : role === "closing" || role === "practice"
          ? "question-bounce"
          : TEACH_GAGS[Math.abs(sceneIndex) % TEACH_GAGS.length];
  const kind =
    (scene.gag ? gagKindFromDirection(scene.gag) : null) ?? roleKind;
  // The label is NEVER the stage direction — fixed burst copy only.
  return { kind, label: DEFAULT_GAG_LABELS[role] };
}

// ---------------------------------------------------------------------------
// Eyebrow label — the small line above the key phrase. Framing
// scenes carry a role label ("Wait — really?"); when the scene's
// own title IS that label (the structure backstop titles them
// exactly that), showing both duplicated it (Wave 42:
// "WAIT — REALLY? · WAIT — REALLY?"). One shared helper for the
// live player, the popup and the download canvas.
// ---------------------------------------------------------------------------

export const ROLE_EYEBROW_LABELS: Partial<Record<SceneRole, string>> = {
  hook: "Wait — really?",
  recap: "The big ideas",
  closing: "Your turn",
};

function normalizeEyebrow(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

export function eyebrowForScene(
  scene: ExplainerScene,
  sceneIndex: number,
  sceneCount: number
): string {
  const title = scene.title.trim();
  if (isPracticeScene(scene)) return title;
  const roleLabel = ROLE_EYEBROW_LABELS[roleOf(scene)];
  if (!roleLabel) return `Scene ${sceneIndex + 1} of ${sceneCount} · ${title}`;
  if (!title || normalizeEyebrow(title) === normalizeEyebrow(roleLabel)) {
    return roleLabel;
  }
  return `${roleLabel} · ${title}`;
}

// ---------------------------------------------------------------------------
// Transitions — crossfade or direct cut ONLY, never a flash frame.
// The hook is a cut at full opacity from frame 1 (scroll-stopper);
// practice questions cut in (the student must act); everything
// else crossfades over 300ms. No scene is ever under 0.5s —
// sceneDurationSeconds floors at 3s, caption cues merge to ≥0.5s.
// ---------------------------------------------------------------------------

export const MIN_SCENE_SECONDS = 0.5;
export const CROSSFADE_MS = 300;

export type SceneTransition = "cut" | "crossfade";

export function transitionForScene(
  scene: ExplainerScene,
  sceneIndex: number
): SceneTransition {
  if (sceneIndex <= 0) return "cut";
  if (isPracticeScene(scene)) return "cut";
  if (roleOf(scene) === "hook") return "cut";
  return "crossfade";
}

/** Incoming-scene opacity at this point in the scene: 1 from the
 *  first frame for a cut; a smooth 0→1 ramp for a crossfade (the
 *  outgoing scene shows underneath, so the screen never flashes
 *  blank or white). */
export function transitionAlphaAt(
  transition: SceneTransition,
  elapsedMs: number
): number {
  if (transition === "cut") return 1;
  return Math.min(1, Math.max(0, elapsedMs / CROSSFADE_MS));
}

// ---------------------------------------------------------------------------
// Punch-in zooms. The hook starts punched-in (1.18×) and settles
// in 350ms, then pushes in slowly; teach scenes punch briefly at
// each step reveal; recap/closing push in gently. Bounded
// 1–1.25× and continuous — sampled frame-to-frame it never jumps,
// so it can never read as a flash or torn frame.
// ---------------------------------------------------------------------------

export const MAX_ZOOM = 1.25;

function easeOutCubic(t: number): number {
  const clamped = Math.min(1, Math.max(0, t));
  return 1 - Math.pow(1 - clamped, 3);
}

export function zoomScaleAt(scene: ExplainerScene, elapsedMs: number): number {
  const elapsed = Math.max(0, elapsedMs);
  const durMs = sceneDurationSeconds(scene.narration, scene) * 1000;
  const progress = durMs > 0 ? Math.min(1, elapsed / durMs) : 1;
  let scale: number;
  if (isPracticeScene(scene)) {
    scale = 1 + 0.03 * progress;
  } else if (roleOf(scene) === "hook") {
    // Punch-in settle, then a slow push for the rest of the hook.
    scale = 1.18 - 0.14 * easeOutCubic(elapsed / 350) + 0.05 * progress;
  } else if (roleOf(scene) === "teach") {
    scale = 1 + 0.04 * progress;
    // A short punch each time a new step is revealed.
    const steps = visualStepsForScene(scene).length;
    for (let i = 1; i < steps; i += 1) {
      const revealAtMs = (i / steps) * durMs;
      const since = elapsed - revealAtMs;
      if (since >= 0 && since < 400) {
        scale += 0.05 * Math.sin((since / 400) * Math.PI);
      }
    }
  } else {
    scale = 1 + 0.07 * progress;
  }
  return Math.min(MAX_ZOOM, Math.max(1, scale));
}

// ---------------------------------------------------------------------------
// Burned-in captions — bold, synced to the narration sentence by
// sentence (not just the key phrase). Cue time is allocated by
// word count across the scene's spoken duration; short cues merge
// so no caption ever flashes for under 0.5s.
// ---------------------------------------------------------------------------

export type CaptionCue = { start: number; end: number; text: string };

export function captionCuesForScene(scene: ExplainerScene): CaptionCue[] {
  const dur = sceneDurationSeconds(scene.narration, scene);
  if (isPracticeScene(scene)) {
    return [{ start: 0, end: dur, text: scene.question ?? scene.onScreenText }];
  }
  const sentences = scene.narration
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const parts = sentences.length > 0 ? sentences : [scene.onScreenText || scene.title];
  const wordCounts = parts.map((p) => Math.max(1, p.split(/\s+/).filter(Boolean).length));
  const totalWords = wordCounts.reduce((n, w) => n + w, 0);
  // Practice answer time is not spoken; concept scenes speak for
  // their whole duration, so cues tile the scene exactly.
  const raw: CaptionCue[] = [];
  let t = 0;
  parts.forEach((text, i) => {
    const span = (wordCounts[i] / totalWords) * dur;
    raw.push({ start: t, end: t + span, text });
    t += span;
  });
  // Merge cues shorter than the 0.5s floor into their neighbour.
  const merged: CaptionCue[] = [];
  for (const cue of raw) {
    const prev = merged[merged.length - 1];
    if (prev && cue.end - cue.start < MIN_SCENE_SECONDS) {
      prev.end = cue.end;
      prev.text = `${prev.text} ${cue.text}`;
    } else if (prev && prev.end - prev.start < MIN_SCENE_SECONDS) {
      prev.end = cue.end;
      prev.text = `${prev.text} ${cue.text}`;
    } else {
      merged.push({ ...cue });
    }
  }
  if (merged.length > 0) merged[merged.length - 1].end = dur;
  return merged;
}

/** The caption showing at this point in the scene ("" if none). */
export function captionAtElapsed(scene: ExplainerScene, elapsedSeconds: number): string {
  const cues = captionCuesForScene(scene);
  const t = Math.max(0, elapsedSeconds);
  const cue = cues.find((c) => t >= c.start && t < c.end) ?? cues[cues.length - 1];
  return cue ? cue.text : "";
}

// ---------------------------------------------------------------------------
// The styled frame — everything a renderer needs for one instant:
// the Wave 17 download-frame timing plus the Wave 41 style layer.
// The hook overrides the key-phrase fade: frame 1 already shows
// the bold key phrase at full opacity (scroll-stopper, readable
// sound-off, no blank first frame).
// ---------------------------------------------------------------------------

/** Visual beat length: something visibly changes at least this
 *  often inside every scene (Aarav Dec 23 — no static slides).
 *  Expression/gag/accent rotate per beat, smoothly. */
export const BEAT_MS = 2500;

export type StyledFrame = DownloadFrame & {
  role: SceneRole | "practice";
  transition: SceneTransition;
  /** Incoming-scene opacity (crossfade ramp; 1 for a cut). */
  alpha: number;
  zoom: number;
  caption: string;
  expression: Expression;
  set: SetKind;
  gag: { kind: GagKind; label: string };
  /** Which 2.5s visual beat of the scene we're in (0-based). */
  beatIndex: number;
  /** 0..1 progress through the current beat. */
  beatProgress: number;
};

const BEAT_EXPRESSIONS: Expression[] = ["curious", "aha", "thinking", "proud"];

export function styledFrameAt(
  scene: ExplainerScene,
  sceneIndex: number,
  elapsedMs: number
): StyledFrame {
  const base = downloadFrameAt(scene, elapsedMs);
  const role = isPracticeScene(scene) ? "practice" : roleOf(scene);
  const transition = transitionForScene(scene, sceneIndex);
  // Hook and practice are cuts: their key phrase/question is at
  // full opacity from frame 1, never fading in from blank.
  const instant = role === "hook" || role === "practice";
  const beatIndex = Math.floor(Math.max(0, elapsedMs) / BEAT_MS);
  const beatProgress = (Math.max(0, elapsedMs) % BEAT_MS) / BEAT_MS;
  const baseGag = gagForScene(scene, sceneIndex);
  // Teach/recap scenes rotate expression + gag every beat so a
  // long narration never sits on one frozen pose; framing scenes
  // keep their signature expression/gag.
  const rotate = role === "teach" || role === "recap";
  return {
    ...base,
    keyPhraseAlpha: instant ? 1 : base.keyPhraseAlpha,
    keyPhraseSlideX: instant ? 0 : base.keyPhraseSlideX,
    role,
    transition,
    alpha: transitionAlphaAt(transition, elapsedMs),
    zoom: zoomScaleAt(scene, elapsedMs),
    caption: captionAtElapsed(scene, elapsedMs / 1000),
    expression: rotate
      ? BEAT_EXPRESSIONS[(beatIndex + Math.abs(sceneIndex)) % BEAT_EXPRESSIONS.length]
      : expressionForScene(scene, sceneIndex),
    set: setForScene(scene),
    gag: rotate
      ? { ...baseGag, kind: TEACH_GAGS[(beatIndex + Math.abs(sceneIndex)) % TEACH_GAGS.length] }
      : baseGag,
    beatIndex,
    beatProgress,
  };
}

// ---------------------------------------------------------------------------
// Music bed + SFX schedule — generated audio only (oscillators in
// lib/videoAudio.ts; no copyrighted audio, no paid service). The
// bed is an original four-chord pad loop (C–G–Am–F) kept low
// under the narration; SFX punctuate the beats: a pop on the
// hook, whooshes on crossfades, pops on step reveals, confetti
// on the recap, a ding on the closing question.
// ---------------------------------------------------------------------------

export type MusicChord = { name: string; frequencies: number[]; bass: number };

export const MUSIC_PROGRESSION: MusicChord[] = [
  { name: "C", frequencies: [261.63, 329.63, 392.0], bass: 130.81 },
  { name: "G", frequencies: [246.94, 293.66, 392.0], bass: 98.0 },
  { name: "Am", frequencies: [220.0, 261.63, 329.63], bass: 110.0 },
  { name: "F", frequencies: [174.61, 220.0, 261.63], bass: 87.31 },
];

/** Seconds each chord of the music bed lasts. */
export const MUSIC_CHORD_SECONDS = 2;

/** The chord playing at this point in the video (loops). */
export function musicChordAt(elapsedSeconds: number): MusicChord {
  const idx =
    Math.floor(Math.max(0, elapsedSeconds) / MUSIC_CHORD_SECONDS) %
    MUSIC_PROGRESSION.length;
  return MUSIC_PROGRESSION[idx];
}

export type SfxKind = "pop" | "whoosh" | "ding" | "boing" | "confetti";

export type SfxCue = { atSeconds: number; kind: SfxKind; sceneIndex: number };

/**
 * Every SFX cue in a script, on the video's timeline (scene
 * durations summed in order; practice answer time counts, so a
 * cue after a practice scene lands when that scene really
 * starts). Sorted by time; every cue sits inside the video.
 */
export function sfxCuesForScenes(scenes: ExplainerScene[]): SfxCue[] {
  const cues: SfxCue[] = [];
  let t = 0;
  scenes.forEach((scene, i) => {
    const dur = sceneDurationSeconds(scene.narration, scene);
    const role = isPracticeScene(scene) ? "practice" : roleOf(scene);
    if (role === "hook") cues.push({ atSeconds: t, kind: "pop", sceneIndex: i });
    else if (role === "recap") cues.push({ atSeconds: t, kind: "confetti", sceneIndex: i });
    else if (role === "closing") cues.push({ atSeconds: t, kind: "ding", sceneIndex: i });
    else if (transitionForScene(scene, i) === "crossfade") {
      cues.push({ atSeconds: t, kind: "whoosh", sceneIndex: i });
    }
    if (role === "teach") {
      const steps = visualStepsForScene(scene).length;
      for (let s = 1; s < steps; s += 1) {
        cues.push({ atSeconds: t + (s / steps) * dur, kind: "pop", sceneIndex: i });
      }
    }
    t += dur;
  });
  return cues.sort((a, b) => a.atSeconds - b.atSeconds);
}
