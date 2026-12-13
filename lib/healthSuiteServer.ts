/**
 * Wave 48 Part A — server diagnostic runner for /admin/health.
 *
 * Runs the 8 REAL checks in lib/healthSuite.ts in parallel, each
 * with its own timeout, and reports PASS / FAIL / NOT-CONNECTED with
 * the latency it actually took and an honest detail of what ran.
 *
 * Honesty contract:
 *  - Unit-level checks (guide engine, arena, calculator, codes,
 *    music math) say they are unit-level. No AI generation, no live
 *    charge, no email is ever faked by this runner.
 *  - Stripe: no secret key → NOT-CONNECTED (never PASS). A live-mode
 *    key → NOT-CONNECTED too: the diagnostic refuses to create live
 *    checkout sessions. Only a sk_test key gets the real
 *    create + expire round-trip.
 *  - Realtime: no Supabase env → NOT-CONNECTED. With env, a real
 *    channel subscribe + broadcast self round-trip must echo back.
 *  - A check that throws or times out is a FAIL with the reason,
 *    never a silent pass.
 *
 * Server-only: imports node:fs and server libs. Never import this
 * from client code — the page uses lib/healthSuite.ts types only.
 */

import { stat } from "node:fs/promises";
import { join } from "node:path";
import {
  HEALTH_CHECKS,
  healthCheckInfo,
  summarizeChecks,
  type DiagnosticReport,
  type HealthCheckId,
  type HealthCheckResult,
  type HealthStatus,
  type HealthSubCheck,
} from "./healthSuite";
import { resolvePlanFromRows } from "./planServer";
import {
  OAUTH_PROVIDERS,
  isOAuthProviderEnabled,
  oauthProviderStatus,
} from "./authProviders";
import {
  MIN_GUIDE_QUESTIONS,
  countGuideQuestions,
  meetsQuestionFloor,
  type CountableGuide,
} from "./questionCount";
import {
  STUDY_HOURS_OPTIONS,
  depthFloor,
  studyTimeTarget,
} from "./studyTime";
import {
  IMAGE_COMPRESSION_STEPS,
  chunkByCharBudget,
  pickCompressionStep,
} from "./imageUploadBatch";
import {
  lockConceptSelection,
  type ArenaConcept,
} from "./arenaConcepts";
import {
  REALM_BY_ID,
  REALM_CATALOG,
  REALM_IDS,
  validateRealmQuestionCount,
} from "./arenaRealms";
import { answersEquivalent } from "./answerEquivalence";
import {
  detectParameters,
  evaluateExpression,
  sampleFunction,
} from "./calculator";
import {
  SCORE_WEIGHTS,
  computeOverallScore,
  frequencyToNearestNote,
  pitchScoreFromCents,
} from "./musicStudio";
import { validateVideoSummary } from "./videoHub";
import {
  getStripe,
  handleStripeWebhookEvent,
  isStripeConfigured,
  isStripeWebhookConfigured,
  scholarSessionParams,
  verifyWebhookEvent,
  type WebhookDeps,
} from "./checkout";
import { detectCodePrefix } from "./familyPlan";
import { parseRoleCode, roleForAliasCode } from "./roleCodes";
import { SCHOLAR_CODE_RE, isScholarCodeFormat } from "./scholarCodes";
import { classifyFamilyCode } from "./familyCodes";
import {
  buildClassJoinUrl,
  classCodeFromQueryParam,
} from "./classCodeQr";
import {
  PILOT_DAYS,
  TYPE_PREFIX,
  daysRemaining,
  generatePilotSet,
  isPilotExpired,
  pilotExpiresAt,
} from "./masterAccessCodes";
import {
  DEFAULT_STUDY_MODE_SETTINGS,
  calculatorPermissionFor,
  locksFromSettings,
} from "./studyMode";
import { familyCallChannel } from "./familyPortal";
import {
  getSupabase,
  getSupabaseServiceRole,
  isSupabaseConfigured,
} from "./supabase";
import {
  WIFI_GRACE_MS,
  createAutosaveStore,
} from "./studyModeAutosave";

export type DiagnosticOptions = {
  /** Override every per-check timeout (tests). */
  timeoutMsPerCheck?: number;
  /** Directory holding walkthrough.mp4 etc. Default: <cwd>/public. */
  publicDir?: string;
  /** Clock override for the plan/pilot checks. Default: now. */
  now?: Date;
};

/** Per-check timeouts: unit checks are instant; network checks get room. */
export const HEALTH_CHECK_TIMEOUTS_MS: Record<HealthCheckId, number> = {
  "auth-plan": 3_000,
  "guide-engine": 3_000,
  arena: 3_000,
  calculator: 3_000,
  "music-video": 3_000,
  stripe: 8_000,
  codes: 3_000,
  realtime: 6_000,
};

// ---------------------------------------------------------------------------
// Sub-check collector: each check records what it actually asserted.
// ---------------------------------------------------------------------------

type Collector = {
  subchecks: HealthSubCheck[];
  /** Record an assertion; returns ok so callers can branch on it. */
  check: (name: string, ok: boolean, detail: string) => boolean;
  /** Record a piece that could not run (system not connected). */
  skipped: (name: string, detail: string) => void;
  failures: () => HealthSubCheck[];
};

function makeCollector(): Collector {
  const subchecks: HealthSubCheck[] = [];
  return {
    subchecks,
    check(name, ok, detail) {
      subchecks.push({ name, ok, detail });
      return ok;
    },
    skipped(name, detail) {
      subchecks.push({ name, ok: null, detail });
    },
    failures() {
      return subchecks.filter((s) => s.ok === false);
    },
  };
}

type CheckOutcome = {
  status: HealthStatus;
  detail: string;
  subchecks: HealthSubCheck[];
};

/**
 * Default verdict from a collector: any failed sub-check → FAIL;
 * otherwise PASS with the caller's summary. Checks whose external
 * system is missing return NOT-CONNECTED explicitly instead.
 */
function verdict(c: Collector, passDetail: string): CheckOutcome {
  const failures = c.failures();
  if (failures.length > 0) {
    return {
      status: "FAIL",
      detail: `${failures.length} sub-check(s) failed: ${failures
        .map((f) => f.name)
        .join("; ")}.`,
      subchecks: c.subchecks,
    };
  }
  return { status: "PASS", detail: passDetail, subchecks: c.subchecks };
}

const DAY_MS = 24 * 60 * 60 * 1000;

// ---------------------------------------------------------------------------
// 1. Auth & default-to-free
// ---------------------------------------------------------------------------

