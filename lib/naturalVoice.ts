import { splitSpeechChunks, pauseAfterMs } from "./speechText";

/**
 * Human-sounding narration (Dec 23): spoken one sentence at a
 * time with a real breath between ideas — the way a person
 * talks — instead of one flat whole-scene read. All chunks are
 * prefetched in parallel (and cached), so pauses are deliberate,
 * never loading gaps. Pitch preserved at speed.
 */
let current: HTMLAudioElement | null = null;
let generation = 0;
const urls = new Map<string, Promise<string>>();

export function stopNaturalVoice() {
  generation += 1;
  if (current) { current.pause(); current = null; }
}

function fetchChunk(text: string): Promise<string> {
  let p = urls.get(text);
  if (!p) {
    p = (async () => {
      const r = await fetch("/api/tts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
      if (!r.ok) {
        const d = await r.json().catch(() => ({}));
        throw new Error(d.error || "Natural voice unavailable — captions shown.");
      }
      return URL.createObjectURL(await r.blob());
    })();
    p.catch(() => urls.delete(text));
    urls.set(text, p);
  }
  return p;
}

export function prefetchNaturalVoice(text: string) {
  for (const chunk of splitSpeechChunks(text)) void fetchChunk(chunk).catch(() => {});
}

export async function playNaturalVoice(
  text: string,
  rate = 1,
  onChunk?: (index: number, total: number, chunk: string) => void,
  onAudio?: (audio: HTMLAudioElement) => void,
  onPlaying?: () => void,
  onPlaybackError?: (error: string) => void
): Promise<{ ok: boolean; error?: string; audio?: HTMLAudioElement; done: Promise<void> }> {
  stopNaturalVoice();
  const gen = generation;
  const chunks = splitSpeechChunks(text);
  if (!chunks.length) return { ok: false, error: "Nothing to read.", done: Promise.resolve() };
  const pending = chunks.map((c) => fetchChunk(c));
  let resolveDone!: () => void;
  const done = new Promise<void>((r) => { resolveDone = r; });
  try {
    await pending[0];
  } catch (e) {
    resolveDone();
    return { ok: false, error: e instanceof Error ? e.message : "Natural voice unavailable — captions shown.", done };
  }
  void (async () => {
    try {
      for (let i = 0; i < chunks.length; i += 1) {
        if (gen !== generation) return;
        const url = await pending[i];
        if (gen !== generation) return;
        onChunk?.(i, chunks.length, chunks[i]);
        const audio = new Audio(url);
        audio.playbackRate = rate;
        (audio as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = true;
        current = audio;
        onAudio?.(audio);
        await new Promise<void>((resolve) => {
          audio.onended = () => resolve();
          audio.onerror = () => {
            // Wave 116: playback failures were swallowed, so the UI
            // claimed "Speaking" while nothing was audible.
            onPlaybackError?.(
              "Voice audio could not play in this browser — captions are shown instead."
            );
            resolve();
          };
          audio.onplaying = () => onPlaying?.();
          audio.play().catch(() => {
            onPlaybackError?.(
              "Voice playback was blocked by the browser — tap Talk or Send once, then it can speak. Captions are shown meanwhile."
            );
            resolve();
          });
        });
        if (gen !== generation) return;
        if (i < chunks.length - 1) await new Promise((r) => setTimeout(r, pauseAfterMs(chunks[i]) / rate));
      }
    } catch { /* later chunk failed; captions carry the rest */ }
    finally { if (gen === generation) current = null; resolveDone(); }
  })();
  return { ok: true, done };
}
