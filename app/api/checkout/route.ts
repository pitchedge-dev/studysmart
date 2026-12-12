import { NextRequest, NextResponse } from "next/server";
import {
  CHECKOUT_NOT_CONNECTED_MESSAGE,
  createCheckoutSession,
  getStripe,
  isCheckoutConfigured,
  isStripeConfigured,
  ensureReferralPromo,
  familySessionParams,
  scholarSessionParams,
  schoolSessionParams,
  verifyCheckoutSession,
  type SchoolBillingInterval,
} from "@/lib/checkout";
import { getSupabaseServiceRole, getSupabaseWithToken, isSupabaseConfigured } from "@/lib/supabase";
import { registerSchool } from "@/lib/schoolSupabase";
import { verifyParentLinkToken } from "@/lib/parentLink";
import { issueScholarCodeForSubscription, type ScholarCodeIssueClient } from "@/lib/scholarCodes";
import { type FamilyBillingInterval, type ScholarBillingInterval } from "@/lib/checkout";
import { ensureFamilyGroup, type FamilyGroupClient } from "@/lib/familyGroupServer";

export const maxDuration = 30;

function bearerToken(req: NextRequest): string | null {
  const auth = req.headers.get("authorization") ?? "";
  return /^Bearer\s+(.+)$/i.exec(auth)?.[1]?.trim() ?? null;
}

function originOf(req: NextRequest): string {
  return req.headers.get("origin") ?? req.nextUrl.origin ?? "https://studysmart-tau.vercel.app";
}

function isValidDomain(domain: string): boolean {
  const d = domain.trim().toLowerCase();
  return /^[a-z0-9][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)+$/.test(d);
}

/**
 * Scholar + School checkout (Dec 5, plans job; full Stripe spec Dec 5
 * 10:50). Stripe is connected in test mode; the price IDs are
 * constants in lib/checkout.ts (parent-created in Stripe — no inline
 * price_data, no products/prices created in code). While
 * STRIPE_SECRET_KEY is absent, POST answers 503
 * { error: "checkout_not_connected" } and nothing is charged, ever.
 * The Stripe check comes BEFORE auth on purpose: whether checkout is
 * connected is a property of the service, not of the caller, and it
 * keeps the honest 503 testable without a signed-in session.
 */
