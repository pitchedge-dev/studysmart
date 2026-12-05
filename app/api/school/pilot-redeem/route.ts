import { NextRequest, NextResponse } from "next/server";
import { getSupabaseWithToken } from "@/lib/supabase";
import { normalizeVipCode, PILOT_MAX_TEACHERS } from "@/lib/school";
import { findVipCode, getMySchoolMembership, listSchoolMembers } from "@/lib/schoolSupabase";

/**
 * POST /api/school/pilot-redeem { schoolName?, code, userId, accessToken }
 *
 * VIP pilot redemption — server-side only, never decided by the UI.
 *  1. The code must exist in school_vip_codes and be unredeemed.
 *  2. The redeemer must already be the school's admin (registered the
 *     school or was promoted) — a stranger cannot start a school's pilot.
 *  3. On success: code.redeemed_at = now (the 30-day countdown starts
 *     TODAY, not on generation day), schools.pilot_redeemed_at = now,
 *     subscription_status = 'pilot'. The activation is visible in the
 *     Admin dashboard because the school row itself carries the date.
 *  4. Best-effort outreach log: the activation is also reported to
 *     /api/outreach/pilot-activated (same origin, cron-secret auth) so
 *     outreach follow-ups for that school stop. It never blocks or
 *     changes the redemption response — if the secret isn't configured
 *     or the call fails, redemption still succeeds.
 * The 5-teacher cap is enforced when teachers are approved, not here:
 * redeeming only starts the clock.
 * The optional schoolName (typed on the /schools-partner pilot form)
 * is accepted and forwarded with the outreach log call; the school
 * itself is identified by the VIP code, so a typed name never blocks
 * redemption and never overwrites the registered school name.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const code = normalizeVipCode(typeof body?.code === "string" ? body.code : "");
    const schoolName =
      typeof body?.schoolName === "string" ? body.schoolName.trim() : "";
    const userId = typeof body?.userId === "string" ? body.userId : "";
    const token =
      typeof body?.accessToken === "string" && body.accessToken.trim()
        ? body.accessToken.trim()
        : null;
    if (!code || !userId) {
      return NextResponse.json({ ok: false, message: "A VIP code and a signed-in account are required." }, { status: 400 });
    }
    const found = await findVipCode(code);
    if (!found) {
      return NextResponse.json({ ok: false, message: "That code isn't recognised. Check it with your school." }, { status: 404 });
    }
    const { row, school } = found;
    if (row.redeemed_at) {
      return NextResponse.json({ ok: false, message: "That code has already been redeemed." }, { status: 409 });
    }
    const membership = await getMySchoolMembership(school.id, userId);
    if (!membership || membership.role !== "school_admin" || membership.status !== "approved") {
      return NextResponse.json(
        { ok: false, message: "Only your school's admin can redeem a pilot code. Ask them to redeem it, or register the school first." },
        { status: 403 }
      );
    }
    // Pilot teacher cap, checked live: approved teachers already at the cap
    // means this pilot cannot take more teachers (existing classes keep working).
    const members = await listSchoolMembers(school.id);
    const approvedTeachers = members.filter(
      (m) => m.role === "teacher" && m.status === "approved"
    ).length;

    const sb = getSupabaseWithToken(token);
    if (!sb) {
      return NextResponse.json({ ok: false, message: "Accounts are not set up yet." }, { status: 503 });
    }
    const now = new Date().toISOString();
    const { error: codeErr } = await sb
      .from("school_vip_codes")
      .update({ redeemed_at: now, redeemed_by: userId })
      .eq("id", row.id);
    if (codeErr) {
      return NextResponse.json({ ok: false, message: "Could not redeem the code — try again." }, { status: 500 });
    }
    const { error: schoolErr } = await sb
      .from("schools")
      .update({ pilot_redeemed_at: now, pilot_redeemed_by: userId, subscription_status: "pilot" })
      .eq("id", school.id);
    if (schoolErr) {
      return NextResponse.json({ ok: false, message: "Code redeemed, but the school record could not be updated — tell your admin." }, { status: 500 });
    }
    // Best-effort outreach log (awaited, but capped at 5s and never
    // allowed to change the outcome): tell the outreach tracker this
    // pilot activated so its follow-ups stop. Needs the cron secret
    // configured; without it, skip silently. Awaiting matters — a
    // fire-and-forget fetch can be dropped once the response is sent.
    try {
      const secret =
        process.env.OUTREACH_CRON_SECRET?.trim() ||
        process.env.CRON_SECRET?.trim();
      if (secret) {
        await fetch(`${req.nextUrl.origin}/api/outreach/pilot-activated`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${secret}`,
          },
          body: JSON.stringify({
            vip_code: code,
            ...(schoolName ? { schoolName } : {}),
          }),
          signal: AbortSignal.timeout(5000),
        });
      }
    } catch {
      // Outreach logging is best-effort only; redemption already succeeded.
    }
    return NextResponse.json({
      ok: true,
      message: `Pilot active for ${school.name} — 30 days from today, up to ${PILOT_MAX_TEACHERS} teachers. ${approvedTeachers} teacher(s) approved so far.`,
      school: { ...school, pilotRedeemedAt: now, pilotActive: true, subscriptionStatus: "pilot" as const },
      approvedTeachers,
      pilotTeacherCap: PILOT_MAX_TEACHERS,
    });
  } catch {
    return NextResponse.json({ ok: false, message: "Could not redeem the code right now." }, { status: 500 });
  }
}