function checkAuthPlan(now: Date): CheckOutcome {
  const c = makeCollector();
  c.check(
    "no rows resolve to Free",
    resolvePlanFromRows(null, [], now) === "free",
    "resolvePlanFromRows(null, []) === 'free' — default-to-free holds"
  );
  c.check(
    "active Scholar subscription resolves to scholar",
    resolvePlanFromRows({ plan: "scholar", status: "active" }, [], now) ===
      "scholar",
    "subscriptions row plan=scholar status=active"
  );
  c.check(
    "active School subscription resolves to school",
    resolvePlanFromRows({ plan: "school", status: "active" }, [], now) ===
      "school",
    "subscriptions row plan=school status=active"
  );
  c.check(
    "family profile stamp resolves to family",
    resolvePlanFromRows(null, [], now, { profilePlan: "family" }) ===
      "family",
    "profiles.plan='family' (Wave 45)"
  );
  c.check(
    "active family-group seat resolves to family",
    resolvePlanFromRows(null, [], now, { familyGroupActive: true }) ===
      "family",
    "familyGroupActive seat check"
  );
  c.check(
    "cancelled subscription falls back to Free",
    resolvePlanFromRows({ plan: "scholar", status: "cancelled" }, [], now) ===
      "free",
    "status=cancelled never grants a plan"
  );
  c.check(
    "approved membership on active school resolves to school",
    resolvePlanFromRows(
      null,
      [{ schoolSubscriptionStatus: "active" }],
      now
    ) === "school",
    "school_memberships + schools.subscription_status='active'"
  );
  const pilotStarted = new Date(now.getTime() - 1 * DAY_MS).toISOString();
  c.check(
    "membership on a running pilot resolves to school",
    resolvePlanFromRows(
      null,
      [
        {
          schoolSubscriptionStatus: "pilot",
          pilotRedeemedAt: pilotStarted,
        },
      ],
      now
    ) === "school",
    "pilot redeemed 1 day ago, inside the 30-day clock"
  );
  const pilotExpired = new Date(now.getTime() - 31 * DAY_MS).toISOString();
  c.check(
    "expired pilot membership reverts to Free",
    resolvePlanFromRows(
      null,
      [
        {
          schoolSubscriptionStatus: "pilot",
          pilotRedeemedAt: pilotExpired,
        },
      ],
      now
    ) === "free",
    "pilot redeemed 31 days ago — past the 30-day clock, back to Free limits"
  );

  // OAuth providers: configured-or-honest-not-connected, never fake.
  const google = OAUTH_PROVIDERS.find((p) => p.id === "google");
  c.check(
    "Google provider is registered with its env flag",
    Boolean(google) && google?.envFlag === "NEXT_PUBLIC_OAUTH_GOOGLE_ENABLED",
    google
      ? `OAUTH_PROVIDERS google → ${google.envFlag}`
      : "google missing from OAUTH_PROVIDERS"
  );
  c.check(
    "unset flag reads not-connected (never assumed working)",
    oauthProviderStatus("google", {} as unknown as NodeJS.ProcessEnv) ===
      "not-connected" &&
      !isOAuthProviderEnabled("google", {} as unknown as NodeJS.ProcessEnv),
    "oauthProviderStatus('google', {}) === 'not-connected'"
  );
  c.check(
    "only the exact string 'true' enables a provider",
    oauthProviderStatus("google", {
      NEXT_PUBLIC_OAUTH_GOOGLE_ENABLED: "true",
    } as unknown as NodeJS.ProcessEnv) === "ready" &&
      oauthProviderStatus("google", {
        NEXT_PUBLIC_OAUTH_GOOGLE_ENABLED: "1",
      } as unknown as NodeJS.ProcessEnv) === "not-connected",
    "'true' → ready; '1' → not-connected"
  );
  const liveGoogle = oauthProviderStatus("google");
  return verdict(
    c,
    `Plan resolution unit-checked against lib/planServer resolvePlanFromRows (Free default, scholar/school/family, expired pilot → Free). Google OAuth in this environment: ${liveGoogle}${
      liveGoogle === "not-connected"
        ? " — the button honestly shows not-connected until a parent enables it in Supabase and sets the flag"
        : " (flag set; provider enablement itself lives in the Supabase dashboard)"
    }. No sign-in was attempted.`
  );
}

// ---------------------------------------------------------------------------
// 2. Guide engine (unit-level — no AI generation)
// ---------------------------------------------------------------------------

function syntheticGuide(total: number, curveball = 2): CountableGuide {
  // Spread questions across every bucket countGuideQuestions reads:
  // practice, module checkpoint, standalone quiz, final review,
  // curveball (the Application questions).
  const q = (label: string, n: number) =>
    Array.from({ length: n }, (_, i) => ({ question: `${label} ${i + 1}?` }));
  const rest = total - curveball;
  const practice = Math.ceil(rest / 2);
  const checkpoint = Math.floor(rest / 4);
  const quiz = Math.floor(rest / 8);
  const finalReview = rest - practice - checkpoint - quiz;
  return {
    modules: [
      {
        practice: [{ problems: q("Practice", practice) }],
        checkpoint: { questions: q("Checkpoint", checkpoint) },
      },
    ],
    quiz: q("Quiz", quiz),
    finalReview: { questions: q("Final review", finalReview) },
    curveballQuestions: q("Application", curveball),
  };
}

