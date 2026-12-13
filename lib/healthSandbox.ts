/**
 * Pilot sandbox — Day 25 / Day 30 simulation (Wave 48 Part B,
 * Dec 12 2026).
 *
 * Lets the founder rehearse the end of a 30-day school pilot on a
 * TEST school only, without waiting 30 days and without touching a
 * real school:
 *  - Day 25: build the 1-page Pilot Impact Report email from the
 *    REAL recorded counts for that set (access_codes +
 *    code_redemptions via the service role). Counts that were never
 *    recorded read as an honest 0 — usage is never invented. The
 *    report is returned for preview; this module sends nothing.
 *  - Day 30: expire the test set's 4 codes now (status "expired",
 *    expires_at = now) and verify the lock with pilotGate /
 *    isPilotExpired (lib/masterAccessCodes.ts) on the updated rows.
 *  - Reset: restore the 4 codes to active and clear
 *    activated_at/expires_at, then verify the gate is open again.
 *
 * SAFETY: every mutation first proves the set is a test set — all 4
 * pilot rows present, one set, and every row a test row (school name
 * contains the word TEST, or metadata.test is true). Anything else
 * is refused before a single write. If the service-role client or
 * the access_codes table (migration 0078) is missing, the result is
 * an honest not-connected error, never a fake success.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  PILOT_TYPES,
  daysRemaining,
  isPilotExpired,
  pilotGate,
  type AccessCodeRow,
  type AccessCodeType,
} from "./masterAccessCodes";

export type SandboxAction = "day25" | "day30" | "reset";

export type SandboxSelector = {
  setId?: string | null;
  schoolName?: string | null;
};

export type SandboxResult = {
  ok: boolean;
  action: SandboxAction;
  /** True when the DB/env needed for this is not connected yet. */
  notConnected?: boolean;
  /** Suggested HTTP status for the route layer. */
  httpStatus: number;
  error?: string;
  schoolName?: string;
  setId?: string | null;
  /** Day 25: the built report email (preview only, not sent). */
  report?: { subject: string; body: string };
  usage?: PilotUsage;
  /** Day 30 / reset: gate verdict per code after the write. */
  verification?: {
    code: string;
    type: AccessCodeType;
    status: string;
    expired: boolean;
    gateBlocked: boolean;
    headline: string | null;
  }[];
  /** True when every code's gate matches the action's intent. */
  lockVerified?: boolean;
};

// ---------------------------------------------------------------------------
// Test-set identification (pure)
// ---------------------------------------------------------------------------

/**
 * A row belongs to a test school when its school name contains the
 * word TEST (e.g. "Test School", "TEST — Meadowbrook") or its
 * metadata flags it (metadata.test === true). Word-boundary match:
 * "Latest School" is a real school, not a test school.
 */
export function isTestSchoolRow(
  row: Pick<AccessCodeRow, "school_name" | "metadata">,
): boolean {
  const meta = row.metadata ?? {};
  if (meta.test === true || meta.test === "true" || meta.test === 1) return true;
  const name = row.school_name ?? "";
  return /(^|[^A-Za-z])TEST([^A-Za-z]|$)/i.test(name);
}

export type SandboxSetCheck = {
  ok: boolean;
  problems: string[];
  schoolName: string;
  setId: string | null;
};

/**
 * Prove a row set is safe to simulate on: exactly the 4 pilot types,
 * one set_id (or one school name when set_id is null), every row a
 * test row, and no paid row (a paid school must never be expired,
 * test-named or not).
 */
