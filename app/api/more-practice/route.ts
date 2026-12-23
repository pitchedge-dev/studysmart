import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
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
  missingQuestionCount,
  selectTopUpModels,
  topUpBatchSizes,
  topUpPrompt,
  TopUpQuestionsSchema,
} from "@/lib/questionTopUp";
import {
  countAutoGradeableQuestions,
  missingGuideQuestionsForTest,
} from "@/lib/finalTest";
import { validateSimilarProblem } from "@/lib/similarProblem";

export const maxDuration = 60;

/** A body value is a real tier only when it names one of the five
 *  ids in lib/ageTier.ts. ageTierById silently maps anything else to
 *  Middle, so this check is what stops an unknown value from
 *  counting as a tier. */
function validTierId(value: unknown): AgeTierId | null {
  if (typeof value !== "string") return null;
  const tier = ageTierById(value);
  return tier.id === value ? tier.id : null;
}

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
        explanation: z.string(),
      })
    )
    .min(1)
    .max(3),
});

export async function POST(req: NextRequest) {
  // Per-section AI service (Dec 5): Personalized Practice AI — its
  // own queue and 5-deep chain. No cache: every call must produce
  // FRESH questions (a cached top-up would return the same "new"
  // questions twice). Slot released in the finally below.
  let slot: Awaited<ReturnType<typeof acquireServiceSlot>> | null = null;
  try {
    const body = await req.json();
    const {
      concept,
      topic,
      question,
      existingQuestions,
      ageTier,
      originalAnswer,
      originalOptions,
      originalExplanation,
    } = body as {
      concept?: string;
      topic?: string;
      question?: string;
      existingQuestions?: string[];
      /** Wave 43 Job E — the seed problem's answer/options/working,
       *  so the variant can be validated for exact difficulty and
       *  symbol formatting (lib/similarProblem.ts). Optional for
       *  older callers: validation then covers what it can. */
      originalAnswer?: string;
      originalOptions?: string[];
      originalExplanation?: string;
      /** Age & grade tier (Wave 10) — the student's own profile tier,
       *  sent by the client when it has one. */
      ageTier?: string;
      /** Top-up mode (Dec 5 fix — the 20-question floor must hold on a
       *  fresh generation with no user click): the client sends the
       *  whole guide and this pass appends fresh questions until it
       *  reaches 20. Runs OUTSIDE the /api/generate wall clock — the
       *  in-route top-up is skipped whenever the core pass lands late
       *  (precisely when the guide is thin), so a client-side pass
       *  after generation is the enforcement that actually holds. */
      topUp?: boolean;
      guide?: unknown;
    };

    // Age & grade tier (Wave 10): a valid body tier wins, otherwise
    // Middle. There is NO profile fallback here — both callers
    // (TargetedPractice, questionTopUpClient) use plain fetch with no
    // auth token, so the server has no identity to read a profile
    // with. Until those callers send the tier (client follow-up, not
    // this job's files), the route honours whatever it is sent and
    // defaults to Middle. The full tier guidance (promptModifier +
    // tutor tone) carries the vocabulary instruction: very simple
    // words and short sentences for K–2 / 3–5, precise academic
    // language for 9–12 / 18+.
    const tier = validTierId(ageTier) ?? "middle";
    const tierNote = tierGuidance(tier);

    // The StudySMART Brain routes practice generation by input
    // length: a whole-guide top-up is Complex, a single similar
    // problem is Easy when it is short.
    const serviceTier = dispatch({
      serviceId: "personalized-practice",
      taskKind: body.topUp === true ? "top-up" : "similar-problem",
      inputLength: JSON.stringify(body).length,
      needsMultiStep: body.topUp === true,
    }).tier;
    const models = serviceModels("personalized-practice", { tier: serviceTier });
    if (models.length === 0) {
      return NextResponse.json({ error: MISSING_KEY_MESSAGE }, { status: 500 });
    }
    slot = await acquireServiceSlot("personalized-practice", serviceTier);

    // ---- Top-up mode: bring a whole guide up to the 20-question
    // floor. The client calls this after generation (and after the
    // /api/enrich finishing pass lands), looping until the count
    // reaches 20 or its attempts run out. One call asks for exactly
    // the missing number and appends them with the same placement
    // rules as the in-route pass (quiz first, then practice groups,
    // then a section checkpoint). Never a fake count: the response
    // carries the real total, and when the models do not answer the
    // call fails honestly (502) so the client keeps the thin guide
    // and its honest note instead of pretending it is complete.
    if (body.topUp === true) {
      const guide = body.guide as Parameters<typeof missingQuestionCount>[0];
      if (!guide || typeof guide !== "object" || !Array.isArray((guide as { modules?: unknown }).modules)) {
        return NextResponse.json({ error: "Provide the guide to top up." }, { status: 400 });
      }
      // Wave 35 Job A — top up until the guide holds 20 TOTAL
      // questions AND 20 auto-gradeable MCQs, so its final test
      // can actually reach 20 (the total alone let 11-MCQ guides
      // pass as "complete").
      const missing = missingGuideQuestionsForTest(
        guide as Parameters<typeof missingGuideQuestionsForTest>[0]
      );
      if (missing === 0) {
        return NextResponse.json({
          guide,
          added: 0,
          total: countGuideQuestions(guide).total,
          autoGradeable: countAutoGradeableQuestions(
            guide as Parameters<typeof countAutoGradeableQuestions>[0]
          ),
          reachedFloor: true,
        });
      }
      const candidates = selectTopUpModels(models, null);
      if (candidates.length === 0) {
        return NextResponse.json(
          { error: "No question-writing model is available right now — the guide stays as generated. Try again in a moment." },
          { status: 502 }
        );
      }
      // Wave 23 Job B — batched top-up. The old code asked for ALL
      // missing questions (up to 17) in ONE call with maxTokens
      // 3072: one MCQ with 4 options, an explanation and whyWrong
      // entries runs ~180-250 tokens, so 17 need ~3,500-4,000 and
      // the call truncates — the schema fails, the second model
      // fails the same way, and the client loop retries the
      // identical failing call twice more (~60s, 0 added — the Dec
      // 9 re-test stall). Batches of at most 6 fit comfortably, so
      // they land; a batch that places nothing stops the loop
      // instead of retrying identically, and partial progress is
      // returned honestly (the client loop, or another tap, fills
      // the rest) instead of a bare 502. The whole pass stays
      // inside a 40s deadline so an in-flight 15s attempt can never
      // push the route past its 60s maxDuration.
      const topUpStartedAt = Date.now();
      // Dec 20 fix (mirrors the Wave 37/38 final-test-topup pattern
      // that this route never got): the old loop tried only the
      // first TWO candidates per batch and stopped on the first
      // zero batch. The chain after selectTopUpModels is typically
      // [Gemini, GitHub, Groq] — when Gemini was quota/timeout-bound
      // and GitHub unusable, Groq (and every later backup) was never
      // tried, all 3 client attempts returned 502, and the guide
      // stalled below the floor (reproduced Dec 20: 14-question
      // water-cycle guide, 3/3 top-up calls 502). Now every
      // candidate is tried (rotating the start each round), any
      // model error falls through to the next, rejected stems are
      // named so a retry is never the identical call, batches
      // over-ask by 2 to absorb filter drops, and up to 2
      // consecutive zero batches are tolerated — all inside a 50s
      // deadline that bounds each attempt so partial progress is
      // always returned before the 60s maxDuration.
      const TOP_UP_DEADLINE_MS = 50000;
      let toppedGuide = guide;
      let addedTotal = 0;
      let lastErr: unknown = null;
      const rejectedStems: string[] = [];
      const maxRounds = topUpBatchSizes(missing).length + 10;
      let zeroBatchStreak = 0;
      for (let round = 0; round < maxRounds; round++) {
        const stillMissing = missingGuideQuestionsForTest(
          toppedGuide as Parameters<typeof missingGuideQuestionsForTest>[0]
        );
        if (stillMissing === 0) break;
        if (Date.now() - topUpStartedAt > TOP_UP_DEADLINE_MS - 4000) break;
        const needed = Math.min(6, stillMissing + 2);
        let placedInBatch = 0;
        const rotated =
          candidates.length > 1
            ? [
                ...candidates.slice(round % candidates.length),
                ...candidates.slice(0, round % candidates.length),
              ]
            : candidates;
        // Dec 23 speed-3: HEDGED pairs — two candidates run
        // concurrently per batch, first to place questions wins and
        // aborts the loser (loser abort never trips the breaker).
        // Sequential candidates meant one hanging provider burned
        // 20s before the backup started; that is how a 10-question
        // guide stayed thin through the old client attempts.
        for (let pair = 0; pair < rotated.length && placedInBatch === 0; pair += 2) {
          const remainingMs = TOP_UP_DEADLINE_MS - (Date.now() - topUpStartedAt);
          if (remainingMs < 4000) break;
          const pairModels = rotated.slice(pair, pair + 2);
          const controllers = pairModels.map(() => new AbortController());
          const tryModel = async (model: (typeof pairModels)[number], idx: number) => {
            const { system, user } = topUpPrompt(toppedGuide, needed, {
              avoidQuestions: rejectedStems,
            });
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
                  abortSignal: AbortSignal.any([
                    AbortSignal.timeout(Math.min(20000, remainingMs - 2000)),
                    controllers[idx].signal,
                  ]),
                }),
              {
                isRetryable: (err) =>
                  !controllers[idx].signal.aborted &&
                  isRetryableProviderError(err),
              }
            );
            return object.questions ?? [];
          };
          const pending = new Map(
            pairModels.map((m, i) => [
              i,
              tryModel(m, i).then(
                (questions) => ({ i, questions, err: null as unknown }),
                (err) => ({ i, questions: null, err })
              ),
            ])
          );
          while (pending.size > 0 && placedInBatch === 0) {
            const outcome = await Promise.race(pending.values());
            pending.delete(outcome.i);
            if (outcome.questions) {
              const placed = appendTopUpQuestions(toppedGuide, outcome.questions, {
                includeQuiz: true,
              });
              if (placed.added > 0) {
                toppedGuide = placed.guide;
                addedTotal += placed.added;
                placedInBatch = placed.added;
                for (const c of controllers) c.abort();
                break;
              }
              for (const q of outcome.questions) {
                if (q?.question) rejectedStems.push(q.question);
              }
            } else if (!controllers[outcome.i].signal.aborted) {
              lastErr = outcome.err;
            }
          }
          for (const c of controllers) c.abort();
        }
        if (placedInBatch === 0) {
          zeroBatchStreak += 1;
          if (zeroBatchStreak >= 2) break;
        } else {
          zeroBatchStreak = 0;
        }
      }
      const total = countGuideQuestions(toppedGuide).total;
      const autoGradeable = countAutoGradeableQuestions(
        toppedGuide as Parameters<typeof countAutoGradeableQuestions>[0]
      );
      if (addedTotal === 0) {
        console.error("[/api/more-practice top-up] all attempts failed:", lastErr);
        return NextResponse.json(
          { error: "Couldn't add more questions right now — the AI providers didn't answer. Your guide is unchanged; try again in a moment." },
          { status: 502 }
        );
      }
      return NextResponse.json({
        guide: toppedGuide,
        added: addedTotal,
        total,
        autoGradeable,
        reachedFloor:
          missingGuideQuestionsForTest(
            toppedGuide as Parameters<typeof missingGuideQuestionsForTest>[0]
          ) === 0,
      });
    }

    if (typeof question !== "string" || !question.trim()) {
      return NextResponse.json({ error: "Provide the question to make a similar problem for." }, { status: 400 });
    }
    const seen = (Array.isArray(existingQuestions) ? existingQuestions : [])
      .filter((q) => typeof q === "string" && q.trim())
      .slice(0, 20);
    const system =
      `You write one new practice problem that tests the SAME skill as the given question, with different numbers, names, or scenario — a student who can do the original should be able to do this one, and a student who only memorised the original's answer cannot. ${tierNote} ` +
      `Topic: ${typeof topic === "string" && topic.trim() ? topic : "the guide's topic"}. ` +
      `Concept: ${typeof concept === "string" && concept.trim() ? concept : "the concept this question belongs to"}. ` +
      `The original question: "${question}". ` +
      (seen.length > 0
        ? `Do NOT repeat or closely paraphrase any of these already-shown questions: ${seen.map((q) => `"${q}"`).join("; ")}. `
        : "") +
      `Keep the EXACT same difficulty and symbol formatting as the original: fractions stay fractions, exponents stay exponents, subscripts stay subscripts, and the answer keeps the same unit and significant figures. Change only the numbers and scenario. ` +
      (typeof originalAnswer === "string" && originalAnswer.trim()
        ? `The original answer is "${originalAnswer.trim()}" — your answer must be in the same format. `
        : "") +
      `Return exactly 1 open-ended multi-step scenario/data free-response problem: question, model correctAnswer, full step-by-step rubric explanation. No options, never True/False. Never invent facts beyond the topic.`;
    // Wave 43 Job E — validate every variant before it reaches the
    // student (exact difficulty/format, no repeats, no impossible
    // values, answer recomputed where feasible). A rejected variant
    // retries the next model with the reasons named; if every model
    // is rejected the failure is honest, never a broken problem.
    const original = {
      question,
      correctAnswer:
        typeof originalAnswer === "string" ? originalAnswer : undefined,
      options: Array.isArray(originalOptions)
        ? originalOptions.filter((o): o is string => typeof o === "string")
        : undefined,
      explanation:
        typeof originalExplanation === "string" ? originalExplanation : undefined,
    };
    let lastErr: unknown = null;
    let lastRejection: string[] = [];
    for (const model of models) {
      try {
        const retryNote =
          lastRejection.length > 0
            ? ` A previous attempt was rejected because: ${lastRejection.join("; ")}. Fix exactly that.`
            : "";
        const { object } = await attemptWithService(
          "personalized-practice",
          serviceTier,
          model,
          () =>
            generateObjectSafe({
              model,
              zodSchema: MorePracticeSchema,
              system: system + retryNote,
              messages: [{ role: "user", content: "Write the new similar problem." }],
              maxTokens: 1024,
              maxRetries: 0,
              abortSignal: AbortSignal.timeout(15000),
            }),
          { isRetryable: isRetryableProviderError }
        );
        const valid = (object.problems ?? []).filter(
          (problem) =>
            validateSimilarProblem(original, problem, seen).ok
        );
        if (valid.length > 0) {
          return NextResponse.json({ problems: valid.slice(0, 1) });
        }
        const first = (object.problems ?? [])[0];
        lastRejection = first
          ? validateSimilarProblem(original, first, seen).reasons
          : ["it returned no problem"];
        console.error(
          "[/api/more-practice] variant rejected:",
          lastRejection.join("; ")
        );
        // Try the next model in the chain with the reasons named.
        continue;
      } catch (err) {
        lastErr = err;
        if (isOverloadedError(err) || isRetryableProviderError(err)) continue;
        break;
      }
    }
    console.error("[/api/more-practice] all attempts failed:", lastErr);
    return NextResponse.json(
      {
        error:
          lastRejection.length > 0
            ? "Couldn't make a problem at exactly the same difficulty and format this time — try again in a moment."
            : "Couldn't generate a new problem right now — the AI providers didn't answer. Try again in a moment.",
      },
      { status: 502 }
    );
  } catch (err) {
    const busy = serviceErrorResponse(err);
    if (busy) return busy;
    console.error("[/api/more-practice] error:", err);
    return NextResponse.json({ error: "Couldn't generate a new problem right now." }, { status: 500 });
  } finally {
    slot?.release();
  }
}
