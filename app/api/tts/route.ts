import { createHash } from "crypto";

/**
 * Wave 116 — natural voice, actually fast.
 *
 * Aarav (Dec 28): "The speaking for the video ai doesn't work at
 * all … comprehending speed is too slow." Measured on production:
 * Gemini preview TTS took 34–67s per sentence, tried sequentially
 * with no timeout, so the tutor effectively never spoke.
 *
 * Now providers RACE with hard timeouts: Sarvam Bulbul (the same
 * SARVAM_API_KEY already in Vercel; typically ~1–2s) starts
 * immediately, Gemini TTS is hedged in after 3s only if Sarvam
 * has not answered. First real audio wins, the loser is aborted.
 * No robotic speechSynthesis, ever — if every provider fails the
 * client shows captions and says so.
 */
export const runtime = "nodejs";
export const maxDuration = 30;

const cache = new Map<string, { audio: Buffer; provider: string }>();

function wav(pcm: Buffer): Buffer {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write("WAVEfmt ", 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(24000, 24);
  h.writeUInt32LE(48000, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

export function GET() {
  return Response.json({
    configured: Boolean(
      process.env.SARVAM_API_KEY ||
        process.env.GOOGLE_GENERATIVE_AI_API_KEY ||
        process.env.GEMINI_API_KEY
    ),
    voice: "natural-neural",
    providers: [
      process.env.SARVAM_API_KEY ? "sarvam-bulbul" : null,
      process.env.GOOGLE_GENERATIVE_AI_API_KEY ? "gemini-tts" : null,
    ].filter(Boolean),
  });
}

type TtsResult = { audio: Buffer; provider: string };

async function sarvamTts(text: string, signal: AbortSignal): Promise<TtsResult> {
  const key = process.env.SARVAM_API_KEY;
  if (!key) throw new Error("sarvam not configured");
  const r = await fetch("https://api.sarvam.ai/text-to-speech", {
    method: "POST",
    signal,
    headers: {
      "Content-Type": "application/json",
      "api-subscription-key": key,
    },
    // Current Sarvam REST shape (docs.sarvam.ai, Dec 2026):
    // text + language_code + bulbul:v3 speaker. The old
    // inputs/target_language_code/bulbul:v2 shape now 400s.
    body: JSON.stringify({
      text,
      language_code: "en-IN",
      speaker: "priya",
      model: "bulbul:v3",
      pace: 1.05,
      speech_sample_rate: 24000,
      output_audio_codec: "wav",
    }),
  });
  if (!r.ok) throw new Error(`sarvam ${r.status}`);
  const d = (await r.json()) as { audios?: string[] };
  const b64 = d.audios?.[0];
  if (!b64) throw new Error("sarvam returned no audio");
  // Sarvam returns a complete WAV file.
  return { audio: Buffer.from(b64, "base64"), provider: "sarvam-bulbul" };
}

async function geminiTts(text: string, signal: AbortSignal): Promise<TtsResult> {
  const apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  if (!apiKey) throw new Error("gemini not configured");
  const r = await fetch(
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent",
    {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              {
                text: `Say this warmly and naturally, like a tutor talking to one student, at a relaxed pace. Do not read these instructions: ${text}`,
              },
            ],
          },
        ],
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: "Sulafat" } },
          },
        },
      }),
    }
  );
  if (!r.ok) throw new Error(`gemini ${r.status}`);
  const d = await r.json();
  const b64 = d?.candidates?.[0]?.content?.parts?.find(
    (p: { inlineData?: { data?: string } }) => p.inlineData
  )?.inlineData?.data;
  if (!b64) throw new Error("gemini returned no audio");
  return { audio: wav(Buffer.from(b64, "base64")), provider: "gemini-tts" };
}

/** Race providers; `delayMs` hedges a slow-but-good provider in
 *  only if the fast one has not answered yet. */
function raceTts(
  text: string,
  attempts: Array<{ run: (signal: AbortSignal) => Promise<TtsResult>; delayMs: number; timeoutMs: number }>
): Promise<TtsResult> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let failures = 0;
    const controllers: AbortController[] = [];
    const timers: ReturnType<typeof setTimeout>[] = [];
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      timers.forEach(clearTimeout);
      controllers.forEach((c) => c.abort());
      fn();
    };
    if (!attempts.length) {
      reject(new Error("no voice provider configured"));
      return;
    }
    attempts.forEach(({ run, delayMs, timeoutMs }) => {
      const start = () => {
        if (settled) return;
        const controller = new AbortController();
        controllers.push(controller);
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        timers.push(timer);
        run(controller.signal)
          .then((result) => finish(() => resolve(result)))
          .catch(() => {
            clearTimeout(timer);
            failures += 1;
            if (failures >= attempts.length) {
              finish(() => reject(new Error("all voice providers failed")));
            }
          });
      };
      if (delayMs > 0) timers.push(setTimeout(start, delayMs));
      else start();
    });
  });
}

export async function POST(req: Request) {
  const { text } = await req.json().catch(() => ({}));
  const clean = String(text || "")
    .replace(/[$#*_`]/g, "")
    .trim()
    .slice(0, 700);
  if (!clean) return Response.json({ error: "No text to read." }, { status: 400 });

  const key = createHash("sha256").update(clean).digest("hex");
  const hit = cache.get(key);
  if (hit) {
    return new Response(new Uint8Array(hit.audio), {
      headers: {
        "Content-Type": "audio/wav",
        "Cache-Control": "public,max-age=86400",
        "X-TTS-Cache": "hit",
        "X-TTS-Provider": hit.provider,
      },
    });
  }

  const attempts: Array<{
    run: (signal: AbortSignal) => Promise<TtsResult>;
    delayMs: number;
    timeoutMs: number;
  }> = [];
  if (process.env.SARVAM_API_KEY) {
    attempts.push({ run: (s) => sarvamTts(clean, s), delayMs: 0, timeoutMs: 8000 });
  }
  if (process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
    // Hedge Gemini in after 3s — only paid for when Sarvam is slow.
    attempts.push({
      run: (s) => geminiTts(clean, s),
      delayMs: attempts.length ? 2000 : 0,
      timeoutMs: 20000,
    });
  }
  if (!attempts.length) {
    return Response.json(
      {
        error:
          "Natural voice is not connected yet — captions are shown instead. No robotic voice will be used.",
      },
      { status: 503 }
    );
  }

  const startedAt = Date.now();
  try {
    const { audio, provider } = await raceTts(clean, attempts);
    cache.set(key, { audio, provider });
    if (cache.size > 100) cache.delete(cache.keys().next().value as string);
    return new Response(new Uint8Array(audio), {
      headers: {
        "Content-Type": "audio/wav",
        "Cache-Control": "public,max-age=86400",
        "X-TTS-Provider": provider,
        "X-TTS-Latency-Ms": String(Date.now() - startedAt),
      },
    });
  } catch {
    return Response.json(
      {
        error:
          "Natural voice is busy right now — captions are shown instead. Try again in a moment.",
      },
      { status: 503 }
    );
  }
}
