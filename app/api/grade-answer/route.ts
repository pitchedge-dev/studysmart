import { NextRequest, NextResponse } from "next/server";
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
import { ShortAnswerGradeSchema } from "@/lib/routeSchemas";

export const maxDuration = 30;

/**
 * POST /api/grade-answer
 *
 * Semantic grade for ONE typed short answer (Wave 23 Job B).
 *
 * WHY THIS EXISTS: the local grader (lib/typedAnswer.ts) decides
 * most answers instantly — exact match, 60% key-fact coverage, a
 * short correct answer that is a subset of a verbose key, a bare
 * matching number — and hard-fails wrong numbers and flipped
 * negations without asking anyone. What it cannot decide is a
 * paraphrase in different words ("It holds nearly all the mass of
 * the whole solar system…" vs a key that says "accounts for about
 * 99.86% of the total mass"): word overlap says 25% while the
 * meaning is right. Those undecided answers come here.
 *
 * The call is small on purpose: one boolean + one sentence, 256
 * max tokens, 10s per model attempt, at most 2 models, on the
 * Tutor AI chain (light, concurrency 6 — the same service that
 * answers tutor questions, reused, no new service registered).
 * Identical requests are served from that service's cache, so a
 * class of students answering the same question the same way costs
 * one provider call.
 *
 * The route never invents a grade: on any failure it answers 502
 * and the client (lib/gradeAnswerClient.ts) counts the answer
 * incorrect — the same honest behaviour as before this route
 * existed. The question is passed through when the client has it:
 * "One" is correct for "How many moons does Earth have?" and
 * meaningless without it.
 */

const MAX_TYPED_CHARS = 500;
const MAX_KEY_CHARS = 1000;
const MAX_QUESTION_CHARS = 500;

export async function POST(req: NextRequest) {
  // Per-section AI service: Tutor AI, reused for grading. The slot
  // is released in the finally below.
  let slot: Awaited<ReturnType<typeof acquireServiceSlot>> | null = null;
  try {
    const body = (await req.json()) as {
      typed?: unknown;
      correctAnswer?: unknown;
      question?: unknown;
    };
    const typed = typeof body.typed === "string" ? body.typed.trim() : "";
    const correctAnswer =
      typeof body.correctAnswer === "string" ? body.correctAnswer.trim() : "";
    const question =
      typeof body.question === "string" ? body.question.trim() : "";
    if (!typed || !correctAnswer) {
      return NextResponse.json(
        { error: "Provide the student's answer and the expected answer." },
        { status: 400 }
      );
    }
    if (
      typed.length > MAX_TYPED_CHARS ||
      correctAnswer.length > MAX_KEY_CHARS ||
      question.length > MAX_QUESTION_CHARS
    ) {
      return NextResponse.json(
        { error: "That answer is too long to grade this way." },
        { status: 400 }
      );
    }

    // Short input, single step: the Brain routes this to Easy.
    const serviceTier = dispatch({
      serviceId: "tutor-chat",
      taskKind: "grade-short-answer",
      inputLength: typed.length + correctAnswer.length + question.length,
      needsMultiStep: false,
    }).tier;
    const models = serviceModels("tutor-chat", { tier: serviceTier });
    if (models.length === 0) {
      return NextResponse.json({ error: MISSING_KEY_MESSAGE }, { status: 500 });
    }

    // Identical grading requests are served from the Tutor AI's
    // cache — no provider call.
    const cacheKeyInput = JSON.stringify({
      typed,
      correctAnswer,
      question,
    });
    const cached = (await getCached(
      "tutor-chat",
      serviceTier,
      cacheKeyInput
    )) as { correct?: unknown; reason?: unknown } | null;
    if (cached && typeof cached.correct === "boolean") {
      return NextResponse.json({
        correct: cached.correct,
        reason: typeof cached.reason === "string" ? cached.reason : undefined,
        source: "ai",
        cached: true,
      });
    }
    slot = await acquireServiceSlot("tutor-chat", serviceTier);

    const system =
      `You are StudySMART's short-answer grader. Grade ONE student answer against the expected answer for the question. ` +
      `Mark correct when the student's answer states the same fact as the expected answer, even when it uses different words, fewer words, or a paraphrase — a short answer that gives the key fact is correct even when the expected answer is longer and lists more. ` +
      `Mark incorrect when the answer states a different fact, gives a wrong number, contradicts the expected answer, only restates the question, or only names the topic without answering it. ` +
      `Judge only what the student wrote against the expected answer — never invent facts, and never mark the student down for missing a secondary fact when the main fact is right. ` +
      `Answer with the schema only: correct (boolean) and reason (one short sentence naming the fact it got right or wrong).`;
    const prompt =
      (question ? `Question: "${question}"\n\n` : "") +
      `Expected answer: "${correctAnswer}"\n\n` +
      `Student's answer: "${typed}"`;

    let lastErr: unknown = null;
    for (const model of models.slice(0, 2)) {
      try {
        const { object } = await attemptWithService(
          "tutor-chat",
          serviceTier,
          model,
          () =>
            generateObjectSafe({
              model,
              zodSchema: ShortAnswerGradeSchema,
              system,
              messages: [{ role: "user", content: prompt }],
              maxTokens: 256,
              maxRetries: 0,
              abortSignal: AbortSignal.timeout(10000),
            }),
          { isRetryable: isRetryableProviderError }
        );
        const result = {
          correct: object.correct,
          reason: object.reason,
        };
        await setCached("tutor-chat", serviceTier, cacheKeyInput, result);
        return NextResponse.json({ ...result, source: "ai", cached: false });
      } catch (err) {
        lastErr = err;
        if (isOverloadedError(err) || isRetryableProviderError(err)) continue;
        break;
      }
    }
    console.error("[/api/grade-answer] all attempts failed:", lastErr);
    return NextResponse.json(
      {
        error:
          "Couldn't grade that answer right now — the AI providers didn't answer. It counts as not quite right for now; try again in a moment.",
      },
      { status: 502 }
    );
  } catch (err) {
    const busy = serviceErrorResponse(err);
    if (busy) return busy;
    console.error("[/api/grade-answer] error:", err);
    return NextResponse.json(
      { error: "Couldn't grade that answer right now." },
      { status: 500 }
    );
  } finally {
    slot?.release();
  }
}
