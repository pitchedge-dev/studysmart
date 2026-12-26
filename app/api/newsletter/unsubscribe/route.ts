import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServiceRole } from "@/lib/supabase";
import { isMissingNewsletterTable } from "@/lib/newsletter";

export const maxDuration = 30;

/**
 * POST /api/newsletter/unsubscribe { token }
 *
 * One-click unsubscribe from the email footer link
 * (/newsletter/unsubscribe?token=… confirms, then POSTs here).
 * Token is the per-subscriber uuid from migration 0087; unknown
 * tokens get the same plain answer as known ones' success path
 * shape, without revealing whether an address exists.
 */
export async function POST(req: NextRequest) {
  let body: { token?: unknown } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    body = {};
  }
  const token = typeof body.token === "string" ? body.token.trim() : "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(token)) {
    return NextResponse.json({ error: "That unsubscribe link isn't valid." }, { status: 400 });
  }
  const sb = getSupabaseServiceRole();
  if (!sb) {
    return NextResponse.json(
      { error: "Unsubscribe isn't set up on the server yet.", needsMigration: true },
      { status: 503 },
    );
  }
  const now = new Date().toISOString();
  const { data, error } = await sb
    .from("newsletter_subscribers")
    .update({ status: "unsubscribed", unsubscribed_at: now, updated_at: now })
    .eq("unsubscribe_token", token)
    .select("id");
  if (error) {
    const missing = isMissingNewsletterTable(error);
    return NextResponse.json(
      {
        error: missing
          ? "Unsubscribe isn't set up yet."
          : "Could not unsubscribe. Try again in a moment.",
        needsMigration: missing,
      },
      { status: missing ? 503 : 500 },
    );
  }
  if (!data?.length) {
    return NextResponse.json(
      { error: "That unsubscribe link isn't valid — you may already be unsubscribed." },
      { status: 404 },
    );
  }
  return NextResponse.json({ ok: true });
}
