import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { generateObjectSafe } from "@/lib/safeGenerate";
import { ageTierById, moderateText, tierGuidance } from "@/lib/ageTier";
import { ReviewPathLessonSchema } from "@/lib/routeSchemas";
import {
  isOverloadedError,
  isRetryableProviderError,
  MISSING_KEY_MESSAGE,
  OVERLOADED_MESSAGE,
} from "@/lib/gemini";
import { dispatch } from "@/lib/ai/dispatcher";
import {
  acquireServiceSlot,
  attemptWithService,
  serviceErrorResponse,
  serviceModels,
} from "@/lib/ai/run";
import { SUBJECT_TAGS } from "@/lib/subjectClassifier";
import { REVIEW_PATH_STAGES } from "@/lib/reviewPath";

export const maxDuration = 60;

const BodySchema = z.object({
  subject: z.enum(SUBJECT_TAGS),
  /** Full-review topic typed by the student (their upcoming test). */
  topic: z.string().trim().min(2).max(200).optional(),
  /** Stage id for full-review nodes. */
  stageId: z.string().optional(),
  /** The student's own weak concepts for a subject-lane node. */
  weakConcepts: z
    .array(
      z.object({
        conceptTitle: z.string().min(1),
        moduleTitle: z.string().optional(),
        misses: z.number().int().optional(),
        lastQuestion: z.string().optional(),
        lastPicked: z.string().optional(),
        lastCorrect: z.string().optional(),
        lastExplanation: z.string().optional(),
      })
    )
    .min(1)
    .max(3)
    .optional(),
  educationLevel: z.string().optional(),
  ageTier: z.string().optional(),
});

/**
 * POST /api/review-path — one Duolingo-style review lesson.
 *
 * Generated on demand, never premade: either from the student's own
 * weak concepts in one subject, or a full review of a topic they type
 * for an upcoming test (stage focus supplied by the path). Every item
 * is a hard 1.2x open-ended question PLUS a teach card and a retry
 * variant, so a wrong answer teaches the concept and re-tests it a
 * different way immediately. Reuses the personalized-practice AI
 * service (same queue/chain) — no new provider surface.
 */
export async function POST(req: NextRequest) {
  let slot: Awaited<ReturnType<typeof acquireServiceSlot>> | null = null;
  try {
    const parsed = BodySchema.safeParse(await req.json());
    if (!parsed.success || (!parsed.data.topic && !parsed.data.weakConcepts)) {
      return NextResponse.json(
        { error: "Pick a subject and either a topic or weak concepts to review." },
        { status: 400 }
      );
    }
    const { subject, topic, stageId, weakConcepts, educationLevel, ageTier } = parsed.data;
    const stage = REVIEW_PATH_STAGES.find((s) => s.id === stageId);

    const focusText = weakConcepts
      ? `The student's own weak concepts in ${subject} (from their real mistakes):\n` +
        weakConcepts
          .map((w, i) => {
            const lines = [
              `${i + 1}. ${w.conceptTitle}${w.moduleTitle ? ` (module: ${w.moduleTitle})` : ""}${w.misses ? ` — missed ${w.misses} time${w.misses === 1 ? "" : "s"}` : ""}`,
            ];
            if (w.lastQuestion) lines.push(`   Last missed question: "${w.lastQuestion}"`);
            if (w.lastPicked) lines.push(`   The student answered: "${w.lastPicked}"`);
            if (w.lastCorrect) lines.push(`   The correct answer was: "${w.lastCorrect}"`);
            if (w.lastExplanation) lines.push(`   Why: ${w.lastExplanation}`);
            return lines.join("\n");
          })
          .join("\n") +
        `\nWrite TWO hard questions per concept. Target the exact misunderstanding in their wrong answer.`
      : `Full review before a test. Subject: ${subject}. Topic the student typed: "${topic}".` +
        (stage ? ` This path stage is "${stage.label}": focus on ${stage.focus}.` : "") +
        `\nWrite FIVE hard questions covering the most test-critical parts of this topic for this stage.`;

    const serviceTier = dispatch({
      serviceId: "personalized-practice",
      inputLength: focusText.length,
    }).tier;
    const models = serviceModels("personalized-practice", { tier: serviceTier });
    if (models.length === 0) {
      return NextResponse.json({ error: MISSING_KEY_MESSAGE }, { status: 500 });
    }
    const tier = ageTierById(ageTier);
    const levelHint =
      typeof educationLevel === "string" && educationLevel.trim()
        ? `Write at the ${educationLevel.trim()} level. `
        : "";

    let lastErr: unknown = null;
    slot = await acquireServiceSlot("personalized-practice", serviceTier);
    for (const model of models) {
      try {
        const { object } = await attemptWithService(
          "personalized-practice",
          serviceTier,
          model,
          () =>
            generateObjectSafe({
              model,
              zodSchema: ReviewPathLessonSchema,
              system: `You are StudySMART's review-path tutor building one lesson of a Duolingo-style review path before a test. ${levelHint}${tierGuidance(tier.id)} Intensity is 1.2x ABOVE the grade-level test: hard edge cases, causal mechanisms, multi-step reasoning. Every question is open-ended free-response, at least 70% scenario or experimental-data based, NO options, never True/False, never one-word answers, never plain recall. For EVERY question also write: (1) a teach card that teaches the underlying concept from scratch in 3-5 short sentences with one concrete example and the rule to remember — this is shown when the student gets it wrong, so it must actually teach, not just restate the answer; (2) a retry variant: a different question on the same concept with a new scenario or numbers, asked right after the teach card, with its model answer. Keep questions, teach cards and rubrics tight and clear. Do not invent topics beyond what is supplied.`,
              prompt: focusText,
              maxTokens: 6144,
              maxRetries: 2,
              abortSignal: AbortSignal.timeout(30000),
            }),
          { isRetryable: isRetryableProviderError }
        );
        const questions = object.questions.filter(
          (q) =>
            q.question?.trim() &&
            q.correctAnswer?.trim() &&
            q.teach?.trim() &&
            q.retryQuestion?.trim() &&
            q.retryAnswer?.trim() &&
            !/^true or false/i.test(q.question.trim())
        );
        if (questions.length < 3) throw new Error("Model returned too few usable review questions.");
        const check = moderateText(JSON.stringify(questions), tier.id);
        if (!check.ok) {
          return NextResponse.json(
            { error: "That review was held back: it tripped the age-appropriate content check. Try again." },
            { status: 422 }
          );
        }
        return NextResponse.json({ questions });
      } catch (err) {
        lastErr = err;
        console.error("[/api/review-path] attempt failed:", err);
      }
    }
    if (isOverloadedError(lastErr)) {
      return NextResponse.json({ error: OVERLOADED_MESSAGE }, { status: 503 });
    }
    throw lastErr;
  } catch (err) {
    const busy = serviceErrorResponse(err);
    if (busy) return busy;
    console.error("[/api/review-path] error:", err);
    return NextResponse.json(
      { error: "Failed to build your review lesson. Please try again." },
      { status: 500 }
    );
  } finally {
    slot?.release();
  }
}
