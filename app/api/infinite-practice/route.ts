import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  isOverloadedError,
  isRetryableProviderError,
  MISSING_KEY_MESSAGE,
} from "@/lib/gemini";
import { generateObjectSafe } from "@/lib/safeGenerate";
import { ageTierById, tierGuidance, type AgeTierId } from "@/lib/ageTier";
import { dispatch } from "@/lib/ai/dispatcher";
import {
  acquireServiceSlot,
  attemptWithService,
  serviceErrorResponse,
  serviceModels,
} from "@/lib/ai/run";
import { cleanQuestions } from "@/lib/arenaQuestions";
import { enforcePlanLimit, recordUsageEvent } from "@/lib/planServer";
import {
  buildEndlessBatchPrompt,
  ENDLESS_BATCH_SIZE,
  type EndlessBatchRequest,
  type EndlessQuestion,
} from "@/lib/infinitePractice";

export const maxDuration = 60;

/**
 * Infinite Practice Endless Mode batch generation (Wave 43 Job J).
 *
 * One call = one batch (default 8 questions). The client prefetches
 * the next batch while the player still has questions queued, so
 * this route is never on the critical path of a single answer.
 * Quota honesty: exactly one AI call per batch (plus provider-chain
 * retries on failure), through the existing Arena AI service
 * (arena-generation — same queue/chain/cache policy as
 * /api/generate-game). No response caching of questions: a cached
 * batch would repeat questions, which Endless Mode forbids.
 *
 * Answer keys are validated server-side with cleanQuestions /
 * repairQuestion (the Arena hygiene rules) AND again client-side in
 * acceptBatch against the whole run's history. A batch that cleans
 * to zero playable questions is a 502, never a padded/fake batch.
 */

function validTierId(value: unknown): AgeTierId | null {
  if (typeof value !== "string") return null;
  const tier = ageTierById(value);
  return tier.id === value ? tier.id : null;
}

const BatchSchema = z.object({
  questions: z
    .array(
      z.object({
        question: z.string(),
        options: z.array(z.string()).min(3).max(4),
        correctAnswer: z.string(),
        explanation: z.string(),
        concept: z.string(),
        isRecycle: z.boolean().optional(),
      })
    )
    .min(1)
    .max(12),
});

