import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isOverloadedError, isRetryableProviderError } from "@/lib/gemini";
import { generateObjectSafe } from "@/lib/safeGenerate";
import { scrubPrompt } from "@/lib/ageTier";
import { acquireServiceSlot, attemptWithService, serviceErrorResponse, serviceModels } from "@/lib/ai/run";
import { SUBJECT_TAGS } from "@/lib/subjectClassifier";

/**
 * Wave 87 — batch AI classification for saved items that
 * deterministic signals could not settle. Constrained taxonomy:
 * the model must pick from SUBJECT_TAGS, give a subtopic, its
 * confidence, and the runner-up. The client applies the
 * confidence gate (lib/autoCategorize.decisionFromAi): below
 * threshold the item goes to "Needs sorting", never misfiled.
 * On any provider failure this returns nulls — honest, the
 * items simply stay in the inbox with their suggestions.
 */
export const maxDuration = 60;

const Body = z.object({
  items: z.array(z.object({
    title: z.string().max(500).optional(),
    text: z.string().max(1500).optional(),
    type: z.string().max(30).optional(),
  })).min(1).max(20),
});

const Out = z.object({
  results: z.array(z.object({
    subject_tag: z.enum(SUBJECT_TAGS),
    subtopic: z.string().max(60),
    confidence: z.number().min(0).max(1),
    alternative: z.enum(SUBJECT_TAGS).nullable(),
  })),
});

export async function POST(req: NextRequest) {
  let slot: Awaited<ReturnType<typeof acquireServiceSlot>> | null = null;
  try {
    const parsed = Body.safeParse(await req.json());
    if (!parsed.success) return NextResponse.json({ error: "items required" }, { status: 400 });
    const items = parsed.data.items;
    const nulls = items.map(() => null);

    const models = serviceModels("teacher-material", { tier: "easy" as never });
    if (!models.length) return NextResponse.json({ results: nulls });

    const listing = items.map((it, i) =>
      `${i + 1}. [${it.type ?? "item"}] ${it.title ?? ""}${it.text ? `\n${it.text}` : ""}`,
    ).join("\n---\n");

    slot = await acquireServiceSlot("teacher-material", "easy" as never);
    for (const model of models) {
      try {
        const { object } = await attemptWithService("teacher-material", "easy" as never, model, () =>
          generateObjectSafe({
            model, zodSchema: Out,
            system:
              `Classify each numbered school study item into exactly one subject_tag from: ${SUBJECT_TAGS.join(", ")}. ` +
              `Return one result per item, in order. Give a short subtopic (like "Biology" or "Algebra"), ` +
              `your honest confidence 0-1 (use below 0.8 whenever the item could plausibly belong to another subject), ` +
              `and the runner-up subject as alternative (null if none is close). Never guess confidently on vague titles.`,
            messages: [{ role: "user", content: scrubPrompt(listing) }],
            maxTokens: 1200, maxRetries: 0, abortSignal: AbortSignal.timeout(25000),
          }),
          { isRetryable: isRetryableProviderError });
        const results = items.map((_, i) => object.results[i] ?? null);
        return NextResponse.json({ results });
      } catch (e) {
        if (isOverloadedError(e) || isRetryableProviderError(e)) continue;
        break;
      }
    }
    return NextResponse.json({ results: nulls });
  } catch (err) {
    const b = serviceErrorResponse(err);
    if (b) return b;
    return NextResponse.json({ error: "bad request" }, { status: 400 });
  } finally {
    slot?.release();
  }
}
