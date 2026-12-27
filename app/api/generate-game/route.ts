import { NextRequest, NextResponse } from "next/server";
import type { CoreMessage, LanguageModel } from "ai";
import { z } from "zod";
import {
  isOverloadedError,
  isRetryableProviderError,
  MISSING_KEY_MESSAGE,
  OVERLOADED_MESSAGE,
} from "@/lib/gemini";
import { getCached, setCached } from "@/lib/ai/cache";
import { arenaGameType, isArenaGameTypeId } from "@/lib/arenaGameTypes";
import {
  arenaTypeOptionsInstruction,
  arenaTypePipeline,
} from "@/lib/arenaTypePipelines";
import { dispatch } from "@/lib/ai/dispatcher";
import {
  acquireServiceSlot,
  attemptWithService,
  serviceErrorResponse,
  serviceModels,
  serviceVisionModels,
} from "@/lib/ai/run";
import { cleanQuestions, repairQuestion, scrubGameQuestions } from "@/lib/arenaQuestions";
import {
  ageTierForEducationLevel,
  ARENA_FACT_SELF_CHECK,
  buildImageMessage,
  clampArenaSeconds,
  classifyGameError,
  dedupeArenaCards,
  deriveCardsFromQuestions,
  fillWorkerCounts,
  fixGameDescription,
  formatImageNotes,
  ImageNotesSchema,
  imagesForVisionModel,
  MAX_VISION_ATTEMPTS,
  parseGameImages,
  parseImageNotesText,
  planGameBatches,
  rotateChain,
  shortfallFor,
  shouldCacheArenaGame,
  validateArenaQuestionCount,
} from "@/lib/arenaGenerate";
import { modelLabel } from "@/lib/providers";
import { ageTierById, tierGuidance, type AgeTierId } from "@/lib/ageTier";
import { generateObjectSafe } from "@/lib/safeGenerate";
// Game CONCEPTS (Wave 9, item 4): the concept schema + validation live
// in lib/arenaConcepts.ts (pure, testable) — the route only calls them
// through the same arena-generation service as the other steps.
import {
  ArenaConceptSchema,
  ArenaConceptsSchema,
  cachedConceptNames,
  conceptGameInstruction,
  conceptSetRepeatsRejected,
  mergeAvoidConceptNames,
  validateConcepts,
} from "@/lib/arenaConcepts";
import { buildSpecFromBlueprint } from "@/lib/arenaGameSpec";
// Free-plan enforcement (Dec 5, plans job): server-side usage check
// before serving, usage recorded only after a game is served.
import { enforcePlanLimit, recordUsageEvent, type PlanContext } from "@/lib/planServer";
// Game/template shapes live in lib/routeSchemas.ts (moved there so the
// strict-schema logic test can import the real definitions — Next.js
// route files may not export anything but route fields).
import {
  GameQuestionSchema,
  GameSchema,
  TemplatesSchema,
} from "@/lib/routeSchemas";

export const maxDuration = 60;

/**
 * What the student sees when the providers were too slow to finish
 * the game inside the function's time budget — specific (a timeout,
 * not a generic failure) and actionable: a shorter game builds
 * fastest, and a retry often lands.
 */
const GAME_TIMEOUT_MESSAGE =
  "The game took too long to build — the AI was slow to respond. Try a shorter game (Quick 10) or try again in a moment.";

// Image helpers (validation, vision schema, lenient parse, message
// builder) live in lib/arenaGenerate.ts so the plain-node tests can
// exercise the real path — see the P1 vision fix there.

const ChosenTemplateSchema = z.object({
  title: z.string(),
  gameType: z.string(),
  description: z.string(),
  sampleQuestions: z
    .array(
      z.object({
        question: z.string(),
        options: z.array(z.string()),
        correctAnswer: z.string(),
      })
    )
    .optional(),
});

/** Education level → difficulty and vocabulary of the game. Empty when
 *  the player did not pick a level (the game is then written for a
 *  general student). */
function educationGuidance(level?: string): string {
  switch (level) {
    case "Elementary School":
      return "The player is in Elementary School: use simple words, short questions, and basic facts only — nothing that needs high-school knowledge.";
    case "Middle School":
      return "The player is in Middle School: keep the language clear and direct, and test the core ideas of the topic, not obscure details.";
    case "High School":
      return "The player is in High School: make the game challenging and curriculum-level, with questions that test real understanding, not just recall.";
    case "College / University":
      return "The player is in College / University: make the game advanced — application and analysis questions, precise terminology, and distractors that catch shallow understanding.";
    case "Adult learning":
      return "The player is an adult learner: use plain language and practical, real-world framing — test what is useful, not what is academic.";
    default:
      return "";
  }
}

/** Test timing → how the game focuses. Empty when not picked. */
function testTimingGuidance(timing?: string): string {
  switch (timing) {
    case "Today":
    case "Tomorrow":
      return "The player's test is very soon: focus on the highest-yield facts and quick recall — rapid-fire, no side topics.";
    case "In 2–3 days":
    case "In a week":
      return "The player's test is coming up: cover the core material thoroughly, in the order it will be tested.";
    case "In 2+ weeks":
      return "The player's test is a while away: go broader than the bare essentials and include interesting angles that build real understanding.";
    case "No test — just learning":
      return "There is no test — the player is just learning: make the game fun and broad, with surprising facts alongside the essentials.";
    default:
      return "";
  }
}

/** Study time → pace and depth of the game. A 30-minute session gets a
 *  fast, punchy game; a 4+ hour session gets the deepest, hardest one.
 *  Empty when not picked. */
function studyHoursGameGuidance(hours?: string): string {
  switch (hours) {
    case "30 minutes":
      return "The player has 30 minutes: keep the game fast and punchy — short questions, quick rounds, the most important points only.";
    case "1 hour":
      return "The player has 1 hour: keep the game focused — the core material, no filler, questions that move quickly.";
    case "2 hours":
      return "The player has 2 hours: a standard-depth game — full coverage of the material at a steady pace.";
    case "3 hours":
      return "The player has 3 hours: go deep — harder, more detailed questions that test the tricky parts of the material.";
    case "4+ hours":
      return "The player has 4 or more hours: the fullest, hardest game the material supports — deep questions, subtle distractors, full coverage.";
    default:
      return "";
  }
}

/** A body/profile value is a real tier only when it names one of the
 *  five ids in lib/ageTier.ts. ageTierById silently maps anything
 *  else to Middle, so this check is what stops an unknown value
 *  from winning over the profile tier below — and what stops a
 *  stored null from counting as a tier. */
function validTierId(value: unknown): AgeTierId | null {
  if (typeof value !== "string") return null;
  const tier = ageTierById(value);
  return tier.id === value ? tier.id : null;
}

/**
 * Wave 10 — read the signed-in user's age tier from their profile
 * row (profiles.age_tier, migration 0020). Uses the plan gate's
 * already-resolved user + token-scoped client, so no second auth
 * lookup. Null when there is no signed-in user, no tier stored, or
 * the read fails: the caller then falls back to Middle, exactly as
 * before. A failed profile read must never fail a game build.
 */
async function profileAgeTier(ctx: PlanContext): Promise<AgeTierId | null> {
  if (!ctx.user || !ctx.sb) return null;
  try {
    const { data } = await ctx.sb
      .from("profiles")
      .select("age_tier")
      .eq("user_id", ctx.user.id)
      .maybeSingle();
    return validTierId((data as { age_tier?: unknown } | null)?.age_tier);
  } catch {
    return null;
  }
}

/**
 * Wave 10 — the tier for this game. Precedence: an explicitly picked
 * education level wins — it is the game's declared audience, and
 * what the Arena UI shows as "Built for". Only a level the form
 * actually offers counts: an empty pick ("", the form default) must
 * NOT win, or it would mask the profile tier with
 * ageTierForEducationLevel("")'s "middle". Then a valid tier in the
 * body; then the signed-in user's profile tier; otherwise Middle.
 */
