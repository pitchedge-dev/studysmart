import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  isOverloadedError,
  isRetryableProviderError,
  MISSING_KEY_MESSAGE,
} from "@/lib/gemini";
import { dispatch } from "@/lib/ai/dispatcher";
import {
  acquireServiceSlot,
  attemptWithService,
  serviceErrorResponse,
  serviceModels,
} from "@/lib/ai/run";
import { generateObjectSafe } from "@/lib/safeGenerate";
import { ageTierById, moderateText, tierGuidance } from "@/lib/ageTier";

export const maxDuration = 60;

/**
 * Snap-to-Solve mistake tracker (Dec 1–3 mega-spec, item 19):
 * a photo of graded work → which questions look wrong, what the
 * misconception probably is, and 3 new problems per mistake.
 *
 * Labelled AI-assisted best-effort in the UI: the model reads
 * teacher marks (crosses, circles, corrections) and handwriting from
 * a photo, and it WILL misread messy photos. It never claims perfect
 * detection, and it never invents a question number it cannot see —
 * a mistake it cannot read clearly is reported as "couldn't read"
 * instead of guessed at.
 */

const SnapToSolveSchema = z.object({
  mistakes: z
    .array(
      z.object({
        /** What identifies the question in the photo (number, or the question text when no number is visible). */
        questionRef: z.string(),
        /** What the student wrote / what the mark shows, as read from the photo. */
        whatWentWrong: z.string(),
        /** The likely misconception behind the error. */
        misconception: z.string(),
        /** Confidence the model has in this reading: low means "check this yourself". */
        confidence: z.enum(["low", "medium", "high"]),
        newProblems: z
          .array(
            z.object({
              question: z.string(),
              correctAnswer: z.string(),
              explanation: z.string(),
            })
          )
          .min(1)
          .max(3),
      })
    )
    .max(5),
  /** Anything in the photo the model could not read at all. */
  unreadableNote: z.string().optional(),
});

export async function POST(req: NextRequest) {
  // Per-section AI service (Dec 5): Snap-to-Solve AI — its own
  // queue and 5-deep chain. The slot is released in the finally
  // below. No cache: every graded-work photo is a one-off reading.
  let slot: Awaited<ReturnType<typeof acquireServiceSlot>> | null = null;
  try {
    const body = await req.json();
    const { image, topic, ageTier } = body as { image?: string; topic?: string; ageTier?: string };
    if (typeof image !== "string" || !image.startsWith("data:image/")) {
      return NextResponse.json({ error: "Send a photo of your graded work as an image." }, { status: 400 });
    }
    // Snap-to-Solve reads a photo of graded work — vision plus
    // multi-step reasoning, so the StudySMART Brain routes it to
    // Complex with vision models first.
    const serviceTier = dispatch({
      serviceId: "snap-to-solve",
      hasImage: true,
      needsMultiStep: true,
    }).tier;
    const models = serviceModels("snap-to-solve", {
      tier: serviceTier,
      needsVision: true,
    });
    if (models.length === 0) {
      return NextResponse.json({ error: MISSING_KEY_MESSAGE }, { status: 500 });
    }
    // Age tier (Batch 4, B8): wording instruction + tutor tone.
    // Defaults to Middle when the client sends none.
    const tier = ageTierById(ageTier);
    const tierNote = tierGuidance(tier.id);
    const system =
      `You look at a photo of a student's graded work (topic: ${typeof topic === "string" && topic.trim() ? topic : "the student's subject"}). ` +
      `Find the questions that are marked wrong — teacher crosses, circles, corrections, or wrong answers the student can see. ` +
      `For each mistake (at most 5): questionRef (the question number if visible, otherwise the question text as read), whatWentWrong (what the student wrote and why it is wrong), misconception (the likely misunderstanding behind it), confidence (low/medium/high — low when the handwriting or the mark is hard to read), and exactly 3 NEW practice problems on the same skill (question, correctAnswer, explanation) so the student can re-learn it. ` +
      `RULES: never invent a question number or answer you cannot see in the photo. If a mark is unclear, say so with low confidence instead of guessing. If NOTHING in the photo is marked wrong, return an empty mistakes list and say so in unreadableNote. Never claim perfect detection. ` +
      `${tierNote}`;
    let lastErr: unknown = null;
    slot = await acquireServiceSlot("snap-to-solve", serviceTier);
    for (const model of models) {
      try {
        const { object } = await attemptWithService(
          "snap-to-solve",
          serviceTier,
          model,
          () =>
            generateObjectSafe({
              model,
              zodSchema: SnapToSolveSchema,
              system,
              messages: [
                {
                  role: "user",
                  content: [
                    { type: "text", text: "This is my graded work — which questions did I get wrong, and why?" },
                    { type: "image", image },
                  ],
                },
              ],
              maxTokens: 4096,
              maxRetries: 0,
              abortSignal: AbortSignal.timeout(20000),
            }),
          { isRetryable: isRetryableProviderError }
        );
        // Moderation gate (same pattern as /api/generate): a flagged
        // reading is refused honestly, never shown.
        const check = moderateText(JSON.stringify(object), tier.id);
        if (!check.ok) {
          return NextResponse.json(
            { error: "That reading was held back: it tripped the age-appropriate content check. Try a clearer photo." },
            { status: 422 }
          );
        }
        return NextResponse.json({ mistakes: object.mistakes, unreadableNote: object.unreadableNote });
      } catch (err) {
        lastErr = err;
        if (isOverloadedError(err) || isRetryableProviderError(err)) continue;
        break;
      }
    }
    console.error("[/api/snap-to-solve] all attempts failed:", lastErr);
    return NextResponse.json(
      { error: "Couldn't read that photo right now — the AI providers didn't answer. Try a clearer photo, or type the question in." },
      { status: 502 }
    );
  } catch (err) {
    const busy = serviceErrorResponse(err);
    if (busy) return busy;
    console.error("[/api/snap-to-solve] error:", err);
    return NextResponse.json({ error: "Couldn't read that photo right now." }, { status: 500 });
  } finally {
    slot?.release();
  }
}
