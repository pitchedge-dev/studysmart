/**
 * Wave 48 Part A — "Run Full System Diagnostic" shared types.
 *
 * Pure types + validators only: no server imports, no env reads, no
 * I/O, so the client page (app/admin/health) and the server runner
 * (lib/healthSuiteServer.ts) share one contract. The runner does the
 * real work; this module only describes and validates its output.
 *
 * Honesty rules baked into the shape:
 *  - Every check is exactly one of PASS / FAIL / NOT-CONNECTED.
 *    NOT-CONNECTED means the external system a check needs (Stripe,
 *    Supabase Realtime) is not configured here — it is never a PASS
 *    in disguise.
 *  - Every check carries the latency it actually took and a plain
 *    detail line saying what really ran (unit-level checks say so;
 *    nothing here claims a live AI generation or a live charge).
 *  - Sub-checks record ok=true/false, or ok=null when that piece
 *    could not run because its system is not connected.
 */

export type HealthStatus = "PASS" | "FAIL" | "NOT-CONNECTED";

export const HEALTH_STATUSES: readonly HealthStatus[] = [
  "PASS",
  "FAIL",
  "NOT-CONNECTED",
];

export function isHealthStatus(value: unknown): value is HealthStatus {
  return (
    value === "PASS" || value === "FAIL" || value === "NOT-CONNECTED"
  );
}

export type HealthCheckId =
  | "auth-plan"
  | "guide-engine"
  | "arena"
  | "calculator"
  | "music-video"
  | "stripe"
  | "codes"
  | "realtime";

export type HealthCheckInfo = {
  id: HealthCheckId;
  title: string;
  /** What the check actually exercises — shown on the card. */
  description: string;
};

/** The 8 diagnostic checks, in display order. */
export const HEALTH_CHECKS: readonly HealthCheckInfo[] = [
  {
    id: "auth-plan",
    title: "Auth & default-to-free",
    description:
      "Plan resolution from subscription/membership rows (no rows = Free, expired pilot = Free) and OAuth provider flags (configured or honestly not-connected, never faked).",
  },
  {
    id: "guide-engine",
    title: "Guide engine (unit-level)",
    description:
      "Question-count floor, study-time depth scaling and image-batch compression/chunking on synthetic guide structures. No AI generation runs.",
  },
  {
    id: "arena",
    title: "Battle Arena",
    description:
      "Concept-idea locking, realm question counts (10–100 exact, never capped at 5) and realm catalog completeness.",
  },
  {
    id: "calculator",
    title: "Calculator & answer equivalence",
    description:
      "Equivalent-answer grading (1/2 = 0.5, 1/3 ≠ 0.5), expression evaluation, function sampling for plots and slider-parameter detection.",
  },
  {
    id: "music-video",
    title: "Music & Video Studio",
    description:
      "Music scorecard math (weights, pitch scoring, note detection), walkthrough video files on disk, and video-summary validation.",
  },
  {
    id: "stripe",
    title: "Stripe checkout & webhook",
    description:
      "Test-mode checkout session create + expire (only with a sk_test key), webhook bad-signature rejection, and webhook-handler idempotency with fake deps. Not-connected is reported, never passed.",
  },
  {
    id: "codes",
    title: "Access codes",
    description:
      "Prefix routing/parsing for SCH/SCHOLAR, FAM-PAR, FAM-KID, STU, TCH, ADM, TECH and class codes, plus the exact 30-day pilot clock.",
  },
  {
    id: "realtime",
    title: "Realtime & Study Mode locks",
    description:
      "Supabase Realtime channel subscribe + broadcast self round-trip, Study Mode lock mapping, and Call Parent channel naming.",
  },
];

export const HEALTH_CHECK_IDS: readonly HealthCheckId[] = HEALTH_CHECKS.map(
  (c) => c.id
);

export function isHealthCheckId(value: unknown): value is HealthCheckId {
  return (
    typeof value === "string" &&
    (HEALTH_CHECK_IDS as readonly string[]).includes(value)
  );
}

export function healthCheckInfo(id: HealthCheckId): HealthCheckInfo {
  const info = HEALTH_CHECKS.find((c) => c.id === id);
  // HEALTH_CHECKS covers every HealthCheckId by construction.
  return info as HealthCheckInfo;
}

/** One assertion inside a check. ok=null = could not run (not connected). */
export type HealthSubCheck = {
  name: string;
  ok: boolean | null;
  detail: string;
};

export type HealthCheckResult = {
  id: HealthCheckId;
  title: string;
  status: HealthStatus;
  /** Wall-clock time this check actually took, in milliseconds. */
  latencyMs: number;
  /** Plain-language summary of what really ran and what it found. */
  detail: string;
  subchecks: HealthSubCheck[];
};

export type DiagnosticSummary = {
  pass: number;
  fail: number;
  notConnected: number;
  total: number;
};

export type DiagnosticReport = {
  /** ISO timestamp of when the run finished. */
  ranAt: string;
  /** Wall-clock time for the whole suite (checks run in parallel). */
  totalMs: number;
  checks: HealthCheckResult[];
  summary: DiagnosticSummary;
};

/** The suite budget: the whole diagnostic must finish inside this. */
export const DIAGNOSTIC_BUDGET_MS = 15_000;