async function resolveGameAgeTier(args: {
  bodyTier: unknown;
  educationLevel?: string;
  planCtx: PlanContext;
}): Promise<AgeTierId> {
  if (
    typeof args.educationLevel === "string" &&
    educationGuidance(args.educationLevel) !== ""
  ) {
    return ageTierById(ageTierForEducationLevel(args.educationLevel)).id;
  }
  return (
    validTierId(args.bodyTier) ?? (await profileAgeTier(args.planCtx)) ?? "middle"
  );
}

export async function POST(req: NextRequest) {
  // Wall-clock deadline for the WHOLE request (Dec 5 fix): Vercel
  // kills this function at 60s, and the old code could burn far
  // longer than that — 3 sequential batches x up to 5 models x 15s
  // each — so the platform killed it mid-build and the student got
  // a generic error and no game at all. Every provider attempt
  // below is capped against this deadline, and a partial game is
  // always returned instead of letting the function die.
  const handlerStartedAt = Date.now();
  const GAME_DEADLINE_MS = 50_000;
  const deadlineLeft = () =>
    GAME_DEADLINE_MS - (Date.now() - handlerStartedAt);

  // Per-section AI service (Dec 5): the Arena AI runs on its own
  // service tier with its own cache, queue and 5-deep fallback
  // chain — a quota failure here never touches another section's
  // budget. The slot is released in the finally below.
  let slot: Awaited<ReturnType<typeof acquireServiceSlot>> | null = null;
  try {
    const body = await req.json();
    const {
      topicOrNotes,
      playerCount,
      questionCount,
      topicType,
      step,
      chosenTemplate,
      chosenConcept,
      selectedIdeaId,
      educationLevel,
      testTiming,
      studyHours,
      includeQuiz,
      includeConcepts,
      ageTier,
      regenerate,
      avoidConcepts,
      gameType,
      gameTypeOptions,
    } = body as {
      topicOrNotes?: string;
      playerCount?: number;
      questionCount?: number;
      topicType?: string;
      step?: string;
      chosenTemplate?: unknown;
      chosenConcept?: unknown;
      selectedIdeaId?: unknown;
      educationLevel?: string;
      testTiming?: string;
      studyHours?: string;
      includeQuiz?: boolean;
      includeConcepts?: boolean;
      /** Age & grade tier (Wave 10) — the player's own profile tier,
       *  sent by the client when it has one. */
      ageTier?: string;
      /**
       * Wave 27 Job D — "New ideas": `regenerate` asks for a fresh
       * set of concepts (skip the cache read), and `avoidConcepts`
       * is the current set's names, which the fresh set must not
       * repeat.
       */
      regenerate?: boolean;
      avoidConcepts?: unknown;
      /** Wave 86: dropdown game type — ideas must be of this type. */
      gameType?: unknown;
      /** Wave 97: type-specific options from the options screen. */
      gameTypeOptions?: Record<string, string>;
    };

    // Wave 27 Job D — the avoid list is client-supplied display
    // names, so normalise it defensively: strings only, trimmed,
    // capped (a junk list must not reach the prompt). Wave 29 Job
    // D — this is the CLIENT's list only; the effective list the
    // prompt and the refusal use is merged with the cached set's
    // names below (after the cache block), so a stale client list
    // can never let the just-shown set through again.
    const clientAvoidConceptNames = Array.isArray(avoidConcepts)
      ? avoidConcepts
          .filter((n): n is string => typeof n === "string")
          .map((n) => n.trim())
          .filter(Boolean)
          .slice(0, 8)
      : [];
    // A regenerate is a fresh generation, not a re-read of the
    // cached set (see the cache block below).
    const isConceptsRegenerate = step === "concepts" && regenerate === true;
    const chosenGameType = isArenaGameTypeId(gameType) ? arenaGameType(gameType) : null;

    // ---- Arena image upload (Batch 4, A1): up to 3 photos /
    // screenshots the student attached. Vision-capable models read
    // them as part of the supplied material; when none is available
    // the request fails honestly instead of silently ignoring them.
    const { images, error: imagesError } = parseGameImages(body);
    if (imagesError) {
      return NextResponse.json({ error: imagesError }, { status: 400 });
    }
    // Small thumbnails of the same photos (optional, browser-sent):
    // ONLY Pollinations ever sees them — its free tier caps the whole
    // prompt at 16,000 chars and 413s on a full-size photo. A missing
    // or invalid thumbs field is not an error: the vision read just
    // skips Pollinations and tries the other models on the full images.
    const { images: imageThumbs } = parseGameImages({
      images: body.imageThumbs,
    });
    const hasImages = images.length > 0;
    // Whether the game/template calls still carry the images (Dec 5
    // fix): after the vision read below extracts the photos' text,
    // the heavy generation calls run on TEXT ONLY — the proven path
    // — so this flips to false and the prompt note is dropped with
    // it. The images are read exactly once, by the small vision
    // call, never once per batch.
    let attachImages = hasImages;
    let imageNote = hasImages
      ? ` Also use the ${images.length} attached image${images.length === 1 ? "" : "s"}: read the text, diagrams, and labels in them as part of the supplied material — questions may come from what the images show, but never from anything outside them.`
      : "";
    // Shown when the photos could not be read but the game was still
    // built from the typed topic — honest, not a silent drop.
    let imageWarning: string | null = null;

    // Images alone are enough material — the topic is optional then
    // (the game is built from what the images show).
    if ((typeof topicOrNotes !== "string" || topicOrNotes.trim().length === 0) && !hasImages) {
      return NextResponse.json(
        { error: "Provide a topic or notes to generate a game from." },
        { status: 400 }
      );
    }
    let topicText =
      typeof topicOrNotes === "string" && topicOrNotes.trim().length > 0
        ? topicOrNotes
        : "(the attached images — no written notes)";

    const topicHint =
      typeof topicType === "string" && topicType.trim()
        ? `The supplied material was classified as: ${topicType.trim()}. `
        : "";

    // Free-plan enforcement (Dec 5, plans job): a signed-in Free user
    // who already played 10 arena games this week gets a 429 + an
    // honest limit message and NO generation runs. Signed-out users
    // serve as before (client localStorage limits apply); Scholar /
    // school users are unlimited; when the usage table is not applied
    // live yet the route serves and does not pretend it counted.
    // Only a FULL game counts against the limit — the template-preview
    // step is ideas, not a game played.
    const planGate = await enforcePlanLimit(req.headers, "arena");
    if (!planGate.allowed) return planGate.response;
    const recordArenaUse = async (): Promise<void> => {
      const ctx = planGate.ctx;
      if (step !== "templates" && step !== "concepts" && ctx.serverEnforced && ctx.user && ctx.sb) {
        await recordUsageEvent(ctx.sb, ctx.user.id, "arena");
      }
    };

    // Age & grade tier (Wave 10): the game never had one — vocabulary
    // followed only the per-game education-level pick, and that pick
    // defaults to empty, so most games were written with no tier
    // control at all. The full tier guidance (promptModifier + tutor
    // tone) rides in optionGuidance below, so it reaches all three
    // prompt sites — templates, concepts, and the full game.
    const tier = await resolveGameAgeTier({
      bodyTier: ageTier,
      educationLevel,
      planCtx: planGate.ctx,
    });
    const tierNote = tierGuidance(tier);

    // ---- Arena generation options — the SAME options as the study-guide
    // form (education level, test timing, study time, and the two
    // toggles), passed through by BattleArena. Each one genuinely
    // changes the game; an option the user did not pick adds nothing.
    // The two toggles are the guide form's toggles translated to the
    // Arena: "Include Practice Quiz" = trivia questions on/off,
    // "Extract Key Concepts" = flashcard/matching cards on/off. At
    // least one stays on — a game with neither questions nor cards is
    // not a game.
    const useQuiz = includeQuiz !== false || includeConcepts === false;
    const useConcepts = includeConcepts !== false || includeQuiz === false;
    const optionGuidance = [
      tierNote,
      educationGuidance(educationLevel),
      testTimingGuidance(testTiming),
      studyHoursGameGuidance(studyHours),
      useQuiz
        ? ""
        : "Do NOT include trivia-style questions — build the game from flashcards and matching cards only.",
      useConcepts
        ? ""
        : "Do NOT include front/back cards — build a trivia-only game with questions only.",
    ]
      .filter(Boolean)
      .join(" ");

    // The StudySMART Brain routes arena generation to the Complex
    // tier (arena-generation is an always-complex service: long,
    // multi-batch generation, sometimes with images).
    const serviceTier = dispatch({
      serviceId: "arena-generation",
      taskKind: "arena-game-generation",
      inputLength: topicText.length,
      hasImage: hasImages,
      needsMultiStep: true,
    }).tier;
    const models = serviceModels("arena-generation", { tier: serviceTier, needsVision: hasImages });
    if (models.length === 0) {
      return NextResponse.json(
        { error: hasImages ? "No vision-capable model is available right now, so the attached images can't be read. Try again later, or generate from text instead." : MISSING_KEY_MESSAGE },
        { status: 500 }
      );
    }
    // Identical game requests (same topic, template and options) are
    // served from the Arena AI's cache — no provider call. The key
    // includes the image data, so two different photos never share
    // a game. EXCEPT a concepts regenerate (Wave 27 Job D): "New
    // ideas" asks for a FRESH set, and the identical request would
    // otherwise hit this cache and return the same four concepts —
    // the Dec 9 re-test's "New ideas did not visibly refresh".
    // A regenerate skips the read below; the fresh set is still
    // written to this key, so a later plain load serves the newest
    // ideas.
    const cacheKeyInput = JSON.stringify({
      step: step ?? "full",
      topicText,
      chosenTemplate,
      chosenConcept,
      selectedIdeaId,
      educationLevel,
      testTiming,
      studyHours,
      ageTier: tier,
      includeQuiz,
      includeConcepts,
      playerCount,
      questionCount,
      gameType: chosenGameType?.id,
      gameTypeOptions,
      images,
    });
    const cachedGame = isConceptsRegenerate
      ? null
      : await getCached("arena-generation", serviceTier, cacheKeyInput);
    if (cachedGame) {
      // Wave 19 Job D — a SHORT game cached before the no-cache-
      // short rule below must not be re-served either: a cached
      // full game whose questions fall short of the count asked
      // for is ignored and rebuilt below, so the fill gets its
      // chance. (Cached games written after this fix are always
      // full, so this only ever bites a stale entry inside its
      // 1-hour TTL.)
      const cachedRecord = cachedGame as Record<string, unknown>;
      const cachedQuestions = Array.isArray(cachedRecord.questions)
        ? cachedRecord.questions
        : null;
      const cachedShort =
        cachedQuestions !== null &&
        (step === undefined || step === "full") &&
        typeof questionCount === "number" &&
        cachedQuestions.length < questionCount;
      // Wave 43 Job S: a cached concept game with no locked spec
      // (pre-Wave-43 record) or a spec for a different idea is
      // stale — rebuild instead of serving a generic game under
      // the picked idea's name.
      const cachedSpec = cachedRecord.gameSpec as { ideaId?: unknown } | undefined;
      const cachedSpecStale =
        chosenConcept !== undefined &&
        (step === undefined || step === "full") &&
        (!cachedSpec ||
          (typeof selectedIdeaId === "string" &&
            cachedSpec.ideaId !== selectedIdeaId));
      const cachedConcepts = cachedRecord.concepts as
        | Array<{ blueprint?: unknown }>
        | undefined;
      const cachedConceptsStale =
        step === "concepts" &&
        Array.isArray(cachedConcepts) &&
        cachedConcepts.some((c) => !c?.blueprint);
      if (!cachedShort && !cachedSpecStale && !cachedConceptsStale) {
        // A cached game still serves a game — count it (full step only).
        await recordArenaUse();
        // Wave 25 Job B — a cached game is served as stored, so a
        // record written before the Wave 23 timer clamp (or by any
        // path that skipped it) can carry a 5–10s
        // timedSecondsPerQuestion — the Dec 9 re-test's Q1 timeout
        // on launch. Re-clamp on serve: the floor is enforced for
        // every game that reaches a player, not just fresh builds.
        // (cleanGame clamps again on the client, for saved/browsed
        // games that never pass through this route.)
        const servedRecord = {
          ...cachedRecord,
          timedSecondsPerQuestion: clampArenaSeconds(
            typeof cachedRecord.timedSecondsPerQuestion === "number"
              ? cachedRecord.timedSecondsPerQuestion
              : undefined
          ),
        };
        return NextResponse.json({ ...servedRecord, cached: true });
      }
    }
    // Wave 29 Job D — the regenerate's effective avoid list is the
    // union of the client's list and the names of the set the
    // server last wrote under this request's cache key. The cached
    // set IS the set on the student's screen for this
    // topic/options (the last load or regenerate wrote it here),
    // so its names are the authoritative "do not repeat" list: a
    // second "New ideas" click refreshes even if the client's list
    // still names the ORIGINAL set — the Dec 9 re-test's second
    // click returned the same four names again, because the route
    // trusted the client's list alone and the refusal could only
    // reject names it was told about. The cached set is never
    // SERVED on a regenerate (cachedGame above stays null); its
    // names only join the avoid list and the prompt note below. A
    // cache miss contributes nothing, and a plain (non-regenerate)
    // load keeps exactly the client's list, as before.
    const avoidConceptNames = isConceptsRegenerate
      ? mergeAvoidConceptNames(
          clientAvoidConceptNames,
          cachedConceptNames(
            await getCached("arena-generation", serviceTier, cacheKeyInput)
          )
        )
      : clientAvoidConceptNames;
    slot = await acquireServiceSlot("arena-generation", serviceTier);

    // ---- Vision read (Dec 5 fix, hardened in the P1 re-test fix):
    // attached photos are read ONCE, up front, by a small vision
    // call — then the heavy game build runs on the extracted TEXT
    // through the proven text-only path. Three hardening changes
    // from the re-test (image-only failed twice, image+topic fell
    // back 3/3 times):
    //   1. maxTokens 512 → 1024: topic + 12 facts does not fit in
    //      512 tokens, so replies truncated and failed validation.
    //   2. No more `break` on a non-retryable error: a 12s timeout
    //      is NOT in isRetryableProviderError's list, so one slow
    //      first model used to skip the second model entirely. Every
    //      vision model now gets its try; the deadline guard still
    //      protects the game build.
    //   3. Lenient fallback: when the strict generateObject call
    //      fails on a reply that DID come back (too many facts,
    //      truncated JSON), parseImageNotesText keeps the topic +
    //      the facts that parsed instead of throwing the read away.
    //   4. NEW PROVIDERS + MORE ATTEMPTS (Dec 5, photo-path
    //      expansion): the read used to try only the FIRST TWO vision
    //      models — Gemini 3.8 + 3.6 — so one bad day for Gemini meant
    //      the photo was unreadable, full stop. It now tries up to
    //      MAX_VISION_ATTEMPTS (5) models in chain order, first
    //      success wins, and Pollinations ("openai", keyless) is in
    //      the reasoning chain as the safety net — proven live Dec 5
    //      to accept image_url parts. Pollinations' free tier caps
    //      the whole prompt at 16,000 chars, so it gets the small
    //      thumbnail only (imagesForVisionModel); a full-size photo
    //      would 413. Every attempt is logged with its model label —
    //      without it, a failure has to be matched by call order.
    async function extractImageText(
      imgs: string[],
      thumbs: string[]
    ): Promise<{ text: string | null }> {
      // The real vision models (reasoning category), not the Arena's
      // text chain: breaker-filtered, first success wins.
      const visionModels = serviceVisionModels(
        "arena-generation",
        serviceTier
      ).slice(0, MAX_VISION_ATTEMPTS);
      const prompt =
        "Read the attached photos of study notes. Transcribe the topic and the key facts, formulas, terms and labels visible in them — including anything written in diagrams. Return only what is actually visible; never invent facts, and never add topics of your own. Keep it to at most 12 short facts.";
      for (const model of visionModels) {
        if (deadlineLeft() <= 8000) break;
        const label = modelLabel(model);
        const imgsForModel = imagesForVisionModel(label, imgs, thumbs);
        if (imgsForModel.length === 0) {
          // Pollinations with no usable thumbnail: sending the full
          // photo would 413 on its free-tier cap, so skip it.
          console.error(
            `[/api/generate-game image-read] skipping ${label}: no thumbnail fits its free-tier payload cap`
          );
          continue;
        }
        console.error(
          `[/api/generate-game image-read] trying ${label} (${imgsForModel.length} image${imgsForModel.length === 1 ? "" : "s"})`
        );
        try {
          const { object } = await attemptWithService(
            "arena-generation",
            serviceTier,
            model,
            () =>
              generateObjectSafe({
                model,
                zodSchema: ImageNotesSchema,
                system:
                  "You read photos of a student's study notes and report exactly what they show.",
                messages: buildImageMessage(prompt, imgsForModel),
                maxTokens: 1024,
                maxRetries: 0,
                abortSignal: AbortSignal.timeout(
                  Math.min(12000, Math.max(1000, deadlineLeft()))
                ),
              }),
            { isRetryable: isRetryableProviderError }
          );
          console.error(
            `[/api/generate-game image-read] ${label} read the photo: topic "${object.topic}"`
          );
          return { text: formatImageNotes(object) };
        } catch (err) {
          console.error(`[/api/generate-game image-read] ${label} attempt failed:`, err);
          // The model answered but the strict schema rejected it
          // (too many facts, truncated tail): keep what parsed.
          const rawText =
            err instanceof Error
              ? (err as { text?: unknown }).text
              : undefined;
          const lenient =
            typeof rawText === "string" ? parseImageNotesText(rawText) : null;
          if (lenient) {
            console.error(
              `[/api/generate-game image-read] ${label}: kept a lenient parse after a strict-schema rejection`
            );
            return { text: formatImageNotes(lenient) };
          }
          // Try the next vision model whatever this failure was —
          // the deadline guard above is the only stop.
        }
      }
      return { text: null };
    }

    if (hasImages) {
      const extracted = await extractImageText(images, imageThumbs);
      if (extracted.text !== null) {
        topicText =
          topicText === "(the attached images — no written notes)"
            ? `From the attached photos of study notes:\n${extracted.text}`
            : `${topicText}\n\nFrom the attached photos of study notes:\n${extracted.text}`;
        attachImages = false;
        imageNote = "";
      } else if (
        typeof topicOrNotes === "string" &&
        topicOrNotes.trim().length > 0
      ) {
        // The photo could not be read, but the student typed a
        // topic: build from the topic and say so plainly.
        attachImages = false;
        imageNote = "";
        imageWarning =
          "I couldn't read the attached photo, so this game is built from your topic only — try a clearer photo next time.";
      } else {
        return NextResponse.json(
          {
            error:
              "I couldn't read the photo — try a clearer photo, or type the topic or notes instead.",
          },
          { status: 400 }
        );
      }
    }

    // ---- Step 1: fast template previews (games category: Groq first,
    // fastest; vision models when images are attached) ----
    if (step === "templates") {
      let lastErr: unknown = null;
      for (const model of models) {
        try {
          const templatePrompt = `Topic / notes to dream up game ideas from:\n\n${topicText}`;
          const { object } = await attemptWithService(
            "arena-generation",
            serviceTier,
            model,
            () =>
              generateObjectSafe({
                model,
// The wrapper applies schemaForModel internally (see
            // lib/strictSchema.ts) and salvages a truncated response
            // instead of failing the attempt (lib/safeGenerate.ts).
                zodSchema: TemplatesSchema,
                system: `You are StudySMART's Battle Arena game designer. ${topicHint}${optionGuidance ? `${optionGuidance} ` : ""}${imageNote}Dream up exactly 3 DIFFERENT game ideas for the supplied topic or notes — make the game types different from each other where the topic allows (for example trivia race, flashcards, matching, quiz showdown, timed speed drill). These are INCOMPLETE previews, not full games: for each idea give only a short title, the game type, one line describing how it plays, and 1–2 sample questions with four options and the correct answer, all taken strictly from the supplied material. Do not invent facts beyond what the supplied material supports, and do not add topics of your own. Keep every description to one short line.`,
                ...(attachImages
                  ? { messages: buildImageMessage(templatePrompt, images) }
                  : { prompt: templatePrompt }),
                maxTokens: 1024,
                maxRetries: 0,
                abortSignal: AbortSignal.timeout(
                  Math.min(10000, Math.max(1000, deadlineLeft()))
                ),
              }),
            { isRetryable: isRetryableProviderError }
          );

          // Template previews are only a taste, but their highlighted
          // correct answer still has to be one of the options — repair
          // any sample whose stored answer is a paraphrase (local text
          // check, no extra AI call); drop one that cannot be trusted.
          const templates = object.templates.map((t) => ({
            ...t,
            sampleQuestions: (t.sampleQuestions ?? [])
              .map((q) => repairQuestion(q))
              .filter((q): q is NonNullable<typeof q> => q !== null),
          }));
          await setCached("arena-generation", serviceTier, cacheKeyInput, { templates });
          return NextResponse.json({ templates });
        } catch (err) {
          lastErr = err;
          console.error("[/api/generate-game templates] attempt failed:", err);
          if (!isRetryableProviderError(err)) break;
        }
      }

      if (isOverloadedError(lastErr)) {
        return NextResponse.json(
          { error: OVERLOADED_MESSAGE },
          { status: 503 }
        );
      }
      if (classifyGameError(lastErr) === "timeout") {
        return NextResponse.json(
          { error: GAME_TIMEOUT_MESSAGE, retryable: true },
          { status: 503 }
        );
      }
      return NextResponse.json(
        {
          error:
            "The AI couldn't dream up game ideas from this material right now — please try again.",
          retryable: true,
        },
        { status: 500 }
      );
    }

    // ---- Step 1b: game CONCEPTS (Wave 9, item 4) — the new front
    // door. Four DIFFERENT interactive game concepts in the spirit of
    // Kahoot / Blooket, generated from the supplied material for the
    // user to pick from. Concepts are ideas, not a game: no question
    // count, no sample questions — the full game is built only after
    // the pick (step=full with chosenConcept). Same service, same
    // model chain, same cache as the template step; the concepts step
    // never counts against the arena usage limit.
    if (step === "concepts") {
      let lastErr: unknown = null;
      for (const model of models) {
        let object: z.infer<typeof ArenaConceptsSchema> | null = null;
        try {
          const conceptPrompt = `Topic / notes to dream up game concepts from:\n\n${topicText}`;
          // Wave 27 Job D — a regenerate names the set being
          // replaced, so the model dreams up four FRESH ones
          // instead of the same four under new wording.
          const avoidNote =
            isConceptsRegenerate && avoidConceptNames.length > 0
              ? `Do NOT repeat any of these game concepts — not their names and not their mechanics: ${avoidConceptNames.map((n) => `"${n}"`).join(", ")}. Dream up four fresh ones with different names and different mechanics. `
              : "";
          const result = await attemptWithService(
            "arena-generation",
            serviceTier,
            model,
            () =>
              generateObjectSafe({
                model,
                zodSchema: ArenaConceptsSchema,
                system: `You are StudySMART's Battle Arena game designer. ${topicHint}${optionGuidance ? `${optionGuidance} ` : ""}${imageNote}${avoidNote}${chosenGameType?.ideaInstruction ? `GAME TYPE (chosen by the student in the dropdown): ${chosenGameType.name}. ${chosenGameType.ideaInstruction} The three ideas are three different takes on THIS type — different names, themes and twists, all clearly ${chosenGameType.name} games. ${arenaTypeOptionsInstruction(chosenGameType.id, gameTypeOptions)}` : ""}Dream up exactly ${chosenGameType ? 3 : 4} DIFFERENT interactive game concepts for the supplied topic or notes — in the spirit of Kahoot and Blooket: competitive, visual, fast, genuinely fun to play with friends, not just a quiz with a new name. Each concept must have a DIFFERENT core mechanic from the others (for example race, capture, tower defence, duel, collection, building) — four concepts that are all "answer questions to move" are not four concepts. For each concept give a short name, one line saying why it is fun, its mechanic in a few words, two or three sentences on how a round plays (what the players do, how answering questions moves them, how someone wins), one or two sentences on how POINTS, POWER-UPS/upgrades, and STRATEGY work (how points are earned, what power-ups do, what smart play looks like), and one line on what the game world looks like. EACH concept must also carry a full blueprint: ideaId (unique lowercase slug), title exactly equal to its name, theme and environmentPreset3d (the same value, one of cyber_vault, fantasy_castle, space_station, volcano_island, underwater_lab, neon_city), coreMechanic (one of mystery_chest_heist, tower_defense_waves, factory_tycoon_upgrades, vertical_race_climb, boss_hp_raid — a DIFFERENT coreMechanic per concept), a topic-tailored currencyName, exactly 4 upgradeShopItems (themed name, description, cost, effect kind, magnitude), exactly 3 sabotageActions (themed name, description, kind), 3-8 topic-tailored announcerCallouts, and a winCondition. The blueprint IS the game that will be built if picked — no generic points/coins/Freeze labels unless themed to this topic. Everything must come strictly from the supplied material — do not invent facts beyond what it supports, and do not add topics of your own.`,
                ...(attachImages
                  ? { messages: buildImageMessage(conceptPrompt, images) }
                  : { prompt: conceptPrompt }),
                maxTokens: 4096,
                maxRetries: 0,
                abortSignal: AbortSignal.timeout(
                  Math.min(10000, Math.max(1000, deadlineLeft()))
                ),
              }),
            { isRetryable: isRetryableProviderError }
          );
          object = result.object;
        } catch (err) {
          lastErr = err;
          console.error("[/api/generate-game concepts] attempt failed:", err);
          // Wave 25 Job B — a rate-limited provider must ROTATE,
          // not stop the step: Pollinations' free-tier 429 used to
          // arrive as a plain "Free limit reached…" error no
          // classifier recognised, so this break fired after the
          // FIRST model and the step failed with four providers
          // untried (Dec 9 re-test: "Choose your game mode" failed
          // twice on the same material). The classifier now
          // recognises that text (lib/providers.ts), so a 429
          // continues to the next provider here.
          if (!isRetryableProviderError(err)) break;
          continue;
        }

        // Distinct mechanics are the point of the step — a set of
        // four "race" concepts is refused here, not shown. This
        // validation runs OUTSIDE the provider try above (Wave 25
        // Job B): a malformed set is a failure of ONE model's
        // output, not of the request — the old code threw it into
        // the same catch, where the non-retryable message broke
        // the chain after the first model. Now it tries the next
        // provider instead.
        const { concepts, problems } = validateConcepts(object, { requireBlueprint: true });
        if (!concepts) {
          lastErr = new Error(
            problems[0] ??
              "The generator did not return distinct game concepts."
          );
          console.error(
            "[/api/generate-game concepts] model returned an invalid set, trying the next provider:",
            lastErr
          );
          continue;
        }
        // Wave 27 Job D — a regenerate that returns a name the
        // student just rejected is not a fresh set: refuse it and
        // try the next provider, the same way a non-distinct set
        // is refused above. The picker only ever shows a set whose
        // names are all new. Wave 29 Job D — the comparison is
        // normalized (case / punctuation / leading article), so a
        // repeat under new punctuation cannot slip through, and
        // the rejected list is the merged one (client + cached
        // set), so the just-shown set is refused even when the
        // client's list is stale.
        if (isConceptsRegenerate && avoidConceptNames.length > 0) {
          if (conceptSetRepeatsRejected(concepts, avoidConceptNames)) {
            lastErr = new Error(
              "The generator repeated a rejected game concept."
            );
            console.error(
              "[/api/generate-game concepts] regenerated set repeated a rejected concept, trying the next provider:",
              lastErr
            );
            continue;
          }
        }
        await setCached("arena-generation", serviceTier, cacheKeyInput, { concepts });
        return NextResponse.json({ concepts });
      }

      if (isOverloadedError(lastErr)) {
        return NextResponse.json(
          { error: OVERLOADED_MESSAGE },
          { status: 503 }
        );
      }
      if (classifyGameError(lastErr) === "timeout") {
        return NextResponse.json(
          { error: GAME_TIMEOUT_MESSAGE, retryable: true },
          { status: 503 }
        );
      }
      return NextResponse.json(
        {
          error:
            "The AI couldn't dream up game concepts from this material right now — please try again.",
          retryable: true,
        },
        { status: 500 }
      );
    }

    // ---- Step 2: full game (from a chosen template, or the old direct way) ----
    // (Models were resolved once above, shared by both steps.)

    // Wave 15, Job 2 — the question count is the student's EXACT
    // choice, 1–100. The old clamp (…, 30) silently shrank a
    // 50-question ask to 30, and the old rescue below built a
    // 5-question game whenever the planned batches all failed —
    // that is where the "games cap at 5 questions" the user saw
    // came from. Over 100 is now a 400 with the limit named, not
    // a silent shrink; absent stays 20 (Standard). No 20-question
    // minimum: that floor is a GUIDE floor, not an Arena floor.
    let count = 20;
    if (typeof questionCount === "number") {
      const validated = validateArenaQuestionCount(questionCount);
      if ("error" in validated) {
        return NextResponse.json({ error: validated.error }, { status: 400 });
      }
      count = validated.count;
    }

    const players =
      typeof playerCount === "number" && playerCount > 0
        ? Math.min(Math.floor(playerCount), 8)
        : 1;

    let templateInstruction = "";
    const parsedTemplate = ChosenTemplateSchema.safeParse(chosenTemplate);
    if (parsedTemplate.success) {
      const t = parsedTemplate.data;
      const sampleText = (t.sampleQuestions ?? [])
        .map(
          (q, i) =>
            `Sample ${i + 1}: "${q.question}" (options: ${q.options.join("; ")}; correct: ${q.correctAnswer})`
        )
        .join("\n");
      templateInstruction = `The user chose this game template — build the FULL game from it, keeping its title, game type, and style: title "${t.title}", game type "${t.gameType}", how it plays: "${t.description}".${sampleText ? `\nSample questions to match in style and difficulty:\n${sampleText}` : ""} Expand it into the full game below; do not switch to a different game type. `;
    }

    // A chosen CONCEPT (Wave 9; Wave 43 Job S lock): the pick is
    // binding. The old code IGNORED an invalid chosenConcept and
    // built a generic game from the topic — the picked idea was
    // silently dropped. Now a present-but-invalid pick, a pick
    // with no blueprint, or an ideaId mismatch is a plain 400 +
    // retry; there is no generic fallback for a picked idea.
    const parsedConcept = ArenaConceptSchema.safeParse(chosenConcept);
    let lockedBlueprint: import("@/lib/arenaGameSpec").ArenaConceptBlueprint | null = null;
    if (chosenConcept !== undefined) {
      if (!parsedConcept.success || !parsedConcept.data.blueprint) {
        return NextResponse.json(
          {
            error:
              "That game idea couldn't be locked in — tap New ideas, pick again, and we'll build exactly that game.",
            retryable: true,
          },
          { status: 400 }
        );
      }
      lockedBlueprint = parsedConcept.data.blueprint;
      if (
        typeof selectedIdeaId === "string" &&
        selectedIdeaId !== lockedBlueprint.ideaId
      ) {
        return NextResponse.json(
          {
            error:
              "The picked idea didn't match the game being built — pick it again and we'll build exactly that game.",
            retryable: true,
          },
          { status: 400 }
        );
      }
      templateInstruction += conceptGameInstruction(parsedConcept.data);
    }

    // Build the full game (Dec 5 fix — the Marathon 30 failure,
    // extended Wave 15 to any count 1–100): the requested count is
    // split into 5-question slices by planGameBatches and built IN
    // PARALLEL behind the one loading state — a 100-question game
    // is 20 slices. The old code built the slices SEQUENTIALLY —
    // up to 5 models x 15s per slice — so a Marathon could burn
    // 225s of provider time against the 60s function limit and die
    // with no game at all. Parallel slices share one wall-clock
    // deadline, and the merge below dedupes across slices; top-ups
    // fill whatever is still missing. Cards come from the first
    // fulfilled slice.
    //
    // Wave 16 Job D — slice rotation (rotateChain, lib/arenaGenerate.ts):
    // every slice used to walk the SAME chain from the top, so all
    // slices hit the first live model at once. With Groq key-gated
    // out, that is Pollinations (1 reply/45s per IP): all but one
    // slice rate-limit in lockstep, each then burns its chain
    // serially, and typically exactly one 5-question slice lands
    // (Dec 8 re-test: 5 of 20, 5 of 37). Each slice now starts at a
    // different point in the chain (round-robin) and tries at most
    // 3 models, so the parallel slices spread across providers
    // instead of queuing on one. A slice that still fails is
    // covered by the top-ups and the rescue below, which no longer
    // give up on a partial game.
    const rotatedModels = (start: number): LanguageModel[] =>
      rotateChain(models, start);
    async function runBatch(
      system: string,
      prompt: string,
      abortCapMs = 12000,
      modelsToTry: readonly LanguageModel[] = models
    ): Promise<z.infer<typeof GameSchema>> {
      let batchErr: unknown = null;
      for (const model of modelsToTry) {
        // Out of time: stop starting new attempts — the game built so
        // far is served with its shortfall instead of the platform
        // killing the function mid-call.
        if (deadlineLeft() <= 1000) {
          batchErr = new Error("Game build deadline reached");
          break;
        }
        try {
          const { object } = await attemptWithService(
            "arena-generation",
            serviceTier,
            model,
            () =>
              generateObjectSafe({
                model,
// The wrapper applies schemaForModel internally (see
            // lib/strictSchema.ts) and salvages a truncated response
            // instead of failing the attempt (lib/safeGenerate.ts).
                zodSchema: GameSchema,
                system,
                ...(attachImages
                  ? { messages: buildImageMessage(prompt, images) }
                  : { prompt }),
                maxTokens: 3072,
                maxRetries: 0,
                abortSignal: AbortSignal.timeout(
                  Math.min(abortCapMs, Math.max(1000, deadlineLeft()))
                ),
              }),
            { isRetryable: isRetryableProviderError }
          );
          return object;
        } catch (err) {
          batchErr = err;
          console.error("[/api/generate-game batch] attempt failed:", err);
          if (!isRetryableProviderError(err)) break;
        }
      }
      throw batchErr;
    }

    const basePrompt = `Topic / notes to build the game from:\n\n${topicText}`;
    const baseSystem = `You are StudySMART's Battle Arena game generator. ${topicHint}${templateInstruction}${optionGuidance ? `${optionGuidance} ` : ""}${imageNote}${chosenGameType ? `GAME TYPE PIPELINE (${chosenGameType.name}): ${arenaTypePipeline(chosenGameType.id).generationInstruction} ${arenaTypeOptionsInstruction(chosenGameType.id, gameTypeOptions)}` : ""}${lockedBlueprint ? `The game type is already decided by the locked blueprint above (mechanicType=${lockedBlueprint.coreMechanic}, theme=${lockedBlueprint.theme}) — do NOT choose a different game type. Build that game strictly` : `First decide the game type that fits this topic — for example a timed speed drill for quantitative material, matching or flashcards for vocabulary material, or a quiz race for other material — then build that game strictly`} from the topic or notes the user supplies. Do not invent facts beyond what the supplied material supports, and do not add topics of your own. Vary the difficulty and assign points between 100 and 500 per question based on difficulty. Build a real difficulty ladder across the game: the first third warms up with core recall, the middle third applies the material, and the final third is boss-tier (multi-step, edge cases, traps). At least half the questions must be scenario or application questions (a situation, data, or example to reason about), not bare definition recall. Every wrong option must be a plausible misconception a real student would pick — never a joke, never obviously unrelated — and each explanation must say why the correct answer is right AND why the most tempting wrong option is wrong. When the chosen game type is timed, set seconds per question — at least 15 seconds, so the player has time to read the question and all four options. When the chosen game type uses cards, also provide front/back cards taken from the supplied material. Every question must have EXACTLY ONE correct option — before returning, check each question: if two options could both be right, fix it, either by asking for the distinguishing fact (largest, first, only, closest…) or by replacing the extra option with one that is clearly wrong. Never ask "which of these is a …" when more than one option belongs to that category, and never ask a question with several valid answers unless the question names what makes one of them the answer. A "known for" claim must be true and unique to the answer: only call something "known for" a trait when that trait really belongs to it and sets it apart (Saturn, not Titan, is known for its ring system; Titan is known for its thick atmosphere) — if you are not sure the trait belongs to the answer, ask a different question. Never write a question whose answer is just the topic itself, or that can only be answered by naming the topic. ${ARENA_FACT_SELF_CHECK}`;

    let merged: z.infer<typeof GameSchema> | null = null;
    let lastErr: unknown = null;
    // Questions already accepted into this game, by normalized text —
    // shared across batches so a question repeated in a later batch is
    // dropped too. Every batch is cleaned (duplicates dropped, broken
    // correct answers repaired or dropped) before it is merged, and a
    // batch that lost questions asks for replacements in the next one,
    // so the game still reaches the requested count.
    const acceptedQuestions = new Set<string>();
    // A playable question has EXACTLY 4 distinct options — the
    // schema says so, and the Arena grades by exact option match.
    // repairQuestion already drops duplicate options and anything
    // under 2; this drops the 2–3 and 5+ stragglers too, so a
    // question with the wrong option count can never reach a player.
    const cleanBatch = (
      questions: z.infer<typeof GameQuestionSchema>[]
    ) =>
      cleanQuestions(questions, acceptedQuestions).filter(
        (q) => q.options.length === 4
      );
    // Build the slices in parallel, in plan order, and merge them in
    // part order. A slice that fails does not kill the build — the
    // game built so far is served with its honest shortfall, and
    // the top-ups below try to fill the gaps. Parallel slices
    // cannot see each other's questions, so a question repeated in
    // another slice is dropped by the shared cleanBatch dedup.
    // Factored out (Wave 15) because the rescue retry below runs
    // the SAME chunked build again — the old rescue asked for a
    // single 5-question batch, so a game whose slices all failed
    // came back as a 5-question game: the "5-question cap".
    // Wave 23 Job C — a slice tries at most 2 models (was 3) at a
    // 10s cap (was 12s): the first pass is 8 parallel slices, so
    // its worst case was 3 × 12s ≈ 36s of the 50s budget, and the
    // Dec 9 Classic 37 landed 20/37 with the fill starved of time
    // to run at all. A slice that fails after 2 models is covered
    // by the top-ups below, which now have ~25s+ left to run —
    // the fill, not a third model per slice, is what reaches the
    // exact count.
    async function runPlannedBatches(
      abortCapMs = 10000
    ): Promise<{ game: z.infer<typeof GameSchema> | null; lastErr: unknown }> {
      const plans = planGameBatches(count);
      const settled = await Promise.allSettled(
        plans.map((plan) => {
          const system =
            plans.length === 1
              ? `${baseSystem} Generate exactly ${plan.wanted} questions for ${players} player(s).`
              : plan.part === 1
                ? `${baseSystem} This is PART 1 of ${plans.length} of one game — generate exactly ${plan.wanted} questions (questions ${plan.from}–${plan.to} of ${count}) for ${players} player(s).`
                : `${baseSystem} This is PART ${plan.part} of ${plans.length} of the SAME game — keep the same title, game type, and style. Generate exactly ${plan.wanted} NEW questions (questions ${plan.from}–${plan.to} of ${count}) for ${players} player(s). The other parts cover the same topic, so vary the angles and the specific facts tested — do not repeat a question another part would ask. Do not include cards — part 1 already has them.`;
          // Wave 16 Job D: this slice starts at its own point in
          // the chain (round-robin) and tries at most 2 models —
          // parallel slices spread across providers instead of all
          // queuing on the first live one.
          return runBatch(system, basePrompt, abortCapMs, rotatedModels(plan.part - 1).slice(0, 2));
        })
      );
      let game: z.infer<typeof GameSchema> | null = null;
      let err: unknown = null;
      for (const s of settled) {
        if (s.status === "fulfilled") {
          const cleaned = cleanBatch(s.value.questions);
          if (!game) {
            game = { ...s.value, questions: cleaned };
          } else {
            game.questions = [...game.questions, ...cleaned];
          }
        } else {
          err = s.reason;
          console.error("[/api/generate-game batch] part failed:", s.reason);
        }
      }
      // Wave 21 Job C — scrub the merged bank BEFORE the game
      // starts: parallel slices cannot see each other, so two
      // slices can paraphrase the same fact with different answers
      // (Dec 8 re-test: "most moons" = Saturn on one tile,
      // Jupiter on another). Exact-text dedupe cannot see that;
      // the scrub drops the later paraphrase, keeping the first.
      if (game) game.questions = scrubGameQuestions(game.questions);
      return { game, lastErr: err };
    }

    const firstPass = await runPlannedBatches();
    merged = firstPass.game;
    lastErr = firstPass.lastErr;

    // Fill whatever the planned batches left short (Wave 16 Job D,
    // parallelised Wave 18 Job C). Each top-up asks for at most
    // five questions — the same 5-question slice size as the main
    // batches: a 5-question top-up is far more likely to finish
    // inside its cap than one asking for the whole missing
    // remainder. Up to eighteen top-up attempts — a 100-question game
    // can legitimately be 30+ short after the first pass, and the
    // Dec 9 Classic 37 (20/37) showed twelve attempts are not
    // enough when whole rounds net nothing to the scrub. The 50s
    // deadline still bounds the loop.
    //
    // Wave 18 Job C — why parallel: the SEQUENTIAL loop was the Dec
    // 8 shortfall (a 37-question game landed at 25/37). One
    // sequential top-up can burn up to 30s (3 models x 10s cap)
    // against the 50s deadline, so after a slow first pass only
    // one or two top-ups ever ran before the deadline guard stopped
    // the loop — with budget unspent in wall-clock terms but no
    // attempts left to spend it on. A fill round now runs up to 3
    // top-ups CONCURRENTLY (fillWorkerCounts, lib/arenaGenerate.ts),
    // each asking for its own 5-question chunk and each starting at
    // a different point in the chain, so one round can add up to 15
    // questions for the wall-clock cost of one. Two changes from
    // the old loop carry over: a failed or empty top-up no longer
    // BREAKS the fill (one dead provider used to end it, leaving
    // the game short with budget unspent), and each top-up rotates
    // its starting model so consecutive top-ups spread across
    // providers instead of queuing on the first live one.
    // Appends into `merged` in place; the final slice(0, count)
    // below trims any over-delivery from concurrent workers.
    //
    // Wave 23 Job C — why the Dec 9 fill still starved: the first
    // pass could eat ~36s of the 50s budget (8 slices x 3 models x
    // 12s), so the fill's deadline guard (`deadlineLeft() > 5000`)
    // often failed on entry and no round ever ran — 20/37 with
    // the honest shortfall. The first pass above now costs at most
    // ~20s (2 models x 10s), each top-up costs at most 6s per
    // attempt (was 8s), and the loop below tapers its ask after a
    // zero-gain round: a round whose top-ups all come back as
    // paraphrases the scrub drops narrows the next round's ask
    // (5 → 3 → 2 → 1), because a small ask is more likely to
    // finish inside its cap with something genuinely new than
    // another 5-question rephrase of the bank.
    let fillOffset = planGameBatches(count).length;
    async function fillMissing(maxAttempts: number): Promise<void> {
      let attempts = 0;
      let askSize = 5;
      while (
        merged &&
        merged.questions.length < count &&
        attempts < maxAttempts &&
        deadlineLeft() > 5000
      ) {
        const game = merged;
        const missing = count - game.questions.length;
        const asks = fillWorkerCounts(
          missing,
          Math.min(3, maxAttempts - attempts),
          askSize
        );
        const have = game.questions.length;
        const prior = game.questions.map((q) => q.question);
        const round = await Promise.allSettled(
          asks.map((ask) => {
            attempts += 1;
            return runBatch(
              `${baseSystem} This is a TOP-UP for the SAME game you started — keep the same title, game type, and style. Generate exactly ${ask} NEW questions for ${players} player(s). The full game needs ${count} questions; ${have} are done. Do not repeat or rephrase any of these earlier questions from this same game:\n${prior
                .map((q, i) => `${i + 1}. ${q}`)
                .join("\n")}\nDo not include cards — part 1 already has them.`,
              basePrompt,
              6000,
              rotatedModels(fillOffset++).slice(0, 2)
            );
          })
        );
        for (const s of round) {
          if (s.status === "fulfilled") {
            const cleaned = cleanBatch(s.value.questions);
            if (cleaned.length > 0) {
              game.questions = [...game.questions, ...cleaned];
            }
          } else {
            lastErr = s.reason;
            console.error("[/api/generate-game top-up] attempt failed:", s.reason);
          }
        }
        // Wave 21 Job C — scrub after every fill round, inside the
        // loop: a top-up that paraphrases a question already in the
        // bank is dropped here, and the while condition above
        // re-checks the length, so the next round refills the slot
        // instead of the game serving short or contradictory.
        game.questions = scrubGameQuestions(game.questions);
        // Wave 23 Job C — the taper: a round that nets nothing
        // narrows the next ask (a small ask lands fresh questions
        // where a 5-question ask rephrases the bank); a round that
        // gains resets the ask to 5, since fresh facts exist.
        if (game.questions.length <= have) {
          askSize = askSize > 3 ? 3 : askSize > 1 ? askSize - 1 : 1;
        } else {
          askSize = 5;
        }
        if (round.length > 0 && round.every((s) => s.status === "rejected")) {
          console.warn(
            "[/api/generate-game top-up] whole fill round failed, continuing:",
            { have: game.questions.length, want: count }
          );
        }
      }
    }
    await fillMissing(18);

    // ONE automatic server-side retry (Dec 5 fix): the first build
    // failed on a transient error — the live re-test showed a
    // Standard game failing once at ~90s and succeeding on a manual
    // retry.
    //
    // Wave 16 Job D: the old rescue only ran when NOTHING landed
    // (`!merged`) — a 5-question game could never be rescued, so 5
    // was the floor of a partial pass. It now also runs when the
    // game is SHORT, filling the missing remainder into the game
    // already built instead of replacing it with a fresh full
    // re-run (which could land fewer questions than the first pass
    // and silently shrink the game). When nothing landed at all,
    // the full chunked plan is still re-run once, then filled.
    //
    // Wave 23 Job C: the old rescue ALSO required a retryable error
    // AND 10s left, so it almost never ran — after a slow first
    // pass + fill the deadline is nearly gone, and a game shorted
    // by SCRUB drops (every top-up a paraphrase the scrub dropped)
    // has no error at all: lastErr stays null while the game sits
    // short. The fill below now runs whenever the game is short
    // and any usable time remains; only the full re-run (nothing
    // landed at all) still needs the failure to look transient.
    if (deadlineLeft() > 6000) {
      if (!merged) {
        if (
          lastErr &&
          (isRetryableProviderError(lastErr) ||
            classifyGameError(lastErr) === "timeout")
        ) {
          try {
            const rescue = await runPlannedBatches();
            if (rescue.game && rescue.game.questions.length > 0) {
              merged = rescue.game;
            } else if (rescue.lastErr) {
              lastErr = rescue.lastErr;
            }
          } catch (err) {
            lastErr = err;
            console.error("[/api/generate-game rescue] attempt failed:", err);
          }
        }
      }
      if (merged && merged.questions.length < count) {
        await fillMissing(5);
      }
    }

    // No game at all — say WHY, specifically: a timeout is not a
    // provider failure, and an overloaded chain is not either. A
    // partial game never reaches this branch: it is returned below
    // with its shortfall instead of a hard failure.
    if (!merged) {
      const kind = classifyGameError(lastErr);
      if (kind === "overloaded" || isOverloadedError(lastErr)) {
        return NextResponse.json(
          { error: OVERLOADED_MESSAGE },
          { status: 503 }
        );
      }
      if (kind === "timeout") {
        return NextResponse.json(
          { error: GAME_TIMEOUT_MESSAGE, retryable: true },
          { status: 503 }
        );
      }
      return NextResponse.json(
        {
          error:
            "The AI couldn't build a game from this material right now — please try again.",
          retryable: true,
        },
        { status: 500 }
      );
    }
    const object = merged;
    // Wave 21 Job C — final scrub on the bank as served: the
    // merge and fill paths already scrub, but the rescue path
    // appends through them too, so this is the last gate before a
    // question can reach a player. A drop here is honestly
    // reported as shortfall below, never silently papered over.
    object.questions = scrubGameQuestions(object.questions);
    const questions = object.questions.slice(0, count);
    // Cards come from part 1 only, and a matching-type game can come
    // back with none — then matching and flashcards could never
    // play. When the student asked for concept cards, derive them
    // from the generated questions (front = question, back = correct
    // answer) so every mode plays from the generated set. A
    // trivia-only game (concepts off) keeps no cards, as asked.
    // Wave 25 Job B — model-provided cards are deduped too (by front
    // AND back): the old code used them as-is, so two questions with
    // the same correct answer shipped two identical answer cards
    // into Matching (Callisto ×2, Ganymede ×2, Dec 9 re-test).
    const cards =
      object.cards && object.cards.length > 0
        ? dedupeArenaCards(object.cards)
        : useConcepts
          ? deriveCardsFromQuestions(questions)
          : [];
    // Honest count: the game is sliced to the requested length, and
    // `shortfall` says plainly how many questions are missing when
    // the model could not fill it — the Arena shows that instead of
    // pretending a 17-question game is the Marathon 30 asked for.
    // Wave 43 Job S: assemble the strict spec from the locked
    // blueprint + verified questions. Title is the picked idea's
    // title, never a model-invented slice title. A short/invalid
    // build carries specProblems + shortfall honestly; the client
    // launch gate blocks it instead of launching generic.
    const specBuild = lockedBlueprint
      ? buildSpecFromBlueprint(
          lockedBlueprint,
          questions.map((q) => ({
            question: q.question,
            options: q.options,
            correctAnswer: q.correctAnswer,
            explanation: q.explanation ?? "",
            points: Math.min(500, Math.max(100, Math.round(q.points ?? 200))),
          }))
        )
      : null;
    const response = {
      title: lockedBlueprint ? lockedBlueprint.title : object.title,
      ...(lockedBlueprint
        ? {
            selectedIdeaId: lockedBlueprint.ideaId,
            ...(specBuild?.spec
              ? { gameSpec: specBuild.spec }
              : { specProblems: specBuild?.problems ?? ["spec did not build"] }),
          }
        : {}),
      gameType: object.gameType,
      // P2 fix (live re-test Dec 5): the model's description came
      // from the first slice, so a 20-question game was described
      // as "Race through 10 questions". Correct the count to the
      // questions actually served.
      gameDescription: fixGameDescription(object.gameDescription, questions.length),
      // Wave 23 Job C — the model chooses the per-question seconds
      // freely; clamp to the 15s floor (a shorter timer times Q1
      // out before it can be read) and the 60s cap.
      timedSecondsPerQuestion: clampArenaSeconds(object.timedSecondsPerQuestion),
      cards,
      // Cleaned at every batch, so no duplicates and no unanswerable
      // questions; sliced to the requested count in case a batch
      // over-delivered.
      questions,
      requestedCount: count,
      shortfall: shortfallFor({ title: object.title, questions }, count),
      // The attached photo could not be read, but the game was built
      // from the typed topic anyway — the Arena shows this next to
      // the shortfall instead of silently dropping the photo.
      ...(imageWarning ? { imageWarning } : {}),
    };
    // Wave 97 — per-type validation gate: a game that fails its
    // type's rules (matching pairs not unique, boss phases flat,
    // pass-and-play odd count...) is named honestly in
    // typeProblems and never cached; the client shows it instead
    // of silently playing a broken type.
    const typeProblems = chosenGameType
      ? arenaTypePipeline(chosenGameType.id).validate(response)
      : [];
    if (typeProblems.length > 0) {
      (response as Record<string, unknown>).typeProblems = typeProblems;
    }
    // Wave 19 Job D — a SHORT game is never cached. The Dec 8
    // re-test's 19/20 Bastille build stayed 19/20 because the
    // short game was cached and every retry was served it from
    // cache, so the fill never ran again. Only a game that reached
    // the exact requested count is cached; a short one is rebuilt
    // next time (and the client retries once, see BattleArena).
    if (typeProblems.length === 0 && shouldCacheArenaGame(response, count)) {
      await setCached("arena-generation", serviceTier, cacheKeyInput, response);
    }
    // The game landed — only now is the use counted, so a failed
    // build never eats quota.
    await recordArenaUse();
    return NextResponse.json(response);
  } catch (err) {
    const busy = serviceErrorResponse(err);
    if (busy) return busy;
    console.error("[/api/generate-game] error:", err);
    return NextResponse.json(
      { error: "Failed to generate the game. Please try again." },
      { status: 500 }
    );
  } finally {
    slot?.release();
  }
}