export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Provide a plan to check out." }, { status: 400 });
  }
  const plan = body?.plan;
  if (plan !== "scholar" && plan !== "school" && plan !== "family") {
    return NextResponse.json(
      { error: 'Only the "scholar", "family" and "school" plans can be checked out.' },
      { status: 400 }
    );
  }
  // School checkout collects the school first: name + domain(s) ride
  // as session metadata so the webhook can auto-register the school
  // on payment. Validated here, never trusted from the client later.
  let interval: SchoolBillingInterval = "monthly";
  let schoolName = "";
  let domains: string[] = [];
  let returnTo = "/";
  if (plan === "school") {
    interval = body?.interval === "yearly" ? "yearly" : body?.interval === "monthly" ? "monthly" : "monthly";
    if (body?.interval !== "monthly" && body?.interval !== "yearly") {
      return NextResponse.json(
        { error: 'School checkout needs interval "monthly" or "yearly".' },
        { status: 400 }
      );
    }
    schoolName = typeof body?.schoolName === "string" ? body.schoolName.trim() : "";
    const rawDomains = Array.isArray(body?.domains)
      ? (body.domains as unknown[]).filter((d): d is string => typeof d === "string")
      : [];
    domains = [...new Set(rawDomains.map((d) => d.trim().toLowerCase()).filter(Boolean))];
    if (!schoolName) {
      return NextResponse.json({ error: "Give your school's name to check out." }, { status: 400 });
    }
    if (domains.length === 0 || domains.some((d) => !isValidDomain(d))) {
      return NextResponse.json(
        { error: "Give at least one official school email domain (e.g. rivers.org)." },
        { status: 400 }
      );
    }
    returnTo = "/schools-partner";
  } else if (typeof body?.returnTo === "string" && body.returnTo.startsWith("/")) {
    // Scholar checkout from another page (e.g. the partner page's
    // Scholar card) lands back there. Only same-site paths are
    // accepted — never an external URL.
    returnTo = body.returnTo;
  }
  if (!isCheckoutConfigured()) {
    return NextResponse.json(
      { error: "checkout_not_connected", message: CHECKOUT_NOT_CONNECTED_MESSAGE },
      { status: 503 }
    );
  }
  // Wave 44 Scholar interval + parent link: a valid signed parent
  // token binds checkout to that student without parent sign-in.
  const scholarInterval: ScholarBillingInterval =
    body?.interval === "annual" ? "annual" : "monthly";
  const familyInterval: FamilyBillingInterval =
    body?.interval === "annual" ? "annual" : "monthly";
  // Wave 45 aliases: forStudent is accepted wherever the Wave 44
  // parentToken is (same signed token, friendlier param name).
  const parentTokenRaw =
    typeof body?.parentToken === "string"
      ? body.parentToken
      : typeof body?.forStudent === "string"
        ? body.forStudent
        : null;
  const parentPayload =
    plan === "scholar" && parentTokenRaw
      ? verifyParentLinkToken(parentTokenRaw)
      : null;
  if (plan === "scholar" && parentTokenRaw && !parentPayload) {
    return NextResponse.json(
      { error: "invalid_parent_link", message: "This parent link is invalid or expired — ask your student for a fresh one." },
      { status: 400 }
    );
  }
  if (parentPayload) {
    const stripe = await getStripe();
    if (!stripe)
      return NextResponse.json({ error: "checkout_not_connected", message: CHECKOUT_NOT_CONNECTED_MESSAGE }, { status: 503 });
    try {
      const params = scholarSessionParams(originOf(req), parentPayload.studentId, null, "/upgrade-scholar", {
        interval: scholarInterval,
        parentLink: true,
      });
      const { url } = await createCheckoutSession(stripe, params);
      return NextResponse.json({ url });
    } catch (err) {
      console.error("[checkout] parent session create failed:", err);
      return NextResponse.json({ error: "checkout_failed", message: "Checkout could not be started. Please try again." }, { status: 502 });
    }
  }
  // Signed-in user required: the Checkout session is tied to them
  // (metadata.user_id) so the success page can verify it is theirs.
  const token = bearerToken(req);
  if (!token || !isSupabaseConfigured()) {
    return NextResponse.json(
      { error: "sign_in_required", message: "Sign in to check out — the plan needs an account to go on." },
      { status: 401 }
    );
  }
  const sb = getSupabaseWithToken(token);
  if (!sb) {
    return NextResponse.json(
      { error: "sign_in_required", message: "Sign in to check out — the plan needs an account to go on." },
      { status: 401 }
    );
  }
  const { data, error } = await sb.auth.getUser(token);
  const user = !error ? data?.user ?? null : null;
  if (!user) {
    return NextResponse.json(
      { error: "sign_in_required", message: "Sign in to check out — the plan needs an account to go on." },
      { status: 401 }
    );
  }
  const stripe = await getStripe();
  if (!stripe) {
    // Key vanished between the check above and now — same honest 503.
    return NextResponse.json(
      { error: "checkout_not_connected", message: CHECKOUT_NOT_CONNECTED_MESSAGE },
      { status: 503 }
    );
  }
  try {
    const origin = originOf(req);
    const params =
      plan === "school"
        ? schoolSessionParams(origin, user.id, {
            interval,
            schoolName,
            domains,
            email: user.email ?? null,
            returnTo,
          })
        : plan === "family"
          ? familySessionParams(origin, user.id, user.email ?? null, { interval: familyInterval })
          : scholarSessionParams(origin, user.id, user.email ?? null, returnTo, { interval: scholarInterval });
    const { url } = await createCheckoutSession(stripe, params);
    return NextResponse.json({ url });
  } catch (err) {
    console.error("[checkout] session create failed:", err);
    return NextResponse.json(
      { error: "checkout_failed", message: "Checkout could not be started. Please try again." },
      { status: 502 }
    );
  }
}

