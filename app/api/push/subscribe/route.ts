import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

/**
 * Wave 112 — store a Web Push subscription for the signed-in user.
 * Requires migration 0112 (push_subscriptions). Until it is
 * applied this returns 503 with a plain reason; the client shows
 * that honestly. Subscriptions are per browser/device.
 */
export async function POST(req: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    return NextResponse.json(
      { error: "Push storage is not configured on the server yet." },
      { status: 503 },
    );
  }
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) {
    return NextResponse.json(
      { error: "Sign in to turn on push notifications." },
      { status: 401 },
    );
  }
  let subscription: { endpoint?: string; keys?: Record<string, string> };
  try {
    const body = (await req.json()) as { subscription?: typeof subscription };
    subscription = body.subscription ?? {};
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  if (!subscription.endpoint || !subscription.keys?.p256dh || !subscription.keys?.auth) {
    return NextResponse.json(
      { error: "That push subscription was incomplete." },
      { status: 400 },
    );
  }
  const admin = createClient(url, serviceKey, {
    auth: { persistSession: false },
  });
  const { data: userData, error: userError } =
    await admin.auth.getUser(token);
  if (userError || !userData.user) {
    return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  }
  const { error } = await admin.from("push_subscriptions").upsert(
    {
      user_id: userData.user.id,
      endpoint: subscription.endpoint,
      p256dh: subscription.keys.p256dh,
      auth: subscription.keys.auth,
      user_agent: req.headers.get("user-agent")?.slice(0, 300) ?? null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "endpoint" },
  );
  if (error) {
    return NextResponse.json(
      {
        error:
          "Push subscription couldn't be saved yet (database migration pending).",
      },
      { status: 503 },
    );
  }
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!url || !serviceKey || !token) {
    return NextResponse.json({ ok: true });
  }
  let endpoint = "";
  try {
    endpoint = ((await req.json()) as { endpoint?: string }).endpoint ?? "";
  } catch {
    /* nothing to delete */
  }
  if (endpoint) {
    const admin = createClient(url, serviceKey, {
      auth: { persistSession: false },
    });
    const { data } = await admin.auth.getUser(token);
    if (data.user) {
      await admin
        .from("push_subscriptions")
        .delete()
        .eq("endpoint", endpoint)
        .eq("user_id", data.user.id);
    }
  }
  return NextResponse.json({ ok: true });
}