export function summarizeChecks(
  checks: readonly HealthCheckResult[]
): DiagnosticSummary {
  return {
    pass: checks.filter((c) => c.status === "PASS").length,
    fail: checks.filter((c) => c.status === "FAIL").length,
    notConnected: checks.filter((c) => c.status === "NOT-CONNECTED").length,
    total: checks.length,
  };
}

/**
 * Overall verdict: FAIL if anything failed, else NOT-CONNECTED if
 * anything is not connected, else PASS. A not-connected system is
 * never silently upgraded to a pass.
 */
export function overallStatus(
  checks: readonly HealthCheckResult[]
): HealthStatus {
  if (checks.some((c) => c.status === "FAIL")) return "FAIL";
  if (checks.some((c) => c.status === "NOT-CONNECTED")) {
    return "NOT-CONNECTED";
  }
  return "PASS";
}

export function diagnosticWithinBudget(
  report: Pick<DiagnosticReport, "totalMs">,
  budgetMs: number = DIAGNOSTIC_BUDGET_MS
): boolean {
  return (
    Number.isFinite(report.totalMs) &&
    report.totalMs >= 0 &&
    report.totalMs < budgetMs
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonNegativeFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

export function validateHealthSubCheck(
  value: unknown
): HealthSubCheck | null {
  if (!isRecord(value)) return null;
  if (typeof value.name !== "string" || value.name.trim() === "") return null;
  if (value.ok !== true && value.ok !== false && value.ok !== null) {
    return null;
  }
  if (typeof value.detail !== "string") return null;
  return { name: value.name, ok: value.ok, detail: value.detail };
}

/** Validate one check result (e.g. parsed back from the API JSON). */
export function validateHealthCheckResult(
  value: unknown
): HealthCheckResult | null {
  if (!isRecord(value)) return null;
  if (!isHealthCheckId(value.id)) return null;
  if (typeof value.title !== "string" || value.title.trim() === "") {
    return null;
  }
  if (!isHealthStatus(value.status)) return null;
  if (!isNonNegativeFiniteNumber(value.latencyMs)) return null;
  if (typeof value.detail !== "string" || value.detail.trim() === "") {
    return null;
  }
  if (!Array.isArray(value.subchecks)) return null;
  const subchecks: HealthSubCheck[] = [];
  for (const raw of value.subchecks) {
    const sub = validateHealthSubCheck(raw);
    if (!sub) return null;
    subchecks.push(sub);
  }
  return {
    id: value.id,
    title: value.title,
    status: value.status,
    latencyMs: value.latencyMs,
    detail: value.detail,
    subchecks,
  };
}

/**
 * Validate a whole report. The summary must agree with the checks —
 * a report whose counts lie about its own cards is rejected, and a
 * complete report carries all 8 checks exactly once.
 */
export function validateDiagnosticReport(
  value: unknown
): DiagnosticReport | null {
  if (!isRecord(value)) return null;
  if (typeof value.ranAt !== "string" || Number.isNaN(Date.parse(value.ranAt))) {
    return null;
  }
  if (!isNonNegativeFiniteNumber(value.totalMs)) return null;
  if (!Array.isArray(value.checks)) return null;
  const checks: HealthCheckResult[] = [];
  for (const raw of value.checks) {
    const check = validateHealthCheckResult(raw);
    if (!check) return null;
    checks.push(check);
  }
  const ids = checks.map((c) => c.id);
  if (new Set(ids).size !== ids.length) return null;
  if (
    checks.length !== HEALTH_CHECKS.length ||
    !HEALTH_CHECK_IDS.every((id) => ids.includes(id))
  ) {
    return null;
  }
  if (!isRecord(value.summary)) return null;
  const expected = summarizeChecks(checks);
  if (
    value.summary.pass !== expected.pass ||
    value.summary.fail !== expected.fail ||
    value.summary.notConnected !== expected.notConnected ||
    value.summary.total !== expected.total
  ) {
    return null;
  }
  return {
    ranAt: value.ranAt,
    totalMs: value.totalMs,
    checks,
    summary: expected,
  };
}

/** Human latency: "12 ms" under a second, "1.25 s" above it. */
export function formatLatency(latencyMs: number): string {
  if (!Number.isFinite(latencyMs) || latencyMs < 0) return "—";
  if (latencyMs < 1000) return `${Math.round(latencyMs)} ms`;
  return `${(latencyMs / 1000).toFixed(2)} s`;
}

// ---------------------------------------------------------------------------
// POST actions on /api/admin/health. Part A implements "diagnostic";
// the rest are wired in the page now and implemented by Part B on the
// same route — until then the route answers them honestly as
// not-implemented and the page shows that error as-is.
// ---------------------------------------------------------------------------

export const HEALTH_ACTIONS = [
  "diagnostic",
  "stress",
  "crawler",
  "sample-email",
  "sandbox-day25",
  "sandbox-day30",
  "sandbox-reset",
] as const;

export type HealthAction = (typeof HEALTH_ACTIONS)[number];

export function isHealthAction(value: unknown): value is HealthAction {
  return (
    typeof value === "string" &&
    (HEALTH_ACTIONS as readonly string[]).includes(value)
  );
}

/** Actions Part B implements on the same route. */
export const HEALTH_PART_B_ACTIONS: readonly HealthAction[] = [
  "stress",
  "crawler",
  "sample-email",
  "sandbox-day25",
  "sandbox-day30",
  "sandbox-reset",
];
