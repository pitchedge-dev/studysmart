import { NextRequest, NextResponse } from "next/server";
import { getSupabase, getSupabaseWithToken, isSupabaseConfigured } from "@/lib/supabase";

/**
 * Scholar waitlist (Dec 5, plans job) — "tell me when Scholar
 * checkout opens". A signed-in user records their own row (email
 * from their account); a signed-out visitor records an email only.
 * No payment details, ever. When the table is not applied live yet,
 * the route says so honestly (503) and the caller falls back to the
 * on-device reminder.
 */
export async function POST(req: NextRequest) {
  let email: unknown;
  try {
    email = (await req.json())?.email;
  } catch {
    return NextResponse.json({ error: "Provide an email address." }, { status: 400 });
  }
  if (typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    return NextResponse.json({ error: "Provide a valid email address." }, { status: 400 });
  }
  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { error: "waitlist_unavailable", message: "The waitlist isn't available yet — your reminder is saved on this device for now." },
      { status: 503 }
    );
  }
  const cleanEmail = email.trim().toLowerCase();
  // Optional signed-in identity: the row is then tied to the account.
  const auth = req.headers.get("authorization") ?? "";
  const token = /^Bearer\s+(.+)$/i.exec(auth)?.[1]?.trim() ?? null;
  let userId: string | null = null;
  let sb = getSupabase();
  if (token) {
    const authed = getSupabaseWithToken(token);
    if (authed) {
      const { data, error } = await authed.auth.getUser(token);
      if (!error && data?.user) {
        userId = data.user.id;
        sb = authed;
      }
    }
  }
  if (!sb) {
    return NextResponse.json(
      { error: "waitlist_unavailable", message: "The waitlist isn't available yet — your reminder is saved on this device for now." },
      { status: 503 }
    );
  }
  const { error } = await sb.from("scholar_waitlist").insert({
    user_id: userId,
    email: cleanEmail,
  });
  if (error) {
    console.error("[scholar-waitlist] insert failed:", error.message);
    return NextResponse.json(
      { error: "waitlist_unavailable", message: "The waitlist isn't available yet — your reminder is saved on this device for now." },
      { status: 503 }
    );
  }
  return NextResponse.json({ saved: true });
}