/**
 * GET /api/checkout?session_id=… — verify a Checkout session
 * server-side before the pricing page shows any "welcome" state.
 * With no Stripe key, or an unpaid / unknown session, nothing is
 * verified and nothing is granted. On a verified paid session
 * belonging to the signed-in caller, the subscription row is upserted
 * (their own row, via their own token — RLS allows it) so the plan
 * takes effect at once; when the subscriptions table is not applied
 * live yet, the payment is still reported honestly and the row
 * simply is not saved yet (subscriptionSaved: false). For a school
 * checkout, the school is registered here too as a backstop — with
 * the buyer's own token, via the existing registerSchool — in case
 * the webhook had not already registered it.
 */
export async function GET(req: NextRequest) {
  const sessionId = req.nextUrl.searchParams.get("session_id");
  if (!sessionId) {
    return NextResponse.json(
      { error: "Provide a checkout session id to verify." },
      { status: 400 }
    );
  }
  if (!isStripeConfigured()) {
    return NextResponse.json(
      {
        verified: false,
        error: "checkout_not_connected",
        message: CHECKOUT_NOT_CONNECTED_MESSAGE,
      },
      { status: 503 }
    );
  }
  const verified = await verifyCheckoutSession(sessionId);
  if (!verified) {
    return NextResponse.json({
      verified: false,
      message:
        "That checkout could not be confirmed as paid — nothing has been marked as a plan. If you completed a payment, try again in a moment.",
    });
  }
  // Wave 44: verified Scholar payment (incl. parent checkout where
  // payer != student) auto-activates the bound student account and
  // returns their receipt code. The Stripe session id from the
  // success redirect is the proof; grant is idempotent upsert and
  // code issuance is one-per-subscription.
  // Wave 45 Family: verified paid session -> idempotent family
  // group (backstop if the webhook hasn't run / pre-0076 honest
  // pending) + referral promo ensure. Codes return only against
  // Stripe's own paid record.
  if (verified.plan === "family") {
    const serviceRole = getSupabaseServiceRole();
    let group: unknown = null;
    let groupReady = false;
    let referralPromo: string = "not_configured";
    if (serviceRole && verified.subscriptionId) {
      const ensured = await ensureFamilyGroup(
        serviceRole as unknown as FamilyGroupClient,
        { subscriptionId: verified.subscriptionId, ownerUserId: verified.userId }
      );
      if (ensured.ok) {
        groupReady = true;
        group = ensured.group;
        const stripe = await getStripe();
        const promo = await ensureReferralPromo(
          stripe as never,
          ensured.group.referral_code
        );
        referralPromo = promo.ok ? promo.status : promo.status;
      }
    }
    return NextResponse.json({
      verified: true,
      paid: true,
      plan: "family",
      groupReady,
      group,
      referralPromo,
      message: groupReady
        ? "Family is active — choose your role, then share the codes."
        : "Payment confirmed with Stripe; your family codes will appear here once family records are ready. Nothing more to pay.",
    });
  }
  if (verified.plan === "scholar") {
    const serviceRole = getSupabaseServiceRole();
    let scholarCode: string | null = null;
    let subscriptionSaved = false;
    if (serviceRole && verified.subscriptionId) {
      const { error: grantError } = await serviceRole.from("subscriptions").upsert(
        {
          user_id: verified.userId,
          plan: "scholar",
          status: "active",
          stripe_customer_id: verified.customerId,
          stripe_subscription_id: verified.subscriptionId,
        },
        { onConflict: "user_id" }
      );
      subscriptionSaved = !grantError;
      await issueScholarCodeForSubscription(
        serviceRole as unknown as ScholarCodeIssueClient,
        { subscriptionId: verified.subscriptionId }
      );
      const { data: codeRow } = await serviceRole
        .from("scholar_access_codes")
        .select("code")
        .eq("stripe_subscription_id", verified.subscriptionId)
        .maybeSingle();
      scholarCode = (codeRow as { code?: string } | null)?.code ?? null;
    }
    return NextResponse.json({
      verified: true,
      paid: true,
      plan: "scholar",
      subscriptionSaved,
      scholarCode,
      message: subscriptionSaved
        ? "Scholar is active on the student's account — no code typing needed."
        : "Payment confirmed with Stripe; activation will complete when subscription records are ready.",
    });
  }
  // The session must belong to the signed-in caller — a session id
  // alone never grants a plan to someone else.
  const token = bearerToken(req);
  if (!token || !isSupabaseConfigured()) {
    return NextResponse.json({
      verified: true,
      paid: true,
      plan: verified.plan,
      schoolName: verified.schoolName,
      subscriptionSaved: false,
      message:
        "Your payment is confirmed with Stripe. Sign in to finish activating your plan on your account.",
    });
  }
  const sb = getSupabaseWithToken(token);
  if (!sb) {
    return NextResponse.json({
      verified: true,
      paid: true,
      plan: verified.plan,
      schoolName: verified.schoolName,
      subscriptionSaved: false,
      message:
        "Your payment is confirmed with Stripe. Sign in to finish activating your plan on your account.",
    });
  }
  const { data, error } = await sb.auth.getUser(token);
  const user = !error ? data?.user ?? null : null;
  if (!user || user.id !== verified.userId) {
    return NextResponse.json(
      {
        verified: false,
        message: "That checkout belongs to a different account — sign in as the account that paid.",
      },
      { status: 403 }
    );
  }
  const { error: upsertError } = await sb.from("subscriptions").upsert(
    {
      user_id: user.id,
      plan: verified.plan,
      status: "active",
      stripe_customer_id: verified.customerId,
      stripe_subscription_id: verified.subscriptionId,
    },
    { onConflict: "user_id" }
  );
  if (upsertError) {
    console.error("[checkout] subscription upsert failed:", upsertError.message);
    return NextResponse.json({
      verified: true,
      paid: true,
      plan: verified.plan,
      schoolName: verified.schoolName,
      subscriptionSaved: false,
      message:
        "Your payment is confirmed with Stripe, but your plan could not be saved yet — it will be picked up when the subscription records are ready. You have not been charged twice.",
    });
  }
  // School backstop: register the school with the buyer's own token
  // when the webhook has not already done so. A domain already
  // registered to a school is left alone — never hijacked.
  let schoolRegistered = verified.plan !== "school";
  if (verified.plan === "school" && verified.schoolName && verified.domains.length > 0) {
    try {
      const primary = verified.domains[0];
      const { data: existing } = await sb
        .from("schools")
        .select("id")
        .eq("domain", primary)
        .maybeSingle();
      if (existing) {
        schoolRegistered = true;
      } else {
        const created = await registerSchool(
          verified.schoolName,
          primary,
          user.id,
          token
        );
        if (created) {
          schoolRegistered = true;
          // Extra domains the buyer listed, on the new school.
          const extras = verified.domains.slice(1);
          if (extras.length > 0) {
            await sb.from("schools_domains").insert(
              extras.map((domain) => ({ school_id: created.id, domain }))
            );
          }
        }
      }
    } catch (err) {
      console.error("[checkout] school backstop registration failed:", err);
    }
  }
  return NextResponse.json({
    verified: true,
    paid: true,
    plan: verified.plan,
    schoolName: verified.schoolName,
    subscriptionSaved: true,
    schoolRegistered,
  });
}
