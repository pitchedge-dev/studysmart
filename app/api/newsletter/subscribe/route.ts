import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServiceRole } from "@/lib/supabase";
import {
  isMissingNewsletterTable,
  normalizeNewsletterEmail,
} from "@/lib/newsletter";

export const maxDuration = 30;

/**
 * POST /api/newsletter/subscribe { email, source? }
 *
 * Wave 60 newsletter signup — new accounts, current accounts, and
 * signed-out visitors all use this one route. Writes go through
 * the service-role client only; the subscriber list is never
 * readable by clients (migration 0087 RLS). Dedupe by email:
 * re-subscribing flips an unsubscribed row back to subscribed and
 * is a no-op success for an already-subscribed address (we never
 * reveal more than "you're in").
 *
 * Honest failure modes: invalid email → 400; migration 0087 not
 * applied or no service key → 503 "not set up yet" (the popup
 * shows that plainly and stays dismissible). Nothing is emailed —
 * sending is off until the founder domain email exists.
 */
export async function POST(req: NextRequest) {
  let body: { email?: unknown; source?: unknown } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Send an email address." }, { status: 400 });
  }
  const email = normalizeNewsletterEmail(body.email);
  if (!email) {
    return NextResponse.json(
      { error: "That email doesn't look right — check it and try again." },
      { status: 400 },
    );
  }
  const source =
    body.source === "footer" || body.source === "account"
      ? body.source
      : "popup";

  const sb = getSupabaseServiceRole();
  if (!sb) {
    return NextResponse.json(
      {
        error:
          "Newsletter signup isn't set up on the server yet — try again soon.",
        needsMigration: true,
      },
      { status: 503 },
    );
  }

  // Attach the account when a valid session token rides along.
  // Optional: signed-out subscribers are first-class.
  let userId: string | null = null;
  const auth = req.headers.get("authorization") ?? "";
  if (auth.startsWith("Bearer ")) {
    try {
      const { data } = await sb.auth.getUser(auth.slice(7));
      userId = data.user?.id ?? null;
    } catch {
      userId = null;
    }
  }

  const now = new Date().toISOString();
  const { data: existing, error: readError } = await sb
    .from("newsletter_subscribers")
    .select("id,status")
    .eq("email", email)
    .maybeSingle();
  if (readError) {
    const missing = isMissingNewsletterTable(readError);
    return NextResponse.json(
      {
        error: missing
          ? "Newsletter signup isn't set up yet — try again soon."
          : "Could not save your signup. Try again in a moment.",
        needsMigration: missing,
      },
      { status: missing ? 503 : 500 },
    );
  }

  if (existing) {
    if (existing.status !== "subscribed" || userId) {
      const { error } = await sb
        .from("newsletter_subscribers")
        .update({
          status: "subscribed",
          subscribed_at: now,
          unsubscribed_at: null,
          updated_at: now,
          ...(userId ? { user_id: userId } : {}),
        })
        .eq("id", existing.id);
      if (error) {
        return NextResponse.json(
          { error: "Could not save your signup. Try again in a moment." },
          { status: 500 },
        );
      }
    }
    return NextResponse.json({ ok: true, alreadySubscribed: existing.status === "subscribed" });
  }

  const { error } = await sb.from("newsletter_subscribers").insert({
    email,
    user_id: userId,
    source,
    status: "subscribed",
    subscribed_at: now,
  });
  if (error) {
    const missing = isMissingNewsletterTable(error);
    return NextResponse.json(
      {
        error: missing
          ? "Newsletter signup isn't set up yet — try again soon."
          : "Could not save your signup. Try again in a moment.",
        needsMigration: missing,
      },
      { status: missing ? 503 : 500 },
    );
  }
  return NextResponse.json({ ok: true, alreadySubscribed: false });
}
