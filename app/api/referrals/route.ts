import { NextRequest, NextResponse } from "next/server";
import { getSupabaseWithToken, isSupabaseConfigured } from "@/lib/supabase";
import { isRpcFunctionMissing } from "@/lib/supabase";
import {
  inviteeDisplayName,
  normalizeReferralCode,
  referralLink,
  rewardedInWindow,
  REFERRAL_MONTHLY_CAP,
} from "@/lib/referrals";

export const maxDuration = 30;

/**
 * Wave 62 referral invites — API half of migration 0089.
 *
 * GET  /api/referrals            → my code, link, invite list
 * POST /api/referrals {action:"claim", code}    → invitee joins
 * POST /api/referrals {action:"complete"}       → invitee's first
 *      real action; server verifies proof, grants both weeks
 *
 * Graceful pre-migration: RPCs missing → {available:false} and
 * the UI hides itself. Nothing is faked.
 */

function bearerToken(req: NextRequest): string | null {
  const auth = req.headers.get("authorization") ?? "";
  return /^Bearer\s+(.+)$/i.exec(auth)?.[1]?.trim() ?? null;
}

async function authedClient(req: NextRequest) {
  const token = bearerToken(req);
  if (!token || !isSupabaseConfigured()) return null;
  const sb = getSupabaseWithToken(token);
  if (!sb) return null;
  const { data, error } = await sb.auth.getUser(token);
  if (error || !data?.user) return null;
  return { sb, user: data.user };
}

const UNAVAILABLE = { ok: false, available: false } as const;

export async function GET(req: NextRequest) {
  const auth = await authedClient(req);
  if (!auth) {
    return NextResponse.json(
      { ok: false, message: "Sign in to invite friends." },
      { status: 401 }
    );
  }
  const { sb, user } = auth;
  const { data: code, error: codeError } = await sb.rpc(
    "get_or_create_referral_code"
  );
  if (codeError || !code) {
    if (codeError && isRpcFunctionMissing(codeError)) {
      return NextResponse.json(UNAVAILABLE);
    }
    return NextResponse.json(
      { ok: false, message: "Invites are not available right now." },
      { status: 503 }
    );
  }
  const { data: rows } = await sb
    .from("referrals")
    .select("status, invitee_first_name, joined_at, rewarded_at, inviter_rewarded")
    .eq("inviter_id", user.id)
    .order("joined_at", { ascending: false })
    .limit(50);
  const list = ((rows ?? []) as Array<{
    status: string;
    invitee_first_name: string | null;
    joined_at: string;
    rewarded_at: string | null;
    inviter_rewarded: boolean;
  }>).map((r) => ({
    status: r.status,
    name: inviteeDisplayName(r.invitee_first_name),
    joinedAt: r.joined_at,
    rewardedAt: r.rewarded_at,
    inviterRewarded: r.inviter_rewarded,
  }));
  const origin = new URL(req.url).origin;
  return NextResponse.json({
    ok: true,
    available: true,
    code: code as string,
    link: referralLink(origin, code as string),
    invites: list,
    rewardedLast30Days: rewardedInWindow(
      list.map((r) => ({ rewardedAt: r.rewardedAt }))
    ),
    monthlyCap: REFERRAL_MONTHLY_CAP,
  });
}

export async function POST(req: NextRequest) {
  const auth = await authedClient(req);
  if (!auth) {
    return NextResponse.json(
      { ok: false, message: "Sign in first." },
      { status: 401 }
    );
  }
  const { sb } = auth;
  let body: { action?: string; code?: string } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, message: "Bad request." }, { status: 400 });
  }

  if (body.action === "claim") {
    const code = normalizeReferralCode(body.code);
    if (!code) {
      return NextResponse.json({ ok: false, reason: "unknown-code" });
    }
    const { data, error } = await sb.rpc("claim_referral", { p_code: code });
    if (error) {
      if (isRpcFunctionMissing(error)) return NextResponse.json(UNAVAILABLE);
      return NextResponse.json(
        { ok: false, message: "Could not record the invite." },
        { status: 503 }
      );
    }
    return NextResponse.json({ available: true, ...(data as object) });
  }

  if (body.action === "complete") {
    const { data, error } = await sb.rpc("complete_referral_reward");
    if (error) {
      if (isRpcFunctionMissing(error)) return NextResponse.json(UNAVAILABLE);
      return NextResponse.json(
        { ok: false, message: "Could not check the reward." },
        { status: 503 }
      );
    }
    return NextResponse.json({ available: true, ...(data as object) });
  }

  return NextResponse.json({ ok: false, message: "Unknown action." }, { status: 400 });
}
