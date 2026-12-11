import { NextRequest, NextResponse } from "next/server";
import {
  isOverloadedError,
  isRetryableProviderError,
  MISSING_KEY_MESSAGE,
} from "@/lib/gemini";
import { generateObjectSafe } from "@/lib/safeGenerate";
import { ageTierById, tierGuidance, type AgeTierId } from "@/lib/ageTier";
import { dispatch } from "@/lib/ai/dispatcher";
import {
  acquireServiceSlot,
  attemptWithService,
  serviceErrorResponse,
  serviceModels,
} from "@/lib/ai/run";
import {
  appendTopUpQuestions,
  countGuideQuestions,
  selectTopUpModels,
  topUpBatchSizes,
  topUpPrompt,
  TopUpQuestionsSchema,
} from "@/lib/questionTopUp";
import {
  MAX_FINAL_TEST_QUESTIONS,
  MIN_FINAL_TEST_QUESTIONS,
  countAutoGradeableQuestions,
  finalTestTargetCount,
  missingAutoGradeableQuestions,
} from "@/lib/finalTest";

export const maxDuration = 60;

/** A body value is a real tier only when it names one of the five
 *  ids in lib/ageTier.ts. ageTierById silently maps anything else to
 *  Middle, so this check is what stops an unknown value from
 *  counting as a tier. (Same guard as /api/more-practice.) */
function validTierId(value: unknown): AgeTierId | null {
  if (typeof value !== "string") return null;
  const tier = ageTierById(value);
  return tier.id === value ? tier.id : null;
}

/**
 * Final-test top-up (Wave 34 Job D, Dec 10 2026).
 *
 * The Graded Final Test must actually be a test: its question
 * count scales with the guide's topics (lib/finalTest.ts —
 * 1 topic -> 20, 3 topics -> 25, 7 topics -> 65, capped at 95;
 * a 2-topic cumulative test is 15 by the same 10 * topics - 5
 * formula). The test samples
 * from the guide itself and never invents questions, so a guide
 * whose auto-gradeable pool is short of its target needs fresh
 * questions generated first. The /final-test/[id] page calls this
 * route when the sampled pool is short of the target; the route
 * appends fresh multiple-choice questions to the guide (same
 * placement rules and batched calls as the /api/more-practice
 * top-up — batches of at most 6, so the calls land instead of
 * truncating) until the guide reaches the target, or the attempts
 * run out.
 *
 * The topped-up guide is returned to the page in-session only —
 * it is NOT written back to Supabase here, so the saved guide is
 * untouched. The response carries the real total and whether the
 * target was reached; when the models do not answer, the call
 * fails honestly (502) so the page keeps its honest shortfall
 * screen instead of pretending the test is full-length.
 */
