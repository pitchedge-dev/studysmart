import { NextRequest, NextResponse } from "next/server";
import { getSupabaseWithToken, isSupabaseConfigured } from "@/lib/supabase";
import { isScholarCodeFormat, normalizeScholarCode } from "@/lib/scholarCodes";

export const maxDuration = 30;

function bearerToken(req: NextRequest): string | null {
  const auth = req.headers.get("authorization") ?? "";
  return /^Bearer\s+(.+)$/i.exec(auth)?.[1]?.trim() ?? null;
}

/**
 * Scholar access codes (Wave 14 Job 1, Dec 7 2026) — the API half
 * of migration 0046 (scholar_access_codes + redeem_scholar_code +
 * issue_scholar_code_for_subscription).
 *
 * POST /api/scholar-code/redeem { code } — signed-in user redeems
 * one unused code for Scholar. The RPC decides (it also refuses
 * when the account already has Scholar or a School License, so a
 * code is never consumed needlessly and a School row is never
 * overwritten). Returns { ok, reason } — the client maps the
 * reason to the plain sentence (lib/scholarCodes.ts).
 *
 * GET /api/scholar-code — the success-page backstop: the signed-in
 * buyer of a Scholar subscription gets their spare code. The RPC
 * only issues against a Stripe-verified ACTIVE Scholar
 * subscription row belonging to the caller, and returns the same
 * code on repeat calls (one code per subscription). With no such
 * subscription there is no code — 404, never an invented one. The
 * webhook is the primary issuer (lib/checkout.ts
 * issueScholarCode dep); this route covers the buyer when the
 * webhook has not run yet, so the success page can always show
 * the code.
 *
 * No email is sent here: the sender is not wired (RESEND_API_KEY +
 * OUTREACH_FROM_EMAIL are not set — see the outreach notes), so the
 * code is shown on the success page and stored in the table. Do
 * NOT invent a sender.
 */

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { ok: false, reason: "not-recognised" },
      { status: 400 }
    );
  }
  const rawCode = typeof body?.code === "string" ? body.code : "";
  const code = normalizeScholarCode(rawCode);
  if (!isScholarCodeFormat(code)) {
    return NextResponse.json({ ok: false, reason: "not-recognised" });
  }
  const token = bearerToken(req);
  if (!token || !isSupabaseConfigured()) {
    return NextResponse.json(
      { ok: false, reason: "redeem-failed", message: "Sign in to use a Scholar code — it needs an account to go on." },
      { status: 401 }
    );
  }
  const sb = getSupabaseWithToken(token);
  if (!sb) {
    return NextResponse.json(
      { ok: false, reason: "redeem-failed", message: "Sign in to use a Scholar code — it needs an account to go on." },
      { status: 401 }
    );
  }
  const { data: userData, error: userError } = await sb.auth.getUser(token);
  if (userError || !userData?.user) {
    return NextResponse.json(
      { ok: false, reason: "redeem-failed", message: "Sign in to use a Scholar code — it needs an account to go on." },
      { status: 401 }
    );
  }
  const { data, error } = await sb.rpc("redeem_scholar_code", {
    p_code: code,
  });
  if (error) {
    console.error("[scholar-code] redeem rpc failed:", error.message);
    // The RPC function missing (migration 0046 not applied yet)
    // is the common cause — say so honestly instead of blaming
    // the code.
    const missing =
      error.code === "PGRST202" || error.code === "42883";
    return NextResponse.json({
      ok: false,
      reason: "redeem-failed",
      ...(missing
        ? { message: "Scholar codes need a quick database update before they can be used — try again later." }
        : {}),
    });
  }
  const result = (data ?? {}) as { ok?: unknown; reason?: unknown };
  if (result.ok === true) {
    return NextResponse.json({ ok: true });
  }
  const reason =
    typeof result.reason === "string" ? result.reason : "redeem-failed";
  return NextResponse.json({ ok: false, reason });
}

export async function GET(req: NextRequest) {
  const token = bearerToken(req);
  if (!token || !isSupabaseConfigured()) {
    return NextResponse.json(
      { ok: false, message: "Sign in to see your Scholar code." },
      { status: 401 }
    );
  }
  const sb = getSupabaseWithToken(token);
  if (!sb) {
    return NextResponse.json(
      { ok: false, message: "Sign in to see your Scholar code." },
      { status: 401 }
    );
  }
  const { data: userData, error: userError } = await sb.auth.getUser(token);
  const user = !userError ? userData?.user ?? null : null;
  if (!user) {
    return NextResponse.json(
      { ok: false, message: "Sign in to see your Scholar code." },
      { status: 401 }
    );
  }
  // The caller's own active Scholar subscription (RLS: users read
  // their own row). No row → no code: a Free account never gets
  // one issued here.
  const { data: sub, error: subError } = await sb
    .from("subscriptions")
    .select("stripe_subscription_id, status")
    .eq("user_id", user.id)
    .eq("plan", "scholar")
    .in("status", ["active", "trialing"])
    .maybeSingle();
  const row = sub as { stripe_subscription_id?: string | null } | null;
  const subscriptionId = row?.stripe_subscription_id ?? null;
  if (subError || !subscriptionId) {
    return NextResponse.json(
      {
        ok: false,
        message:
          "No Scholar subscription was found on this account yet — if you just paid, try again in a moment.",
      },
      { status: 404 }
    );
  }
  const { data, error } = await sb.rpc(
    "issue_scholar_code_for_subscription",
    { p_user_id: user.id, p_subscription_id: subscriptionId }
  );
  if (error || typeof data !== "string" || !data) {
    if (error) {
      console.error("[scholar-code] issue rpc failed:", error.message);
    }
    return NextResponse.json(
      {
        ok: false,
        message:
          "Your Scholar code couldn't be created just now — your Scholar plan itself is active, so try again in a moment.",
      },
      { status: 502 }
    );
  }
  // Whether this code is still unused (a spare to share) or
  // already redeemed — the buyer sees the truth, not a guess.
  const { data: codeRow } = await sb
    .from("scholar_access_codes")
    .select("status")
    .eq("code", data)
    .maybeSingle();
  const status =
    (codeRow as { status?: string } | null)?.status ?? "unused";
  return NextResponse.json({
    ok: true,
    code: data,
    status,
    redeemed: status === "redeemed",
  });
}