function checkGuideEngine(): CheckOutcome {
  const c = makeCollector();
  const guide20 = syntheticGuide(20);
  const breakdown = countGuideQuestions(guide20);
  c.check(
    "20-question synthetic guide meets the floor",
    breakdown.total === 20 && meetsQuestionFloor(guide20),
    `countGuideQuestions total=${breakdown.total} (practice ${breakdown.practice} + checkpoint ${breakdown.moduleQuiz} + quiz ${breakdown.quiz} + finalReview ${breakdown.finalReview} + curveball ${breakdown.curveball}), floor=${MIN_GUIDE_QUESTIONS}`
  );
  c.check(
    "Application (curveball) questions are counted",
    breakdown.curveball === 2,
    `curveball bucket=${breakdown.curveball} of the 20 — application questions count toward the floor`
  );
  const guide19 = syntheticGuide(19);
  c.check(
    "19-question guide fails the floor",
    countGuideQuestions(guide19).total === 19 && !meetsQuestionFloor(guide19),
    "one short of 20 is honestly short — never rounded up"
  );
  c.check(
    "empty/missing guide counts zero",
    countGuideQuestions(null).total === 0 &&
      countGuideQuestions({}).total === 0 &&
      !meetsQuestionFloor(undefined),
    "countGuideQuestions(null/{}) === 0"
  );

  // Study-time scaling must be monotonic: longer session, never less depth.
  const durations = STUDY_HOURS_OPTIONS.filter((o) => o !== "No set time");
  let floorsMonotonic = true;
  let prevFloor = -1;
  for (const option of durations) {
    const floor = depthFloor(option);
    const size = floor.minModules * 100 + floor.minConcepts;
    if (size < prevFloor) floorsMonotonic = false;
    prevFloor = size;
  }
  c.check(
    "depthFloor scales monotonically with study time",
    floorsMonotonic &&
      depthFloor("5 hours").minModules >= depthFloor("30 minutes").minModules,
    durations
      .map((o) => `${o}: ≥${depthFloor(o).minModules} modules/≥${depthFloor(o).minConcepts} concepts`)
      .join("; ")
  );
  let targetsMonotonic = true;
  let prevTarget = -1;
  for (const option of durations) {
    const target = studyTimeTarget(option);
    if (!target || target.maxConcepts < prevTarget) {
      targetsMonotonic = false;
    } else {
      prevTarget = target.maxConcepts;
    }
  }
  c.check(
    "studyTimeTarget scales monotonically; 'No set time' has no target",
    targetsMonotonic && studyTimeTarget("No set time") === null,
    durations
      .map((o) => `${o}: ≤${studyTimeTarget(o)?.maxConcepts} concepts`)
      .join("; ") + "; No set time: null (no trim)"
  );

  // Image batching bounds.
  const firstFit = pickCompressionStep([500_000]);
  const secondFit = pickCompressionStep([900_000, 500_000]);
  const noneFit = pickCompressionStep(
    IMAGE_COMPRESSION_STEPS.map(() => 900_000)
  );
  const untried = pickCompressionStep([]);
  c.check(
    "pickCompressionStep picks the first fitting step",
    firstFit.fits &&
      firstFit.index === 0 &&
      secondFit.fits &&
      secondFit.index === 1 &&
      untried.index === 0 &&
      !untried.fits,
    `fits at step 0 → index 0; over then fits → index 1; nothing tried → index 0 not-yet-fit`
  );
  c.check(
    "pickCompressionStep bottoms out at the smallest step",
    !noneFit.fits &&
      noneFit.index === IMAGE_COMPRESSION_STEPS.length - 1 &&
      noneFit.step.maxLongEdge ===
        IMAGE_COMPRESSION_STEPS[IMAGE_COMPRESSION_STEPS.length - 1]
          .maxLongEdge,
    `all steps over target → last step (${noneFit.step.maxLongEdge}px, q${noneFit.step.quality}), fits=false — still sent, server names the file if too large`
  );
  const sizes = [400, 400, 400, 50, 2_000, 10];
  const batches = chunkByCharBudget(sizes, (n) => n, 1_000);
  const flattened = batches.flat();
  const withinBudget = batches.every(
    (b) =>
      b.reduce((sum, n) => sum + n, 0) <= 1_000 ||
      (b.length === 1 && b[0] > 1_000)
  );
  c.check(
    "chunkByCharBudget respects the budget and preserves order",
    withinBudget &&
      flattened.length === sizes.length &&
      flattened.every((n, i) => n === sizes[i]),
    `sizes [${sizes.join(",")}] @ budget 1000 → ${batches.length} batches [${batches
      .map((b) => b.join("+"))
      .join(" | ")}]; the single oversize item gets its own batch, never dropped`
  );
  c.check(
    "chunkByCharBudget of nothing is no batches",
    chunkByCharBudget([], (n: number) => n).length === 0,
    "empty input → []"
  );

  return verdict(
    c,
    "Unit-level only (labelled honestly): synthetic guide structures through countGuideQuestions/meetsQuestionFloor, depthFloor/studyTimeTarget scaling, and pickCompressionStep/chunkByCharBudget bounds. No AI generation ran."
  );
}

// ---------------------------------------------------------------------------
// 3. Battle Arena
// ---------------------------------------------------------------------------

function checkArena(): CheckOutcome {
  const c = makeCollector();
  const concept: ArenaConcept = {
    name: "Health Check Vault",
    pitch: "Diagnostic fixture concept",
    mechanic: "capture",
    howItPlays: "Answer to crack the vault.",
    realmLook: "A glowing vault",
    pointsAndPowerUps: "Correct answers earn gems.",
    ideaId: "health-check-vault",
    blueprint: {
      ideaId: "health-check-vault",
      title: "Health Check Vault",
      theme: "cyber_vault",
      coreMechanic: "mystery_chest_heist",
      currencyName: "Gems",
      upgradeShopItems: [
        {
          name: "Turbo",
          description: "Doubles gems.",
          cost: 300,
          effect: "score_multiplier",
          magnitude: 2,
        },
      ],
      sabotageActions: [
        {
          name: "Snatch",
          description: "Steal gems.",
          kind: "steal_currency",
        },
      ],
      announcerCallouts: ["Vault time!"],
      winCondition: "Most gems when the vault seals.",
      environmentPreset3d: "cyber_vault",
    },
  };
  const locked = lockConceptSelection(concept);
  c.check(
    "lockConceptSelection locks the exact idea",
    locked !== null &&
      locked.selectedIdeaId === "health-check-vault" &&
      locked.blueprint === concept.blueprint &&
      locked.concept === concept,
    locked
      ? `selectedIdeaId=${locked.selectedIdeaId}, blueprint passed through by identity — the picked idea is the built idea`
      : "lockConceptSelection returned null for a concept with a blueprint"
  );
  const { blueprint: _dropped, ...noBlueprint } = concept;
  c.check(
    "a concept without a blueprint cannot lock",
    lockConceptSelection(noBlueprint) === null,
    "no blueprint → null, refused rather than silently becoming a generic game"
  );

  for (const n of [10, 37, 100]) {
    const result = validateRealmQuestionCount(n);
    c.check(
      `realm question count ${n} accepted exactly`,
      "count" in result && result.count === n,
      "count" in result
        ? `validateRealmQuestionCount(${n}) → count ${result.count}`
        : `validateRealmQuestionCount(${n}) rejected: ${result.error}`
    );
  }
  for (const n of [5, 9, 101]) {
    const result = validateRealmQuestionCount(n);
    c.check(
      `realm question count ${n} rejected`,
      "error" in result,
      "error" in result
        ? `validateRealmQuestionCount(${n}) → "${result.error}"`
        : `validateRealmQuestionCount(${n}) was accepted — it must not be`
    );
  }
  c.check(
    "realm games are never capped at 5",
    "count" in validateRealmQuestionCount(100) &&
      "error" in validateRealmQuestionCount(5),
    "5 is below the realm minimum (10) and 100 is accepted whole — no 5-question cap anywhere in this path"
  );

  const catalogIds = REALM_CATALOG.map((r) => r.id);
  c.check(
    "realm catalog is complete",
    REALM_CATALOG.length === REALM_IDS.length &&
      REALM_IDS.every(
        (id) =>
          catalogIds.includes(id) &&
          REALM_BY_ID[id]?.id === id &&
          REALM_BY_ID[id].name.trim() !== "" &&
          REALM_BY_ID[id].howItPlays.trim() !== ""
      ),
    `${REALM_CATALOG.length} realms: ${REALM_CATALOG.map((r) => r.name).join(", ")}`
  );

  return verdict(
    c,
    "Unit-level: lockConceptSelection idea-locking, validateRealmQuestionCount exact counts (10/37/100 ok, 5/9/101 rejected), and the 4-realm catalog. No game was generated."
  );
}

