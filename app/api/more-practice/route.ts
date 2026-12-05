import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  getModelsFor,
  isOverloadedError,
  isRetryableProviderError,
  MISSING_KEY_MESSAGE,
} from "@/lib/gemini";
import { generateObjectSafe } from "@/lib/safeGenerate";

export const maxDuration = 60;

/**
 * Infinite practice (Dec 1–3 mega-spec, item 6): given one practice
 * question the student already has, generate a NEW similar problem
 * on demand — same skill, different numbers / scenario, never a
 * repeat of the original or of the questions already shown. The
 * client appends the returned problem under the concept it came from.
 */

const MorePracticeSchema = z.object({
  problems: z
    .array(
      z.object({
        question: z.string(),
        correctAnswer: z.string(),
        options: z.array(z.string()).min(3).max(4).optional(),
        explanation: z.string(),
      })
    )
    .min(1)
    .max(3),
});

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { concept, topic, question, existingQuestions } = body as {
      concept?: string;
      topic?: string;
      question?: string;
      existingQuestions?: string[];
    };
    if (typeof question !== "string" || !question.trim()) {
      return NextResponse.json({ error: "Provide the question to make a similar problem for." }, { status: 400 });
    }
    const models = getModelsFor("guides");
    if (models.length === 0) {
      return NextResponse.json({ error: MISSING_KEY_MESSAGE }, { status: 500 });
    }
    const seen = (Array.isArray(existingQuestions) ? existingQuestions : [])
      .filter((q) => typeof q === "string" && q.trim())
      .slice(0, 20);
    const system =
      `You write one new practice problem that tests the SAME skill as the given question, with different numbers, names, or scenario — a student who can do the original should be able to do this one, and a student who only memorised the original's answer cannot. ` +
      `Topic: ${typeof topic === "string" && topic.trim() ? topic : "the guide's topic"}. ` +
      `Concept: ${typeof concept === "string" && concept.trim() ? concept : "the concept this question belongs to"}. ` +
      `The original question: "${question}". ` +
      (seen.length > 0
        ? `Do NOT repeat or closely paraphrase any of these already-shown questions: ${seen.map((q) => `"${q}"`).join("; ")}. `
        : "") +
      `Return exactly 1 problem: question, correctAnswer, explanation (one or two sentences saying how to solve it), and options (3–4) when it suits multiple choice. Never invent facts beyond the topic.`;
    let lastErr: unknown = null;
    for (const model of models.slice(0, 3)) {
      try {
        const { object } = await generateObjectSafe({
          model,
          zodSchema: MorePracticeSchema,
          system,
          messages: [{ role: "user", content: "Write the new similar problem." }],
          maxTokens: 1024,
          maxRetries: 0,
          abortSignal: AbortSignal.timeout(15000),
        });
        return NextResponse.json({ problems: object.problems });
      } catch (err) {
        lastErr = err;
        if (isOverloadedError(err) || isRetryableProviderError(err)) continue;
        break;
      }
    }
    console.error("[/api/more-practice] all attempts failed:", lastErr);
    return NextResponse.json(
      { error: "Couldn't generate a new problem right now — the AI providers didn't answer. Try again in a moment." },
      { status: 502 }
    );
  } catch (err) {
    console.error("[/api/more-practice] error:", err);
    return NextResponse.json({ error: "Couldn't generate a new problem right now." }, { status: 500 });
  }
}
