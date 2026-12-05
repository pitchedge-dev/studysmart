import { NextRequest, NextResponse } from "next/server";
import { generateText } from "ai";
import {
  isOverloadedError,
  isRetryableProviderError,
  MISSING_KEY_MESSAGE,
} from "@/lib/gemini";
import { dispatch } from "@/lib/ai/dispatcher";
import {
  acquireServiceSlot,
  attemptWithService,
  serviceErrorResponse,
  serviceModels,
} from "@/lib/ai/run";

export const maxDuration = 60;

/**
 * Voice-to-notes / live lecture transcription (Dec 1–3 mega-spec,
 * item 20): the browser records audio with MediaRecorder and posts
 * it here; the provider chain transcribes it to text, which the
 * Generate form then uses as notes.
 *
 * HONEST FALLBACK: transcription needs a provider that accepts audio
 * (Gemini does; the text-only fallbacks do not). When no model in the
 * chain accepts the audio, the route returns a clear 502 saying so
 * instead of a fake transcript — the student then pastes or types
 * the notes instead. Nothing is ever "transcribed" from silence or
 * from a failed attempt.
 */

const MAX_AUDIO_BYTES = 20 * 1024 * 1024; // 20 MB per recording

export async function POST(req: NextRequest) {
  // Per-section AI service (Dec 5): Transcribe AI — its own queue
  // and 5-deep chain. Audio is never cached (recordings are
  // one-offs; a cache key would be the whole audio file). Slot
  // released in the finally below.
  let slot: Awaited<ReturnType<typeof acquireServiceSlot>> | null = null;
  try {
    const body = await req.json();
    const { audio, mimeType, fileName } = body as {
      audio?: string;
      mimeType?: string;
      fileName?: string;
    };
    if (typeof audio !== "string" || !audio.startsWith("data:audio/")) {
      return NextResponse.json(
        { error: "Send a recorded audio file (the browser records it as audio/webm or audio/mp4)." },
        { status: 400 }
      );
    }
    if (audio.length > MAX_AUDIO_BYTES * 1.4) {
      // Base64 inflates ~4/3 — rough guard before the provider call.
      return NextResponse.json(
        { error: "That recording is too long — keep lecture recordings under a few minutes each." },
        { status: 413 }
      );
    }
    const mediaType = typeof mimeType === "string" && mimeType.startsWith("audio/") ? mimeType : "audio/webm";
    // Audio input is always Complex per the Brain's rules.
    const serviceTier = dispatch({
      serviceId: "transcribe",
      taskKind: "transcribe",
      inputLength: 0,
      hasAudio: true,
    }).tier;
    const models = serviceModels("transcribe", { tier: serviceTier });
    if (models.length === 0) {
      return NextResponse.json({ error: MISSING_KEY_MESSAGE }, { status: 500 });
    }
    slot = await acquireServiceSlot("transcribe", serviceTier);
    let lastErr: unknown = null;
    let audioRejected = false;
    for (const model of models) {
      try {
        const { text } = await attemptWithService(
          "transcribe",
          serviceTier,
          model,
          () =>
            generateText({
              model,
              system:
                "Transcribe this audio recording word for word. Return ONLY the transcript — no summary, no commentary, no timestamps unless the speaker says them. If the audio is silent or unintelligible, return an empty string.",
              messages: [
                {
                  role: "user",
                  content: [
                    { type: "text", text: `Transcribe this lecture recording${typeof fileName === "string" && fileName ? ` (${fileName})` : ""}:` },
                    // AI SDK v4 FilePart: `mimeType`, not `mediaType`.
                    { type: "file", data: audio, mimeType: mediaType },
                  ],
                },
              ],
              abortSignal: AbortSignal.timeout(45000),
            }),
          { isRetryable: isRetryableProviderError }
        );
        const transcript = (text ?? "").trim();
        if (!transcript) {
          return NextResponse.json(
            { transcript: "", note: "The recording came back empty — it may be silent, or the speaker was too quiet to hear." },
            { status: 200 }
          );
        }
        return NextResponse.json({ transcript });
      } catch (err) {
        lastErr = err;
        const message = err instanceof Error ? err.message : "";
        // The model / provider refusing audio input is a capability
        // gap, not a retryable blip — remember it, try the next model.
        if (/audio|file|media|mime|unsupported/i.test(message)) audioRejected = true;
        if (isOverloadedError(err) || isRetryableProviderError(err)) continue;
        break;
      }
    }
    console.error("[/api/transcribe] all attempts failed:", lastErr);
    return NextResponse.json(
      {
        error: audioRejected
          ? "Transcription isn't available with the current AI providers — they don't accept audio. Type or paste the lecture notes as text instead."
          : "Couldn't transcribe that recording right now — the AI providers didn't answer. Try again in a moment.",
      },
      { status: 502 }
    );
  } catch (err) {
    const busy = serviceErrorResponse(err);
    if (busy) return busy;
    console.error("[/api/transcribe] error:", err);
    return NextResponse.json({ error: "Couldn't transcribe that recording right now." }, { status: 500 });
  } finally {
    slot?.release();
  }
}