export function checkSandboxSet(rows: AccessCodeRow[]): SandboxSetCheck {
  const problems: string[] = [];
  const schoolName = rows[0]?.school_name ?? "(unnamed school)";
  const setId = rows[0]?.set_id ?? null;
  if (rows.length === 0) problems.push("No access-code rows found for this set.");
  for (const type of PILOT_TYPES) {
    const matches = rows.filter((r) => r.type === type);
    if (matches.length === 0) problems.push(`Missing the ${type.toUpperCase()} code row.`);
    if (matches.length > 1) problems.push(`More than one ${type.toUpperCase()} code row — not a single pilot set.`);
  }
  if (rows.some((r) => !PILOT_TYPES.includes(r.type))) {
    problems.push("Set contains a non-pilot code (SCH/FAM) — refusing to touch it.");
  }
  const setIds = new Set(rows.map((r) => r.set_id ?? `name:${r.school_name ?? ""}`));
  if (setIds.size > 1) problems.push("Rows span more than one pilot set.");
  const names = new Set(rows.map((r) => (r.school_name ?? "").toLowerCase()));
  if (names.size > 1) problems.push("Rows span more than one school name.");
  for (const row of rows) {
    if (!isTestSchoolRow(row)) {
      problems.push(
        `"${row.school_name ?? "(unnamed)"}" is not a test school (name must contain TEST or metadata.test must be true) — sandbox refused.`,
      );
      break;
    }
  }
  if (rows.some((r) => r.status === "paid")) {
    problems.push("A code in this set is paid — paid schools never expire, sandbox refused.");
  }
  return { ok: problems.length === 0, problems, schoolName, setId };
}

// ---------------------------------------------------------------------------
// Usage summary + Day 25 Pilot Impact Report (pure)
// ---------------------------------------------------------------------------

export type PilotUsage = {
  schoolName: string;
  status: string;
  activatedAt: string | null;
  expiresAt: string | null;
  daysRemaining: number | null;
  /** Linked accounts per pilot type, from code_redemptions. */
  linkedByType: Record<"stu" | "tch" | "adm" | "tech", number>;
  totalLinked: number;
  codes: { type: AccessCodeType; code: string; linked: number }[];
};

/**
 * Summarise real recorded usage. `redemptions` is the
 * code_redemptions rows for this set's code ids; when it is null the
 * caller could not read them and must NOT present zeros — the server
 * helpers below turn that into a not-connected error instead. When
 * the rows were read and there are none, the counts are honestly 0.
 */
export function summarizePilotUsage(
  rows: AccessCodeRow[],
  redemptions: { code_id: string }[],
  now: Date = new Date(),
): PilotUsage {
  const linkedByCodeId = new Map<string, number>();
  for (const r of redemptions) {
    linkedByCodeId.set(r.code_id, (linkedByCodeId.get(r.code_id) ?? 0) + 1);
  }
  const linkedByType = { stu: 0, tch: 0, adm: 0, tech: 0 };
  const codes = PILOT_TYPES.flatMap((type) => {
    const row = rows.find((r) => r.type === type);
    if (!row) return [];
    const linked = linkedByCodeId.get(row.id) ?? 0;
    linkedByType[type as keyof typeof linkedByType] = linked;
    return [{ type, code: row.code, linked }];
  });
  const first = rows[0];
  const expired = rows.some((r) => isPilotExpired(r, now));
  return {
    schoolName: first?.school_name ?? "(unnamed school)",
    status: expired ? "expired" : (first?.status ?? "active"),
    activatedAt: first?.activated_at ?? null,
    expiresAt: first?.expires_at ?? null,
    daysRemaining: first ? daysRemaining(first, now) : null,
    linkedByType,
    totalLinked: Object.values(linkedByType).reduce((a, b) => a + b, 0),
    codes,
  };
}

const fmtDate = (iso: string | null) =>
  iso ? new Date(iso).toUTCString().slice(0, 16) : null;

/**
 * Build the 1-page Day 25 Pilot Impact Report email from recorded
 * counts. Every number comes from `usage`; anything not recorded is
 * shown as 0 and said so in plain words. `simulated` labels the
 * sandbox rehearsal so a test report can never be mistaken for a
 * real school's report.
 */
