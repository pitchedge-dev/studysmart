import { INTENSITY_PROMPT } from "@/lib/intensity";
import { NextRequest, NextResponse } from "next/server";
import {
  isOverloadedError,
  isRetryableProviderError,
  MISSING_KEY_MESSAGE,
  OVERLOADED_MESSAGE,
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
import { AGE_TIERS, ageTierById, moderateText, tierGuidance, type AgeTierId } from "@/lib/ageTier";
import { getMyProfile, getSupabaseWithToken } from "@/lib/supabase";
// The grading shape lives in lib/routeSchemas.ts (same pattern as
// TeachBackSchema, so the strict-schema logic test can import it).
import { BrainDumpGradeSchema } from "@/lib/routeSchemas";

export const maxDuration = 60;

/**
 * Age tier for this request, in priority order (Wave 10 — same
 * pattern as /api/teach-back):
 * 1. a valid tier the client sent in the body — the app sends the
 *    signed-in student's profile.age_tier;
 * 2. the signed-in caller's profile tier, read from their Supabase
 *    access token when the body sent none;
 * 3. "middle" (the ageTierById default) only when neither is
 *    available. A missing tier is never an error.
 */
function validTierId(value: unknown): AgeTierId | null {
  return typeof value === "string" && AGE_TIERS.some((t) => t.id === value)
    ? (value as AgeTierId)
    : null;
}

/** Read the caller's profile tier from their Supabase access token
 *  (same Bearer <redacted> as /api/classes/mine). Null when there is
 *  no token, the token is not a signed-in user, or the profile has
 *  no tier — the request then falls back to "middle". Never throws. */
async function profileAgeTier(req: NextRequest): Promise<string | null> {
  try {
    const token =
      /^Bearer\s+(.+)$/i.exec(req.headers.get("authorization") ?? "")?.[1]?.trim() ?? null;
    if (!token) return null;
    const sb = getSupabaseWithToken(token);
    if (!sb) return null;
    const { data, error } = await sb.auth.getUser(token);
    const user = !error ? data?.user ?? null : null;
    if (!user) return null;
    const profile = await getMyProfile(user.id).catch(() => null);
    const tier = profile?.age_tier;
    return typeof tier === "string" && tier.trim() ? tier.trim() : null;
  } catch {
    return null;
  }
}

type BrainDumpConceptInput = { title?: string; definition?: string };

/**
 * POST /api/brain-dump-grade
 *
 * Grades a student's 60-second brain dump against the key concepts
 * of their OWN study guide — % of the concepts the dump actually
 * covered (0–100), what was covered, what's missing, misconceptions,
 * and encouraging feedback. Opt-in only: the client calls this when
 * the student taps "Check my dump (AI)", never automatically.
 *
 * Reuses the existing "teach-back" per-section AI service (same
 * cache, queue and 5-deep chain) — no new service is registered.
 * On ANY failure the client shows "not measured" and writes no
 * score anywhere; nothing here invents a grade.
 */
export async function POST(req: NextRequest) {
  // Per-section AI service: the Teach-Back AI chain, reused for
  // brain-dump grading. The slot is released in the finally below.
  let slot: Awaited<ReturnType<typeof acquireServiceSlot>> | null = null;
  try {
    const body = await req.json();
    const {
      guideTitle,
      concepts,
      dumpText,
      ageTier,
    } = body as {
      guideTitle?: string;
      concepts?: BrainDumpConceptInput[];
      dumpText?: string;
      ageTier?: string;
    };

    // Cap at 12 concepts, drop empties (no title = not a concept).
    const cleanConcepts: Array<{ title: string; definition?: string }> = (
      Array.isArray(concepts) ? concepts : []
    )
      .map((c) => ({
        title: typeof c?.title === "string" ? c.title.trim() : "",
        definition:
          typeof c?.definition === "string" && c.definition.trim()
            ? c.definition.trim()
            : undefined,
      }))
      .filter((c) => c.title.length > 0)
      .slice(0, 12);

    if (typeof dumpText !== "string" || dumpText.trim().length < 10) {
      return NextResponse.json(
        {
          error:
            "Write your brain dump first — at least a sentence or two, in your own words, without looking at the guide.",
        },
        { status: 400 }
      );
    }
    if (cleanConcepts.length === 0) {
      return NextResponse.json(
        {
          error:
            "This guide has no key concepts to check your dump against yet.",
        },
        { status: 400 }
      );
    }

    // Brain-dump grading is open-ended grading — multi-step
    // reasoning, so the StudySMART Brain routes it to Complex.
    const serviceTier = dispatch({
      serviceId: "teach-back",
      needsMultiStep: true,
      inputLength: dumpText.trim().length,
    }).tier;
    const models = serviceModels("teach-back", { tier: serviceTier });
    if (models.length === 0) {
      return NextResponse.json({ error: MISSING_KEY_MESSAGE }, { status: 500 });
    }

    // Age tier (Batch 4, B8; Wave 10): wording instruction + tutor
    // tone. Body first, then the signed-in caller's profile tier —
    // "middle" only when neither is available. The profile lookup
    // runs only when the body sent no valid tier.
    const tier = ageTierById(
      validTierId(ageTier) ?? validTierId(await profileAgeTier(req))
    );
    const tierNote = tierGuidance(tier.id);
    const conceptsText = cleanConcepts
      .map(
        (c, i) =>
          `${i + 1}. ${c.title}${c.definition ? ` — ${c.definition}` : ""}`
      )
      .join("\n");

    // Identical grading requests are served from the Teach-Back AI's
    // cache — no provider call.
    const cacheKeyInput = JSON.stringify({
      guideTitle: typeof guideTitle === "string" ? guideTitle.trim() : "",
      concepts: cleanConcepts,
      dumpText: dumpText.trim(),
      ageTier: tier.id,
    });
    const cached = (await getCached(
      "teach-back",
      serviceTier,
      cacheKeyInput
    )) as Record<string, unknown> | null;
    if (cached) {
      return NextResponse.json({ result: cached, cached: true });
    }
    slot = await acquireServiceSlot("teach-back", serviceTier);

    let lastErr: unknown = null;
    for (const model of models) {
      try {
        const { object } = await attemptWithService(
          "teach-back",
          serviceTier,
          model,
          () =>
            generateObjectSafe({
              model,
              // The wrapper applies schemaForModel internally (Pollinations gets
              // the strictified schema, others the zod schema unchanged) and
              // salvages a truncated response instead of failing the attempt
              // (see lib/safeGenerate.ts).
              zodSchema: BrainDumpGradeSchema,
              system: `${INTENSITY_PROMPT} You are StudySMART's brain-dump grader. A student just did a 60-second brain dump: they wrote down everything they remember about a topic from memory, without looking at their study guide. Grade ONLY against the key concepts from their own study guide below — never invent facts, and never mark the student down for missing something that is not in the concepts. Grade at 1.2x above-test depth: full credit requires edge cases, causal mechanisms and multi-step reasoning, not surface definitions. Score honestly: 90-100 means nearly every key concept covered in plain words with nothing wrong; 70-89 means the core ideas are right with a small gap; 40-69 means partly right with real gaps; 0-39 means the dump is mostly wrong or empty. Name misconceptions plainly when the student wrote something incorrect. Feedback must name missing edge cases/causal steps and give step-by-step correction reasoning, never one-word answers. Keep lists short. ${tierNote}`,
              prompt: `Guide: "${typeof guideTitle === "string" && guideTitle.trim() ? guideTitle.trim() : "Untitled guide"}"\n\nKey concepts from the student's own study guide:\n${conceptsText}\n\nThe student's brain dump (written from memory in 60 seconds):\n"${dumpText.trim()}"`,
              maxTokens: 2048,
              maxRetries: 2,
              abortSignal: AbortSignal.timeout(25000),
            }),
          { isRetryable: isRetryableProviderError }
        );
        // Moderation gate (same pattern as /api/teach-back): a flagged
        // grade is refused honestly, never shown.
        const check = moderateText(JSON.stringify(object), tier.id);
        if (!check.ok) {
          return NextResponse.json(
            { error: "That feedback was held back: it tripped the age-appropriate content check. Try your brain dump again." },
            { status: 422 }
          );
        }
        await setCached("teach-back", serviceTier, cacheKeyInput, object);
        return NextResponse.json({ result: object });
      } catch (err) {
        lastErr = err;
        console.error("[/api/brain-dump-grade] attempt failed:", err);
        // Keep walking the fallback chain on ANY failure.
      }
    }

    if (isOverloadedError(lastErr)) {
      return NextResponse.json(
        { error: OVERLOADED_MESSAGE },
        { status: 503 }
      );
    }
    throw lastErr;
  } catch (err) {
    const busy = serviceErrorResponse(err);
    if (busy) return busy;
    console.error("[/api/brain-dump-grade] error:", err);
    return NextResponse.json(
      {
        error: "Could not grade your brain dump. Please try again.",
      },
      { status: 500 }
    );
  } finally {
    slot?.release();
  }
}