// ---------------------------------------------------------------------------
// 4. Calculator & answer equivalence
// ---------------------------------------------------------------------------

function checkCalculator(): CheckOutcome {
  const c = makeCollector();
  c.check(
    "answersEquivalent('1/2', '0.5') is true",
    answersEquivalent("1/2", "0.5") === true,
    "fraction and decimal forms of the same value grade equal"
  );
  c.check(
    "answersEquivalent('1/3', '0.5') is not true",
    answersEquivalent("1/3", "0.5") !== true,
    `returned ${String(answersEquivalent("1/3", "0.5"))} — a different value never grades equal`
  );

  const arithmetic = evaluateExpression("2+3*4");
  const root = evaluateExpression("sqrt(16)");
  const withVar = evaluateExpression("2*x+1", { x: 3 });
  const broken = evaluateExpression("2+*3");
  c.check(
    "evaluateExpression computes correctly",
    arithmetic.ok &&
      arithmetic.value === 14 &&
      root.ok &&
      root.value === 4 &&
      withVar.ok &&
      withVar.value === 7,
    `2+3*4=${arithmetic.ok ? arithmetic.value : arithmetic.error}, sqrt(16)=${root.ok ? root.value : root.error}, 2*x+1 @ x=3 → ${withVar.ok ? withVar.value : withVar.error}`
  );
  c.check(
    "evaluateExpression rejects a malformed expression honestly",
    !broken.ok,
    broken.ok
      ? "malformed input produced a value — it must error"
      : `"2+*3" → error "${broken.error}", no invented value`
  );

  const points = sampleFunction("x^2", -2, 2, 4);
  c.check(
    "sampleFunction produces the plotting points",
    points.length === 5 &&
      points.every(
        (p) => p.y !== null && Math.abs(p.y - p.x * p.x) < 1e-9
      ),
    `x^2 over [-2,2] in 4 steps → ${points
      .map((p) => `(${p.x},${p.y})`)
      .join(" ")}`
  );

  const params = detectParameters("a*x^2+b*x+c");
  const noParams = detectParameters("x^2+2*x+1");
  c.check(
    "detectParameters finds the slider parameters",
    params.join(",") === "a,b,c" && noParams.length === 0,
    `a*x^2+b*x+c → sliders [${params.join(", ")}]; x-only expression → no sliders`
  );

  return verdict(
    c,
    "Unit-level: answersEquivalent grading, evaluateExpression, sampleFunction plotting points and detectParameters slider detection all ran for real."
  );
}

// ---------------------------------------------------------------------------
// 5. Music & Video Studio
// ---------------------------------------------------------------------------

async function checkMusicVideo(publicDir: string): Promise<CheckOutcome> {
  const c = makeCollector();
  const weightSum = Object.values(SCORE_WEIGHTS).reduce((a, b) => a + b, 0);
  c.check(
    "SCORE_WEIGHTS sum to 1",
    Math.abs(weightSum - 1) < 1e-9,
    `${Object.entries(SCORE_WEIGHTS)
      .map(([k, v]) => `${k} ${v}`)
      .join(" + ")} = ${weightSum}`
  );
  const perfect = pitchScoreFromCents(0);
  const edge = pitchScoreFromCents(50);
  const wayOff = pitchScoreFromCents(200);
  c.check(
    "pitchScoreFromCents is bounded 0–100",
    perfect === 100 &&
      edge === 0 &&
      wayOff === 0 &&
      pitchScoreFromCents(null) === null &&
      pitchScoreFromCents(-5) === null,
    `0 cents → ${perfect}, 50 cents → ${edge}, 200 cents → ${wayOff}, unmeasured → null (never invented)`
  );
  const a4 = frequencyToNearestNote(440);
  const c4 = frequencyToNearestNote(261.63);
  c.check(
    "frequencyToNearestNote names real pitches",
    a4?.note === "A4" &&
      a4.centsOff === 0 &&
      c4?.note === "C4" &&
      frequencyToNearestNote(0) === null,
    `440 Hz → ${a4?.note} (${a4?.centsOff} cents), 261.63 Hz → ${c4?.note}, 0 Hz → null`
  );
  const overall = computeOverallScore({
    pitch: 100,
    rhythm: 100,
    posture: 100,
    tone: 100,
    fluency: 100,
  });
  const unmeasured = computeOverallScore({
    pitch: null,
    rhythm: null,
    posture: null,
    tone: null,
    fluency: null,
  });
  c.check(
    "computeOverallScore weights measured categories only",
    overall.overall === 100 && unmeasured.overall === null,
    `all-100 scorecard → overall ${overall.overall}; nothing measured → overall null, not a fake 0 or 100`
  );

  for (const file of ["walkthrough.mp4", "family-walkthrough.mp4"]) {
    try {
      const info = await stat(join(publicDir, file));
      c.check(
        `public/${file} exists on disk`,
        info.isFile() && info.size > 0,
        `${info.size.toLocaleString("en-US")} bytes at public/${file}`
      );
    } catch {
      c.check(
        `public/${file} exists on disk`,
        false,
        `public/${file} is missing or unreadable under ${publicDir} — the page that embeds it would show a broken video`
      );
    }
  }

  const valid = validateVideoSummary(
    {
      topic: "Cells",
      tldr: "Cells make energy. Mitochondria do the work. Plants also photosynthesise.",
      takeaways: ["ATP is energy", "Mitochondria make ATP", "Chloroplasts capture light"],
      vocabulary: [{ term: "ATP", definition: "the cell's energy currency" }],
      formulas: [],
      chapters: [{ timestampSeconds: 12, title: "Intro" }],
    },
    false
  );
  c.check(
    "validateVideoSummary accepts a well-formed summary",
    valid !== null && valid.topic === "Cells" && valid.takeaways.length === 3,
    valid
      ? `topic "${valid.topic}", ${valid.takeaways.length} takeaways, ${valid.vocabulary.length} vocab item(s)`
      : "a well-formed summary was rejected"
  );
  c.check(
    "chapters are dropped when there is no transcript",
    valid !== null && valid.chapters.length === 0,
    "chapter timestamps are never invented without a transcript to ground them"
  );
  const invalid = validateVideoSummary(
    { topic: "", tldr: "One sentence only.", takeaways: [], vocabulary: [], formulas: [], chapters: [] },
    false
  );
  c.check(
    "validateVideoSummary rejects a malformed summary",
    invalid === null,
    "empty topic / 1-sentence TL;DR / no takeaways → null, not a padded fake"
  );

  return verdict(
    c,
    "Music scorecard math unit-checked, both walkthrough video files stat-checked on disk, and validateVideoSummary exercised on valid + invalid summaries. No audio was recorded and no video was generated."
  );
}

