import { NextRequest, NextResponse } from "next/server";
import { isStripeConfigured, verifyCheckoutSession } from "@/lib/checkout";
import { claimFamilySeat, ensureFamilyGroup, type FamilyGroupClient } from "@/lib/familyGroupServer";
import type { FamilyRole } from "@/lib/familyCodes";
import { getSupabaseServiceRole, getSupabaseWithToken, isSupabaseConfigured } from "@/lib/supabase";

export const maxDuration = 30;

/**
 * Wave 45 — post-payment role selector seat claim.
 * POST { session_id, role: "parent" | "student" } with the caller's
 * bearer token. The Stripe session must verify as PAID Family
 * server-side before anything binds; "parent" consumes
 * parent_code_1, "student" consumes child_code_1, bound to the
 * signed-in account. Idempotent for the same account; a seat held
 * by someone else is never stolen. Returns the full code set so
 * the success page can show share codes + QR deep links.
 */
export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, message: "Choose a role to continue." }, { status: 400 });
  }
  const sessionId = typeof body.session_id === "string" ? body.session_id : "";
  const role: FamilyRole | null =
    body.role === "parent" ? "parent" : body.role === "student" ? "student" : null;
  if (!sessionId || !role)
    return NextResponse.json({ ok: false, message: "Choose a role to continue." }, { status: 400 });
  if (!isStripeConfigured())
    return NextResponse.json(
      { ok: false, message: "Checkout isn't connected yet — nothing has been charged." },
      { status: 503 }
    );
  const token = /^Bearer\s+(.+)$/i.exec(req.headers.get("authorization") ?? "")?.[1]?.trim() ?? null;
  if (!token || !isSupabaseConfigured())
    return NextResponse.json(
      { ok: false, message: "Sign in first so your seat can go on your account." },
      { status: 401 }
    );
  const sb = getSupabaseWithToken(token);
  const { data, error } = sb ? await sb.auth.getUser(token) : { data: null, error: true };
  const user = !error ? data?.user : null;
  if (!user)
    return NextResponse.json(
      { ok: false, message: "Sign in first so your seat can go on your account." },
      { status: 401 }
    );
  const verified = await verifyCheckoutSession(sessionId);
  if (!verified || verified.plan !== "family" || !verified.subscriptionId)
    return NextResponse.json(
      { ok: false, message: "That checkout could not be confirmed as a paid Family plan — no seat was claimed." },
      { status: 400 }
    );
  const serviceRole = getSupabaseServiceRole();
  const client = (serviceRole as unknown as FamilyGroupClient | null) ?? null;
  // Backstop: make sure the group exists (webhook may lag).
  const ensured = await ensureFamilyGroup(client, {
    subscriptionId: verified.subscriptionId,
    ownerUserId: verified.userId,
  });
  if (!ensured.ok)
    return NextResponse.json(
      { ok: false, message: "Payment confirmed; your family codes aren't ready yet — try again in a moment. Nothing more to pay." },
      { status: 503 }
    );
  const claimed = await claimFamilySeat(client, {
    subscriptionId: verified.subscriptionId,
    role,
    userId: user.id,
  });
  if (!claimed.ok)
    return NextResponse.json(
      { ok: false, reason: claimed.reason, message: claimed.error, group: ensured.group },
      { status: claimed.reason === "seat_taken" ? 409 : 503 }
    );
  // Best-effort subscription row for the claiming account (plan
  // 'family' may need the 0076 constraint widening — the family
  // group binding above is the source of truth either way).
  let subscriptionSaved = false;
  if (serviceRole) {
    const { error: subError } = await serviceRole.from("subscriptions").upsert(
      {
        user_id: user.id,
        plan: "family",
        status: "active",
        stripe_customer_id: verified.customerId,
        stripe_subscription_id: verified.subscriptionId,
      },
      { onConflict: "user_id" }
    );
    subscriptionSaved = !subError;
  }
  return NextResponse.json({
    ok: true,
    role,
    alreadyClaimed: claimed.alreadyClaimed,
    code: claimed.code,
    group: claimed.group,
    subscriptionSaved,
    redirectTo: role === "parent" ? "/parent-portal" : "/",
    message:
      role === "parent"
        ? "You're set up as a parent — welcome to the Parent Portal."
        : "You're set up as a student — everything is unlimited.",
  });
}
