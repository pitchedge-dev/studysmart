/**
 * Realistic human voice for the Video Studio (Wave 11 Job 3).
 *
 * HONEST VERDICT, checked Dec 6: there is NO audio/TTS capability
 * anywhere in lib/providers.ts — it wires 23 text LLM providers
 * only (a grep for TTS/audio/speech/voice finds nothing), and no
 * paid TTS provider may be added (free-to-start only). So the
 * narration stays on the browser's speechSynthesis — the only
 * free path — and this module makes it sound as human as the
 * device allows: it ranks the voices the browser actually offers
 * and picks the most natural one, instead of whatever the browser
 * defaults to (usually a flat robotic voice).
 *
 * What "natural" means here: Chrome ships "Google US English"
 * (a natural-sounding voice) on Chromebooks and desktop Chrome;
 * Edge/Windows ship "Microsoft … Natural" voices (e.g. "Microsoft
 * Aria Online (Natural)"). Those are the best human-level voices
 * available without a paid service. On a device with none of
 * them, the picker falls back to the best English voice there is
 * and the UI says so honestly ("no natural voice on this device")
 * — a human voice is never faked.
 *
 * Pure functions only (the SpeechSynthesisVoice shape is mirrored
 * in the minimal VoiceLike type), so the ranking is pinned by
 * tests in lib/explainerVoice.test.ts. The player (ExplainerPlayer)
 * is the only place that touches the real speechSynthesis API.
 *
 * Wave 17 (Jobs 2+3, user Dec 8 — "make it sound much more
 * human"): the voice pick alone cannot fix a flat read. Two more
 * pieces live here: splitNarrationForSpeech() chops the narration
 * into spoken sentences so the player can speak them one at a
 * time with a real pause between ideas (a single long utterance
 * is what makes speechSynthesis sound like a robot reading a
 * list — and chunking also dodges Chrome's long-utterance stall,
 * where one utterance over ~15s can cut out mid-sentence), and
 * SPEECH_PAUSE_BETWEEN_SENTENCES_MS is that pause. The words
 * themselves are humanised in lib/videoExplainer.ts
 * (humanizeNarration) — contractions, no stiff openers — so the
 * script sounds spoken before it ever reaches a voice.
 */

/** The fields of SpeechSynthesisVoice this module reads. */
export type VoiceLike = {
  name: string;
  lang: string;
  /** True when the voice is installed on the device (usually
   *  higher quality than a remote voice). */
  localService: boolean;
  /** True when this is the browser's default voice. */
  default: boolean;
};

/** A voice scoring at or above this is called "natural" in the UI. */
export const NATURAL_VOICE_MIN_SCORE = 60;

/**
 * Score a voice for human-sounding English narration. Higher is
 * more human. Natural/neural-named voices win by a wide margin;
 * English wins over other languages; the browser default loses
 * points (it is usually the flat robotic voice); "compact"
 * voices lose points (they are the low-quality ones).
 */
export function scoreVoice(voice: VoiceLike): number {
  const name = voice.name.toLowerCase();
  const lang = voice.lang.toLowerCase();
  let score = 0;

  // Language: this narration is English.
  if (lang === "en-us") score += 40;
  else if (lang === "en-gb") score += 30;
  else if (lang.startsWith("en")) score += 15;
  else score -= 50;

  // Natural / neural voices are the human-sounding ones.
  if (name.includes("natural")) score += 60;
  if (name.includes("neural")) score += 60;
  if (name.includes("premium")) score += 40;
  if (name.includes("enhanced")) score += 35;
  // Chrome's natural voice, and Microsoft's online natural voices.
  if (name.includes("google us english")) score += 50;
  if (name.includes("google uk english")) score += 40;
  if (name.includes("microsoft") && name.includes("online")) score += 40;
  if (name.includes("samantha") || name.includes("aaron")) score += 25;

  // Low-quality markers.
  if (name.includes("compact")) score -= 30;
  if (name.includes("robot")) score -= 40;

  // Installed voices usually sound better than remote ones.
  if (voice.localService) score += 5;
  // The browser default is usually the flat voice — prefer an
  // explicitly natural voice over it.
  if (voice.default) score -= 10;

  return score;
}

