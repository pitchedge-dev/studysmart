import { NextRequest, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  getSupabaseServiceRole, getSupabaseWithToken, isRpcFunctionMissing,
  isSupabaseConfigured, parseVerifyRoleCodeRpcResult,
} from "@/lib/supabase";
import { detectCodePrefix, REDEEM_UNKNOWN_MESSAGE } from "@/lib/familyPlan";
import { SCHOLAR_REDEEM_MESSAGES, type ScholarRedeemReason } from "@/lib/scholarCodes";
import {
  createMembershipForVerifiedCode, membershipFailureMessage,
  type MembershipDirectStore, type MembershipRpcCaller,
} from "@/lib/membershipForVerifiedCode";
import type { OnboardingRole } from "@/lib/roleCodes";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * POST /api/redeem-code { code } — Wave 45 universal redeem box.
 * Prefix routing (lib/familyPlan.ts detectCodePrefix):
 *   FAM-PAR- → redeem_family_code RPC (0076) → /parent-portal
 *   FAM-KID- → redeem_family_code RPC        → / (student hub;
 *              spec /study-hub does not exist as a route)
 *   SCH-/SCHOLAR- → redeem_scholar_code RPC (0046, reused)
 *   STU-/TCH-/ADM-/TECH- + {PREFIX}-ROLE-NNNN → verify_school_
 *              role_code + createMembershipForVerifiedCode
 *              (existing role-code redemption, reused) →
 *              / , /teacher, /school-admin, /tech
 * Single-use binding + 2+2 seat limits live in the RPCs/helpers.
 * Honest errors; pre-migration family codes say so plainly.
 * Response: { ok, kind?, redirect?, message }.
 */
