import { INTENSITY_PROMPT } from "@/lib/intensity";
import { NextRequest, NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { type LanguageModel } from "ai";
import { z } from "zod";
import {
  isOverloadedError,
  isRetryableProviderError,
  isTimeoutError,
  MISSING_KEY_MESSAGE,
  modelLabel,
  OVERLOADED_MESSAGE,
} from "@/lib/gemini";
import {
  attemptTimeoutMs,
  GENERATE_FIRST_ATTEMPT_MS,
  GENERATE_FULL_ATTEMPT_MS,
  GENERATE_REPAIR_AFTER_MS,
  GENERATE_REPAIR_ATTEMPT_MS,
  GENERATE_SIMPLE_ATTEMPT_MS,
  GENERATE_WALL_CLOCK_MS,
  MIN_REMAINING_MS,
  remainingMs,
  TOP_UP_ATTEMPT_MS,
  TOP_UP_MIN_REMAINING_MS,
} from "@/lib/generationBudget";

// Vercel Hobby functions are killed after a short default timeout; allow the
// full 60s so a real generation can finish instead of dying mid-stream.
export const maxDuration = 60;

// ---------------------------------------------------------------------------
// Schemas — deliberately loosened where the model used to trip validation.
// Practice is 1–3 problems per concept (aim for 3), checkpoints are 5–10
// questions (aim for 10), so a slightly short list still validates instead
// of failing the whole generation with a 500.
// ---------------------------------------------------------------------------

import { GenerateResultSchema } from "@/lib/guideSchema";
import { moderateText, tierGuidance, type AgeTierId } from "@/lib/ageTier";
// Wave 33 Job C — the education-level -> tier map (same one the
// Arena route uses): a level the form actually offers wins the
// tier, so an Elementary request is keyed as Elementary, never as
// the account's profile tier.
import { ageTierForEducationLevel } from "@/lib/arenaGenerate";
import { resolveRequestAgeTier, validTierId } from "@/lib/requestAgeTier";
import {
  depthFloor,
  isValidStudyHours,
  repairMinModules,
  studyTimeGuidance,
  studyTimeTargetPrompt,
  trimGuideToStudyTime,
} from "@/lib/studyTime";
// Dec 1–3 mega-spec: 20-question floor, 2 curveball questions, and
// strict source grounding — the prompt states them, missingParts
// checks them, and the repair pass fixes them (see below).
import { curveballPrompt, hasCurveballs, multiStepApplicationCount } from "@/lib/curveball";
import {
  countGuideQuestions,
  missingQuestionCount,
  questionFloorNote,
  questionFloorPrompt,
} from "@/lib/questionCount";
import { normalizeConceptSourceRefs, sourceGroundingPrompt } from "@/lib/sourceGrounding";
import { parseGivenResources } from "@/lib/givenResources";
import { countTautologicalItems, decideCachedGuide, isTopicOnlyInput, moduleOnePreviewReady, qualityIssues, sanitizeGuide } from "@/lib/guideQuality";
// Dec 5 fix — the 20-question floor is ENFORCED by a top-up pass
// (see lib/questionTopUp.ts): the repair pass never runs on the
// common Pollinations-served path, so a short guide used to ship
// with ~5 questions and only an honest note. The top-up asks a
// model for exactly the missing questions and appends them.
import {
  appendTopUpQuestions,
  selectTopUpModels,
  topUpBatchSizes,
  topUpPrompt,
  TopUpQuestionsSchema,
} from "@/lib/questionTopUp";
import { isPollinationsModel } from "@/lib/strictSchema";
// Wave 35 Job A — the guide floor is 20 total AND 20 auto-gradeable
// MCQs, so a single-topic final test can reach 20 questions.
import {
  countAutoGradeableQuestions,
  missingGuideQuestionsForTest,
} from "@/lib/finalTest";
import { selectRepairModel } from "@/lib/repairModel";
import { generateObjectSafe } from "@/lib/safeGenerate";
import { getCached, setCached, supabaseCacheStatus } from "@/lib/ai/cache";
import {
  canonicalCacheText,
  exactCacheKeyInput,
  topicCacheKeyInput as buildTopicCacheKeyInput,
  topicFromText,
  topicFromTitle,
  type GuideCacheKeyFields,
} from "@/lib/guideCacheKey";
import { dispatch } from "@/lib/ai/dispatcher";
import {
  acquireServiceSlot,
  attemptWithService,
  serviceErrorResponse,
  serviceModels,
} from "@/lib/ai/run";
// Progress stream (2026-11-28): the client used to see nothing until
// the whole guide landed, so its popup could only show stages and an
// elapsed counter. The route now streams one Server-Sent Event per
// real step — attempt started/failed/succeeded, checking, repair,
// done/error — so the popup's bar moves only on real events, never
// on elapsed time (see lib/generationProgress.ts). Pre-stream
// failures (bad input, no models) still answer plain JSON, exactly
// as before; the stream starts only once generation itself starts.
import { createProgressStream } from "@/lib/generationProgress";
// Free-plan enforcement (Dec 5, plans job): server-side usage check
// before serving, usage recorded only after a guide is served.
import { enforcePlanLimit, recordUsageEvent, type PlanContext } from "@/lib/planServer";
// Simplified fallback shape lives in lib/routeSchemas.ts (moved there
// so the strict-schema logic test can import the real definition —
// Next.js route files may not export anything but route fields).
import { SimpleGenerateResultSchema } from "@/lib/routeSchemas";

const EDUCATION_LEVELS = [
  "Elementary School",
  "Middle School",
  "High School",
  "College / University",
  "Adult learning",
] as const;

const TEST_TIMINGS = [
  "Today",
  "Tomorrow",
  "In 2–3 days",
  "In a week",
  "In 2+ weeks",
  "No test — just learning",
] as const;

function levelGuidance(level: string | undefined): string {
  switch (level) {
    case "Elementary School":
      return "The student is in elementary school: use very simple words, short sentences, and concrete everyday examples. Start with the most basic ideas first and keep explanations short.";
    case "Middle School":
      return "The student is in middle school: use clear, simple language, define any new term when you first use it, and use relatable examples.";
    case "High School":
      return "The student is in high school: use standard school-level depth, correct subject terminology, and examples that fit a high-school class.";
    case "College / University":
      return "The student is at college or university: go deeper, use precise subject terminology, and include the detail and nuance a university student needs.";
    case "Adult learning":
      return "This is an adult learner: be practical and concise, focus on understanding and real-world use, and skip school-style framing.";
    default:
      return "";
  }
}

function timingGuidance(timing: string | undefined): string {
  switch (timing) {
    case "Today":
      return "The test is TODAY: keep the guide short and high-yield — lead with the most testable points first, prioritise ruthlessly, and make practice quick and focused.";
    case "Tomorrow":
      return "The test is tomorrow: keep the guide focused and high-yield, lead with the most testable points, and include focused practice on them.";
    case "In 2–3 days":
      return "The test is in 2–3 days: give a balanced guide with the key points plus solid practice, so the student can review and practise over the next few days.";
    case "In a week":
      return "The test is in a week: give a fuller guide with more explanation and more practice, so the student can study steadily over the week.";
    case "In 2+ weeks":
      return "The test is in 2 or more weeks: give a thorough guide with deeper explanations and plenty of practice, built for learning over time rather than cramming.";
    case "No test — just learning":
      return "There is no test — the student is learning for understanding, not for an exam: do not use any exam or cramming framing, and focus on clear understanding and curiosity.";
    default:
      return "";
  }
}

function logError(tag: string, err: unknown) {
  // Log the real error server-side so a 500 can actually be diagnosed.
  // Never log the API key — it is not in scope here.
  if (err instanceof Error) {
    console.error(tag, {
      name: err.name,
      message: err.message,
      cause: (err as { cause?: unknown }).cause,
    });
  } else {
    console.error(tag, err);
  }
}

/**
 * Wave 22 Job A — first 12 hex chars of the sha256 of a cache key
 * input. The key input itself is never logged (it carries the
 * student's text), but the fingerprint tells a re-test whether two
 * requests computed the SAME key: identical fingerprints across
 * generations prove the key is stable, and a different fingerprint
 * names a key difference (with the tier on the same log line) instead
 * of leaving three misses unexplained. A one-way hash — it cannot
 * be reversed into the request.
 */
function keyFingerprint(input: string): string {
  return createHash("sha256").update(input).digest("hex").slice(0, 12);
}

/**
 * Wave 10 — read the signed-in user's age tier from their profile
 * row (profiles.age_tier, migration 0020). Uses the plan gate's
 * already-resolved user + token-scoped client, so no second auth
 * lookup. Null when there is no signed-in user, no tier stored, or
 * the read fails: the caller then falls back to the body tier, then
 * Middle. A failed profile read must never fail a generation.
 *
 * The tier resolution itself lives in lib/requestAgeTier.ts
 * (resolveRequestAgeTier, pure + unit-tested): an explicitly picked
 * education level first, then a valid body tier, then the profile
 * tier, then Middle (Wave 33 Job C — see there for why the level
 * wins and why body-first is the codebase's standing order; Wave 21
 * Job A's profile-first flip is reverted by that change).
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
 * Wave 10 — the tier for this request (Wave 33 Job C order — see
 * lib/requestAgeTier.ts): an explicitly picked education level
 * wins, then a valid tier in the body, then the signed-in user's
 * profile tier, otherwise Middle. Only a level the form actually
 * offers counts: an empty pick ("", the form default) must NOT win,
 * or it would mask the profile tier with
 * ageTierForEducationLevel("")'s "middle" — the same guard the
 * Arena route's resolveGameAgeTier uses. A body tier of "" or
 * "nonsense" no longer silently becomes Middle while a real profile
 * tier exists.
 */
async function resolveRequestAgeTierForRequest(
  bodyTier: unknown,
  ctx: PlanContext,
  educationLevel?: string,
): Promise<AgeTierId> {
  // Wave 33 Job C — the Dec 10 fix: the form's level pick is the
  // request's declared audience. Without this branch a
  // form-declared Elementary request from a High-tier account
  // resolved to High, was keyed as High, and was served the High
  // School guide's cache entry.
  const levelTier =
    typeof educationLevel === "string" &&
    levelGuidance(educationLevel) !== ""
      ? ageTierForEducationLevel(educationLevel)
      : null;
  return resolveRequestAgeTier(
    bodyTier,
    await profileAgeTier(ctx),
    levelTier,
  );
}

/**
 * Cheap self-check for a generated guide: what required parts are
 * missing? Only genuinely broken results count — no modules, almost no
 * concepts, no practice at all, or no key concepts / quiz when they were
 * requested. A small guide for a small input passes fine and is left
 * alone; only a thin result triggers the one repair attempt.
 */
function missingParts(
  core: z.infer<typeof GenerateResultSchema>,
  opts: {
    extractConcepts: boolean;
    includeQuiz: boolean;
    studyHours?: string;
  }
): string[] {
  const missing: string[] = [];
  const modules = core.modules ?? [];
  const totalConcepts = modules.reduce(
    (n, m) => n + (m.concepts?.length ?? 0),
    0
  );
  const practiceGroups = modules.reduce(
    (n, m) => n + (m.practice?.length ?? 0),
    0
  );
  // Depth floor, tied to the study time (see lib/studyTime.ts): a
  // 2-hour guide must have at least 3 modules and 6 concepts, a
  // 1-hour guide at least 2 modules and 4 concepts, a 30-minute
  // guide at least 1 module and 3 concepts. The old check only
  // flagged fewer than 3 concepts in total, so a 1-module / 3-concept
  // guide for a 2-hour session passed the self-check and shipped thin
  // (live re-test 2026-11-26) — the repair never even ran.
  const { minModules, minConcepts } = depthFloor(opts.studyHours);
  if (modules.length === 0) missing.push("no modules");
  else if (modules.length < minModules)
    missing.push(
      `only ${modules.length} module(s), need at least ${minModules}`
    );
  if (totalConcepts < minConcepts)
    missing.push(
      `only ${totalConcepts} concept(s) in total, need at least ${minConcepts}`
    );
  if (practiceGroups === 0) missing.push("no targeted practice");
  // Dec 1–3 mega-spec: every guide needs at least 20 questions in
  // total (practice + quiz + curveball) and exactly 2 curveball
  // application questions. A guide below the floor is repaired once;
  // if the repair cannot beat it, the thin guide still ships but the
  // response carries an honest questionNote (see below) instead of
  // looking complete.
  const questionBreakdown = countGuideQuestions(core);
  const missingQuestions = missingQuestionCount(core);
  if (missingQuestions > 0) {
    missing.push(
      `only ${questionBreakdown.total} question(s) in total, need at least 20`
    );
  }
  // Wave 35 Job A — 20 total is not enough when most are
  // short-answer: the Graded Final Test needs 20 auto-gradeable
  // MCQs. Flag it so repair/top-up aim at the real floor.
  const autoGradeable = countAutoGradeableQuestions(core);
  if (autoGradeable < 20) {
    missing.push(
      `only ${autoGradeable} rubric-gradeable open-ended question(s), need at least 20`
    );
  }
  if (!hasCurveballs(core.curveballQuestions)) {
    missing.push("missing the 2 curveball application questions");
  } else if (multiStepApplicationCount(core.curveballQuestions) < 2) {
    // Wave 43 Job R: both application questions must be multi-step
    // (explanation chains >=2 steps), not one-step recall.
    missing.push(
      "the 2 application questions must be multi-step (each explanation chaining at least two steps)"
    );
  }
  if (opts.extractConcepts && (core.keyConcepts?.length ?? 0) === 0)
    missing.push("no key concepts");
  if (opts.includeQuiz && (core.quiz?.length ?? 0) === 0)
    missing.push("no quiz questions");
  if (!core.studyGuide?.trim()) missing.push("empty study guide text");
  return missing;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { text, images, files, includeQuiz, extractConcepts, educationLevel, testTiming, studyHours, ageTier } = body as {
      text?: string;
      images?: string[];
      /** Optional per-file metadata the Generate form may send (name/kind/size). */
      files?: unknown;
      includeQuiz?: boolean;
      extractConcepts?: boolean;
      educationLevel?: string;
      testTiming?: string;
      studyHours?: string;
      /** Age & grade tier (Batch 4, B8). */
      ageTier?: string;
    };

    const hasText = typeof text === "string" && text.trim().length > 0;
    const hasImages = Array.isArray(images) && images.length > 0;
    if (!hasText && !hasImages) {
      return NextResponse.json(
        { error: "Provide notes, text, or an image to generate from." },
        { status: 400 }
      );
    }

    // Free-plan enforcement (Dec 5, plans job): a signed-in Free user
    // who already used their 2 guides this week gets a 429 + an
    // honest limit message and NO generation runs. Signed-out users
    // serve as before (client localStorage limits apply); Scholar /
    // school users are unlimited; when the usage table is not applied
    // live yet the route serves and does not pretend it counted.
    const planGate = await enforcePlanLimit(req.headers, "guide");
    if (!planGate.allowed) return planGate.response;
    const recordGuideUse = async (): Promise<void> => {
      const ctx = planGate.ctx;
      if (ctx.serverEnforced && ctx.user && ctx.sb) {
        await recordUsageEvent(ctx.sb, ctx.user.id, "guide");
      }
    };

    // Age & grade tier (Batch 4, B8; Wave 10; Wave 33 Job C): shapes wording,
    // examples, difficulty and tutor tone. Resolved BEFORE the cache
    // key below, so the key carries the tier actually used — two
    // students on different tiers never share a cached guide. The
    // form's education-level pick is the request's declared
    // audience and wins the tier (Wave 33 Job C — the Dec 10 fix:
    // without it an Elementary form pick from a High-tier account
    // resolved to High and was served the High School guide); then
    // a valid body tier, then the profile tier, then Middle.
    const tier = await resolveRequestAgeTierForRequest(ageTier, planGate.ctx, educationLevel);
    // Full tier guidance (promptModifier + tutor tone) — the
    // vocabulary instruction lives in it: very simple words and
    // short sentences for K–2 / 3–5, precise academic language for
    // 9–12 / 18+. The old code used promptModifier only, so the
    // tutor tone never reached the model.
    const tierNote = tierGuidance(tier);

    // Per-section AI service (Dec 5): the Guide AI runs on its own
    // service tier with its own cache, queue and 5-deep fallback
    // chain — a quota failure here never touches another section's
    // budget. Guide generation is ALWAYS Complex per the Brain's
    // routing rules (full-capability, multimodal, multi-step). The
    // queue slot is held for the whole stream run and released when
    // run() settles (see the .finally() below).
    const serviceTier = dispatch({
      serviceId: "guide-generation",
      taskKind: "guide-generation",
      inputLength: typeof text === "string" ? text.length : 0,
      hasImage: hasImages,
      needsMultiStep: true,
    }).tier;
    const models = serviceModels("guide-generation", { tier: serviceTier, needsVision: hasImages });
    if (models.length === 0) {
      return NextResponse.json({ error: MISSING_KEY_MESSAGE }, { status: 500 });
    }
    const slot = await acquireServiceSlot("guide-generation", serviceTier);
    // Cache key: the exact generation request. Images are included
    // (hashed by the cache layer), so two different homework photos
    // never share a guide. Private content never caches (see
    // lib/ai/cache.ts).
    //
    // Wave 16 Job C: the text is canonicalised first (file-wrapper
    // lines stripped, case/whitespace folded — see
    // lib/guideCacheKey.ts), so the same notes re-uploaded under a
    // different filename hash the same. A short retyped topic also
    // gets a second, topic-level key (the guide is stored under
    // its title's topic when it lands): a repeat of the same topic
    // loads from cache instead of rebuilding for ~55s.
    // Wave 20 Job A: the key INCLUDES the form settings (level,
    // timing, study hours, age tier, quiz/concepts toggles) — see
    // KEY COMPOSITION in lib/guideCacheKey.ts. A repeat loads
    // from cache only with IDENTICAL settings; a same-topic
    // different-settings miss is correct by design, not a bug.
    const keyFields: GuideCacheKeyFields = {
      text: canonicalCacheText(typeof text === "string" ? text : ""),
      images: Array.isArray(images) ? images : [],
      files: files ?? null,
      includeQuiz: !!includeQuiz,
      extractConcepts: !!extractConcepts,
      educationLevel: educationLevel ?? "",
      testTiming: testTiming ?? "",
      studyHours: studyHours ?? "",
      ageTier: tier,
    };
    const cacheKeyInput = exactCacheKeyInput(keyFields);
    const requestTopic = topicFromText(
      typeof text === "string" ? text : ""
    );
    // Wave 19 Job A: the topic lookup runs on EVERY exact miss
    // when the request has a topic — even when the request IS the
    // topic. The old guard (`requestTopic !== keyFields.text`)
    // assumed the exact key already IS the topic key, but the
    // stored topic key was built from the TITLE ("The Water Cycle
    // Study Guide" -> "the water cycle"), which differs from the
    // retyped request ("Water Cycle" -> "water cycle") — so the
    // exact lookup missed and no topic lookup ever ran, and the
    // repeat rebuilt from scratch. Both sides now build the key
    // through buildTopicCacheKeyInput (lib/guideCacheKey.ts),
    // which canonicalises the topic and leaves images/files out.
    const topicCacheKeyInput = buildTopicCacheKeyInput(
      keyFields,
      requestTopic
    );

    const level =
      typeof educationLevel === "string" &&
      (EDUCATION_LEVELS as readonly string[]).includes(educationLevel)
        ? educationLevel
        : undefined;
    const timing =
      typeof testTiming === "string" &&
      (TEST_TIMINGS as readonly string[]).includes(testTiming)
        ? testTiming
        : undefined;
    // "How long will you study?" — scales how deep the guide is. An
    // unknown value (or "No set time") means standard depth, exactly as
    // before; the validated value is echoed back so the app can show
    // "Built for a 2-hour session" on the saved guide.
    const hours = isValidStudyHours(studyHours) ? studyHours : undefined;

    const quizInstruction = includeQuiz
      ? "Also create open-ended multi-step free-response practice questions (no options, never True/False; at least 70% scenario/data) covering the material — at most 6, one per major concept — each with a model answer and full step-by-step rubric explanation."
      : "Do not include a quiz.";
    const conceptsInstruction = extractConcepts
      ? "Extract the key concepts as a short list of concise terms or phrases."
      : "Return an empty keyConcepts list.";
    const tailoring = [
      levelGuidance(level),
      timingGuidance(timing),
      studyTimeGuidance(hours),
      studyTimeTargetPrompt(hours),
    ]
      .filter(Boolean)
      .join(" ");
    // Source grounding: files were uploaded when the request carries
    // images or file metadata — the prompt then demands a sourceRef
    // on every concept (see lib/sourceGrounding.ts).
    const hasUploadedFiles =
      hasImages || (Array.isArray(files) && (files as unknown[]).length > 0);

    // Wave 43.1 — topic-only requests: the "strictly from the
    // supplied material" rules below made the model narrate its
    // input ("the supplied material gives the topic name only…
    // required input") instead of teaching. State the real task
    // first and label the input as a topic, not material.
    const topicOnly = isTopicOnlyInput(text, hasUploadedFiles);
    const topicOnlyNote = topicOnly
      ? "TOPIC-ONLY REQUEST: the student supplied a topic name, not notes. Write the complete guide from your own knowledge of that topic. Never mention supplied material, missing notes, required input, or topic scope — every field teaches the topic itself. Where the rules below say 'the supplied material', read it as 'the requested topic'. "
      : "";
    const systemPrompt = `${INTENSITY_PROMPT} You are StudySMART, an expert study assistant. ${topicOnlyNote}${tierNote} First classify the material the user supplies below — derive the topic type only from that material (for example quantitative, language, science, measurement, history, or mixed). Never use a hardcoded topic list, and never classify from any other guide. Then choose the format that fits that classified topic, per module: quantitative material uses rule/formula cards with up to three targeted problems per rule; language and vocabulary material uses spotlight cards with translations and categories plus topic-mastery practice; measurement and science material uses a numbered core-ideas list, one show-your-reasoning worked example, and a section checkpoint quiz with an explanation of why each answer works; other topics use a mixed layout of concept cards, core ideas, and targeted practice. Only include the sections that fit the chosen format for each module — do not force a checkpoint, a reasoning example, or core ideas into a module whose format does not use them. When the material is language material, return the language code for that language and include a phonetic pronunciation spelling for each language concept, generated from the supplied material. Generate study material strictly from the material the user supplies below. Do not invent facts beyond what the supplied material supports, and do not add topics of your own. Derive EVERY module, concept, example, practice problem, and quiz question strictly from the supplied material. Never reuse a topic from any other guide, never return a premade guide, and never include content that is not in the supplied material. ${quizInstruction} ${conceptsInstruction} ${tailoring} ${questionFloorPrompt()} ${curveballPrompt()} ${sourceGroundingPrompt(hasUploadedFiles)} This guide must be a COMPLETE, self-contained resource on the topic — thorough enough to stand on its own as a mini study site, not a summary. Organise the material into as many modules as the material supports, up to 6 modules, with up to 6 concepts per module, and include at most one checkpoint in the whole guide. Depth floor: cover the topic in at least 3 modules with at least 3 concepts each (9 or more concepts in total) — a single-module guide is never a complete study guide — unless the study-time guidance below sets a lower floor for a short session. Cover the input topic in depth: never drop a topic from the supplied material, and let depth scale with the input — short notes get a focused but complete guide, long notes get full coverage of everything in them. Never pad with unrelated material and never invent content beyond the input. Never write a question whose answer is just the topic itself, or that can only be answered by naming the topic (for example "What topic does the supplied material name?"). Start the guide with a short summary of two or three sentences, and include a key-terms glossary with short definitions (up to 20 terms). Each module has a title, a one-line intro, a format field naming its chosen layout, concepts in learning order, and targeted practice: one practice group per concept, with two problems per concept. Each concept has a kind (rule, definition, term, formula, verb, or vocabulary item), a short generated label, a title, a formula or definition, a full plain-language explanation of how it works and why it matters (two to four sentences), one worked example, the most common mistake students make with it and how to avoid it, and a short memory tip; vocabulary concepts also carry a translation and a category. Each practice problem has a type (short-answer, simplify, or reasoning — never multiple-choice, never True/False), a question, a model correct answer, and a step-by-step rubric explanation; omit options entirely. The guide title is the topic of the supplied material followed by "Study Guide". Do NOT include learning objectives, a cheat sheet, real-world applications, a FAQ, or a final review quiz in this pass — those are added later. Keep every field tight so the whole guide fits: short sentences, no repetition, no filler — every sentence earns its place. WORKED EXAMPLES ARE REQUIRED, NOT OPTIONAL: every concept must include a workedExample — a problem that is SOLVED WITH A REAL NUMERIC CALCULATION. The problem must state real numbers from the topic (counts, rates, percentages, doses, concentrations, sizes, or dates), at least one step must show the arithmetic written out (for example '2,000 × 60 = 120,000' or '10% of 500 = 50'), and the answer must be the computed result with its unit. Use quantities FROM THE TOPIC ITSELF — the measurements, rates, scales, temperatures, concentrations, speeds, or dates the topic actually talks about — and always give the unit (km, °C, m/s, %, VEI, years). NEVER use bare small-number arithmetic as the worked example's calculation: never 3+5=8, 7−4=3, or 10−4=6 — sums like that teach the topic nothing, even though they contain numbers. If the topic's own numbers look small, work them WITH their unit and what they measure, so the calculation teaches the topic instead of restating primary-school sums. A time range ('1–2 weeks'), a vague count ('millions of'), or the word 'Calculate' with no numbers in the steps does NOT count — never write 'Calculate ...' unless the steps actually calculate it with real numbers. For topics that look non-numeric, find the quantitative angle in the topic itself (how many, how fast, how much, what percentage, how long between two dates) and work it with real numbers — every real topic has one. A pure vocabulary definition with genuinely no worked case may omit workedExample, and nothing else may. Never write a one-line "Example:" and stop — show the steps. For every problem, the explanation is the grading rubric: each required step, the common mistake at that step, and how partial credit is earned. Never write generic filler sentences such as 'X is important' or 'X is a key concept' — every sentence must teach something specific from the material. Do not repeat the same point in the summary, in the studyGuide Markdown, and in a concept explanation: say each fact ONCE, in the place where it belongs — the summary states it briefly, the studyGuide Markdown gives the readable overview, and the modules carry the detail, with no fact stated twice across those three. If the supplied material is only a topic name, write the guide from your own knowledge of that topic — never write that notes, content, or information is missing, and never return a blank or placeholder item.`;

    const textPart = topicOnly
      ? `Topic requested:\n\n${text}`
      : hasText
        ? `User-supplied material:\n\n${text}`
        : "User-supplied material: see the attached image(s) only.";

    // Pollinations stops generating after about 1,500 output tokens
    // (~19s — Vercel logs 2026-11-27 02:46:51 CST: a full guide was
    // cut off mid-string at JSON position 6064). The full prompt
    // above asks for a 2,500–4,000-token guide, so Pollinations can
    // NEVER return one whole. For Pollinations only, the same schema
    // is requested with a compact prompt. The first compact shape
    // (3 modules × 2 concepts, estimated ~1,255 tokens) STILL
    // truncated live — Vercel logs 2026-11-27 09:25:18 CST: cut off
    // mid-word at JSON position 6759 (~1,690 tokens) with only
    // 2.5 modules written, because the model writes longer fields
    // than the prompt's soft length limits allow. So the compact
    // shape is retargeted to roughly 1,000 tokens even with
    // overshoot: exactly 2 modules × 2 concepts, very terse fields,
    // one short-answer practice problem per concept, a short
    // studyGuide and at most 1 quiz question. DEPTH-FLOOR NOTE: 2
    // modules / 4 concepts meets the 30-minute floor (1 module, 3
    // concepts) and the 1-hour floor (2 modules, 4 concepts) but
    // NOT the 2-hour / no-set-time floor (3 modules, 6 concepts) —
    // a Pollinations guide for a long session therefore triggers
    // the one repair attempt, and if the repair cannot beat it the
    // thin real guide is still returned; the /api/enrich finishing
    // sections arrive afterwards. A thin real guide beats a 503,
    // and if the compact attempt still truncates,
    // generateObjectSafe salvages the partial guide (see
    // lib/safeGenerate.ts).
    //
    // SCHEMA-MINIMUM ALIGNMENT (Vercel logs 2026-11-27 13:06:12
    // CST): the 2×2 compact prompt as first written asked for LESS
    // than the schema's minimums, so the model complied with the
    // prompt and failed the schema — a complete 6,469-char guide
    // came back with modules[0].format missing (a required string
    // the compact bullets never restated), a checkpoint with 2
    // questions (the schema needs at least 5), and a practice
    // problem with 2 options (the schema needs at least 3 when
    // options are present). The compact instruction below now
    // states every schema minimum explicitly: format is required
    // on every module (one of the four values); the checkpoint is
    // OMITTED in this attempt, because 5 questions do not fit the
    // token budget (it is optional in the schema, so omitting it
    // is valid — including a short one is not); practice problems
    // carry no options array, and any options anywhere must number
    // exactly 3 or 4, never 1 or 2; the quiz question, when
    // included, has exactly 4 options with one whyWrong entry per
    // wrong option (3 entries — the quiz is the one place the
    // compact attempt keeps whyWrong, so the standalone Practice
    // Quiz explains the distractors instead of one generic sentence;
    // measured cost is ~53 tokens, inside the ~1,500 cap — see the
    // guide-quality-2 logic test). Core ideas and the reasoning
    // example are omitted too (both optional) to keep the shape
    // minimal and deterministic. The salvage net still repairs a
    // model that slips (see lib/salvageJson.ts repairValue), but
    // the prompt no longer asks for the impossible. Every field
    // the schema REQUIRES is still emitted, with short values —
    // required fields are shortened, never omitted.
    // Other providers keep the full prompt unchanged.
    const COMPACT_POLLINATIONS_INSTRUCTION = `IMPORTANT — COMPACT OUTPUT (this attempt only): this provider stops generating after about 1,500 tokens, so the ENTIRE guide must fit in roughly 1,000 tokens — write TIGHT, well under the limit, not near it. The compact rules below OVERRIDE the length and depth rules above for this attempt only — follow them exactly, and keep every field real and correct, never filler, never a placeholder:
- Exactly 2 modules with exactly 2 concepts each (4 concepts total).
- Every module MUST include a format field: one of "rules", "vocabulary", "core-ideas", or "mixed" — pick the one that fits the module's material. Never leave format out.
- Do NOT include a checkpoint, coreIdeas, or a reasoningExample in this attempt: a checkpoint requires at least 5 questions, which does not fit the token budget — omit it entirely. Concepts + practice carry the module.
- One practice problem per concept, OPEN-ENDED scenario/data free-response (no options, never True/False): question, model answer, one-sentence rubric explanation.
- At most 1 quiz question, open-ended scenario free-response: question, model answer, one-sentence rubric. No options anywhere.
- Every worked example calculates with a real quantity FROM the topic, with its unit (km, °C, m/s, %, VEI, years) — never bare small-number arithmetic like 3+5=8.
- Every explanation is exactly ONE short sentence (under 25 words). Every worked example has exactly 2 SHORT steps (each under 10 words) and a short answer. Every definition, common mistake, and memory tip is one short sentence (under 20 words).
- studyGuide Markdown under 200 characters. At most 6 key terms, each with a one-line definition. At most 6 key concepts.
- Emit every REQUIRED field the schema asks for, with short values — never omit a required field. The only fields you may omit in this attempt are the checkpoint, coreIdeas, and reasoningExample (all optional). All questions open-ended, no options.`;
    const compactSystemPrompt = `${systemPrompt}\n\n${COMPACT_POLLINATIONS_INSTRUCTION}`;
    // Dec 23 deep speed fix: the full shape (up to 6 modules x 6
    // concepts x 2 practice = 36 concepts / 72 problems, maxTokens
    // 8192) is why healthy providers need 25-40s and Sarvam times
    // out at 20s — output size, not provider choice, is the
    // bottleneck. Every provider now gets a bounded shape that
    // still meets every floor: 3 modules x 3 concepts (depth floor
    // 3/6), 2 practice per concept (18) + 2 curveball = 20
    // questions before any quiz/top-up. Terse fields keep the
    // whole guide ~2,500 tokens, which a healthy provider lands
    // in ~8-15s. Enrichment sections still arrive via /api/enrich.
    const FAST_SHAPE_INSTRUCTION = `IMPORTANT — BOUNDED SHAPE (speed + completeness): the rules below OVERRIDE any larger size above. Exactly 3 modules with exactly 3 concepts each (9 concepts). Exactly 2 practice problems per concept (18 total), open-ended scenario/data free-response, no options, never True/False. Exactly 2 curveball questions. ${includeQuiz ? "Exactly 4 quiz questions, open-ended." : "No quiz questions."} No checkpoint, coreIdeas, or reasoningExample. Each concept explanation: 1-2 short sentences. Worked example: exactly 2 short steps with real topic numbers + unit. Common mistake and memory tip: one short sentence each. Practice/quiz/curveball rubric explanation: 1-2 short sentences. studyGuide Markdown under 700 characters. Summary 2 sentences. At most 8 key terms, at most 9 key concepts. Emit every REQUIRED schema field, including format on every module. Tight writing, no repetition — completeness comes from covering the topic, not from length.`;
    const fastSystemPrompt = `${systemPrompt}\n\n${FAST_SHAPE_INSTRUCTION}`;
    /** The system prompt for one model: compact for Pollinations
     *  (see above), bounded fast shape for every other provider. */
    const systemPromptFor = (model: LanguageModel): string =>
      isPollinationsModel(model) ? compactSystemPrompt : fastSystemPrompt;

    const content: Array<
      | { type: "text"; text: string }
      | { type: "image"; image: string }
    > = [{ type: "text", text: textPart }];
    if (hasImages) {
      for (const img of images as string[]) {
        content.push({ type: "image", image: img });
      }
    }

    // Generation runs in ONE pass here — the CORE guide only (deep
    // modules, concepts, practice, and quiz). The finishing sections
    // (objectives, cheat sheet, real-world applications, FAQ, final
    // review) used to run as a second pass inside this same request,
    // concurrently with the core pass. That still overran Vercel's
    // 60s function timeout: the wall clock was only checked *between*
    // attempts, so an enrichment attempt started at ~44s ran its full
    // 15s cap to ~59s while the core pass could run 35s + 20s, and
    // the request was still working when Vercel killed it (HTTP 504
    // on a full generation, while a lighter one finished in ~14s).
    // The finishing sections now live in /api/enrich, which the
    // client calls AFTER the core guide lands — a slow finishing
    // pass can no longer fail a generation the core pass already
    // served, and a failed enrichment simply leaves those sections
    // absent (the guide is complete without them).
    //
    // Walk the model fallback chain. Each model is tried at most once
    // per shape — retrying the same overloaded model just burns its
    // free quota. The whole core pass stays inside a 50s wall clock
    // (see lib/generationBudget.ts): every attempt's abort is cut
    // down to the wall clock REMAINING when the attempt starts, so
    // an attempt can never run past the budget — the old code's
    // 35s + 20s per-model caps could. A real guide in the simpler
    // shape beats a 500.
    const startedAt = Date.now();
    const simplePrompt = `${systemPrompt} IMPORTANT — simplified shape for this attempt: return at most 2 modules with at most 3 concepts each, concept cards with targeted practice only. Do NOT include a checkpoint, a reasoning example, or core ideas in this attempt. Keep everything short.`;

    // The stream is returned immediately below; the work runs in
    // `run()` and closes the stream when it finishes (or fails).
    // `run()` catches everything itself, so a bug inside it can only
    // surface as an `error` event — never as a hung stream. (The
    // code inside `run()` keeps its original indentation; only the
    // wrapper lines are new.)
    const progress = createProgressStream();
    const run = async (): Promise<void> => {
      try {
        // Cache first: an identical generation request is served
        // from the Guide AI's cache without calling any provider.
        // A short retyped topic also tries the topic-level key
        // (Wave 16 Job C): the first generation stored the guide
        // under its title's topic, so "French Revolution" typed
        // again loads it instead of rebuilding.
        let cachedGuide = await getCached("guide-generation", serviceTier, cacheKeyInput);
        let cacheHitKind: "exact" | "topic" | null = cachedGuide
          ? "exact"
          : null;
        // Wave 25 Job A — the key input that produced the hit, so a
        // cleaned guide can be written back under it (see below).
        let cacheHitKeyInput: string | null = cachedGuide
          ? cacheKeyInput
          : null;
        if (!cachedGuide && topicCacheKeyInput) {
          cachedGuide = await getCached(
            "guide-generation",
            serviceTier,
            topicCacheKeyInput
          );
          if (cachedGuide) {
            cacheHitKind = "topic";
            cacheHitKeyInput = topicCacheKeyInput;
          }
        }
        // Wave 22 Job A — log the lookup outcome on EVERY
        // generation, hit or miss: the Dec 9 re-test's three misses
        // left no trace of WHY (the route only logged hits and
        // store failures). With the tier + both key fingerprints +
        // probe status on one line, the next re-test's logs show
        // whether the key differed between repeats (fingerprints
        // differ — the tier names why) or the shared tier was down
        // (sharedTierUp false, or a miss with no store failure
        // after generation 1).
        console.log("[/api/generate] cache lookup:", {
          tier,
          exactKeyFp: keyFingerprint(cacheKeyInput),
          topicKeyFp: topicCacheKeyInput
            ? keyFingerprint(topicCacheKeyInput)
            : null,
          hit: cacheHitKind,
          sharedTierUp: supabaseCacheStatus(),
        });
        // A cached guide at the 20-question floor serves as-is.
        // A THIN cached guide is NOT served thin: it becomes the
        // core below, so the repair/top-up passes grow it to the
        // floor first (a cache hit leaves ~48s of wall clock, so
        // the in-route top-up that a late core pass misses can run
        // here) and the grown guide is re-cached before it ships.
        // Serving the thin guide and relying on the client top-up
        // is what the Dec 8 re-test caught at 15 questions.
        //
        // Wave 25 Job A — the cached guide is CLEANED ON READ
        // before either branch is taken. The Wave 23 guard only
        // ran at generation time, so the Dec 9 re-test's "Cell
        // Division" repeat was served pre-fix content (tautological
        // checkpoint Q1, practice Q1, worksheet Q14, and a single
        // tautological glossary entry) even though a fresh "Krebs
        // Cycle" build was clean. decideCachedGuide sanitizes
        // first and judges the floor on the CLEANED count: a guide
        // that drops below 20 once cleaned takes the thin path
        // below (top-up refills it), never the serve path.
        let cachedCore: z.infer<typeof GenerateResultSchema> | null = null;
        if (cachedGuide) {
          const decision = decideCachedGuide(
            cachedGuide as z.infer<typeof GenerateResultSchema>
          );
          if (decision.action === "serve") {
            await recordGuideUse();
            // Write the cleaned copy back under the key that hit,
            // so the next repeat is already clean. Best-effort: a
            // store failure never fails the request — the guide
            // served here is clean regardless.
            if (decision.changed && cacheHitKeyInput) {
              const cleanStore = await setCached(
                "guide-generation",
                serviceTier,
                cacheHitKeyInput,
                decision.guide
              );
              if (
                cleanStore.supabaseStatus === "unavailable" ||
                cleanStore.supabaseStatus === "write-failed"
              ) {
                console.error(
                  "[/api/generate] cleaned cache store failed (shared tier):",
                  {
                    key: cacheHitKind,
                    keyFp: keyFingerprint(cacheHitKeyInput),
                    status: cleanStore.supabaseStatus,
                  }
                );
              }
            }
            console.log("[/api/generate] cache hit:", {
              kind: cacheHitKind,
              cleanedTautologies: decision.tautologiesRemoved,
            });
            progress.emit({
              type: "done",
              guide: decision.guide,
              cache: { hit: cacheHitKind, sharedTier: "served" },
            });
            progress.close();
            return;
          }
          console.log("[/api/generate] thin cache hit — topping up:", {
            kind: cacheHitKind,
            questions: countGuideQuestions(decision.guide).total,
            cleanedTautologies: decision.tautologiesRemoved,
          });
          cachedCore = decision.guide as z.infer<
            typeof GenerateResultSchema
          >;
        }
        const corePromise = (async (): Promise<{
      core: z.infer<typeof GenerateResultSchema> | null;
      modelUsed: LanguageModel | null;
      lastErr: unknown;
    }> => {
      // Thin cache hit (see above): no provider call — the cached
      // guide is the core, and the top-up pass below grows it to
      // the floor. modelUsed is null, so the repair pass (which
      // needs a serving model) is skipped by selectRepairModel.
      if (cachedCore) {
        return { core: cachedCore, modelUsed: null, lastErr: null };
      }
      let lastErr: unknown = null;
      // One pass per model in the chain: the for loop itself bounds the
      // walk to one attempt per model. An earlier version counted
      // attempts (full + simplified calls) against models.length, so a
      // few non-retryable failures burned the whole budget and the tail
      // of the chain — including the no-key safety net — was never
      // tried (2026-11-25: generation failed while untried providers
      // remained). The only early exit now is the wall clock.
      //
      // Two-tier caps (see lib/generationBudget.ts): the FIRST model
      // gets the long cap so a healthy full guide can finish exactly
      // as today; every later model gets a 20s cap — long enough for
      // a healthy provider to finish a full-shape guide (the old 12s
      // cap could not succeed even on a healthy provider, 2026-11-26
      // 12:33). The loop now breaks only under 2s remaining.
      //
      // When a full-shape attempt TIMES OUT, the chain moves straight
      // to the next model — NO simplified retry on the same model.
      // A timeout means the provider is hanging, not just slow: the
      // 2026-11-26 16:52 outage proved a simplified retry on the
      // same hanging model burns ~15s and times out again, and the
      // wall's scarcest resource is time. The simplified retry is
      // kept only for NON-timeout failures below (non-retryable
      // errors, where the model answered but the shape was wrong) —
      // a smaller shape on a model that answered may still land.
      // Other retryable errors (overload, billing, 4xx, bad JSON)
      // skip the simplified try too — a smaller shape on a broken
      // provider does not help — and the chain moves to the next
      // model. A non-retryable error keeps the old behaviour: one
      // simplified try on the same model, then move on.
      const trySimplified = async (
        model: LanguageModel,
        attemptNo: number
      ): Promise<{
        core: z.infer<typeof GenerateResultSchema> | null;
        salvaged: boolean;
      }> => {
        if (
          remainingMs(startedAt, GENERATE_WALL_CLOCK_MS) < MIN_REMAINING_MS
        )
          return { core: null, salvaged: false };
        progress.emit({
          type: "attempt-start",
          attempt: attemptNo,
          totalAttempts: models.length,
          model: modelLabel(model),
          shape: "simplified",
        });
        try {
          // Truncated output is salvaged by the wrapper (see
          // lib/safeGenerate.ts): a model that stops mid-JSON still
          // returns the guide it already wrote, minus the tail.
          const { object, salvaged } = await attemptWithService(
            "guide-generation",
            serviceTier,
            model,
            () =>
              generateObjectSafe({
                model,
                zodSchema: SimpleGenerateResultSchema,
                system: simplePrompt,
                messages: [{ role: "user", content }],
                maxTokens: 3072,
                maxRetries: 0,
                abortSignal: AbortSignal.timeout(
                  attemptTimeoutMs(
                    startedAt,
                    GENERATE_WALL_CLOCK_MS,
                    GENERATE_SIMPLE_ATTEMPT_MS
                  )
                ),
              }),
            { isRetryable: isRetryableProviderError }
          );
          progress.emit({
            type: "attempt-succeeded",
            attempt: attemptNo,
            totalAttempts: models.length,
            model: modelLabel(model),
            salvaged: salvaged ?? false,
          });
          return {
            core: {
              ...object,
              modules: (object.modules ?? []).map((m) => ({
                ...m,
                format: m.format ?? "mixed",
              })),
            } as z.infer<typeof GenerateResultSchema>,
            salvaged: salvaged ?? false,
          };
        } catch (simpleErr) {
          lastErr = simpleErr;
          logError(
            `[/api/generate] simplified-shape attempt failed (${modelLabel(model)}):`,
            simpleErr
          );
          progress.emit({
            type: "attempt-failed",
            attempt: attemptNo,
            totalAttempts: models.length,
            model: modelLabel(model),
            reason: isTimeoutError(simpleErr)
              ? "timeout"
              : isOverloadedError(simpleErr)
                ? "overloaded"
                : "error",
          });
          return { core: null, salvaged: false };
        }
      };

      // Dec 23 deep speed fix — HEDGED first attempts: the chain
      // used to pay a hanging primary's full cap (Gemini 17-25s)
      // before the backup even started. Now attempt 1 starts
      // immediately; if it has not landed in HEDGE_MS, attempt 2
      // (next provider) starts CONCURRENTLY and the first success
      // wins, aborting the loser. Remaining models run
      // sequentially as before. Worst case is bounded by the same
      // wall clock; typical case is the faster of two providers.
      const HEDGE_MS = 2500; // Wave 109: hedge sooner, 3 concurrent (Dec 27 all-5-fail)
      type AttemptOutcome = {
        core: z.infer<typeof GenerateResultSchema> | null;
        model: LanguageModel;
        index: number;
        err: unknown;
        aborted: boolean;
      };
      const attemptFull = async (
        i: number,
        external: AbortSignal
      ): Promise<AttemptOutcome> => {
        const model = models[i];
        const fullCapMs =
          i === 0 ? GENERATE_FIRST_ATTEMPT_MS : GENERATE_FULL_ATTEMPT_MS;
        progress.emit({
          type: "attempt-start",
          attempt: i + 1,
          totalAttempts: models.length,
          model: modelLabel(model),
          shape: "full",
        });
        try {
          const { object, salvaged } = await attemptWithService(
            "guide-generation",
            serviceTier,
            model,
            () =>
              generateObjectSafe({
                model,
                zodSchema: GenerateResultSchema,
                system: systemPromptFor(model),
                messages: [{ role: "user", content }],
                maxTokens: 5120,
                maxRetries: 0,
                abortSignal: AbortSignal.any([
                  AbortSignal.timeout(
                    attemptTimeoutMs(
                      startedAt,
                      GENERATE_WALL_CLOCK_MS,
                      fullCapMs
                    )
                  ),
                  external,
                ]),
              }),
            // Hedge loser aborted by us is not a provider failure:
            // never feed it to the breaker/health record.
            { isRetryable: (err) => !external.aborted && isRetryableProviderError(err) }
          );
          progress.emit({
            type: "attempt-succeeded",
            attempt: i + 1,
            totalAttempts: models.length,
            model: modelLabel(model),
            salvaged: salvaged ?? false,
          });
          return { core: object, model, index: i, err: null, aborted: false };
        } catch (fullErr) {
          const aborted = external.aborted;
          if (!aborted) {
            lastErr = fullErr;
            logError(
              `[/api/generate] full-shape attempt failed (${modelLabel(model)}):`,
              fullErr
            );
            progress.emit({
              type: "attempt-failed",
              attempt: i + 1,
              totalAttempts: models.length,
              model: modelLabel(model),
              reason: isTimeoutError(fullErr)
                ? "timeout"
                : isOverloadedError(fullErr)
                  ? "overloaded"
                  : "error",
            });
          }
          return { core: null, model, index: i, err: fullErr, aborted };
        }
      };

      let nextIndex = 0;
      if (models.length > 0) {
        const controllers = models.map(() => new AbortController());
        const pending = new Map<number, Promise<AttemptOutcome>>();
        const startAttempt = (i: number) => {
          pending.set(i, attemptFull(i, controllers[i].signal));
          nextIndex = Math.max(nextIndex, i + 1);
        };
        startAttempt(0);
        // Wave 109: second provider starts immediately (independent
        // quota), third after HEDGE_MS if still pending — sequential
        // failover burned the 50s wall on hanging attempts Dec 27.
        if (models.length > 1) startAttempt(1);
        let hedgeTimer: ReturnType<typeof setTimeout> | null = null;
        if (models.length > 2) {
          hedgeTimer = setTimeout(() => {
            if (pending.size > 0 && nextIndex < 3) startAttempt(2);
          }, HEDGE_MS);
        }
        while (pending.size > 0) {
          const outcome = await Promise.race(pending.values());
          pending.delete(outcome.index);
          if (outcome.core) {
            if (hedgeTimer) clearTimeout(hedgeTimer);
            for (const c of controllers) c.abort();
            return { core: outcome.core, modelUsed: outcome.model, lastErr };
          }
          if (
            !outcome.aborted &&
            !isTimeoutError(outcome.err) &&
            !isRetryableProviderError(outcome.err)
          ) {
            const simple = await trySimplified(outcome.model, outcome.index + 1);
            if (simple.core) {
              if (hedgeTimer) clearTimeout(hedgeTimer);
              for (const c of controllers) c.abort();
              return { core: simple.core, modelUsed: outcome.model, lastErr };
            }
          }
          // A failure frees a slot: start the next untried model
          // immediately (still at most 3 concurrent).
          if (
            nextIndex < models.length &&
            remainingMs(startedAt, GENERATE_WALL_CLOCK_MS) >= MIN_REMAINING_MS
          ) {
            startAttempt(nextIndex);
          } else if (hedgeTimer && pending.size === 0) {
            clearTimeout(hedgeTimer);
          }
        }
        if (hedgeTimer) clearTimeout(hedgeTimer);
      }
      return { core: null, modelUsed: null, lastErr };
    })();

    const { core: coreResult, modelUsed, lastErr } = await corePromise;
    // Sanitize FIRST: strip any refusal / blank / broken content the
    // model produced, so the checks below judge the guide the student
    // would actually see — not the raw model output.
    let core = coreResult ? sanitizeGuide(coreResult) : null;
    // Wave 23 Job B — how many tautological items the scrub just
    // removed from the raw core (a question whose answer is just the
    // topic, a glossary entry that defines the topic by saying it is
    // the topic): named in the repair prompt below so the repair does
    // not re-add them. The count on the sanitized guide is always 0,
    // which is the point — the top-up pass refills the slots the
    // scrub opened with real questions.
    const tautologyRemoved = coreResult
      ? countTautologicalItems(coreResult)
      : 0;

    if (!core) {
      // Every model in the chain failed. The student gets one plain
      // message — never a single provider's raw error (2026-11-25: an
      // AI Gateway billing demand reached the student this way). The
      // real error is already in the server logs via logError. The
      // message is the same one the old JSON route returned; only
      // the transport changed (an `error` event, then the stream
      // closes — the client shows the message exactly as before).
      progress.emit({
        type: "error",
        message: isOverloadedError(lastErr)
          ? OVERLOADED_MESSAGE
          : "Failed to generate study material. Please try again.",
      });
      progress.close();
      return;
    }
    // The core guide landed — the self-check (and a possible repair)
    // is now running. This is a real milestone the popup can show.
    progress.emit({ type: "checking" });
    // Wave 43 Job R staged delivery: the sanitized core guide is
    // real, readable content NOW — stream it before the repair /
    // top-up passes so Module 1 is on screen while questions are
    // still generated (target: readable ~3s after extraction ends;
    // the core model call is the long pole, repair/top-up no longer
    // block first read). Moderation still gates the FINAL guide;
    // the partial is the same sanitized core the final is built
    // from, and the client replaces it on `done`.
    // Wave 43.1 — only stream the partial when Module 1 is real
    // readable teaching content. A core whose first module is
    // meta copy ("topic scope / required input") must not be
    // announced as "Module 1 is ready"; the repair pass below
    // (qualityIssues now flags meta copy) fixes it and the final
    // guide replaces the honest generating state.
    // Dec 23 speed-3: a usable core is the finish line for this
    // request. Repair (full-guide regeneration) and the in-route
    // top-up used to run AFTER this point and block the `done`
    // event for tens of seconds (preview totals 49/134/96s with
    // Module 1 ready at 17-35s). Now: usable core -> partial +
    // immediate done below; question top-up (retrying client loop
    // -> /api/more-practice) and finishing sections (/api/enrich)
    // run in the background on the client and merge in. Repair /
    // in-route top-up only run when the core is NOT usable
    // (meta copy / moderation), where shipping it would be wrong.
    const usableCore =
      moduleOnePreviewReady(core) &&
      moderateText(JSON.stringify(core), tier).ok;
    if (usableCore) {
      progress.emit({
        type: "partial-guide",
        guide: core,
        modules: core.modules?.length ?? 0,
        questions: countGuideQuestions(core).total,
      });
    }

    // Cheap self-check: a guide that came back missing required parts
    // or failing a quality rule is repaired once instead of shipped
    // thin. This only triggers on a genuinely broken or low-quality
    // result (see missingParts / qualityIssues) — a small guide for a
    // small input is left alone. The repair regenerates the whole guide
    // with a prompt naming exactly what was missing or wrong, on the
    // model that already answered — or, when that model is
    // Pollinations, on the next provider in the chain (Pollinations'
    // free tier allows 1 reply per 45s per IP, so a same-model retry
    // seconds later almost always fails — see below); the repaired
    // guide is kept only when it has strictly fewer problems than the
    // original (or none at all) — the repair never fails the request
    // and never ships a worse guide. The repair only starts when the
    // core landed early enough (see GENERATE_REPAIR_AFTER_MS) and its
    // abort is cut to the wall clock remaining, so the request still
    // finishes in time.
    const checkOpts = {
      extractConcepts: !!extractConcepts,
      includeQuiz: !!includeQuiz,
      studyHours: hours,
    };
    const missing = missingParts(core, checkOpts);
    const quality = qualityIssues(core, checkOpts);
    const problemCount = missing.length + quality.length;
    // Which model runs the repair: the serving model — EXCEPT when the
    // serving model is Pollinations, when it is the NEXT provider in
    // the chain (Pollinations' free tier allows 1 reply per 45s per
    // IP, so a same-model retry seconds later almost always fails;
    // see lib/repairModel.ts). Null means no repair — the original
    // is kept, exactly as when a repair fails. The repair is also
    // skipped when the model that would run it is Cohere (it has
    // timed out on every full-shape attempt in the live logs, so a
    // repair there burns ~15s and never lands — see
    // lib/repairModel.ts, 2026-11-28 SPEED RULE).
    const repairModel = selectRepairModel(models, modelUsed);
    // Dec 23 speed: a full-guide repair (15-20s) is the wrong tool
    // when the ONLY problems are question counts — the top-up pass
    // below fixes those in one small call. Repair only structural
    // or quality problems.
    const countOnlyProblems =
      quality.length === 0 &&
      missing.every((m) =>
        /question|curveball|application questions/.test(m)
      );
    if (
      !usableCore &&
      problemCount > 0 &&
      !countOnlyProblems &&
      repairModel &&
      Date.now() - startedAt < GENERATE_REPAIR_AFTER_MS
    ) {
      // The repair minimum follows the study time, so a short-session
      // guide is not "repaired" into a long one.
      const minModules = repairMinModules(hours);
      const problems = [...missing, ...quality].join("; ");
      // Wave 23 Job B — when the scrub removed tautological padding
      // from the core, say so in the repair prompt: otherwise the
      // repair regenerates the same padding, the scrub drops it
      // again, and the top-up is the only thing left standing.
      const tautologyNote =
        tautologyRemoved > 0
          ? ` ${tautologyRemoved} padding item${tautologyRemoved === 1 ? "" : "s"} (a question whose answer is just the topic itself, or a glossary entry that defines the topic by saying it is the topic) were removed — never write a question whose answer is just the topic itself, or that can only be answered by naming the topic, and never define a term by saying it is the topic.`
          : "";
      const repairPrompt = `${systemPromptFor(repairModel)} IMPORTANT — REPAIR: a previous attempt at this guide came back with these problems: ${problems}.${tautologyNote} Regenerate the COMPLETE guide from the supplied material, making sure it includes at least ${minModules} module${minModules === 1 ? "" : "s"} with at least 2 concepts each, targeted practice for every concept, at least 20 questions in total across practice problems, quiz questions, and curveball questions (two practice problems per concept is the minimum — never a guide with fewer than 20 questions),${extractConcepts ? " a non-empty keyConcepts list," : ""}${includeQuiz ? " the quiz," : ""} and the full studyGuide Markdown. Every concept needs a workedExample with a REAL NUMERIC CALCULATION: the problem states real numbers from the topic, at least one step shows the arithmetic written out (for example 2,000 × 60 = 120,000), and the answer is the computed result with its unit. Use quantities from the topic itself, with their units — never bare small-number arithmetic like 3+5=8. A time range, a vague count, or the word 'Calculate' with no numbers does NOT count. Every question is open-ended free-response with a step rubric; no options, no True/False. Keep the same depth and quality standard as a normal generation.`;
      try {
        progress.emit({
          type: "repair-start",
          model: modelLabel(repairModel),
        });
        const { object } = await attemptWithService(
          "guide-generation",
          serviceTier,
          repairModel,
          () =>
            generateObjectSafe({
              model: repairModel,
              zodSchema: GenerateResultSchema,
              system: repairPrompt,
              messages: [{ role: "user", content }],
              maxTokens: 8192,
              maxRetries: 0,
              abortSignal: AbortSignal.timeout(
                attemptTimeoutMs(
                  startedAt,
                  GENERATE_WALL_CLOCK_MS,
                  GENERATE_REPAIR_ATTEMPT_MS
                )
              ),
            }),
          { isRetryable: isRetryableProviderError }
        );
        const repaired = sanitizeGuide(object);
        const repairedProblems =
          missingParts(repaired, checkOpts).length +
          qualityIssues(repaired, checkOpts).length;
        const improved = repairedProblems < problemCount;
        if (improved) {
          core = repaired;
        } else {
          logError(
            "[/api/generate] repair not better, keeping original:",
            { before: problemCount, after: repairedProblems, problems }
          );
        }
        progress.emit({ type: "repair-done", improved });
      } catch (repairErr) {
        progress.emit({ type: "repair-done", improved: false });
        logError(
          `[/api/generate] repair attempt failed (${modelLabel(repairModel)}), keeping original:`,
          repairErr
        );
      }
    }

    // Question top-up pass (Dec 5 fix — live failure: a real
    // Photosynthesis guide shipped with 4 practice questions / 13
    // distinct total because the repair above never runs on the
    // Pollinations-served path and its prompt never restated the
    // floor). The floor is ENFORCED here, not just checked: when the
    // guide is still below 20 questions after the repair attempt —
    // or when no repair ran at all — a model is asked for exactly
    // the missing number of fresh multiple-choice questions on the
    // guide's own concepts, and they are appended (quiz first, then
    // targeted practice, then a section checkpoint — see
    // lib/questionTopUp.ts). The pass only starts with at least 12s
    // of wall clock left and each attempt is capped at 10s, so it
    // can never push the request past Vercel's 60s kill; it tries at
    // most two providers (never Pollinations — 1 reply/45s per IP —
    // never Cohere — it has never completed a full-shape guide).
    // When the pass cannot add enough, the guide still ships with
    // its honest questionNote below — never a fake count.
    if (
      !usableCore &&
      missingGuideQuestionsForTest(core) > 0 &&
      remainingMs(startedAt, GENERATE_WALL_CLOCK_MS) >= TOP_UP_MIN_REMAINING_MS
    ) {
      // Non-null local for the loop: assigning back to `core` inside
      // the for loop would widen its narrowed type (loop back-edge)
      // and break the response code below, so the loop works on this
      // copy and hands it back once.
      let topUpGuide = core;
      const topUpCandidates = selectTopUpModels(models, modelUsed);
      // Wave 23 Job B — batched (see /api/more-practice): the old
      // code asked for ALL missing questions (up to 17) in ONE call
      // with maxTokens 3072, which truncates (~180-250 tokens per
      // MCQ, so 17 need ~3,500-4,000) and fails the same way on
      // both models — the guide ships thin even though the pass
      // ran. Batches of at most 6 fit comfortably; a batch that
      // places nothing stops the loop instead of retrying
      // identically, and the client-side top-up after generation
      // fills whatever the wall clock did not allow here.
      const maxTopUpRounds =
        topUpBatchSizes(missingGuideQuestionsForTest(topUpGuide)).length + 10;
      // Dec 20 fix: same defect as /api/more-practice — only the
      // first two candidates were tried and the first zero batch
      // ended the pass, so a quota-bound primary + unusable second
      // candidate shipped a thin guide while later backups sat
      // untried. Try every candidate (rotated), over-ask by 2,
      // name rejected stems, tolerate 2 zero batches — the wall
      // clock checks below still bound the whole pass.
      const rejectedStems: string[] = [];
      let zeroBatchStreak = 0;
      for (let round = 0; round < maxTopUpRounds; round++) {
        const stillMissing = missingGuideQuestionsForTest(topUpGuide);
        if (stillMissing === 0) break;
        if (
          remainingMs(startedAt, GENERATE_WALL_CLOCK_MS) < TOP_UP_MIN_REMAINING_MS
        )
          break;
        const needed = Math.min(8, stillMissing + 2);
        let placedInBatch = 0;
        const rotatedCandidates =
          topUpCandidates.length > 1
            ? [
                ...topUpCandidates.slice(round % topUpCandidates.length),
                ...topUpCandidates.slice(0, round % topUpCandidates.length),
              ]
            : topUpCandidates;
        for (const topUpModel of rotatedCandidates) {
          if (
            remainingMs(startedAt, GENERATE_WALL_CLOCK_MS) < TOP_UP_MIN_REMAINING_MS
          )
            break;
          try {
            progress.emit({
              type: "topup-start",
              model: modelLabel(topUpModel),
              questionsSoFar: countGuideQuestions(topUpGuide).total,
            });
            const { system, user } = topUpPrompt(topUpGuide, needed, {
              avoidQuestions: rejectedStems,
            });
            // Wave 10: the top-up questions are generated after the core
            // guide, so they need the same tier wording — otherwise a
            // K–2 guide gains high-school-worded questions at the end.
            const tieredSystem = `${system} ${tierNote}`;
            const { object } = await attemptWithService(
              "guide-generation",
              serviceTier,
              topUpModel,
              () =>
                generateObjectSafe({
                  model: topUpModel,
                  zodSchema: TopUpQuestionsSchema,
                  system: tieredSystem,
                  messages: [{ role: "user", content: user }],
                  maxTokens: 3072,
                  maxRetries: 0,
                  abortSignal: AbortSignal.timeout(
                    attemptTimeoutMs(
                      startedAt,
                      GENERATE_WALL_CLOCK_MS,
                      TOP_UP_ATTEMPT_MS
                    )
                  ),
                }),
              { isRetryable: isRetryableProviderError }
            );
            const placed = appendTopUpQuestions(topUpGuide, object.questions ?? [], {
              includeQuiz: !!includeQuiz,
            });
            if (placed.added > 0) {
              topUpGuide = placed.guide;
              placedInBatch = placed.added;
              console.log("[/api/generate] question top-up added:", {
                added: placed.added,
                placed: placed.placed,
                total: countGuideQuestions(topUpGuide).total,
              });
              break;
            }
            // Nothing placeable: remember the stems so the next
            // attempt is told not to repeat them, then fall
            // through to the next candidate.
            for (const q of object.questions ?? []) {
              if (q?.question) rejectedStems.push(q.question);
            }
          } catch (topUpErr) {
            logError(
              `[/api/generate] question top-up failed (${modelLabel(topUpModel)}), keeping short guide:`,
              topUpErr
            );
          }
        }
        progress.emit({
          type: "topup-done",
          added: placedInBatch,
          questionsSoFar: countGuideQuestions(topUpGuide).total,
        });
        if (placedInBatch === 0) {
          zeroBatchStreak += 1;
          if (zeroBatchStreak >= 2) break;
        } else {
          zeroBatchStreak = 0;
        }
      }
      core = topUpGuide;
    }

    // Study-time scaling enforcement (Dec 5, Wave 3): the prompt
    // states the target size, but the model may still overshoot — so
    // the delivered guide is trimmed to the session's target here,
    // after the repair and top-up passes have had their chance.
    // Floors always win: the trim never drops the guide below its
    // depth floor or the 20-question floor, so a short session keeps
    // a complete guide even when the trim cannot reach the target.
    const trimmedCore = trimGuideToStudyTime(core, hours);
    if (trimmedCore !== core) {
      console.log("[/api/generate] study-time trim applied:", {
        studyHours: hours,
        modulesBefore: core.modules?.length ?? 0,
        modulesAfter: trimmedCore.modules?.length ?? 0,
        questionsAfter: countGuideQuestions(trimmedCore).total,
      });
      core = trimmedCore;
    }

    // "Given resources" — the materials the teacher gave for the unit:
    // the files uploaded with this generation. Read from the request
    // the form already sends (an explicit `files` array when present,
    // otherwise the `--- From file: <name> ---` markers in the text
    // plus the uploaded images). Names/kinds only — file contents are
    // never stored. Empty when nothing was uploaded, so the section
    // simply does not render. The saved guide carries this field, so
    // it survives reloads and shows on the standalone guide page.
    const givenResources = parseGivenResources({ text, images, files });
    // Wave 42 — honest per-concept attribution: a multi-photo guide
    // must not cite the first photo on every concept (chunked
    // extraction has no per-photo boundaries). Normalise refs
    // against the real uploaded resources before responding.
    if (core.modules) {
      core = {
        ...core,
        modules: normalizeConceptSourceRefs(core.modules, givenResources),
      };
    }

    // Sanitize the assembled guide once more: the enrichment pass
    // (objectives, cheat sheet, applications, FAQ, final review) now
    // runs in /api/enrich AFTER this response lands, so the finishing
    // sections are empty here — the client merges them in when they
    // arrive. The core guide is complete without them, and the UI
    // already omits empty sections (the same state as when the old
    // in-route enrichment pass failed).
    const response = sanitizeGuide({
      topicType: core.topicType,
      languageCode: core.languageCode,
      guideTitle: core.guideTitle,
      studyGuide: core.studyGuide,
      summary: core.summary,
      studyHours: hours,
      givenResources: givenResources.length > 0 ? givenResources : undefined,
      keyTerms: core.keyTerms ?? [],
      keyConcepts: core.keyConcepts ?? [],
      modules: core.modules ?? [],
      quiz: includeQuiz ? core.quiz ?? [] : undefined,
      curveballQuestions: core.curveballQuestions ?? [],
      objectives: [],
      cheatSheet: undefined,
      realWorldApplications: [],
      faq: [],
      finalReview: undefined,
    });
    // Honest question-floor label: when the guide is still below 20
    // questions after the repair attempt, the client shows this next
    // to the guide instead of presenting it as complete. It is
    // attached AFTER sanitizeGuide (it is UI metadata, not guide
    // content) and travels on the same `done` event as the guide.
    const questionNote = questionFloorNote(response, countAutoGradeableQuestions(response));
    const doneGuide = questionNote ? { ...response, questionNote } : response;
    // Batch 4, B8 — moderation gate: check the finished guide before
    // it reaches the student. A flagged guide is refused honestly
    // instead of being saved/shown (the same error event the client
    // already handles for generation failures).
    const moderation = moderateText(JSON.stringify(doneGuide), tier);
    if (!moderation.ok) {
      // Wave 31 Job F — log the refusal server-side: the Dec 10
      // re-test's "Cell Division" repeat failed twice with the
      // flag error and the Vercel logs showed no cleanedTautologies
      // line and nothing else — a flagged guide is never cached,
      // so a repeat never reaches a cache-hit log, and this branch
      // logged nothing at all. The reason + matched term (never
      // guide content) is what the next re-test needs to tell a
      // real violation from a filter false positive at a glance.
      // The cleanedTautologies line itself is emitted in code on
      // the cache-hit paths (above) — its absence here means the
      // request never hit the cache, not that the log line is
      // missing; that is a Vercel log-retention/filter question
      // for a hit that did happen, not a code bug.
      console.error("[/api/generate] guide refused by content check:", {
        reason: moderation.reason,
        matched: moderation.matched,
        tier,
        topic: topicFromTitle(doneGuide.guideTitle ?? ""),
      });
      progress.emit({
        type: "error",
        message:
          "This guide couldn't be built — StudySMART's content check flagged something in it. Please try again, or try different wording.",
      });
      progress.close();
      return;
    }
    // The finished guide travels as the final stream event — the
    // same object the old route returned as JSON. The client
    // resolves when this event arrives. Store it in the Guide AI's
    // cache first, so an identical request next time never calls a
    // provider.
    // Wave 21 Job A: the store result is checked — the Dec 8
    // re-test's repeat missed with no signal at all, because the
    // shared-tier write used to fail silently. A failed shared-tier
    // store is logged here (the memory tier still holds the guide
    // for this instance), so a repeat that misses on another
    // instance leaves a trace in the server logs.
    const exactStore = await setCached("guide-generation", serviceTier, cacheKeyInput, doneGuide);
    if (exactStore.supabaseStatus === "unavailable" || exactStore.supabaseStatus === "write-failed") {
      console.error("[/api/generate] guide cache store failed (shared tier):", {
        key: "exact",
        exactKeyFp: keyFingerprint(cacheKeyInput),
        status: exactStore.supabaseStatus,
      });
    }
    // Topic-level key (Wave 16 Job C): also store the guide under
    // its title's topic, so a later short retype of the same topic
    // ("Water Cycle") finds it without rebuilding. Built through
    // the same buildTopicCacheKeyInput as the lookup side (Wave 19
    // Job A), so the two can never drift apart; the topic is
    // canonicalised there ("The Water Cycle Study Guide" ->
    // "water cycle"), and images/files are left out, so an
    // upload-derived guide is found by a typed repeat of its
    // topic. The topic key is ALWAYS written when the guide has a
    // topic — even when the topic equals the request text — because
    // it is not the same key as the exact key above (no
    // images/files), and a later repeat without those attachments
    // still needs to find it.
    const guideTopic = topicFromTitle(doneGuide.guideTitle ?? "");
    if (guideTopic) {
      const storedTopicKey = buildTopicCacheKeyInput(
        keyFields,
        guideTopic
      );
      if (storedTopicKey) {
        const topicStore = await setCached(
          "guide-generation",
          serviceTier,
          storedTopicKey,
          doneGuide
        );
        if (topicStore.supabaseStatus === "unavailable" || topicStore.supabaseStatus === "write-failed") {
          console.error("[/api/generate] guide cache store failed (shared tier):", {
            key: "topic",
            topicKeyFp: keyFingerprint(storedTopicKey),
            status: topicStore.supabaseStatus,
          });
        }
      }
    }
    // The guide landed — only now is the use counted, so a failed
    // generation never eats quota.
    await recordGuideUse();
    progress.emit({
      type: "done",
      guide: doneGuide,
      // Wave 22 Job A — the cache outcome travels with the guide,
      // so a re-test can read hit/miss + shared-tier store status
      // from the browser's network tab (the `done` event) instead
      // of needing Vercel log access. `hit` is non-null only on
      // the thin-cache-hit path above (a full hit returns earlier);
      // the shared-tier status is the exact-key store's, the key a
      // repeat looks up first.
      cache: { hit: cacheHitKind, sharedTier: exactStore.supabaseStatus },
    });
    progress.close();
    } catch (err) {
      // A bug inside run() after the stream started: surface it as
      // an `error` event, never a hung stream.
      logError("[/api/generate] error:", err);
      progress.emit({
        type: "error",
        message: "Failed to generate study material. Please try again.",
      });
      progress.close();
    }
    };
    // Last-resort guard: run() already catches everything, but a
    // rejection here would otherwise leave the stream open forever.
    // The Guide AI's queue slot is released when run() settles.
    void run()
      .catch((err) => {
        logError("[/api/generate] unexpected stream error:", err);
        progress.emit({
          type: "error",
          message: "Failed to generate study material. Please try again.",
        });
        progress.close();
      })
      .finally(() => slot.release());
    return new Response(progress.stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (err) {
    const busy = serviceErrorResponse(err);
    if (busy) return busy;
    logError("[/api/generate] error:", err);
    return NextResponse.json(
      { error: "Failed to generate study material. Please try again." },
      { status: 500 }
    );
  }
}