export async function POST(req: NextRequest) {
  let slot: Awaited<ReturnType<typeof acquireServiceSlot>> | null = null;
  try {
    const body = (await req.json()) as Partial<EndlessBatchRequest>;
    const topic = typeof body.topic === "string" ? body.topic.trim() : "";
    const sourceText =
      typeof body.sourceText === "string" ? body.sourceText : "";
    if (!topic && !sourceText.trim()) {
      return NextResponse.json(
        { error: "Give Infinite Practice a topic or material to practise." },
        { status: 400 }
      );
    }
    const request: EndlessBatchRequest = {
      topic: topic.slice(0, 300),
      sourceText: sourceText.slice(0, 12000),
      sourceKind:
        body.sourceKind === "guide" ||
        body.sourceKind === "flashcards" ||
        body.sourceKind === "notes"
          ? body.sourceKind
          : "topic",
      count: Math.max(
        1,
        Math.min(10, Math.floor(body.count ?? ENDLESS_BATCH_SIZE) || ENDLESS_BATCH_SIZE)
      ),
      tierId:
        body.tierId === "challenger" ||
        body.tierId === "honors" ||
        body.tierId === "boss"
          ? body.tierId
          : "warmup",
      tierLabel:
        typeof body.tierLabel === "string" && body.tierLabel.trim()
          ? body.tierLabel.slice(0, 60)
          : "Level 1 Warmup",
      bossLevel: Math.max(0, Math.min(99, Math.floor(body.bossLevel ?? 0) || 0)),
      bossPending: body.bossPending === true,
      recycleConcepts: (Array.isArray(body.recycleConcepts)
        ? body.recycleConcepts
        : []
      )
        .filter((c): c is string => typeof c === "string" && c.trim().length > 0)
        .slice(0, 3)
        .map((c) => c.slice(0, 120)),
      avoidQuestions: (Array.isArray(body.avoidQuestions)
        ? body.avoidQuestions
        : []
      )
        .filter((q): q is string => typeof q === "string" && q.trim().length > 0)
        .slice(-60)
        .map((q) => q.slice(0, 240)),
      ageTier: body.ageTier,
    };

    // Free-plan enforcement (same gate as /api/generate-game): ONE
    // Endless run counts as ONE Arena game, charged on the run's
    // first successful batch (batchIndex 0) — never per batch, or a
    // long run would burn the weekly cap in 80 questions. Later
    // batches of an already-counted run are not re-gated. Signed-out
    // serves as before; Scholar/school unlimited.
    const isRunStart = (body.batchIndex ?? 0) === 0;
    const planGate = isRunStart
      ? await enforcePlanLimit(req.headers, "arena")
      : null;
    if (planGate && !planGate.allowed) return planGate.response;

    const tier = validTierId(request.ageTier) ?? "middle";
    const { system, user } = buildEndlessBatchPrompt(
      request,
      tierGuidance(tier)
    );

    const serviceTier = dispatch({
      serviceId: "arena-generation",
      taskKind: "endless-batch",
      inputLength: JSON.stringify(body).length,
      needsMultiStep: request.tierId === "boss" || request.tierId === "honors",
    }).tier;
    const models = serviceModels("arena-generation", { tier: serviceTier });
    if (models.length === 0) {
      return NextResponse.json({ error: MISSING_KEY_MESSAGE }, { status: 500 });
    }
    slot = await acquireServiceSlot("arena-generation", serviceTier);

    let lastErr: unknown = null;
    for (const model of models) {
      try {
        const { object } = await attemptWithService(
          "arena-generation",
          serviceTier,
          model,
          () =>
            generateObjectSafe({
              model,
              zodSchema: BatchSchema,
              system,
              messages: [{ role: "user", content: user }],
              // ~250 tokens per MCQ with explanation/concept: a batch
              // of 8 fits in ~2,000; 3,072 leaves headroom without
              // inviting truncation-length generations.
              maxTokens: 3072,
              maxRetries: 0,
              abortSignal: AbortSignal.timeout(20000),
            }),
          { isRetryable: isRetryableProviderError }
        );
        // Server-side answer-key validation + exact dedupe within
        // the batch. The client re-validates against the whole run.
        const cleaned = cleanQuestions(object.questions ?? []);
        const questions: EndlessQuestion[] = cleaned
          .filter((q) => (q.explanation ?? "").trim().length > 0)
          .map((q) => ({
            question: q.question,
            options: q.options,
            correctAnswer: q.correctAnswer,
            explanation: q.explanation ?? "",
            concept: (q.concept ?? "").trim() || "General",
            isRecycle: q.isRecycle === true,
          }));
        if (questions.length === 0) {
          // Model answered but nothing was playable — try the next
          // provider once rather than serving a broken batch.
          lastErr = new Error("batch cleaned to zero playable questions");
          continue;
        }
        if (planGate) {
          const ctx = planGate.ctx;
          if (ctx.serverEnforced && ctx.user && ctx.sb) {
            await recordUsageEvent(ctx.sb, ctx.user.id, "arena");
          }
        }
        return NextResponse.json({
          questions,
          requested: request.count,
          tierLabel: request.tierLabel,
        });
      } catch (err) {
        lastErr = err;
        if (isOverloadedError(err) || isRetryableProviderError(err)) continue;
        break;
      }
    }
    console.error("[/api/infinite-practice] all attempts failed:", lastErr);
    return NextResponse.json(
      {
        error:
          "Couldn't generate more questions right now — the AI providers didn't answer. Your run is safe; tap Retry in a moment.",
      },
      { status: 502 }
    );
  } catch (err) {
    const busy = serviceErrorResponse(err);
    if (busy) return busy;
    console.error("[/api/infinite-practice] error:", err);
    return NextResponse.json(
      { error: "Couldn't generate more questions right now." },
      { status: 500 }
    );
  } finally {
    slot?.release();
  }
}