/** True when this voice sounds human-level (natural/neural). */
export function isNaturalVoice(voice: VoiceLike): boolean {
  return scoreVoice(voice) >= NATURAL_VOICE_MIN_SCORE;
}

/** Voices best-first by score. Ties keep the browser's order
 *  (the first listed wins in pickBestVoice). Returns a new array. */
export function rankVoices<T extends VoiceLike>(voices: T[]): T[] {
  return [...voices]
    .map((voice, index) => ({ voice, index, score: scoreVoice(voice) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(({ voice }) => voice);
}

/** The most realistic human voice available, or null when the
 *  browser offers no voices at all. */
export function pickBestVoice<T extends VoiceLike>(voices: T[]): T | null {
  if (voices.length === 0) return null;
  return rankVoices(voices)[0];
}

/**
 * Speech settings for a voice. Natural voices sound best at
 * their own pace (rate 1, pitch 1 — slowing them down makes them
 * sound drunk, not human). A default/flat voice gets a slightly
 * slower rate so its words stay clear.
 */
export function naturalVoiceSettings(voice: VoiceLike | null): {
  rate: number;
  pitch: number;
} {
  if (voice && isNaturalVoice(voice)) return { rate: 1, pitch: 1 };
  return { rate: 0.92, pitch: 1 };
}

// ---------------------------------------------------------------------------
// Spoken delivery — real pauses between ideas (Wave 17 Job 2).
//
// A single SpeechSynthesisUtterance for a whole scene is read as
// one flat run-on: no breath, no beat between ideas, and on
// Chrome a long utterance can stall outright. The player speaks
// one chunk at a time instead, with a short real gap between
// them, so the narration breathes the way a person talking does.
// ---------------------------------------------------------------------------

/** Milliseconds of silence between spoken sentence chunks —
 *  a beat, not a wait: long enough to hear the idea land, short
 *  enough that the video never feels stalled. */
export const SPEECH_PAUSE_BETWEEN_SENTENCES_MS = 300;

/**
 * Split narration into the chunks the player speaks one at a
 * time: one sentence per chunk (a semicolon is a pause too, so
 * it also splits there). Ellipses and question/exclamation marks
 * end a chunk. Empty pieces are dropped; a narration with no
 * sentence break comes back as a single chunk. Pure, so the
 * splitting is pinned by tests — the player never has to guess
 * where one idea ends and the next begins.
 */
export function splitNarrationForSpeech(narration: string): string[] {
  return narration
    .split(/(?<=[.!?…;])\s+/)
    .map((chunk) => chunk.trim())
    .filter(Boolean);
}

/**
 * What the player's voice row shows. Pure (the SpeechSynthesisVoice
 * shape is mirrored in VoiceLike), so the state machine is pinned
 * by tests in lib/explainerVoice.test.ts — the row is never
 * silently absent: a real picker when the browser offers a choice,
 * the single voice's name when there is only one, and an honest
 * note while voices load, when the device has none, or when the
 * browser has no speech synthesis at all.
 */
export type VoiceRowState =
  | { kind: "unsupported" }
  | { kind: "loading" }
  | { kind: "none" }
  | { kind: "single"; voice: VoiceLike }
  | { kind: "choice"; voices: VoiceLike[] };

export function voiceRowState(
  speechSupported: boolean,
  voicesReady: boolean,
  voices: VoiceLike[]
): VoiceRowState {
  if (!speechSupported) return { kind: "unsupported" };
  if (!voicesReady) return { kind: "loading" };
  if (voices.length === 0) return { kind: "none" };
  if (voices.length === 1) return { kind: "single", voice: voices[0] };
  return { kind: "choice", voices: rankVoices(voices).slice(0, 5) };
}

/**
 * The honest one-line label the player shows under the video:
 * which voice is actually speaking, and its limit. Never claims
 * a human voice the device does not have.
 */
export function describeVoiceChoice(voice: VoiceLike | null): string {
  if (!voice) {
    return "No voice on this device — the video plays silently, captions still show the narration.";
  }
  if (isNaturalVoice(voice)) {
    return `Voice: ${voice.name} — your browser's most natural voice.`;
  }
  return `Voice: ${voice.name} — no natural voice on this device, so this is your browser's clearest voice. A truly human voice would need a paid voice service, which this app does not use.`;
}
