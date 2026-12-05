import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  isOverloadedError,
  isRetryableProviderError,
  MISSING_KEY_MESSAGE,
} from "@/lib/gemini";
import { getCached, setCached } from "@/lib/ai/cache";
import { dispatch } from "@/lib/ai/dispatcher";
import {
  acquireServiceSlot,
  attemptWithService,
  serviceErrorResponse,
  serviceModels,
} from "@/lib/ai/run";
import { generateObjectSafe } from "@/lib/safeGenerate";
import { ageTierById, moderateText, tierGuidance } from "@/lib/ageTier";
import { logCostRoute } from "@/lib/costRouter";

export const maxDuration = 60;

/**
 * POST /api/bell-ringer — Bell-Ringer generator, Teacher Portal
 * (Batch 3, item 7).
 *
 * Three warmup questions from yesterday's lesson, written from the
 * lesson summary the teacher pastes in. The questions come only from
 * that summary — never from outside knowledge, never invented facts.
 * The client renders the projectable view + QR from the returned
 * questions. Routed light (cheap model) — see lib/costRouter.ts.
 */

const BellRingerSchema = z.object({
  questions: z
    .array(
      z.object({
        question: z.string(),
        options: z.array(z.string()).min(3).max(4),
        correctAnswer: z.string(),
        whyItMatters: z.string(),
      })
    )
    .min(1)
    .max(3),
});

export async function POST(req: NextRequest) {
  // Per-section AI service (Dec 5): Warmup AI — its own cache,
  // queue and 5-deep chain. The slot is released in the finally below.
  let slot: Awaited<ReturnType<typeof acquireServiceSlot>> | null = null;
  try {
    const body = await req.json();
    const { lessonSummary, className, ageTier } = body as { lessonSummary?: string; className?: string; ageTier?: string };
    const summary = typeof lessonSummary === "string" ? lessonSummary.trim() : "";
    if (!summary) {
      return NextResponse.json({ error: "Paste a short summary of yesterday's lesson." }, { status: 400 });
    }
    // The StudySMART Brain decides the tier from the lesson
    // summary's length: a short summary goes Easy, a long one
    // goes Complex.
    const serviceTier = dispatch({
      serviceId: "warmup",
      inputLength: summary.length,
    }).tier;
    const models = serviceModels("warmup", { tier: serviceTier });
    if (models.length === 0) {
      return NextResponse.json({ error: MISSING_KEY_MESSAGE }, { status: 500 });
    }
    console.log("[/api/bell-ringer] cost route:", logCostRoute("bell-ringer"));
    // Age tier (Batch 4, B8): wording instruction + tutor tone.
    // Defaults to Middle when the client sends none.
    const tier = ageTierById(ageTier);
    const tierNote = tierGuidance(tier.id);
    const system =
      `You write a bell-ringer for ${typeof className === "string" && className.trim() ? className.trim() : "a class"}: 3 quick warmup questions from YESTERDAY'S lesson below. ` +
      `Each question is multiple-choice (3–4 options, one correct answer) plus one sentence on why it matters. ` +
      `Every question must come from the lesson summary only — never invent a fact beyond it. If the summary only supports fewer than 3 questions, write fewer and say so in whyItMatters. ` +
      `${tierNote} ` +
      `Yesterday's lesson:\n${summary.slice(0, 4000)}`;
    // Identical bell-ringer requests are served from the Warmup AI's
    // cache — no provider call.
    const cacheKeyInput = JSON.stringify({
      summary: summary.slice(0, 4000),
      className: typeof className === "string" ? className.trim() : "",
      ageTier: tier.id,
    });
    const cached = (await getCached(
      "warmup",
      serviceTier,
      cacheKeyInput
    )) as Record<string, unknown> | null;
    if (cached) {
      return NextResponse.json({ ...cached, cached: true });
    }
    slot = await acquireServiceSlot("warmup", serviceTier);
    let lastErr: unknown = null;
    for (const model of models) {
      try {
        const { object } = await attemptWithService(
          "warmup",
          serviceTier,
          model,
          () =>
            generateObjectSafe({
              model,
              zodSchema: BellRingerSchema,
              system,
              messages: [{ role: "user", content: "Write the 3 bell-ringer questions." }],
              maxTokens: 1536,
              maxRetries: 0,
              abortSignal: AbortSignal.timeout(20000),
            }),
          { isRetryable: isRetryableProviderError }
        );
        // Moderation gate (same pattern as /api/generate): a flagged
        // bell-ringer is refused honestly, never projected.
        const check = moderateText(JSON.stringify(object), tier.id);
        if (!check.ok) {
          return NextResponse.json(
            { error: "That bell-ringer was held back: it tripped the age-appropriate content check. Try a different lesson summary." },
            { status: 422 }
          );
        }
        const payload = { questions: object.questions, className: className ?? null };
        await setCached("warmup", serviceTier, cacheKeyInput, payload);
        return NextResponse.json(payload);
      } catch (err) {
        lastErr = err;
        if (isRetryableProviderError(err)) continue;
        break;
      }
    }
    if (isOverloadedError(lastErr)) {
      return NextResponse.json({ error: "The AI providers are busy right now — try again in a moment." }, { status: 503 });
    }
    console.error("[/api/bell-ringer] all attempts failed:", lastErr);
    return NextResponse.json({ error: "Couldn't build the bell-ringer right now — the AI providers didn't answer." }, { status: 502 });
  } catch (err) {
    const busy = serviceErrorResponse(err);
    if (busy) return busy;
    console.error("[/api/bell-ringer] error:", err);
    return NextResponse.json({ error: "Couldn't build the bell-ringer right now." }, { status: 500 });
  } finally {
    slot?.release();
  }
}