export function buildPilotImpactReport(input: {
  usage: PilotUsage;
  now?: Date;
  simulated?: boolean;
}): { subject: string; body: string } {
  const { usage } = input;
  const lines: string[] = [];
  if (input.simulated) {
    lines.push(
      "[SANDBOX SIMULATION — Day 25 rehearsal on a test school. " +
        "The counts below are the real recorded counts for this test set.]",
      "",
    );
  }
  lines.push(
    `Hi ${usage.schoolName} team,`,
    "",
    `You're on day 25 of your 30-day StudySMART pilot, so here's a one-page look at how it's going so far.`,
    "",
    "Recorded usage so far (straight from our access-code records — anything not recorded is shown as 0, never estimated):",
    `• Student accounts linked: ${usage.linkedByType.stu}`,
    `• Teacher accounts linked: ${usage.linkedByType.tch} (pilot includes up to 5 teachers)`,
    `• Administration accounts linked: ${usage.linkedByType.adm}`,
    `• Tech Department accounts linked: ${usage.linkedByType.tech}`,
    `• Total accounts linked: ${usage.totalLinked}`,
    "",
  );
  if (usage.totalLinked === 0) {
    lines.push(
      "No accounts have linked yet — the zeros above are the real recorded numbers. " +
        "If your codes haven't been shared with teachers yet, there's still time: the pilot clock only started when the first code was activated.",
      "",
    );
  }
  if (usage.activatedAt && usage.expiresAt) {
    lines.push(
      `Pilot activated: ${fmtDate(usage.activatedAt)}. Pilot ends: ${fmtDate(usage.expiresAt)}` +
        (usage.daysRemaining !== null
          ? ` (${usage.daysRemaining} day${usage.daysRemaining === 1 ? "" : "s"} remaining).`
          : "."),
      "",
    );
  } else {
    lines.push(
      "Your 30-day clock hasn't started yet — it begins the moment the first of your 4 role codes is activated, so you still have the full 30 days.",
      "",
    );
  }
  lines.push(
    "When the pilot ends, your school can continue on the Founding Schools plan: $299/month (or $2,999/year) for unlimited school-wide access — every student, teacher, administrator and tech account, no seat caps.",
    "",
    "Want to keep going, or have questions about what your teachers are seeing? Just reply to this email.",
    "",
    "Sincerely,",
    "Aarav Khanna",
    "Founder of StudySMART",
  );
  return {
    subject:
      `${input.simulated ? "[Sandbox] " : ""}Your StudySMART pilot at ` +
      `${usage.schoolName} — Day 25 impact report`,
    body: lines.join("\n"),
  };
}

// ---------------------------------------------------------------------------
// Simulation planning (pure)
// ---------------------------------------------------------------------------

export type SandboxPlan = {
  ok: boolean;
  problems: string[];
  /** Row updates to apply (empty for day25 — it only reads). */
  updates: { id: string; patch: Record<string, unknown> }[];
};

/**
 * Plan a sandbox action against a checked test set. Day 30 expires
 * all 4 codes at `now`; reset restores active and clears the pilot
 * clock so the set can be rehearsed again. Refuses (ok: false, no
 * updates) unless checkSandboxSet passes.
 */
export function planSandboxAction(
  rows: AccessCodeRow[],
  action: SandboxAction,
  now: Date = new Date(),
): SandboxPlan {
  const check = checkSandboxSet(rows);
  if (!check.ok) return { ok: false, problems: check.problems, updates: [] };
  if (action === "day25") return { ok: true, problems: [], updates: [] };
  const patch: Record<string, unknown> =
    action === "day30"
      ? { status: "expired", expires_at: now.toISOString() }
      : { status: "active", activated_at: null, expires_at: null };
  return {
    ok: true,
    problems: [],
    updates: rows.map((r) => ({ id: r.id, patch })),
  };
}

