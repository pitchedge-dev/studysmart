import { INTENSITY_PROMPT } from "@/lib/intensity";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  isOverloadedError,
  isRetryableProviderError,
  MISSING_KEY_MESSAGE,
  modelLabel,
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
import { EnrichmentSchema, GenerateResultSchema } from "@/lib/guideSchema";
import { sanitizeGuide } from "@/lib/guideQuality";
import { generateObjectSafe } from "@/lib/safeGenerate";
import { ageTierById, moderateText, tierGuidance } from "@/lib/ageTier";
import {
  attemptTimeoutMs,
  ENRICH_ATTEMPT_MS,
  ENRICH_WALL_CLOCK_MS,
  MIN_REMAINING_MS,
  remainingMs,
} from "@/lib/generationBudget";

// Finishing sections for a study guide — objectives, cheat sheet,
// real-world applications, FAQ, and the final review quiz. This used
// to run inside /api/generate, concurrently with the core pass, and
// that is what pushed full generations past Vercel's 60s function
// timeout (HTTP 504): an enrichment attempt started at ~44s ran its
// full 15s cap to ~59s while the core pass was still working. Now the
// client calls this route AFTER the core guide lands, so a slow
// finishing pass can no longer fail a generation the core already
// served. Best effort by design: when this fails, the client keeps
// the core guide and the sections simply stay absent.
export const maxDuration = 60;

function logError(tag: string, err: unknown) {
  if (err instanceof Error) {
    console.error(tag, {
      name: err.name,
      message: err.message,
      cause: (err as { cause?: unknown }).cause,
    });
  } else {
    console.error(tag, err);
  }
}

const ENRICHMENT_PROMPT = `${INTENSITY_PROMPT} You are StudySMART. A study guide is being generated from a student's notes below. Add the finishing sections for it, derived STRICTLY from the notes below — do not invent new facts, do not add topics that are not in the notes. The notes may be just a topic name: in that case write from your own knowledge of that topic. Never write that notes, content, or information is missing, and never return a blank or placeholder item — every objective and every real-life application must contain real content, or be left out entirely. Write 3 to 6 learning objectives (what the student will be able to do after studying this guide), a one-page cheat sheet in Markdown (only the essential definitions, formulas, and steps from the whole guide — the page a student glances at right before the test), 3 to 5 real-world applications (where this topic actually shows up in real life), 4 to 6 frequently asked questions a student would actually ask, with clear direct answers, and a final review quiz of 5 to 10 open-ended multi-step free-response scenario questions (options only if the schema forces them, never True/False) covering the whole guide, each with options, the correct answer, an explanation of why the correct answer works, and one whyWrong entry for EACH wrong option saying why that option is wrong.`;