// ---------------------------------------------------------------------------
// 6. Stripe checkout & webhook
// ---------------------------------------------------------------------------

/**
 * Webhook-handler idempotency, unit-level with fake deps. The handler
 * delegates idempotency to its deps (the route's grant upserts by
 * subscription; the family grant is idempotent by subscription id) —
 * this exercises the real handler twice with deps honouring that
 * contract and asserts the grant effect lands exactly once.
 */
async function checkWebhookHandlerIdempotency(
  c: Collector
): Promise<void> {
  const grantedSubscriptions = new Set<string>();
  let grantEffects = 0;
  let familyGrants = 0;
  const deps: WebhookDeps = {
    grantPlan: async ({ subscriptionId }) => {
      if (!grantedSubscriptions.has(subscriptionId)) {
        grantedSubscriptions.add(subscriptionId);
        grantEffects += 1;
      }
      return { ok: true };
    },
    syncSubscription: async () => ({ ok: true }),
    registerSchoolFromCheckout: async () => ({ ok: true }),
    grantFamily: async () => {
      familyGrants += 1;
      return familyGrants === 1
        ? { ok: true, referralCode: "FRIEND10-TEST" }
        : { ok: true, alreadyExisted: true, referralCode: "FRIEND10-TEST" };
    },
  };
  const scholarEvent = {
    type: "checkout.session.completed",
    data: {
      object: {
        mode: "subscription",
        payment_status: "paid",
        metadata: { user_id: "health-check-user", plan: "scholar" },
        customer: "cus_health_check",
        subscription: "sub_health_check",
      },
    },
  } as unknown as Parameters<typeof handleStripeWebhookEvent>[0];
  const first = await handleStripeWebhookEvent(scholarEvent, deps);
  const second = await handleStripeWebhookEvent(scholarEvent, deps);
  c.check(
    "duplicate scholar webhook delivery grants exactly once",
    first.handled && second.handled && grantEffects === 1,
    `handleStripeWebhookEvent ran twice on the same event with fake idempotent deps; grant effect applied ${grantEffects} time(s). Idempotency itself lives in the deps (route upserts by subscription) — this proves the handler is safe to re-deliver against them.`
  );
  const familyEvent = {
    type: "checkout.session.completed",
    data: {
      object: {
        mode: "subscription",
        payment_status: "paid",
        metadata: { user_id: "health-check-user", plan: "family" },
        customer: "cus_health_check",
        subscription: "sub_health_check_family",
      },
    },
  } as unknown as Parameters<typeof handleStripeWebhookEvent>[0];
  await handleStripeWebhookEvent(familyEvent, deps);
  const familySecond = await handleStripeWebhookEvent(familyEvent, deps);
  c.check(
    "duplicate family webhook delivery reports idempotent",
    familySecond.handled && /idempotent/i.test(familySecond.detail),
    `second family delivery detail: "${familySecond.detail}"`
  );
}

async function checkStripe(): Promise<CheckOutcome> {
  const c = makeCollector();
  // The handler unit runs regardless of connection state — it is
  // pure decision logic over injected deps.
  await checkWebhookHandlerIdempotency(c);

  if (!isStripeConfigured()) {
    c.skipped(
      "test checkout session create + expire",
      "STRIPE_SECRET_KEY is not set in this environment — no session was created"
    );
    c.skipped(
      "webhook bad-signature rejection",
      "no Stripe key/webhook secret configured, so signature verification cannot run here"
    );
    const failures = c.failures();
    return {
      status: failures.length > 0 ? "FAIL" : "NOT-CONNECTED",
      detail:
        failures.length > 0
          ? `Stripe is not connected AND ${failures.length} webhook-handler sub-check(s) failed.`
          : "Stripe is NOT CONNECTED in this environment (no STRIPE_SECRET_KEY) — reported as NOT-CONNECTED, never PASS. Only the webhook-handler idempotency unit ran (fake deps, no network).",
      subchecks: c.subchecks,
    };
  }

  const key = process.env.STRIPE_SECRET_KEY ?? "";
  if (!key.startsWith("sk_test")) {
    c.skipped(
      "test checkout session create + expire",
      "a non-test-mode Stripe key is configured — the diagnostic refuses to create live checkout sessions"
    );
    c.skipped(
      "webhook bad-signature rejection",
      "not run against a live-mode configuration"
    );
    const failures = c.failures();
    return {
      status: failures.length > 0 ? "FAIL" : "NOT-CONNECTED",
      detail:
        failures.length > 0
          ? `Live-mode Stripe key present (diagnostic will not touch it) AND ${failures.length} webhook-handler sub-check(s) failed.`
          : "A live-mode (non sk_test) Stripe key is configured. The diagnostic never creates live sessions, so the live round-trip is NOT-CONNECTED by refusal, not by failure. Only the webhook-handler idempotency unit ran.",
      subchecks: c.subchecks,
    };
  }

  // Test-mode key: the real round-trip. Create a Scholar checkout
  // session for a clearly-labelled health-check user, then expire
  // it immediately so nothing lingers payable.
  const stripe = await getStripe();
  if (!stripe) {
    c.check(
      "test checkout session create + expire",
      false,
      "isStripeConfigured() was true but getStripe() returned null"
    );
    return verdict(c, "");
  }
  let sessionId: string | null = null;
  try {
    const session = await stripe.checkout.sessions.create(
      scholarSessionParams(
        "https://studysmart-tau.vercel.app",
        "health-check-diagnostic"
      )
    );
    sessionId = session.id;
    const expired = await stripe.checkout.sessions.expire(session.id);
    c.check(
      "test checkout session create + expire",
      expired.status === "expired",
      `created test-mode session ${session.id} (status ${session.status ?? "open"}) and expired it (status ${expired.status}) — no charge possible, nothing left payable`
    );
  } catch (err) {
    c.check(
      "test checkout session create + expire",
      false,
      `Stripe test-mode round-trip failed: ${
        err instanceof Error ? err.message : String(err)
      }${sessionId ? ` (session ${sessionId} may still be open)` : ""}`
    );
  }

  if (!isStripeWebhookConfigured()) {
    c.skipped(
      "webhook bad-signature rejection",
      "STRIPE_WEBHOOK_SECRET is not set — verifyWebhookEvent returns null for a missing secret, which does not prove bad signatures are rejected"
    );
    const failures = c.failures();
    return {
      status: failures.length > 0 ? "FAIL" : "NOT-CONNECTED",
      detail:
        failures.length > 0
          ? `${failures.length} Stripe sub-check(s) failed (see cards).`
          : "Test-mode checkout round-trip ran, but STRIPE_WEBHOOK_SECRET is not configured, so webhook signature rejection could not be proven — NOT-CONNECTED for the webhook half, never a silent PASS.",
      subchecks: c.subchecks,
    };
  }
  const rejected = await verifyWebhookEvent(
    JSON.stringify({ id: "evt_health_check", type: "checkout.session.completed" }),
    "t=0,v1=deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef"
  );
  c.check(
    "webhook bad-signature rejection",
    rejected === null,
    "verifyWebhookEvent with a forged signature returned null — nothing would be written for it"
  );

  return verdict(
    c,
    "Real test-mode round-trip: Scholar checkout session created and immediately expired, forged webhook signature rejected, webhook-handler idempotency unit-checked with fake deps. No charge was made."
  );
}