/** Gate verdicts for a set of rows — the lock check after a write. */
export function verifySandboxLock(rows: AccessCodeRow[], now: Date = new Date()) {
  return PILOT_TYPES.flatMap((type) => {
    const row = rows.find((r) => r.type === type);
    if (!row) return [];
    const gate = pilotGate(row, now);
    return [{
      code: row.code,
      type: row.type,
      status: row.status,
      expired: isPilotExpired(row, now),
      gateBlocked: gate.blocked,
      headline: gate.headline,
    }];
  });
}

// ---------------------------------------------------------------------------
// Server helpers (service role; client injected for tests)
// ---------------------------------------------------------------------------

const MISSING_TABLE_RE =
  /access_codes|code_redemptions|does not exist|schema cache/i;

function notConnected(action: SandboxAction, detail: string): SandboxResult {
  return {
    ok: false,
    action,
    notConnected: true,
    httpStatus: 503,
    error:
      `Sandbox isn't connected yet — ${detail} ` +
      "Nothing was changed.",
  };
}

type FetchOutcome =
  | { ok: true; rows: AccessCodeRow[] }
  | { ok: false; result: SandboxResult };

/**
 * Load the target test set. With a selector (setId / schoolName) it
 * loads exactly that set; without one it auto-discovers test sets
 * and proceeds only when exactly one exists — with several test
 * schools the founder must say which, so a rehearsal can never hit
 * the wrong set by accident.
 */
async function fetchSandboxRows(
  sb: SupabaseClient,
  action: SandboxAction,
  selector: SandboxSelector,
): Promise<FetchOutcome> {
  let query = sb
    .from("access_codes")
    .select("*")
    .in("type", [...PILOT_TYPES]);
  if (selector.setId) query = query.eq("set_id", selector.setId);
  if (selector.schoolName) query = query.ilike("school_name", selector.schoolName);
  const { data, error } = await query;
  if (error) {
    if (MISSING_TABLE_RE.test(error.message ?? "")) {
      return { ok: false, result: notConnected(action,
        "the access_codes table isn't reachable (migration 0078 may not be applied yet).") };
    }
    return { ok: false, result: { ok: false, action, httpStatus: 502,
      error: `Couldn't read access_codes: ${error.message}` } };
  }
  const rows = (data ?? []) as AccessCodeRow[];

  if (selector.setId || selector.schoolName) {
    if (rows.length === 0) {
      return { ok: false, result: { ok: false, action, httpStatus: 404,
        error: "No pilot set found for that setId/schoolName." } };
    }
    return { ok: true, rows };
  }

  // Auto-discover: group into sets, keep the test ones.
  const bySet = new Map<string, AccessCodeRow[]>();
  for (const row of rows) {
    const key = row.set_id ?? `name:${(row.school_name ?? "").toLowerCase()}`;
    bySet.set(key, [...(bySet.get(key) ?? []), row]);
  }
  const testSets = [...bySet.values()].filter((set) =>
    set.every((r) => isTestSchoolRow(r)),
  );
  if (testSets.length === 0) {
    return { ok: false, result: { ok: false, action, httpStatus: 404,
      error:
        "No test pilot set exists yet. Create one for a school whose name " +
        "contains TEST (or metadata.test = true), then run the sandbox." } };
  }
  if (testSets.length > 1) {
    const names = testSets.map((s) => s[0]?.school_name ?? "(unnamed)").join(", ");
    return { ok: false, result: { ok: false, action, httpStatus: 409,
      error:
        `More than one test pilot set exists (${names}). ` +
        "Pass schoolName or setId to choose which one to simulate." } };
  }
  return { ok: true, rows: testSets[0] };
}

async function loadCheckedSet(
  sb: SupabaseClient | null,
  action: SandboxAction,
  selector: SandboxSelector,
): Promise<FetchOutcome> {
  if (!sb) {
    return { ok: false, result: notConnected(action,
      "SUPABASE_SERVICE_ROLE_KEY isn't configured on the server.") };
  }
  const fetched = await fetchSandboxRows(sb, action, selector);
  if (!fetched.ok) return fetched;
  const check = checkSandboxSet(fetched.rows);
  if (!check.ok) {
    return { ok: false, result: { ok: false, action, httpStatus: 403,
      error: check.problems.join(" "),
      schoolName: check.schoolName, setId: check.setId } };
  }
  return fetched;
}