export async function POST(req: NextRequest) {
  // Per-section AI service (Dec 5): Guide Generation AI — its own
  // cache, queue and 5-deep chain. The slot is released in the
  // finally below.
  let slot: Awaited<ReturnType<typeof acquireServiceSlot>> | null = null;
  try {
    const body = await req.json();
    const { text, images, ageTier } = body as {
      text?: string;
      images?: string[];
      ageTier?: string;
    };

    const hasText = typeof text === "string" && text.trim().length > 0;
    const hasImages = Array.isArray(images) && images.length > 0;
    if (!hasText && !hasImages) {
      return NextResponse.json(
        { error: "Provide notes, text, or an image to enrich from." },
        { status: 400 }
      );
    }

    // Finishing sections are guide-generation work — the
    // StudySMART Brain routes them to the Complex tier, with vision
    // models first when images are attached.
    const serviceTier = dispatch({
      serviceId: "guide-generation",
      taskKind: "guide-generation",
      hasImage: hasImages,
      inputLength: hasText ? text.trim().length : 0,
    }).tier;
    const models = serviceModels("guide-generation", {
      tier: serviceTier,
      needsVision: hasImages,
    });
    if (models.length === 0) {
      return NextResponse.json({ error: MISSING_KEY_MESSAGE }, { status: 500 });
    }

    // Age tier (Batch 4, B8): wording instruction + tutor tone.
    // Defaults to Middle when the client sends none.
    const tier = ageTierById(ageTier);
    const tierNote = tierGuidance(tier.id);

    const textPart = hasText
      ? `User-supplied material:\n\n${text}`
      : "User-supplied material: see the attached image(s) only.";
    const content: Array<
      | { type: "text"; text: string }
      | { type: "image"; image: string }
    > = [{ type: "text", text: textPart }];
    if (hasImages) {
      for (const img of images as string[]) {
        content.push({ type: "image", image: img });
      }
    }

    // Walk the Guide Generation AI's fallback chain inside a 45s
    // wall clock. Every attempt's abort is cut to the wall clock
    // remaining when the attempt starts (see
    // lib/generationBudget.ts), so this route can never overrun its
    // own 60s function timeout either.
    const startedAt = Date.now();
    // Text-only requests are served from the Guide Generation AI's
    // cache when identical — no provider call. Image requests are
    // never cached (each image is a one-off).
    const cacheKeyInput = hasText && !hasImages
      ? JSON.stringify({ text: text.trim(), ageTier: tier.id })
      : null;
    if (cacheKeyInput) {
      const cached = (await getCached(
        "guide-generation",
        serviceTier,
        cacheKeyInput
      )) as Record<string, unknown> | null;
      if (cached) {
        return NextResponse.json({ ...cached, cached: true });
      }
    }
    slot = await acquireServiceSlot("guide-generation", serviceTier);
    let lastErr: unknown = null;
    for (const model of models) {
      if (remainingMs(startedAt, ENRICH_WALL_CLOCK_MS) < MIN_REMAINING_MS)
        break;
      try {
        const { object } = await attemptWithService(
          "guide-generation",
          serviceTier,
          model,
          () =>
            generateObjectSafe({
              model,
// The wrapper applies schemaForModel internally (Pollinations gets
              // the strictified schema, others the zod schema unchanged) and
              // salvages a truncated response instead of failing the attempt
              // (see lib/safeGenerate.ts).
              zodSchema: EnrichmentSchema,
              system: `${ENRICHMENT_PROMPT}\n\n${tierNote}`,
              messages: [{ role: "user", content }],
              maxTokens: 2048,
              maxRetries: 0,
              abortSignal: AbortSignal.timeout(
                attemptTimeoutMs(startedAt, ENRICH_WALL_CLOCK_MS, ENRICH_ATTEMPT_MS)
              ),
            }),
          { isRetryable: isRetryableProviderError }
        );
        // Clean the finishing sections exactly as /api/generate
        // cleaned them — a blank objective or a refusal in the cheat
        // sheet is dropped rather than rendered. sanitizeGuide works
        // on a whole guide, so the enrichment fields ride along in a
        // minimal shell and are read back out afterwards.
        const cleaned = sanitizeGuide({
          topicType: "mixed",
          guideTitle: "",
          studyGuide: "",
          summary: "",
          keyTerms: [],
          keyConcepts: [],
          modules: [],
          ...object,
        } as unknown as z.infer<typeof GenerateResultSchema>);
        // Moderation gate (same pattern as /api/generate): check the
        // finishing sections before they reach the student. A flagged
        // pass is refused honestly — the core guide stays, the
        // sections simply stay absent.
        const check = moderateText(
          JSON.stringify({
            objectives: cleaned.objectives ?? [],
            cheatSheet: cleaned.cheatSheet,
            realWorldApplications: cleaned.realWorldApplications ?? [],
            faq: cleaned.faq ?? [],
            finalReview: cleaned.finalReview,
          }),
          tier.id
        );
        if (!check.ok) {
          return NextResponse.json(
            { error: "The finishing sections were held back: they tripped the age-appropriate content check." },
            { status: 422 }
          );
        }
        const payload = {
          objectives: cleaned.objectives ?? [],
          cheatSheet: cleaned.cheatSheet,
          realWorldApplications: cleaned.realWorldApplications ?? [],
          faq: cleaned.faq ?? [],
          finalReview: cleaned.finalReview,
        };
        if (cacheKeyInput) {
          await setCached("guide-generation", serviceTier, cacheKeyInput, payload);
        }
        return NextResponse.json(payload);
      } catch (enrichErr) {
        lastErr = enrichErr;
        logError(
          `[/api/enrich] attempt failed (${modelLabel(model)}):`,
          enrichErr
        );
        continue;
      }
    }

    if (isOverloadedError(lastErr)) {
      return NextResponse.json(
        { error: OVERLOADED_MESSAGE },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { error: "Could not generate the finishing sections. Please try again." },
      { status: 500 }
    );
  } catch (err) {
    const busy = serviceErrorResponse(err);
    if (busy) return busy;
    logError("[/api/enrich] error:", err);
    return NextResponse.json(
      { error: "Could not generate the finishing sections. Please try again." },
      { status: 500 }
    );
  } finally {
    slot?.release();
  }
}