// ---------------------------------------------------------------------------
// 7. Access codes
// ---------------------------------------------------------------------------

function checkCodes(now: Date): CheckOutcome {
  const c = makeCollector();

  // Scholar: BOTH spellings exist and both route to scholar.
  // SCHOLAR-XXXX-XXXX is canonical (lib/scholarCodes SCHOLAR_CODE_RE);
  // SCH-XXXX-XXXX is the short form (Wave 47 master codes) that
  // detectCodePrefix normalises up to SCHOLAR-.
  const scholarLong = detectCodePrefix("SCHOLAR-ABCD-1234");
  const scholarShort = detectCodePrefix("SCH-ABCD-1234");
  c.check(
    "SCHOLAR- and SCH- both route to scholar",
    scholarLong.kind === "scholar" &&
      scholarShort.kind === "scholar" &&
      scholarShort.code === "SCHOLAR-ABCD-1234" &&
      SCHOLAR_CODE_RE.test("SCHOLAR-ABCD-1234") &&
      isScholarCodeFormat("scholar-abcd-1234"),
    `SCHOLAR-ABCD-1234 → ${scholarLong.kind}; SCH-ABCD-1234 → ${scholarShort.kind} normalised to ${scholarShort.code}. Honest note: both spellings are real — SCHOLAR- is the canonical format in lib/scholarCodes, SCH- is the Wave 47 short form normalised by detectCodePrefix.`
  );

  const famPar = detectCodePrefix("FAM-PAR-ABCD");
  const famKid = detectCodePrefix("FAM-KID-ABCD");
  c.check(
    "FAM-PAR / FAM-KID route to family parent/child",
    famPar.kind === "family-parent" &&
      famPar.role === "parent" &&
      famKid.kind === "family-child" &&
      famKid.role === "child" &&
      classifyFamilyCode("FAM-PAR-ABCD") === "parent" &&
      classifyFamilyCode("FAM-KID-ABCD") === "child",
    `FAM-PAR-ABCD → ${famPar.kind} (${famPar.redirect}); FAM-KID-ABCD → ${famKid.kind} (${famKid.redirect})`
  );

  const aliases: Array<[string, string, string]> = [
    ["STU-MENLO-ABCD", "school-student", "student"],
    ["TCH-MENLO-ABCD", "school-teacher", "teacher"],
    ["ADM-MENLO-ABCD", "school-admin", "administration"],
    ["TECH-MENLO-ABCD", "school-tech", "tech_department"],
  ];
  for (const [code, kind, role] of aliases) {
    const detected = detectCodePrefix(code);
    c.check(
      `${code.split("-")[0]}- prefix routes to ${role}`,
      detected.kind === kind &&
        detected.role === role &&
        roleForAliasCode(code) === role,
      `${code} → kind ${detected.kind}, role ${detected.role}, redirect ${detected.redirect}`
    );
  }

  const wordCode = parseRoleCode("MENLO-STUDENT-4821");
  const principalCode = parseRoleCode("MENLO-PRINCIPAL-4821");
  c.check(
    "school word codes parse with prefix/role/number",
    wordCode?.kind === "shared" &&
      wordCode.role === "student" &&
      wordCode.prefix === "MENLO" &&
      wordCode.number === "4821" &&
      principalCode?.role === "administration",
    `MENLO-STUDENT-4821 → ${JSON.stringify(wordCode)}; MENLO-PRINCIPAL-4821 → role ${principalCode?.role} (principal is the admin role, distinct word)`
  );

  // Class codes: there is NO CLS- redeem prefix — class codes are
  // teacher-named tokens (ALGEBRA-P2). A CLS-… token still parses as
  // a class code through the QR deep-link helpers, and the redeem
  // router honestly calls it unknown.
  const joinUrl = buildClassJoinUrl("https://example.com", "ALGEBRA-P2");
  const roundTripped = joinUrl
    ? classCodeFromQueryParam(new URL(joinUrl).searchParams.get("classCode"))
    : null;
  const clsUrl = buildClassJoinUrl("https://example.com", "CLS-ABC123");
  c.check(
    "class-code QR deep link round-trips",
    joinUrl === "https://example.com/?section=tasks&classCode=ALGEBRA-P2" &&
      roundTripped === "ALGEBRA-P2" &&
      classCodeFromQueryParam("CLS-ABC123") === "CLS-ABC123" &&
      clsUrl !== null &&
      detectCodePrefix("CLS-ABC123").kind === "unknown",
    `buildClassJoinUrl → ${joinUrl}; classCodeFromQueryParam back → ${roundTripped}. Honest note: CLS- is not a redeem prefix (detectCodePrefix → unknown); class codes are teacher-named tokens and a CLS-… token only parses as one via the class-code format.`
  );

  // Master access codes (Wave 47, read-only import): pilot set shape
  // + the exact 30-day clock.
  let seed = 0;
  const rng = () => {
    seed = (seed * 9301 + 49297) % 233280;
    return seed / 233280;
  };
  const pilotSet = generatePilotSet("Menlo School", rng);
  const pilotCodes = [pilotSet.stu, pilotSet.tch, pilotSet.adm, pilotSet.tech];
  c.check(
    "generatePilotSet mints STU/TCH/ADM/TECH codes for the school",
    pilotSet.stu.startsWith(`${TYPE_PREFIX.stu}-MENLO-`) &&
      pilotSet.tch.startsWith(`${TYPE_PREFIX.tch}-MENLO-`) &&
      pilotSet.adm.startsWith(`${TYPE_PREFIX.adm}-MENLO-`) &&
      pilotSet.tech.startsWith(`${TYPE_PREFIX.tech}-MENLO-`) &&
      new Set(pilotCodes).size === 4,
    `deterministic-rng pilot set: ${pilotCodes.join(", ")} (fixture codes, never inserted anywhere)`
  );

  const activatedAt = now;
  const expiresAt = pilotExpiresAt(activatedAt);
  c.check(
    "pilot expiry is exactly 30 days (720 hours)",
    PILOT_DAYS === 30 &&
      expiresAt.getTime() - activatedAt.getTime() === 30 * DAY_MS,
    `pilotExpiresAt(activated) − activated = ${
      (expiresAt.getTime() - activatedAt.getTime()) / DAY_MS
    } days exactly`
  );
  const activeRow = {
    status: "active" as const,
    activated_at: activatedAt.toISOString(),
    expires_at: expiresAt.toISOString(),
  };
  c.check(
    "isPilotExpired flips exactly at the expiry instant",
    !isPilotExpired(activeRow, new Date(expiresAt.getTime() - 1)) &&
      isPilotExpired(activeRow, expiresAt) &&
      isPilotExpired(activeRow, new Date(expiresAt.getTime() + DAY_MS)) &&
      !isPilotExpired(
        { status: "paid", expires_at: expiresAt.toISOString() },
        new Date(expiresAt.getTime() + DAY_MS)
      ),
    "1 ms before expiry → live; at expiry → expired; paid schools never expire"
  );
  c.check(
    "daysRemaining counts 30 → 0 across the pilot",
    daysRemaining(activeRow, activatedAt) === 30 &&
      daysRemaining(
        activeRow,
        new Date(activatedAt.getTime() + 29 * DAY_MS)
      ) === 1 &&
      daysRemaining(activeRow, expiresAt) === 0 &&
      daysRemaining(
        { status: "paid", activated_at: null, expires_at: null },
        now
      ) === null,
    `at activation ${daysRemaining(activeRow, activatedAt)}, day 29 → ${daysRemaining(activeRow, new Date(activatedAt.getTime() + 29 * DAY_MS))}, at expiry ${daysRemaining(activeRow, expiresAt)}, paid → null`
  );

  return verdict(
    c,
    "Prefix routing/parsing unit-checked through detectCodePrefix, parseRoleCode/roleForAliasCode, SCHOLAR_CODE_RE, classifyFamilyCode and the class-code QR round-trip; Wave 47 master-code pilot set + exact 30-day clock checked read-only. No code was redeemed or inserted."
  );
}