function bearerToken(req: NextRequest): string | null {
  const auth = req.headers.get("authorization") ?? "";
  return /^Bearer\s+(.+)$/i.exec(auth)?.[1]?.trim() ?? null;
}
const rpcCallerFor = (client: SupabaseClient): MembershipRpcCaller => ({
  rpc: async (fn, args) => {
    const { data, error } = await client.rpc(fn, args);
    return { data, error };
  },
});
function directStoreFor(client: SupabaseClient): MembershipDirectStore {
  return {
    insertMembership: async (row) => {
      const { error } = await client.from("school_memberships").insert({
        school_id: row.schoolId, user_id: row.userId,
        role: row.role, status: row.status,
      });
      return error ? { ok: false, code: error.code, message: error.message } : { ok: true };
    },
    readMembership: async (userId, schoolId) => {
      const { data } = await client.from("school_memberships")
        .select("role,status").eq("school_id", schoolId)
        .eq("user_id", userId).maybeSingle();
      const row = data as { role?: unknown; status?: unknown } | null;
      return row && typeof row.role === "string" && typeof row.status === "string"
        ? { role: row.role, status: row.status } : null;
    },
    updateMembership: async (userId, schoolId, patch) => {
      const { error } = await client.from("school_memberships")
        .update({ role: patch.role, status: patch.status })
        .eq("school_id", schoolId).eq("user_id", userId);
      return error ? { ok: false, message: error.message } : { ok: true };
    },
  };
}

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try { body = (await req.json()) as Record<string, unknown>; }
  catch { return NextResponse.json({ ok: false, message: REDEEM_UNKNOWN_MESSAGE }, { status: 400 }); }
  const detected = detectCodePrefix(typeof body?.code === "string" ? body.code : "");
  if (detected.kind === "unknown") {
    return NextResponse.json({ ok: false, message: REDEEM_UNKNOWN_MESSAGE });
  }
  const token = bearerToken(req);
  if (!token || !isSupabaseConfigured()) {
    return NextResponse.json(
      { ok: false, message: "Sign in first — a code needs an account to go on." },
      { status: 401 });
  }
  const sb = getSupabaseWithToken(token);
  if (!sb) return NextResponse.json({ ok: false, message: "Sign in first — a code needs an account to go on." }, { status: 401 });
  const { data: userData, error: userError } = await sb.auth.getUser(token);
  if (userError || !userData?.user) {
    return NextResponse.json({ ok: false, message: "Sign in first — a code needs an account to go on." }, { status: 401 });
  }
  const user = userData.user;
  const ok = (message: string) => NextResponse.json(
    { ok: true, kind: detected.kind, redirect: detected.redirect, message });

  if (detected.kind === "family-parent" || detected.kind === "family-child") {
    const { data, error } = await sb.rpc("redeem_family_code", { p_code: detected.code });
    if (error) {
      console.error("[redeem-code] family rpc failed:", error.message);
      return NextResponse.json({ ok: false, message: isRpcFunctionMissing(error)
        ? "Family codes need a quick database update before they can be used — try again later."
        : "That family code couldn't be applied just now — try again in a moment." });
    }
    const r = (data ?? {}) as { ok?: unknown; reason?: unknown };
    if (r.ok === true) {
      return ok(detected.kind === "family-parent"
        ? "Welcome to StudySMART Family — your parent seat is set up."
        : "Welcome to StudySMART Family — everything is unlocked for you.");
    }
    const messages: Record<string, string> = {
      "not-recognised": "That family code wasn't recognised — check it and try again.",
      "code-already-used": "That family code is already used by another account. Each code works for one person — ask the family plan owner for a spare code.",
      "subscription-inactive": "That family's plan isn't active right now, so the code can't be used yet.",
      "not-signed-in": "Sign in first — a code needs an account to go on.",
    };
    return NextResponse.json({ ok: false, message:
      messages[typeof r.reason === "string" ? r.reason : ""] ??
      "That family code couldn't be applied just now — try again in a moment." });
  }

  if (detected.kind === "scholar") {
    const { data, error } = await sb.rpc("redeem_scholar_code", { p_code: detected.code });
    if (error) {
      console.error("[redeem-code] scholar rpc failed:", error.message);
      return NextResponse.json({ ok: false, message: isRpcFunctionMissing(error)
        ? "Scholar codes need a quick database update before they can be used — try again later."
        : "That Scholar code couldn't be applied just now — try again in a moment." });
    }
    const r = (data ?? {}) as { ok?: unknown; reason?: unknown };
    if (r.ok === true) return ok("Scholar unlocked — everything is unlimited now.");
    const reason = (typeof r.reason === "string" ? r.reason : "redeem-failed") as ScholarRedeemReason;
    return NextResponse.json({ ok: false, message:
      SCHOLAR_REDEEM_MESSAGES[reason] ?? SCHOLAR_REDEEM_MESSAGES["redeem-failed"] });
  }

  // Wave 47: master access_codes first (pilot sets + SCH mirrors).
  // not-recognised / pre-0078 falls through to legacy tables so
  // TEST-* and older codes keep working.
  {
    const { data, error } = await sb.rpc("redeem_access_code",
      { p_code: detected.code });
    const r = (data ?? {}) as { ok?: unknown; reason?: unknown;
      role?: unknown; school_id?: unknown; school_name?: unknown };
    if (!error && r.ok === true) {
      if (typeof r.school_id === "string" && r.school_id) {
        const service = getSupabaseServiceRole();
        const outcome = await createMembershipForVerifiedCode(
          rpcCallerFor(sb), service ? rpcCallerFor(service) : null,
          user.id, r.school_id, (r.role as OnboardingRole) ?? "student",
          detected.code, service ? directStoreFor(service) : null);
        if (!outcome.created) {
          return NextResponse.json({ ok: false,
            message: membershipFailureMessage(outcome.reason) });
        }
        const redirect = detected.kind === "school-teacher" ? "/teacher"
          : detected.kind === "school-admin" ? "/school-admin"
          : detected.kind === "school-tech" ? "/tech" : "/";
        return NextResponse.json({ ok: true, kind: detected.kind, redirect,
          message: `You're connected to ${typeof r.school_name === "string" ? r.school_name : "your school"} — welcome in.` });
      }
    } else if (!error && r.reason === "pilot-expired") {
      return NextResponse.json({ ok: false, kind: detected.kind,
        redirect: "/pilot-ended",
        message: "Your 30-Day School Pilot Has Ended — Upgrade to the $299/mo ($2,999/yr) Founding School Plan to Continue" });
    } else if (!error && r.reason === "seat-cap-reached") {
      return NextResponse.json({ ok: false,
        message: "This pilot already has 5 teachers linked — the pilot allowance is full. Upgrading to the paid school plan removes the cap." });
    } else if (!error && r.reason === "revoked") {
      return NextResponse.json({ ok: false,
        message: "That code has been revoked — ask your school for a current code." });
    }
  }

  // School role codes: verify, then reuse membership creation.
  const { data, error } = await sb.rpc("verify_school_role_code", { p_code: detected.code });
  if (error) {
    console.error("[redeem-code] role verify failed:", error.message);
    return NextResponse.json({ ok: false, message:
      "That school code couldn't be checked just now — try again in a moment." });
  }
  const row = parseVerifyRoleCodeRpcResult(data);
  if (!row) {
    return NextResponse.json({ ok: false, message:
      "That school code wasn't recognised — check it with your school and try again." });
  }
  const role = row.role as OnboardingRole;
  const service = getSupabaseServiceRole();
  const outcome = await createMembershipForVerifiedCode(
    rpcCallerFor(sb), service ? rpcCallerFor(service) : null,
    user.id, row.schoolId, role, detected.code,
    service ? directStoreFor(service) : null);
  if (!outcome.created) {
    return NextResponse.json({ ok: false, message: membershipFailureMessage(outcome.reason) });
  }
  const redirect = detected.kind === "school-teacher" ? "/teacher"
    : detected.kind === "school-admin" ? "/school-admin"
    : detected.kind === "school-tech" ? "/tech" : "/";
  return NextResponse.json({ ok: true, kind: detected.kind, redirect,
    message: `You're connected to ${row.schoolName ?? "your school"} — welcome in.` });
}