export async function POST(req: NextRequest) {
  // Per-section AI service: Personalized Practice AI — its own
  // queue and 5-deep chain, the same service the guide top-up
  // uses. No cache: every call must produce FRESH questions (a
  // cached top-up would return the same "new" questions twice).
  // Slot released in the finally below.
  let slot: Awaited<ReturnType<typeof acquireServiceSlot>> | null = null;
  try {
    const body = await req.json();
    const { guide, target, ageTier } = body as {
      guide?: unknown;
      /** Questions the test needs (defaults to the guide's own
       *  scaled target when omitted). Clamped to the 20–95 band:
       *  this route tops up a single guide, whose final test
       *  never drops below the 20-question floor. */
      target?: unknown;
      ageTier?: string;
    };
    if (!guide || typeof guide !== "object" || !Array.isArray((guide as { modules?: unknown }).modules)) {
      return NextResponse.json({ error: "Provide the guide to top up." }, { status: 400 });
    }
    const wanted =
      typeof target === "number" && Number.isFinite(target)
        ? Math.min(MAX_FINAL_TEST_QUESTIONS, Math.max(MIN_FINAL_TEST_QUESTIONS, Math.floor(target)))
        : finalTestTargetCount(guide as { modules?: unknown[] });

    // Wave 35 Job A — measure the AUTO-GRADEABLE pool, not the
    // guide's total question count. The old check returned the
    // guide unchanged with reachedTarget: true whenever the TOTAL
    // (short-answer + curveballs included) reached the target,
    // even with only 11-19 MCQs the test could actually use —
    // the page then refused the test and its "Try generating
    // more questions" button looked like a no-op.
    const autoGradeable = countAutoGradeableQuestions(
      guide as Parameters<typeof countAutoGradeableQuestions>[0]
    );
    if (autoGradeable >= wanted) {
      return NextResponse.json({
        guide,
        added: 0,
        total: countGuideQuestions(guide as Parameters<typeof countGuideQuestions>[0]).total,
        autoGradeable,
        target: wanted,
        reachedTarget: true,
      });
    }

    const tier = validTierId(ageTier) ?? "middle";
    const tierNote = tierGuidance(tier);

    // The StudySMART Brain routes a whole-guide top-up as Complex.
    const serviceTier = dispatch({
      serviceId: "personalized-practice",
      taskKind: "top-up",
      inputLength: JSON.stringify(body).length,
      needsMultiStep: true,
    }).tier;
    const models = serviceModels("personalized-practice", { tier: serviceTier });
    if (models.length === 0) {
      return NextResponse.json({ error: MISSING_KEY_MESSAGE }, { status: 500 });
    }
    slot = await acquireServiceSlot("personalized-practice", serviceTier);

    const candidates = selectTopUpModels(models, null);
    if (candidates.length === 0) {
      return NextResponse.json(
        { error: "No question-writing model is available right now — the guide stays as generated. Try again in a moment." },
        { status: 502 }
      );
    }
    // Wave 23 Job B batching (see /api/more-practice): batches of
    // at most 6 fit comfortably (~1,500 tokens); asking for all
    // missing questions in one call truncates and the schema
    // fails. A batch that places nothing stops the loop instead
    // of retrying identically, and partial progress is returned
    // honestly instead of a bare 502. The whole pass stays inside
    // a 40s deadline so an in-flight 15s attempt can never push
    // the route past its 60s maxDuration.
    const missing = wanted - autoGradeable;
    const topUpStartedAt = Date.now();
    const TOP_UP_DEADLINE_MS = 40000;
    let toppedGuide = guide;
    let addedTotal = 0;
    let lastErr: unknown = null;
    // Recheck the auto-gradeable pool after every batch and keep
    // going (bounded rounds) until it reaches the target — a
    // batch that places fewer than asked (duplicates dropped)
    // must not end the pass short of 20.
    const maxRounds = topUpBatchSizes(missing).length + 2;
    for (let round = 0; round < maxRounds; round++) {
      const stillMissing = missingAutoGradeableQuestions(
        toppedGuide as Parameters<typeof missingAutoGradeableQuestions>[0],
        wanted
      );
      if (stillMissing === 0) break;
      if (Date.now() - topUpStartedAt > TOP_UP_DEADLINE_MS) break;
      const needed = Math.min(6, stillMissing);
      let placedInBatch = 0;
      for (const model of candidates.slice(0, 2)) {
        try {
          const { system, user } = topUpPrompt(
            toppedGuide as Parameters<typeof topUpPrompt>[0],
            needed
          );
          // Wave 10: the top-up questions are generated after the
          // core guide, so they need the same tier wording —
          // otherwise a K–2 guide gains high-school-worded
          // questions at the end.
          const tieredSystem = `${system} ${tierNote}`;
          const { object } = await attemptWithService(
            "personalized-practice",
            serviceTier,
            model,
            () =>
              generateObjectSafe({
                model,
                zodSchema: TopUpQuestionsSchema,
                system: tieredSystem,
                messages: [{ role: "user", content: user }],
                maxTokens: 3072,
                maxRetries: 0,
                abortSignal: AbortSignal.timeout(15000),
              }),
            { isRetryable: isRetryableProviderError }
          );
          const placed = appendTopUpQuestions(toppedGuide, object.questions ?? [], {
            includeQuiz: true,
          });
          if (placed.added > 0) {
            toppedGuide = placed.guide;
            addedTotal += placed.added;
            placedInBatch = placed.added;
            break;
          }
          // The model answered but nothing was placeable (all
          // duplicates or tautological): try the next model once
          // for this batch, then stop — retrying the identical
          // batch is what stalled.
        } catch (err) {
          lastErr = err;
          if (isOverloadedError(err) || isRetryableProviderError(err)) continue;
          break;
        }
      }
      if (placedInBatch === 0) break;
    }
    const finalTotal = countGuideQuestions(
      toppedGuide as Parameters<typeof countGuideQuestions>[0]
    ).total;
    const finalAutoGradeable = countAutoGradeableQuestions(
      toppedGuide as Parameters<typeof countAutoGradeableQuestions>[0]
    );
    if (addedTotal === 0) {
      console.error("[/api/final-test-topup] all attempts failed:", lastErr);
      return NextResponse.json(
        { error: "Couldn't add more questions right now — the AI providers didn't answer. Your guide is unchanged; try again in a moment." },
        { status: 502 }
      );
    }
    return NextResponse.json({
      guide: toppedGuide,
      added: addedTotal,
      total: finalTotal,
      autoGradeable: finalAutoGradeable,
      target: wanted,
      reachedTarget: finalAutoGradeable >= wanted,
    });
  } catch (err) {
    const busy = serviceErrorResponse(err);
    if (busy) return busy;
    console.error("[/api/final-test-topup] error:", err);
    return NextResponse.json({ error: "Couldn't generate more test questions right now." }, { status: 500 });
  } finally {
    slot?.release();
  }
}
