import { NextRequest, NextResponse } from "next/server";
import { isOutreachAuthorized, serviceRoleClient } from "@/lib/outreachServer";

/**
 * POST /api/outreach/replied — mark a contact as replied (auto-stop).
 *
 * Body: { email }.
 *
 * WHY THIS EXISTS: the app cannot read Gmail — no Gmail API, no
 * inbox access from inside the app. Replies are detected by the
 * existing Muse-side inbox watcher (the studysmart-outreach-replies-
 * watch cron, every 6h), which classifies replies in the founder's
 * inbox. When it finds a reply from a school contact, it calls this
 * endpoint (Bearer OUTREACH_CRON_SECRET) with the sender's email,
 * and this route immediately:
 *   - sets campaign_status = 'replied' and status = 'replied',
 *   - stamps replied_at,
 *   - cancels every remaining follow-up (drip_step = 3, finished;
 *     next_send_at = null).
 * The same endpoint accepts the founder cookie, so the founder can
 * also mark a reply by hand from the dashboard.
 *
 * Unknown email → 404 with an honest message (nothing is invented
 * or marked). Already-replied → ok: true, already: true.
 */

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  if (!isOutreachAuthorized(req)) {
    return NextResponse.json(
      { ok: false, error: "Not authorized — founder cookie or the outreach cron secret is required." },
      { status: 401 }
    );
  }
  const sb = serviceRoleClient();
  if (!sb) {
    return NextResponse.json(
      { ok: false, error: "Reply marking isn't available — SUPABASE_SERVICE_ROLE_KEY isn't set." },
      { status: 503 }
    );
  }
  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Request body must be JSON." }, { status: 400 });
  }
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return NextResponse.json({ ok: false, error: "A valid email address is required." }, { status: 400 });
  }
  const { data, error } = await sb
    .from("outreach_schools")
    .select("id, campaign_status")
    .ilike("contact_email", email)
    .limit(1)
    .maybeSingle();
  if (error || !data) {
    return NextResponse.json(
      { ok: false, error: `No outreach contact found for ${email} — nothing was marked.` },
      { status: 404 }
    );
  }
  const row = data as { id: string; campaign_status?: string };
  if (row.campaign_status === "replied") {
    return NextResponse.json({ ok: true, already: true, schoolId: row.id });
  }
  const { error: updateError } = await sb
    .from("outreach_schools")
    .update({
      campaign_status: "replied",
      status: "replied",
      replied_at: new Date().toISOString(),
      drip_step: 3,
      next_send_at: null,
    })
    .eq("id", row.id);
  if (updateError) {
    return NextResponse.json(
      { ok: false, error: "Couldn't mark that reply.", detail: updateError.message },
      { status: 500 }
    );
  }
  return NextResponse.json({
    ok: true,
    schoolId: row.id,
    note: "Marked as replied — all remaining follow-ups for this contact are cancelled.",
  });
}
