import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  isOverloadedError,
  isRetryableProviderError,
  MISSING_KEY_MESSAGE,
} from "@/lib/gemini";
import { generateObjectSafe } from "@/lib/safeGenerate";
import { logCostRoute, type CostTaskKind } from "@/lib/costRouter";
import { getCached, setCached } from "@/lib/ai/cache";
import { dispatch } from "@/lib/ai/dispatcher";
import {
  acquireServiceSlot,
  attemptWithService,
  serviceErrorResponse,
  serviceModels,
} from "@/lib/ai/run";
import type { ExplainerStyle } from "@/lib/videoExplainer";
import { ageTierById, moderateText, type AgeTierId } from "@/lib/ageTier";

export const maxDuration = 60;

/**
 * POST /api/video-explainer — AI Video Explainer script (Batch 3, item 10).
 *
 * Live provider chain only; no custom video model is built here (the
 * dual-track rule: live APIs now, custom model in background only).
 * The route writes the SCRIPT — scenes with narration, on-screen
 * text and a visual direction — from the student's own notes / topic
 * / PDF text. The client renders the scenes as an animated,
 * narrated explainer (Canvas-style slides + browser speech
 * synthesis) and captures it with MediaRecorder where the browser
 * allows it. Nothing here invents facts beyond the supplied notes:
 * when no notes are supplied, the script is built from the topic
 * alone and the response says so.
 */

const SceneSchema = z.object({
  title: z.string(),
  narration: z.string(),
  onScreenText: z.string(),
  visual: z.string(),
});

const ExplainerSchema = z.object({
  title: z.string(),
  scenes: z.array(SceneSchema).min(2).max(8),
});

const STYLE_GUIDANCE: Record<ExplainerStyle, string> = {
  quick: "A quick 60-second recap: 3 scenes, the essentials only, no worked examples.",
  "deep-dive": "A deep-dive whiteboard explainer: 5–6 scenes, step by step, with one worked example.",
  story: "Story-analogy mode: 4–5 scenes that teach the idea through one everyday story analogy, then name the real concept at the end of each scene.",
};

export async function POST(req: NextRequest) {
  // Per-section AI service (Dec 5): the Video Explainer AI runs on
  // its own service tier with its own cache, queue and 5-deep
  // fallback chain — a quota failure here never touches another
  // section's budget. The slot is released in the finally below.
  let slot: Awaited<ReturnType<typeof acquireServiceSlot>> | null = null;
  try {
    const body = await req.json();
    const { topic, notes, educationLevel, style, ageTier } = body as {
      topic?: string;
      notes?: string;
      educationLevel?: string;
      style?: ExplainerStyle;
      /** Age & grade tier (Batch 4, B8) — shapes narration tone. */
      ageTier?: string;
    };
    const cleanTopic = typeof topic === "string" ? topic.trim() : "";
    const cleanNotes = typeof notes === "string" ? notes.trim() : "";
    if (!cleanTopic && !cleanNotes) {
      return NextResponse.json({ error: "Give a topic or some notes to explain." }, { status: 400 });
    }
    const chosenStyle: ExplainerStyle =
      style === "quick" || style === "deep-dive" || style === "story" ? style : "quick";
    // The StudySMART Brain routes video scripts to the Complex tier
    // (video-explainer is an always-complex service: multimodal,
    // multi-scene generation).
    const serviceTier = dispatch({
      serviceId: "video-explainer",
      taskKind: "video-script",
      inputLength: cleanTopic.length + cleanNotes.length,
      needsMultiStep: true,
    }).tier;
    const models = serviceModels("video-explainer", { tier: serviceTier });
    if (models.length === 0) {
      return NextResponse.json({ error: MISSING_KEY_MESSAGE }, { status: 500 });
    }
    const task: CostTaskKind = "video-script";
    console.log("[/api/video-explainer] cost route:", logCostRoute(task));
    const level = typeof educationLevel === "string" && educationLevel.trim() ? educationLevel.trim() : "general";
    // Age & grade tier (Batch 4, B8): unknown values fall back to
    // Middle inside ageTierById — never an error.
    const tier: AgeTierId = ageTierById(ageTier).id;
    const system =
      `You write scripts for short animated explainer videos for a ${level} student. ${ageTierById(ageTier).promptModifier} ` +
      `${STYLE_GUIDANCE[chosenStyle]} ` +
      `Every scene has: a short title, narration (spoken aloud, plain conversational language, 25–60 words), on-screen text (at most 8 words — the key phrase only), and a visual direction (what the animation shows: simple shapes, arrows, a whiteboard sketch, a character acting it out). ` +
      `Teach ONLY what is in the topic and notes below — never invent a fact, study, number or example beyond them. If the notes are thin, keep the video short and say so in the first scene's narration. ` +
      `Topic: ${cleanTopic || "(none — use the notes)"}\nNotes:\n${cleanNotes || "(no notes supplied — explain the topic at a general level and keep it short)"}`;
    let lastErr: unknown = null;
    // Identical script requests (600 students, same topic) are
    // served from the Video Explainer AI's cache — no provider call.
    const cacheKeyInput = `style=${chosenStyle} level=${level} ageTier=${tier} topic=${cleanTopic} notes=${cleanNotes}`;
    const cached = await getCached("video-explainer", serviceTier, cacheKeyInput);
    if (cached) {
      return NextResponse.json({
        ...(cached as { title: string; scenes: unknown[] }),
        style: chosenStyle,
        notesOnly: !cleanNotes,
        cached: true,
      });
    }
    // No cache hit — take a queue slot before calling any provider.
    slot = await acquireServiceSlot("video-explainer", serviceTier);
    for (const model of models) {
      try {
        const { object } = await attemptWithService(
          "video-explainer",
          serviceTier,
          model,
          () =>
            generateObjectSafe({
              model,
              zodSchema: ExplainerSchema,
              system,
              messages: [{ role: "user", content: "Write the explainer video script." }],
              maxTokens: 4096,
              maxRetries: 0,
              abortSignal: AbortSignal.timeout(25000),
            }),
          { isRetryable: isRetryableProviderError }
        );
        // Batch 4, B8 — moderation gate on the script before it is
        // returned: a flagged script is refused honestly instead of
        // being shown to the student.
        if (!moderateText(JSON.stringify(object), tier).ok) {
          return NextResponse.json(
            { error: "This explainer couldn't be written as asked — please try a different topic or wording." },
            { status: 422 }
          );
        }
        const response = {
          title: object.title,
          style: chosenStyle,
          scenes: object.scenes,
          notesOnly: !cleanNotes,
        };
        await setCached("video-explainer", serviceTier, cacheKeyInput, {
          title: object.title,
          scenes: object.scenes,
        });
        return NextResponse.json(response);
      } catch (err) {
        lastErr = err;
        if (isRetryableProviderError(err)) continue;
        break;
      }
    }
    if (isOverloadedError(lastErr)) {
      return NextResponse.json({ error: "The AI providers are busy right now — try again in a moment." }, { status: 503 });
    }
    console.error("[/api/video-explainer] all attempts failed:", lastErr);
    return NextResponse.json({ error: "Couldn't write that explainer right now — the AI providers didn't answer." }, { status: 502 });
  } catch (err) {
    const busy = serviceErrorResponse(err);
    if (busy) return busy;
    console.error("[/api/video-explainer] error:", err);
    return NextResponse.json({ error: "Couldn't write that explainer right now." }, { status: 500 });
  } finally {
    slot?.release();
  }
}