// ---------------------------------------------------------------------------
// 8. Realtime & Study Mode locks
// ---------------------------------------------------------------------------

function checkStudyModeLocks(c: Collector): void {
  const locks = locksFromSettings(DEFAULT_STUDY_MODE_SETTINGS);
  c.check(
    "locksFromSettings maps default settings to locks",
    locks.blockHints &&
      locks.blockRelevel &&
      locks.blockSimilar &&
      locks.blockPinned &&
      locks.blockCopyPaste,
    `default settings → ${JSON.stringify(locks)} (blockEli5 surfaces as blockRelevel)`
  );
  const relaxed = locksFromSettings({
    ...DEFAULT_STUDY_MODE_SETTINGS,
    blockHints: false,
    blockCopyPaste: false,
  });
  c.check(
    "locksFromSettings honours teacher-relaxed settings",
    !relaxed.blockHints &&
      !relaxed.blockCopyPaste &&
      relaxed.blockSimilar &&
      calculatorPermissionFor(DEFAULT_STUDY_MODE_SETTINGS) === "none" &&
      calculatorPermissionFor({
        ...DEFAULT_STUDY_MODE_SETTINGS,
        allowScientificCalculatorOnly: true,
      }) === "scientific",
    "relaxed hints/copy-paste unlock only those; calculator none by default, scientific-only when the teacher allows it"
  );
  // Call Parent channel naming: components/FamilyCall.tsx exports no
  // channel-name helper — the name is server-issued by
  // /api/family/call-token from lib/familyPortal.familyCallChannel,
  // which is what is checked here (honest detail, verified by
  // reading the component).
  c.check(
    "Call Parent channel naming is family:<groupId>",
    familyCallChannel("health-check-group") === "family:health-check-group",
    "lib/familyPortal familyCallChannel('health-check-group') === 'family:health-check-group'. components/FamilyCall.tsx exports no naming helper — it joins the channel name the server issues via /api/family/call-token."
  );
}

async function checkRealtime(): Promise<CheckOutcome> {
  const c = makeCollector();
  checkStudyModeLocks(c);

  if (!isSupabaseConfigured()) {
    c.skipped(
      "Realtime subscribe + broadcast self round-trip",
      "NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY are not set in this environment — no channel was joined"
    );
    const failures = c.failures();
    return {
      status: failures.length > 0 ? "FAIL" : "NOT-CONNECTED",
      detail:
        failures.length > 0
          ? `Supabase is not configured AND ${failures.length} Study Mode lock sub-check(s) failed.`
          : "Supabase env is not configured here, so the Realtime round-trip is NOT-CONNECTED (never PASS). Study Mode locks and Call Parent channel naming were unit-checked.",
      subchecks: c.subchecks,
    };
  }

  const sb = getSupabaseServiceRole() ?? getSupabase();
  if (!sb) {
    c.check(
      "Realtime subscribe + broadcast self round-trip",
      false,
      "Supabase env is set but no client could be constructed"
    );
    return verdict(c, "");
  }
  const clientKind = getSupabaseServiceRole()
    ? "service-role"
    : "anon";
  const nonce = `health-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const channelName = `health-check-${nonce}`;
  const channel = sb.channel(channelName, {
    config: { broadcast: { self: true } },
  });
  try {
    const echoed = await new Promise<boolean>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("broadcast echo timed out after 5s")),
        5_000
      );
      channel.on("broadcast", { event: "health-ping" }, ({ payload }) => {
        if ((payload as { nonce?: string } | null)?.nonce === nonce) {
          clearTimeout(timer);
          resolve(true);
        }
      });
      channel.subscribe((status, err) => {
        if (status === "SUBSCRIBED") {
          void channel
            .send({
              type: "broadcast",
              event: "health-ping",
              payload: { nonce },
            })
            .catch((sendErr: unknown) => {
              clearTimeout(timer);
              reject(
                sendErr instanceof Error
                  ? sendErr
                  : new Error(String(sendErr))
              );
            });
        } else if (
          status === "CHANNEL_ERROR" ||
          status === "TIMED_OUT" ||
          status === "CLOSED"
        ) {
          clearTimeout(timer);
          reject(
            new Error(
              `channel ${status}${err?.message ? `: ${err.message}` : ""}`
            )
          );
        }
      });
    });
    c.check(
      "Realtime subscribe + broadcast self round-trip",
      echoed,
      `joined ${channelName} via the ${clientKind} client, broadcast health-ping with a nonce and received its own echo (broadcast self=true)`
    );
  } catch (err) {
    c.check(
      "Realtime subscribe + broadcast self round-trip",
      false,
      `Realtime round-trip on ${channelName} (${clientKind} client) failed: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  } finally {
    await sb.removeChannel(channel).catch(() => undefined);
  }

  return verdict(
    c,
    "Real Supabase Realtime subscribe + broadcast self round-trip on a throwaway health-check channel (removed afterwards), plus Study Mode lock mapping and Call Parent channel naming unit checks."
  );
}

