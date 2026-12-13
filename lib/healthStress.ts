/**
 * Health stress + crawler + watchdog summary (Wave 48 Part B,
 * Dec 12 2026).
 *
 * HONEST LABELS (shown in every result):
 *  - Stress is an IN-PROCESS / API-LEVEL simulation. 30 simulated
 *    students run concurrently through the real pure validators and
 *    state logic the live routes use — class-code normalisation
 *    (lib/classCodes.ts), Arena room join/scoring/idempotent answers
 *    (lib/arenaRoom.ts), Study Mode activation locks
 *    (lib/studyMode.ts) and answer autosave
 *    (lib/studyModeAutosave.ts). It creates NO accounts, writes NO
 *    rows, and makes NO network calls, so prod data is never
 *    polluted. It proves the logic holds up for a classroom; it does
 *    NOT prove database/network concurrency and makes NO headless
 *    FPS claim.
 *  - The crawler is a ROUTE + VIEWPORT FETCH crawler: it fetches each
 *    route with 4 viewport user-agents and checks status + basic
 *    HTML sanity. It does not click, run JavaScript, or render —
 *    it is not a full DOM click crawler.
 *  - The watchdog summary reports the AI fallback chain shape (from
 *    lib/ai/run.ts chainReport, passed in by the server route) and
 *    the Study Mode autosave timing, for the health panel.
 */
import { normalizeClassCode } from "./classCodes";
import {
  allActiveAnswered,
  applyAnswerIdempotent,
  resolveJoin,
  scoreAnswer,
  sortLeaderboard,
  type ArenaPlayerSnapshot,
  type ArenaRecordedAnswer,
} from "./arenaRoom";
import {
  calculatorPermissionFor,
  isSessionActive,
  locksFromSettings,
  settingsWithDefaults,
} from "./studyMode";
import { createAutosaveStore, WIFI_GRACE_MS } from "./studyModeAutosave";
import { isValidPilotCode } from "./outreachValidator";
import { generatePilotSet } from "./masterAccessCodes";

export const STRESS_LABEL =
  "In-process / API-level simulation — 30 simulated students through the " +
  "real validators and room/study-mode logic. No accounts created, no " +
  "rows written, no network calls; not a database load test and no FPS claim.";

export const CRAWLER_LABEL =
  "Route + viewport fetch crawler — status and HTML sanity per route and " +
  "user-agent. No clicking, no JavaScript execution, no rendering.";

// ---------------------------------------------------------------------------
// 30-student stress simulation
// ---------------------------------------------------------------------------

export type StressResult = {
  ok: boolean;
  label: string;
  simulatedStudents: number;
  questionsPerStudent: number;
  joined: number;
  failed: number;
  failures: string[];
  /** Duplicate answer submissions correctly dropped (idempotent). */
  droppedDuplicateAnswers: number;
  totalAnswersRecorded: number;
  allAnsweredEachQuestion: boolean;
  leaderboardSize: number;
  latencyMs: { avg: number; p95: number; max: number };
  durationMs: number;
};

const defaultNowMs = () =>
  typeof performance !== "undefined" ? performance.now() : Date.now();

function latencyStats(samples: number[]): StressResult["latencyMs"] {
  if (samples.length === 0) return { avg: 0, p95: 0, max: 0 };
  const sorted = [...samples].sort((a, b) => a - b);
  const avg = samples.reduce((a, b) => a + b, 0) / samples.length;
  const p95 = sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)];
  return {
    avg: Math.round(avg * 100) / 100,
    p95: Math.round(p95 * 100) / 100,
    max: Math.round(sorted[sorted.length - 1] * 100) / 100,
  };
}

/**
 * Run the simulation. Students are launched concurrently
 * (Promise.all); each validates a class code + a generated-format
 * student pilot code, joins a classroom-band Arena room, activates
 * Study Mode locks, autosaves/restores answers, and answers every
 * question (submitting each answer twice to prove duplicates drop).
 * Deterministic answer pattern — no randomness in the verdict.
 */
