import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isOverloadedError, isRetryableProviderError, MISSING_KEY_MESSAGE } from "@/lib/gemini";
import { acquireServiceSlot, attemptWithService, serviceErrorResponse, serviceModels } from "@/lib/ai/run";
import { generateObjectSafe } from "@/lib/safeGenerate";
import { INTENSITY_FINAL_TEST } from "@/lib/intensity";

export const maxDuration = 60;

/** POST /api/final-test-grade — Equivalent-Answer/Rubric grading
 *  for the open-ended Graded Final Test. Partial credit per step,
 *  exact mistake named. On AI failure: 502, NO score invented —
 *  client queues the answers and offers retry. */
const Schema = z.object({
  grades: z.array(z.object({
    index: z.number(),
    points: z.number().min(0).max(1).describe("0..1 partial credit by rubric steps completed correctly"),
    feedback: z.string().describe("Step-by-step feedback: which steps earned credit, exact mistake, correct next step. Never one word."),
  })),
});

type Item = { index: number; question: string; modelAnswer: string; rubric?: string; studentAnswer: string };

export async function POST(req: NextRequest) {
  let slot: Awaited<ReturnType<typeof acquireServiceSlot>> | null = null;
  try {
    const body = (await req.json()) as { items?: unknown };
    const items: Item[] = (Array.isArray(body.items) ? body.items : [])
      .filter((i): i is Item => !!i && typeof i === "object"
        && typeof (i as Item).question === "string"
        && typeof (i as Item).modelAnswer === "string"
        && typeof (i as Item).studentAnswer === "string")
      .slice(0, 95)
      .map((i, n) => ({
        index: typeof i.index === "number" ? i.index : n,
        question: i.question.slice(0, 1500),
        modelAnswer: i.modelAnswer.slice(0, 1500),
        rubric: typeof i.rubric === "string" ? i.rubric.slice(0, 2500) : undefined,
        studentAnswer: i.studentAnswer.slice(0, 4000),
      }));
    if (!items.length) return NextResponse.json({ error: "No answers to grade." }, { status: 400 });

    const models = serviceModels("tutor-chat", { tier: "complex" });
    if (!models.length) return NextResponse.json({ error: MISSING_KEY_MESSAGE, retryable: true }, { status: 502 });
    slot = await acquireServiceSlot("tutor-chat", "complex", { maxWaitMs: 8000 });

    const grades: Array<{ index: number; points: number; feedback: string }> = [];
    // Chunks of 5 keep each rubric call accurate and inside budget.
    for (let c = 0; c < items.length; c += 5) {
      const chunk = items.slice(c, c + 5);
      const system = `${INTENSITY_FINAL_TEST} You are StudySMART's Equivalent-Answer/Rubric grader. Grade each open-ended answer ONLY against its model answer + step rubric. Equivalent answers (different words, units converted correctly, algebraically equivalent forms, trailing spaces) earn full credit for that step. Award partial points per correct step; a wrong number/equation/causal claim loses that step even if later steps follow from it (note follow-through). Empty or restating the question = 0. Feedback names each credited step, the exact mistake, and the correct reasoning from first principles. Return one grade per index given.`;
      const prompt = chunk.map((i) =>
        `INDEX ${i.index}\nQuestion: ${i.question}\nModel answer: ${i.modelAnswer}\nRubric/steps: ${i.rubric ?? "(derive steps from model answer)"}\nStudent answer: ${i.studentAnswer || "(blank)"}`
      ).join("\n\n---\n\n");
      let done = false; let lastErr: unknown = null;
      for (const model of models.slice(0, 3)) {
        try {
          const { object } = await attemptWithService("tutor-chat", "complex", model, () =>
            generateObjectSafe({
              model, zodSchema: Schema, system,
              messages: [{ role: "user", content: prompt }],
              maxTokens: 2500, maxRetries: 0,
              abortSignal: AbortSignal.timeout(30000),
            }), { isRetryable: isRetryableProviderError });
          const byIndex = new Map(object.grades.map((g) => [g.index, g]));
          if (!chunk.every((i) => byIndex.has(i.index))) throw new Error("incomplete grades");
          for (const i of chunk) {
            const g = byIndex.get(i.index)!;
            grades.push({ index: i.index, points: Math.max(0, Math.min(1, g.points)), feedback: g.feedback });
          }
          done = true; break;
        } catch (err) {
          lastErr = err;
          if (isOverloadedError(err) || isRetryableProviderError(err)) continue;
          break;
        }
      }
      if (!done) {
        console.error("[/api/final-test-grade] chunk failed:", lastErr);
        return NextResponse.json(
          { error: "Rubric grading is busy right now — your answers are saved, no score was invented. Retry grading in a moment.", retryable: true, grades },
          { status: 502 });
      }
    }
    return NextResponse.json({ grades });
  } catch (err) {
    const busy = serviceErrorResponse(err);
    if (busy) return busy;
    console.error("[/api/final-test-grade] error:", err);
    return NextResponse.json({ error: "Rubric grading is busy right now — answers saved, retry grading.", retryable: true }, { status: 502 });
  } finally { slot?.release(); }
}