// ---------------------------------------------------------------------------
// Runner: all 8 in parallel, per-check timeout, honest latency.
// ---------------------------------------------------------------------------

async function runOne(
  id: HealthCheckId,
  options: DiagnosticOptions
): Promise<HealthCheckResult> {
  const info = healthCheckInfo(id);
  const timeoutMs =
    options.timeoutMsPerCheck ?? HEALTH_CHECK_TIMEOUTS_MS[id];
  const now = options.now ?? new Date();
  const publicDir = options.publicDir ?? join(process.cwd(), "public");
  const started = Date.now();
  const work: Promise<CheckOutcome> = (async () => {
    switch (id) {
      case "auth-plan":
        return checkAuthPlan(now);
      case "guide-engine":
        return checkGuideEngine();
      case "arena":
        return checkArena();
      case "calculator":
        return checkCalculator();
      case "music-video":
        return checkMusicVideo(publicDir);
      case "stripe":
        return checkStripe();
      case "codes":
        return checkCodes(now);
      case "realtime":
        return checkRealtime();
    }
  })();
  try {
    const outcome = await Promise.race([
      work,
      new Promise<never>((_, reject) =>
        setTimeout(
          () => reject(new Error(`timed out after ${timeoutMs} ms`)),
          timeoutMs
        )
      ),
    ]);
    return {
      id,
      title: info.title,
      status: outcome.status,
      latencyMs: Date.now() - started,
      detail: outcome.detail,
      subchecks: outcome.subchecks,
    };
  } catch (err) {
    return {
      id,
      title: info.title,
      status: "FAIL",
      latencyMs: Date.now() - started,
      detail: `Check ${id} ${
        err instanceof Error && /timed out/.test(err.message)
          ? err.message
          : `threw: ${err instanceof Error ? err.message : String(err)}`
      } — reported as FAIL, never hidden.`,
      subchecks: [],
    };
  }
}

/** Run one named check (tests / Part B reuse). */
export async function runDiagnosticCheck(
  id: HealthCheckId,
  options: DiagnosticOptions = {}
): Promise<HealthCheckResult> {
  return runOne(id, options);
}

/**
 * Run the full diagnostic: all 8 checks in parallel (the network
 * checks overlap the unit checks), so the suite finishes well
 * inside the 15 s budget even when Stripe/Realtime take seconds.
 */
export async function runFullDiagnostic(
  options: DiagnosticOptions = {}
): Promise<DiagnosticReport> {
  const started = Date.now();
  const checks = await Promise.all(
    HEALTH_CHECKS.map((info) => runOne(info.id, options))
  );
  return {
    ranAt: new Date().toISOString(),
    totalMs: Date.now() - started,
    checks,
    summary: summarizeChecks(checks),
  };
}

// ---------------------------------------------------------------------------
// Watchdog status for GET /api/admin/health: AI fallback chain depth
// and the Study Mode autosave debounce, both read from the real
// modules (the debounce is measured behaviourally through injected
// fake timers, since lib/studyModeAutosave exports no constant).
// ---------------------------------------------------------------------------

export type WatchdogStatus = {
  /** FALLBACK_CHAIN_DEPTH from lib/ai/router (primary + backups). */
  aiFallbackChainDepth: number | null;
  aiFallbackDetail: string;
  /** Default autosave debounce, measured via injected timers. */
  autosaveDebounceMs: number | null;
  autosaveWifiGraceMs: number;
  autosaveProbe: {
    pendingAfterSchedule: boolean;
    flushedToStorage: boolean;
    restoredAnswers: Record<string, string> | null;
  };
};

export async function getWatchdogStatus(): Promise<WatchdogStatus> {
  let aiFallbackChainDepth: number | null = null;
  let aiFallbackDetail: string;
  try {
    // Dynamic import: lib/ai/router pulls the provider registry,
    // which the diagnostic itself does not need.
    const router = await import("./ai/router");
    aiFallbackChainDepth = router.FALLBACK_CHAIN_DEPTH;
    aiFallbackDetail = `lib/ai/router FALLBACK_CHAIN_DEPTH=${router.FALLBACK_CHAIN_DEPTH} (primary + ${router.FALLBACK_CHAIN_DEPTH - 1} backups, cache as final net). Depth is the configured maximum — a keyless environment honestly resolves a shorter chain at call time.`;
  } catch (err) {
    aiFallbackDetail = `lib/ai/router could not be loaded: ${
      err instanceof Error ? err.message : String(err)
    }`;
  }

  // Behavioural probe of the real autosave store: fake storage +
  // fake timers capture the exact debounce the store schedules with.
  const backing = new Map<string, string>();
  let scheduledMs: number | null = null;
  const store = createAutosaveStore(
    {
      getItem: (k) => backing.get(k) ?? null,
      setItem: (k, v) => void backing.set(k, v),
      removeItem: (k) => void backing.delete(k),
    },
    {
      setTimer: (_fn, ms) => {
        scheduledMs = ms;
        return 1;
      },
      clearTimer: () => undefined,
    }
  );
  store.scheduleSave({
    assignmentId: "health-check",
    studentId: "health-check",
    answers: { q1: "probe" },
  });
  const pendingAfterSchedule = store.pending();
  store.flush();
  const restored = store.restore("health-check", "health-check");

  return {
    aiFallbackChainDepth,
    aiFallbackDetail,
    autosaveDebounceMs: scheduledMs,
    autosaveWifiGraceMs: WIFI_GRACE_MS,
    autosaveProbe: {
      pendingAfterSchedule,
      flushedToStorage: backing.size > 0,
      restoredAnswers: restored?.answers ?? null,
    },
  };
}