/** Day 25: build the impact report from real recorded counts. */
export async function runSandboxDay25(
  sb: SupabaseClient | null,
  selector: SandboxSelector = {},
  now: Date = new Date(),
): Promise<SandboxResult> {
  const loaded = await loadCheckedSet(sb, "day25", selector);
  if (!loaded.ok) return loaded.result;
  const rows = loaded.rows;
  const { data, error } = await (sb as SupabaseClient)
    .from("code_redemptions")
    .select("code_id, role, linked_at")
    .in("code_id", rows.map((r) => r.id));
  if (error) {
    // Counts we cannot read must not be reported as zeros.
    if (MISSING_TABLE_RE.test(error.message ?? "")) {
      return notConnected("day25",
        "the code_redemptions table isn't reachable (migration 0078 may not be applied yet), so usage counts can't be read.");
    }
    return { ok: false, action: "day25", httpStatus: 502,
      error: `Couldn't read code_redemptions: ${error.message}` };
  }
  const usage = summarizePilotUsage(rows, (data ?? []) as { code_id: string }[], now);
  const report = buildPilotImpactReport({ usage, now, simulated: true });
  return {
    ok: true,
    action: "day25",
    httpStatus: 200,
    schoolName: usage.schoolName,
    setId: rows[0]?.set_id ?? null,
    usage,
    report,
  };
}

/** Day 30 (expire now) and reset (restore active), with lock verify. */
export async function runSandboxMutation(
  sb: SupabaseClient | null,
  action: "day30" | "reset",
  selector: SandboxSelector = {},
  now: Date = new Date(),
): Promise<SandboxResult> {
  const loaded = await loadCheckedSet(sb, action, selector);
  if (!loaded.ok) return loaded.result;
  const rows = loaded.rows;
  const plan = planSandboxAction(rows, action, now);
  if (!plan.ok) {
    return { ok: false, action, httpStatus: 403, error: plan.problems.join(" ") };
  }
  const client = sb as SupabaseClient;
  const patch = plan.updates[0]?.patch ?? {};
  const { error } = await client
    .from("access_codes")
    .update(patch)
    .in("id", plan.updates.map((u) => u.id));
  if (error) {
    if (MISSING_TABLE_RE.test(error.message ?? "")) {
      return notConnected(action,
        "the access_codes table isn't reachable (migration 0078 may not be applied yet).");
    }
    return { ok: false, action, httpStatus: 502,
      error: `Couldn't update the test set: ${error.message}` };
  }
  // Re-read and verify the lock on the rows as stored, not as hoped.
  const { data, error: readError } = await client
    .from("access_codes")
    .select("*")
    .in("id", rows.map((r) => r.id));
  if (readError || !data) {
    return { ok: false, action, httpStatus: 502,
      error:
        "The update was applied but the set couldn't be re-read to verify " +
        `the lock: ${readError?.message ?? "no rows returned"}` };
  }
  const updated = data as AccessCodeRow[];
  const verification = verifySandboxLock(updated, now);
  const lockVerified =
    verification.length === 4 &&
    (action === "day30"
      ? verification.every((v) => v.expired && v.gateBlocked)
      : verification.every((v) => !v.expired && !v.gateBlocked));
  return {
    ok: lockVerified,
    action,
    httpStatus: lockVerified ? 200 : 500,
    ...(lockVerified
      ? {}
      : { error: "The write landed but the pilot gate verdict doesn't match the simulation — inspect the verification rows." }),
    schoolName: updated[0]?.school_name ?? undefined,
    setId: updated[0]?.set_id ?? null,
    verification,
    lockVerified,
  };
}
