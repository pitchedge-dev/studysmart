import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  getModelsFor,
  isOverloadedError,
  isRetryableProviderError,
  MISSING_KEY_MESSAGE,
} from "@/lib/gemini";
import { generateObjectSafe } from "@/lib/safeGenerate";
import { ageTierById, moderateText, tierGuidance } from "@/lib/ageTier";

export const maxDuration = 60;

/**
 * Exam-Day 5-Minute Warmup (Dec 1–3 mega-spec, item 20): 5 quick
 * questions drawn from the guide's own concepts — a 5-minute
 * refresher right before the test. Questions come only from the
 * concepts supplied; a guide with fewer than 5 usable concepts gets
 * fewer questions, and the response says how many.
 */

const WarmupSchema = z.object({
  questions: z
    .array(
      z.object({
        question: z.string(),
        options: z.array(z.string()).min(3).max(4),
        correctAnswer: z.string(),
        explanation: z.string(),
      })
    )
    .min(1)
    .max(5),
});

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { guideTitle, concepts, ageTier } = body as {
      guideTitle?: string;
      concepts?: Array<{ title?: string; definition?: string }>;
      ageTier?: string;
    };
    const list = (Array.isArray(concepts) ? concepts : [])
      .filter((c) => c && typeof c.title === "string" && c.title.trim())
      .slice(0, 12);
    if (list.length === 0) {
      return NextResponse.json({ error: "The warmup needs concepts from the guide." }, { status: 400 });
    }
    const models = getModelsFor("guides");
    if (models.length === 0) {
      return NextResponse.json({ error: MISSING_KEY_MESSAGE }, { status: 500 });
    }
    const conceptText = list
      .map((c) => `- ${c.title}${c.definition ? `: ${c.definition}` : ""}`)
      .join("\n");
    // Age tier (Batch 4, B8): wording instruction + tutor tone.
    // Defaults to Middle when the client sends none.
    const tier = ageTierById(ageTier);
    const tierNote = tierGuidance(tier.id);
    const system =
      `You write a 5-minute exam-day warmup for the guide "${typeof guideTitle === "string" && guideTitle.trim() ? guideTitle : "study guide"}". ` +
      `Write 5 quick multiple-choice questions (3–4 options each, one correct answer, one-sentence explanation) covering the HIGHEST-YIELD concepts below — the ones most likely to be on the test. ` +
      `Every question must come from these concepts only; never invent a fact beyond them. Keep each question short — this is a 5-minute warmup, not a full test. ` +
      `${tierNote} ` +
      `Concepts:\n${conceptText}`;
    let lastErr: unknown = null;
    for (const model of models.slice(0, 3)) {
      try {
        const { object } = await generateObjectSafe({
          model,
          zodSchema: WarmupSchema,
          system,
          messages: [{ role: "user", content: "Write the 5 warmup questions." }],
          maxTokens: 2048,
          maxRetries: 0,
          abortSignal: AbortSignal.timeout(15000),
        });
        // Moderation gate (same pattern as /api/generate): a flagged
        // warmup is refused honestly, never shown.
        const check = moderateText(JSON.stringify(object), tier.id);
        if (!check.ok) {
          return NextResponse.json(
            { error: "That warmup was held back: it tripped the age-appropriate content check." },
            { status: 422 }
          );
        }
        return NextResponse.json({ questions: object.questions });
      } catch (err) {
        lastErr = err;
        if (isOverloadedError(err) || isRetryableProviderError(err)) continue;
        break;
      }
    }
    console.error("[/api/warmup] all attempts failed:", lastErr);
    return NextResponse.json(
      { error: "Couldn't build the warmup right now — the AI providers didn't answer. Try again in a moment." },
      { status: 502 }
    );
  } catch (err) {
    console.error("[/api/warmup] error:", err);
    return NextResponse.json({ error: "Couldn't build the warmup right now." }, { status: 500 });
  }
}
