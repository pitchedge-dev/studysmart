import { NextRequest, NextResponse } from "next/server";
import { isOutreachAuthorized, serviceRoleClient } from "@/lib/outreachServer";

/**
 * POST /api/outreach/pilot-activated — mark a pilot as activated
 * (auto-stop).
 *
 * Body: { vip_code?: string, email?: string } — at least one is
 * required. Called by the /schools-partner page when a school
 * redeems its VIP pilot code (the page owns the redemption flow;
 * this endpoint only records the outreach side). It can also be
 * called by the founder's own tooling with the cron secret.
 *
 * On a match it immediately:
 *   - sets campaign_status = 'pilot_activated' and status = 'pilot',
 *   - stamps pilot_activated_at,
 *   - cancels every remaining follow-up (drip_step = 3, finished;
 *     next_send_at = null).
 *
 * No match → 404 with an honest message (nothing is invented or
 * marked). The VIP code is matched case-insensitively against the
 * tracker's stored per-school code.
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
      { ok: false, error: "Pilot marking isn't available — SUPABASE_SERVICE_ROLE_KEY isn't set." },
      { status: 503 }
    );
  }
  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Request body must be JSON." }, { status: 400 });
  }
  const vipCode = typeof body.vip_code === "string" ? body.vip_code.trim().toUpperCase() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!vipCode && !email) {
    return NextResponse.json(
      { ok: false, error: "A VIP code or an email address is required." },
      { status: 400 }
    );
  }
  let query = sb.from("outreach_schools").select("id, campaign_status");
  if (vipCode) query = query.eq("vip_code", vipCode);
  else query = query.ilike("contact_email", email);
  const { data, error } = await query.limit(1).maybeSingle();
  if (error || !data) {
    return NextResponse.json(
      { ok: false, error: "No outreach contact found for that code/email — nothing was marked." },
      { status: 404 }
    );
  }
  const row = data as { id: string; campaign_status?: string };
  if (row.campaign_status === "pilot_activated") {
    return NextResponse.json({ ok: true, already: true, schoolId: row.id });
  }
  const { error: updateError } = await sb
    .from("outreach_schools")
    .update({
      campaign_status: "pilot_activated",
      status: "pilot",
      pilot_activated_at: new Date().toISOString(),
      drip_step: 3,
      next_send_at: null,
    })
    .eq("id", row.id);
  if (updateError) {
    return NextResponse.json(
      { ok: false, error: "Couldn't mark that pilot activation.", detail: updateError.message },
      { status: 500 }
    );
  }
  return NextResponse.json({
    ok: true,
    schoolId: row.id,
    note: "Marked as pilot activated — all remaining follow-ups for this contact are cancelled.",
  });
}
