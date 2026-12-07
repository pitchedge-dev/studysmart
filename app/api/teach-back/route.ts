import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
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
import { moderateText } from "@/lib/ageTier";
import {
  buildTeachBackSystemPrompt,
  resolveAgeTierId,
} from "@/lib/wave10-age-tier-c";
// The grading shape lives in lib/routeSchemas.ts (moved there so the
// strict-schema logic test can import the real definition).
import { TeachBackSchema } from "@/lib/routeSchemas";

export const maxDuration = 60;


/**
 * POST /api/teach-back
 *
 * Feynman / "teach it back" grading: the student explains a concept in
 * their own words with their notes closed, and the AI grades the
 * explanation against the guide's OWN definition and explanation — never
 * against invented material. Everything is generated on demand from the
 * student's own guide and their own words; nothing is premade.
 */
export async function POST(req: NextRequest) {
  // Per-section AI service (Dec 5): Teach-Back AI — its own cache,
  // queue and 5-deep chain. The slot is released in the finally below.
  let slot: Awaited<ReturnType<typeof acquireServiceSlot>> | null = null;
  try {
    const body = await req.json();
    const {
      conceptTitle,
      definition,
      explanation,
      studentExplanation,
      educationLevel,
      ageTier,
    } = body as {
      conceptTitle?: string;
      definition?: string;
      explanation?: string;
      studentExplanation?: string;
      educationLevel?: string;
      ageTier?: string;
    };

    if (
      typeof conceptTitle !== "string" ||
      !conceptTitle.trim() ||
      typeof studentExplanation !== "string" ||
      studentExplanation.trim().length < 10
    ) {
      return NextResponse.json(
        {
          error:
            "Write your explanation first — at least a sentence or two, in your own words, without looking at your notes.",
        },
        { status: 400 }
      );
    }

    // Teach-back grades open-ended explanations — multi-step
    // reasoning, so the StudySMART Brain routes it to Complex.
    const serviceTier = dispatch({
      serviceId: "teach-back",
      needsMultiStep: true,
      inputLength: studentExplanation.trim().length,
    }).tier;
    const models = serviceModels("teach-back", { tier: serviceTier });
    if (models.length === 0) {
      return NextResponse.json({ error: MISSING_KEY_MESSAGE }, { status: 500 });
    }

    const levelHint =
      typeof educationLevel === "string" && educationLevel.trim()
        ? educationLevel.trim()
        : "";
    // Age tier (Batch 4, B8; Wave 10): body first, then the
    // signed-in caller's profile tier — "middle" only when neither
    // is available. See lib/wave10-age-tier-c.ts.
    const tier = await resolveAgeTierId(ageTier, req.headers);
    const sourceMaterial = [
      `Definition from the student's own study guide: "${(definition ?? "").trim() || "Not given."}"`,
      explanation?.trim()
        ? `How it works, from the same guide: "${explanation.trim()}"`
        : "",
    ]
      .filter(Boolean)
      .join("\n");

    // Identical grading requests are served from the Teach-Back AI's
    // cache — no provider call.
    const cacheKeyInput = JSON.stringify({
      conceptTitle: conceptTitle.trim(),
      definition: (definition ?? "").trim(),
      explanation: (explanation ?? "").trim(),
      studentExplanation: studentExplanation.trim(),
      educationLevel: (educationLevel ?? "").trim(),
      ageTier: tier,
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
              zodSchema: TeachBackSchema,
              system: buildTeachBackSystemPrompt({ educationLevel: levelHint, tierId: tier }),
              prompt: `Concept: "${conceptTitle.trim()}"\n\n${sourceMaterial}\n\nThe student's explanation (written from memory):\n"${studentExplanation.trim()}"`,
              maxTokens: 2048,
              maxRetries: 2,
              abortSignal: AbortSignal.timeout(25000),
            }),
          { isRetryable: isRetryableProviderError }
        );
        // Moderation gate (same pattern as /api/generate): a flagged
        // grade is refused honestly, never shown.
        const check = moderateText(JSON.stringify(object), tier);
        if (!check.ok) {
          return NextResponse.json(
            { error: "That feedback was held back: it tripped the age-appropriate content check. Try explaining the concept again." },
            { status: 422 }
          );
        }
        await setCached("teach-back", serviceTier, cacheKeyInput, object);
        return NextResponse.json({ result: object });
      } catch (err) {
        lastErr = err;
        console.error("[/api/teach-back] attempt failed:", err);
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
    console.error("[/api/teach-back] error:", err);
    return NextResponse.json(
      {
        error: "Could not grade your explanation. Please try again.",
      },
      { status: 500 }
    );
  } finally {
    slot?.release();
  }
}
