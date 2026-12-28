import { createHash } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServiceRole } from "@/lib/supabase";
import {
  looksLikeVipCode,
  normalizeSchoolCode,
  revealRateLimit,
} from "@/lib/schoolCode";
import {
  ensureMusicTeacherCodeRow,
  setToCodes,
} from "@/lib/masterAccessCodesServer";
import type { AccessCodeRow } from "@/lib/masterAccessCodes";

/**
 * POST /api/school/reveal-codes { code }
 *
 * Wave 73 one-school-code flow: a school enters the ONE code from
 * its outreach email (SCHOOL-{SLUG}-{8 random}, lib/schoolCode.ts)
 * on /schools-partner and gets its five designated role codes.
 *
 * Security, in order:
 *  - The school code carries 8 random chars (31^8) and is stored
 *    service-role-only (access_codes RLS, migration 0078/0099) —
 *    it is never enumerable from the client.
 *  - Exact-match lookup only; wrong codes get one generic message
 *    (no oracle for which part was wrong, no school-name leak).
 *  - Rate-limited per IP (10 attempts / 10 min, successes count)
 *    and every attempt is audit-logged to school_code_reveals
 *    (migration 0099; IP stored hashed, never raw). Audit insert is
 *    best-effort so a pre-0099 database still answers honestly.
 *  - The old deterministic VIP code (MENLO-VIP30) is explicitly
 *    refused here: it is guessable from the school name, so it
 *    must never reveal role codes. Schools that already received
 *    their 4 codes keep using them directly — nothing changes.
 *  - Revealing codes does NOT start the 30-day pilot. The clock
 *    starts when the first of the codes is activated at sign-up
 *    (redeem_access_code), exactly as before.
 */

export const dynamic = "force-dynamic";

// Per-instance attempt log (IP -> timestamps). Serverless instances
// each hold their own map; combined with the 31^8 code space and
// the audit log this is defence in depth, not the only barrier.
const attemptsByIp = new Map<string, number[]>();

function clientIp(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for") ?? "";
  return fwd.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "unknown";
}

function ipHash(ip: string): string {
  return createHash("sha256").update(ip).digest("hex").slice(0, 32);
}

const GENERIC_FAIL =
  "That school code isn't recognized. Check it against the email we sent your school — it looks like SCHOOL-NAME-XXXXXXXX.";

export async function POST(req: NextRequest) {
  const ip = clientIp(req);
  const now = Date.now();
  const gate = revealRateLimit(attemptsByIp.get(ip) ?? [], now);
  attemptsByIp.set(ip, gate.attempts);
  if (!gate.allowed) {
    return NextResponse.json(
      {
        ok: false,
        message:
          "Too many tries — wait a few minutes and try again, or reply to our email and we'll help.",
      },
      {
        status: 429,
        headers: {
          "Retry-After": String(Math.ceil(gate.retryAfterMs / 1000)),
        },
      },
    );
  }

  let raw = "";
  try {
    const body = (await req.json()) as { code?: unknown };
    raw = typeof body?.code === "string" ? body.code : "";
  } catch {
    return NextResponse.json(
      { ok: false, message: "Enter your school code." },
      { status: 400 },
    );
  }

  const sb = getSupabaseServiceRole();
  const audit = async (success: boolean, schoolName: string | null) => {
    if (!sb) return;
    try {
      await sb.from("school_code_reveals").insert({
        school_name: schoolName,
        success,
        ip_hash: ipHash(ip),
      });
    } catch {
      // Pre-0099 / audit unavailable: never block the answer.
    }
  };

  if (looksLikeVipCode(raw)) {
    await audit(false, null);
    return NextResponse.json(
      {
        ok: false,
        message:
          "That's the old VIP pilot code — it doesn't unlock the role codes. Use the school code from our email (it starts with SCHOOL-), or if you already have your codes, just use them at sign-up.",
      },
      { status: 400 },
    );
  }

  const code = normalizeSchoolCode(raw);
  if (!code) {
    await audit(false, null);
    return NextResponse.json(
      { ok: false, message: GENERIC_FAIL },
      { status: 400 },
    );
  }
  if (!sb) {
    return NextResponse.json(
      {
        ok: false,
        message: "School codes can't be checked right now — try again soon.",
      },
      { status: 503 },
    );
  }

  const { data: schoolRow, error } = await sb
    .from("access_codes")
    .select("*")
    .eq("code", code)
    .eq("type", "school")
    .in("status", ["active", "paid"])
    .maybeSingle();
  if (error) {
    // Pre-0099 the 'school' type cannot exist yet.
    return NextResponse.json(
      {
        ok: false,
        message: "School codes aren't set up yet — reply to our email and we'll send your codes directly.",
      },
      { status: 503 },
    );
  }
  if (!schoolRow) {
    await audit(false, null);
    return NextResponse.json(
      { ok: false, message: GENERIC_FAIL },
      { status: 404 },
    );
  }

  const row = schoolRow as AccessCodeRow;
  // The five codes: same set first, school-name fallback for sets
  // created before set_id linking (never another school's codes:
  // both queries are pinned to this row's set / exact name).
  let setRows: AccessCodeRow[] = [];
  if (row.set_id) {
    const { data } = await sb
      .from("access_codes")
      .select("*")
      .eq("set_id", row.set_id)
      .in("type", ["stu", "tch", "mus", "adm", "tech"])
      .in("status", ["active", "paid"]);
    setRows = (data ?? []) as AccessCodeRow[];
  }
  if (!setToCodes(setRows) && row.school_name) {
    const { data } = await sb
      .from("access_codes")
      .select("*")
      .ilike("school_name", row.school_name)
      .in("type", ["stu", "tch", "mus", "adm", "tech"])
      .in("status", ["active", "paid"]);
    setRows = (data ?? []) as AccessCodeRow[];
  }
  const codes = setToCodes(setRows);
  if (codes && !codes.musicTeacher && row.school_name) {
    // Wave 100: sets issued before the Music Teacher code existed
    // get their 5th code minted here (same pilot clock). Pre-0110
    // this honestly stays "" and the UI says it is on its way.
    codes.musicTeacher = await ensureMusicTeacherCodeRow(
      sb,
      { schoolName: row.school_name },
      setRows,
    );
  }
  if (!codes) {
    await audit(false, row.school_name);
    return NextResponse.json(
      {
        ok: false,
        message:
          "Your school code is right, but your codes aren't ready yet — reply to our email and we'll sort it out.",
      },
      { status: 409 },
    );
  }

  const anchor = setRows[0];
  const paid = row.status === "paid" || anchor?.status === "paid";
  const activatedAt = anchor?.activated_at ?? row.activated_at ?? null;
  const expiresAt = paid ? null : anchor?.expires_at ?? row.expires_at ?? null;
  const expired =
    !paid && !!expiresAt && Date.now() >= new Date(expiresAt).getTime();

  await audit(true, row.school_name);
  return NextResponse.json({
    ok: true,
    schoolName: row.school_name ?? "Your school",
    codes,
    pilot: {
      paid,
      activated: !!activatedAt,
      activatedAt,
      expiresAt,
      expired,
    },
    message: expired
      ? "Your 30-day pilot has ended — these codes have expired. Reply to our email about continuing."
      : activatedAt
        ? "Your pilot is already running — the 30 days started when the first code was activated."
        : "Your 30 days haven't started yet. They start the moment the first of these codes is used at sign-up — not today, and not when you opened this page.",
  });
}