export async function runStressSimulation(opts: {
  students?: number;
  questions?: number;
  nowMs?: () => number;
} = {}): Promise<StressResult> {
  const students = Math.min(120, Math.max(1, Math.floor(opts.students ?? 30)));
  const questions = Math.min(30, Math.max(1, Math.floor(opts.questions ?? 5)));
  const nowMs = opts.nowMs ?? defaultNowMs;
  const startedAt = nowMs();

  // One generated-format student code for the simulated class —
  // format-validated per student, stored nowhere.
  let seed = 48;
  const rng = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  const studentCode = generatePilotSet("Health Check School", rng).stu;

  // Shared room state. JS is single-threaded, so the join counter
  // mutation is race-free in-process — one of the honest limits in
  // the label above (the live DB path has its own constraints).
  let playerCount = 0;
  let answers: ArenaRecordedAnswer[] = [];
  let droppedDuplicates = 0;
  const players: ArenaPlayerSnapshot[] = [];
  const failures: string[] = [];
  const latencies: number[] = [];
  const questionStartedAtMs = 1_000_000;

  const simulateStudent = async (index: number): Promise<void> => {
    const t0 = nowMs();
    try {
      // Yield once so all students are genuinely in flight together.
      await Promise.resolve();
      const userId = `sim-student-${index + 1}`;

      if (!normalizeClassCode("HEALTH-CHECK")) {
        throw new Error("class-code validator rejected a valid code");
      }
      if (!isValidPilotCode("student", studentCode)) {
        throw new Error("pilot-code validator rejected a generated code");
      }

      const join = resolveJoin({
        isExistingMember: false,
        phase: "lobby",
        playerCount,
        band: "classroom",
      });
      if (join.kind !== "new") {
        throw new Error(`arena join refused: ${join.kind}`);
      }
      playerCount += 1;

      // Study Mode activation: session live, locks + calculator rule.
      const settings = settingsWithDefaults({});
      const sessionActive = isSessionActive(
        {
          id: "sim-session",
          school_id: "sim-school",
          teacher_id: "sim-teacher",
          assignment_id: "sim-assignment",
          status: "active",
          settings,
          ends_at: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
        },
        new Date(),
      );
      if (!sessionActive) throw new Error("study-mode session not active");
      const locks = locksFromSettings(settings);
      if (!locks.blockHints || !locks.blockCopyPaste) {
        throw new Error("study-mode locks not applied");
      }
      if (calculatorPermissionFor(settings) !== "none") {
        throw new Error("calculator should be blocked in study mode");
      }

      // Autosave round-trip on in-memory storage.
      const backing = new Map<string, string>();
      const store = createAutosaveStore(
        {
          getItem: (k) => backing.get(k) ?? null,
          setItem: (k, v) => void backing.set(k, v),
          removeItem: (k) => void backing.delete(k),
        },
        { debounceMs: 0 },
      );
      store.scheduleSave({
        assignmentId: "sim-assignment",
        studentId: userId,
        answers: { q1: "simulated answer" },
      });
      store.flush();
      const restored = store.restore("sim-assignment", userId);
      if (restored?.answers.q1 !== "simulated answer") {
        throw new Error("autosave restore mismatch");
      }

      // Answer every question; submit each twice (retry/double-tap).
      let streak = 0;
      let score = 0;
      let correctCount = 0;
      for (let q = 0; q < questions; q++) {
        const correct = (index + q) % 4 !== 0;
        const event = scoreAnswer({
          correct,
          questionIndex: q,
          choiceIndex: q % 4,
          questionStartedAtMs,
          answeredAtMs: questionStartedAtMs + 1000 + index * 10,
          questionSeconds: 30,
          streakBefore: streak,
        });
        streak = event.streak;
        score += event.points;
        if (correct) correctCount += 1;
        const recorded: ArenaRecordedAnswer = {
          ...event,
          userId,
          answeredAtMs: questionStartedAtMs + 1000 + index * 10,
        };
        const first = applyAnswerIdempotent(answers, recorded);
        if (!first.applied) throw new Error(`answer q${q} not applied`);
        answers = first.answers;
        const retry = applyAnswerIdempotent(answers, recorded);
        if (retry.applied) throw new Error(`duplicate answer q${q} applied twice`);
        droppedDuplicates += 1;
      }

      players.push({
        userId,
        displayName: `Simulated Student ${index + 1}`,
        score,
        streak,
        correctCount,
        answeredCount: questions,
        connected: true,
        isHost: index === 0,
        joinedAtMs: index,
        realm: {},
      });
    } catch (err) {
      failures.push(
        `student ${index + 1}: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      latencies.push(Math.max(0, nowMs() - t0));
    }
  };

  await Promise.all(
    Array.from({ length: students }, (_, i) => simulateStudent(i)),
  );

  const answeredIds = new Set(answers.map((a) => a.userId));
  const allAnswered = allActiveAnswered({
    players: players.map((p) => ({
      userId: p.userId,
      connected: p.connected,
      lastSeenAtMs: questionStartedAtMs,
    })),
    answeredUserIds: answeredIds,
    serverNowMs: questionStartedAtMs + 1000,
  });
  const leaderboard = sortLeaderboard(players);

  return {
    ok: failures.length === 0 && players.length === students && allAnswered,
    label: STRESS_LABEL,
    simulatedStudents: students,
    questionsPerStudent: questions,
    joined: players.length,
    failed: failures.length,
    failures,
    droppedDuplicateAnswers: droppedDuplicates,
    totalAnswersRecorded: answers.length,
    allAnsweredEachQuestion: allAnswered,
    leaderboardSize: leaderboard.length,
    latencyMs: latencyStats(latencies),
    durationMs: Math.round((nowMs() - startedAt) * 100) / 100,
  };
}

// ---------------------------------------------------------------------------
// Route + viewport fetch crawler
// ---------------------------------------------------------------------------

export const CRAWLER_ROUTES: readonly string[] = [
  "/",
  "/schools-partner",
  "/upgrade-scholar",
  "/upgrade-family",
  "/upgrade-pricing",
  "/parent-portal",
  "/school-admin",
  "/teacher",
  "/tech",
  "/admin/health",
  "/connect",
  "/import",
  "/tasks",
  "/friends",
] as const;

export type CrawlerViewport = {
  id: string;
  label: string;
  width: number;
  height: number;
  userAgent: string;
};

export const CRAWLER_VIEWPORTS: readonly CrawlerViewport[] = [
  {
    id: "chromebook",
    label: "Chromebook 1366×768",
    width: 1366,
    height: 768,
    userAgent:
      "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  },
  {
    id: "desktop",
    label: "Desktop 1920×1080",
    width: 1920,
    height: 1080,
    userAgent:
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  },
  {
    id: "ipad",
    label: "iPad 1024×1366",
    width: 1024,
    height: 1366,
    userAgent:
      "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
  },
  {
    id: "iphone",
    label: "iPhone 390×844",
    width: 390,
    height: 844,
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
  },
] as const;

export const CRAWLER_DEFAULT_BASE_URL = "https://studysmart-tau.vercel.app";

/** Normalise a crawler base URL; null when it isn't http(s). */
export function normalizeCrawlerBaseUrl(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.origin + url.pathname.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

export type CrawlerFetch = (
  url: string,
  init: { headers: Record<string, string>; redirect: "follow"; signal?: AbortSignal },
) => Promise<{ status: number; text: () => Promise<string>; url?: string }>;

export type CrawlerCheck = {
  route: string;
  viewport: string;
  url: string;
  status: number | null;
  verdict: "pass" | "warn" | "fail";
  problems: string[];
  bytes: number;
  durationMs: number;
};

export type CrawlerResult = {
  ok: boolean;
  label: string;
  baseUrl: string;
  total: number;
  passed: number;
  warned: number;
  failed: number;
  checks: CrawlerCheck[];
};

/** Basic HTML sanity: a real StudySMART page, not an error stub. */
export function htmlSanityProblems(html: string): string[] {
  const problems: string[] = [];
  if (html.length < 500) problems.push(`HTML is only ${html.length} bytes — looks like an error stub.`);
  if (!/<!doctype html|<html[\s>]/i.test(html)) problems.push("No <html> document in the response.");
  if (!/studysmart|__next/i.test(html)) problems.push("No StudySMART / Next.js marker in the HTML.");
  return problems;
}

async function crawlOne(
  fetchFn: CrawlerFetch,
  baseUrl: string,
  route: string,
  viewport: CrawlerViewport,
  timeoutMs: number,
  nowMs: () => number,
): Promise<CrawlerCheck> {
  const url = `${baseUrl}${route}`;
  const t0 = nowMs();
  const base = { route, viewport: viewport.id, url };
  try {
    const controller =
      typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller
      ? setTimeout(() => controller.abort(), timeoutMs)
      : null;
    let res: Awaited<ReturnType<CrawlerFetch>>;
    try {
      res = await fetchFn(url, {
        headers: { "User-Agent": viewport.userAgent, Accept: "text/html" },
        redirect: "follow",
        ...(controller ? { signal: controller.signal } : {}),
      });
    } finally {
      if (timer) clearTimeout(timer);
    }
    const html = await res.text();
    const problems = htmlSanityProblems(html);
    let verdict: CrawlerCheck["verdict"];
    if (res.status === 404 || res.status >= 500) {
      verdict = "fail";
      problems.unshift(`HTTP ${res.status}.`);
    } else if (res.status >= 400) {
      // e.g. an auth-gated route answering 401/403 to a bare fetch —
      // reported, not hidden, but not proof the page is broken.
      verdict = "warn";
      problems.unshift(`HTTP ${res.status} (may be auth-gated for a bare fetch).`);
    } else if (problems.length > 0) {
      verdict = "warn";
    } else {
      verdict = "pass";
    }
    return {
      ...base,
      status: res.status,
      verdict,
      problems,
      bytes: html.length,
      durationMs: Math.round((nowMs() - t0) * 100) / 100,
    };
  } catch (err) {
    return {
      ...base,
      status: null,
      verdict: "fail",
      problems: [
        `Fetch failed: ${err instanceof Error ? err.message : String(err)}`,
      ],
      bytes: 0,
      durationMs: Math.round((nowMs() - t0) * 100) / 100,
    };
  }
}

/**
 * Fetch every route × viewport with bounded concurrency (default 8)
 * so a health check never hammers the site it is checking. Fetch is
 * injected: the route passes global fetch, tests pass a fake.
 */
export async function crawlRoutes(opts: {
  baseUrl?: string;
  fetchFn: CrawlerFetch;
  routes?: readonly string[];
  viewports?: readonly CrawlerViewport[];
  concurrency?: number;
  timeoutMs?: number;
  nowMs?: () => number;
}): Promise<CrawlerResult> {
  const baseUrl =
    normalizeCrawlerBaseUrl(opts.baseUrl ?? CRAWLER_DEFAULT_BASE_URL) ??
    CRAWLER_DEFAULT_BASE_URL;
  const routes = opts.routes ?? CRAWLER_ROUTES;
  const viewports = opts.viewports ?? CRAWLER_VIEWPORTS;
  const timeoutMs = opts.timeoutMs ?? 15_000;
  const nowMs = opts.nowMs ?? defaultNowMs;
  const jobs = routes.flatMap((route) =>
    viewports.map((viewport) => ({ route, viewport })),
  );
  const checks: CrawlerCheck[] = new Array(jobs.length);
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const i = next++;
      checks[i] = await crawlOne(
        opts.fetchFn, baseUrl, jobs[i].route, jobs[i].viewport, timeoutMs, nowMs,
      );
    }
  };
  const lanes = Math.min(Math.max(1, opts.concurrency ?? 8), jobs.length || 1);
  await Promise.all(Array.from({ length: lanes }, () => worker()));
  const passed = checks.filter((c) => c.verdict === "pass").length;
  const warned = checks.filter((c) => c.verdict === "warn").length;
  const failed = checks.filter((c) => c.verdict === "fail").length;
  return {
    ok: failed === 0,
    label: CRAWLER_LABEL,
    baseUrl,
    total: checks.length,
    passed,
    warned,
    failed,
    checks,
  };
}

// ---------------------------------------------------------------------------
// Auto-healing watchdog summary (health panel data)
// ---------------------------------------------------------------------------

/** Shape of one row of lib/ai/run.ts chainReport(). */
export type WatchdogChainRow = {
  serviceId: string;
  tier: string;
  depth: number;
  distinctProviders: number;
  models: string[];
};

/**
 * Study Mode autosave debounce: the createAutosaveStore default in
 * lib/studyModeAutosave.ts (400ms). Mirrored here for the panel —
 * if that default changes, change this with it.
 */
export const AUTOSAVE_DEBOUNCE_MS = 400;

export type WatchdogSummary = {
  aiFallback: {
    /** Target chain depth (lib/ai/router.ts FALLBACK_CHAIN_DEPTH). */
    targetDepth: number;
    services: number;
    tiers: number;
    minDepth: number;
    maxDepth: number;
    avgDepth: number;
    minDistinctProviders: number;
    /** Tiers resolving below target depth right now (honest list). */
    tiersBelowTarget: { serviceId: string; tier: string; depth: number }[];
    /** The shared AI cache sits below every chain as the final net. */
    cacheFinalNet: true;
    /** Circuit breaker defaults (lib/ai/breaker.ts). */
    breaker: { failureThreshold: number; cooldownMs: number; cooledDownServices: number };
    note: string;
  };
  autosave: {
    debounceMs: number;
    wifiGraceMs: number;
    note: string;
  };
};

/**
 * Summarise the self-healing pieces for the health panel. The chain
 * rows come from the server route calling chainReport() (lib/ai/run.ts
 * is server-only, so this pure module never imports it); cooled-down
 * counts come from breakerForService(...).cooledDownCount() there too.
 */
export function watchdogSummary(input: {
  chains: WatchdogChainRow[];
  targetDepth?: number;
  cooledDownServices?: number;
}): WatchdogSummary {
  const chains = input.chains ?? [];
  const targetDepth = input.targetDepth ?? 5;
  const depths = chains.map((c) => c.depth);
  const tiersBelowTarget = chains
    .filter((c) => c.depth < targetDepth)
    .map((c) => ({ serviceId: c.serviceId, tier: c.tier, depth: c.depth }));
  return {
    aiFallback: {
      targetDepth,
      services: new Set(chains.map((c) => c.serviceId)).size,
      tiers: chains.length,
      minDepth: depths.length ? Math.min(...depths) : 0,
      maxDepth: depths.length ? Math.max(...depths) : 0,
      avgDepth: depths.length
        ? Math.round((depths.reduce((a, b) => a + b, 0) / depths.length) * 100) / 100
        : 0,
      minDistinctProviders: chains.length
        ? Math.min(...chains.map((c) => c.distinctProviders))
        : 0,
      tiersBelowTarget,
      cacheFinalNet: true,
      breaker: {
        failureThreshold: 3,
        cooldownMs: 60_000,
        cooledDownServices: input.cooledDownServices ?? 0,
      },
      note:
        "Each AI service tier tries its provider chain in order; a model " +
        "that fails 3 times in a row cools down for 60s for that tier only, " +
        "and the shared cache below the chain is the final safety net. " +
        "Depth below target means some providers are key-gated or cooled " +
        "down right now — listed honestly, never rounded up.",
    },
    autosave: {
      debounceMs: AUTOSAVE_DEBOUNCE_MS,
      wifiGraceMs: WIFI_GRACE_MS,
      note:
        "Study Mode answers autosave locally on every keystroke " +
        "(400ms debounce) and restore after a crash/refresh; a Wi-Fi " +
        "drop gets a 5s grace and is never recorded as a tab-exit.",
    },
  };
}
