import { sanitizeGuide } from "@/lib/guideQuality";
import { NextRequest, NextResponse } from "next/server";
import { isRetryableProviderError, MISSING_KEY_MESSAGE } from "@/lib/gemini";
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
 * The Graded Final Test must actually be a test: a single
 * guide is a single topic with exactly 20 questions
 * (lib/finalTest.ts), and a cumulative test over several
 * guides is 10 * topics - 5 (2 -> 15, 7 -> 65, cap 95).
 * The test samples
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
    const { guide: rawGuide, target, ageTier, topic, avoidQuestions, blindSpots } = body as {
      guide?: unknown;
      /** Real topic for generation when the guide carries no
       *  source material of its own (a saved game guide). */
      topic?: unknown;
      /** Stems from other topics in a cumulative test — fresh
       *  questions must not duplicate these. */
      avoidQuestions?: unknown;
      /** Auto-gradeable questions this guide should hold after
       *  the top-up (defaults to the single-topic 20 when
       *  omitted). An explicit target is honoured as given,
       *  clamped to 1–95: a cumulative test's per-guide share
       *  can be below 20 (Wave 37 Job A — the old 20 floor here
       *  forced every merged guide to generate up to 20, and
       *  Mega-Merge skipped guides already at 20 entirely, so
       *  an overlapping 7-guide pool 9 short of 65 generated
       *  nothing). Single-guide callers pass 20. */
      target?: unknown;
      ageTier?: string;
      /** Wave 43 Job E — yellow Brain Dump blind spots; fresh
       *  questions aim their toughest at them. */
      blindSpots?: unknown;
    };
    if (!rawGuide || typeof rawGuide !== "object") {
      return NextResponse.json({ error: "Provide the guide to top up." }, { status: 400 });
    }
    // Wave 38 Job A — a saved GAME guide has no modules array
    // (guide = { guideTitle, gameTitle }; questions live in the
    // quiz/game columns, merged client-side). The old guard
    // rejected it with 400, so generation for that topic never
    // ran and cumulative merges refused at 0 / left the topic
    // unrepresented. Normalise instead: placement already
    // lands fresh questions in the standalone quiz when a
    // guide has no modules.
    const guideRecord = sanitizeGuide(rawGuide as never) as Record<string, unknown>; const guide = guideRecord;
    if (!Array.isArray(guideRecord.modules)) guideRecord.modules = [];
    if (!Array.isArray(guideRecord.quiz)) guideRecord.quiz = [];
    const topicText =
      typeof topic === "string" && topic.trim() ? topic.trim().slice(0, 200) : undefined;
    const blindSpotTexts: string[] = Array.isArray(blindSpots)
      ? blindSpots
          .filter((b): b is string => typeof b === "string" && b.trim().length > 0)
          .map((b) => b.trim().slice(0, 240))
          .slice(0, 12)
      : [];
    const avoidStems: string[] = Array.isArray(avoidQuestions)
      ? avoidQuestions
          .filter((q): q is string => typeof q === "string" && q.trim().length > 0)
          .slice(0, 90)
      : [];
    const wanted =
      typeof target === "number" && Number.isFinite(target)
        ? Math.min(MAX_FINAL_TEST_QUESTIONS, Math.max(1, Math.floor(target)))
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
    // Wave 38 Job A — the deadline now bounds each ATTEMPT, not
    // just rounds: a round could start at 39s and burn four
    // 15s attempts past the 60s maxDuration, so Vercel killed
    // the route and even questions already added were lost.
    // Attempts get only the time actually left (minus a return
    // margin), and partial progress is always returned.
    const TOP_UP_DEADLINE_MS = 50000;
    const rejectedStems: string[] = [];
    let toppedGuide = guide;
    let addedTotal = 0;
    let lastErr: unknown = null;
    // Recheck the auto-gradeable pool after every batch and keep
    // going (bounded rounds) until it reaches the target — a
    // batch that places fewer than asked (duplicates dropped)
    // must not end the pass short. Wave 37 Job A: a batch that
    // places NOTHING no longer ends the pass either — the old
    // loop tried at most 2 models and then broke, so one
    // duplicate-only or erroring batch refused a cumulative
    // test that a retry would have filled. Now up to 4 models
    // are tried per batch (rotating the start so a retry does
    // not lead with the model that just failed), any model's
    // error falls through to the next, and up to 2 consecutive
    // zero batches are tolerated before giving up honestly —
    // all still inside the deadline above.
    const maxRounds = topUpBatchSizes(missing).length + 10;
    let zeroBatchStreak = 0;
    for (let round = 0; round < maxRounds; round++) {
      const stillMissing = missingAutoGradeableQuestions(
        toppedGuide as Parameters<typeof missingAutoGradeableQuestions>[0],
        wanted
      );
      if (stillMissing === 0) break;
      if (Date.now() - topUpStartedAt > TOP_UP_DEADLINE_MS - 4000) break;
      // Over-ask by 2 (batch-capped): filtering drops
      // duplicates/unusable questions, so asking exactly the
      // shortfall lands short and burns another round. Pool
      // overshoot is harmless — tests pick their exact count.
      const needed = Math.min(6, stillMissing + 2);
      let placedInBatch = 0;
      const rotated =
        candidates.length > 1
          ? [
              ...candidates.slice(round % candidates.length),
              ...candidates.slice(0, round % candidates.length),
            ]
          : candidates;
      for (const model of rotated) {
        const remainingMs = TOP_UP_DEADLINE_MS - (Date.now() - topUpStartedAt);
        if (remainingMs < 4000) break;
        try {
          const { system, user } = topUpPrompt(
            toppedGuide as Parameters<typeof topUpPrompt>[0],
            needed,
            {
              topic: topicText,
              // Other topics' stems plus every stem an earlier
              // attempt in this pass produced that filtering
              // rejected — a retry is never the identical call.
              avoidQuestions: [...avoidStems, ...rejectedStems],
              blindSpots: blindSpotTexts,
            }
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
                abortSignal: AbortSignal.timeout(Math.min(12000, remainingMs - 2000)),
              }),
            { isRetryable: isRetryableProviderError }
          );
          const placed = appendTopUpQuestions(toppedGuide, object.questions ?? [], {
            includeQuiz: true,
            avoidTexts: avoidStems,
          });
          if (placed.added > 0) {
            toppedGuide = placed.guide;
            addedTotal += placed.added;
            placedInBatch = placed.added;
            break;
          }
          // The model answered but nothing was placeable (all
          // duplicates or tautological): remember its stems so
          // the next attempt is told not to repeat them, then
          // fall through to the next model for this batch.
          for (const q of object.questions ?? []) {
            if (q?.question) rejectedStems.push(q.question);
          }
        } catch (err) {
          lastErr = err;
          // Any model error falls through to the next candidate
          // (Wave 37 Job A) — overloaded/retryable or not, one
          // model's failure is not the whole chain's. The
          // deadline and round bound keep this finite.
          continue;
        }
      }
      if (placedInBatch === 0) {
        zeroBatchStreak += 1;
        if (zeroBatchStreak >= 6) break;
      } else {
        zeroBatchStreak = 0;
      }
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
        {
          error: "Couldn't add more questions right now — the AI providers didn't answer after the full retry chain. Showing every reusable guide question; honest shortfall remains if below target.",
          guide: toppedGuide,
          added: 0,
          autoGradeable: finalAutoGradeable,
          target: wanted,
          reachedTarget: false,
        },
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
