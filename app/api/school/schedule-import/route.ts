import { NextRequest, NextResponse } from "next/server";
import { parseSchedule } from "@/lib/schoolSchedule";
import { getMySchoolMembership, insertSchedulePeriods } from "@/lib/schoolSupabase";

/**
 * POST /api/school/schedule-import { schoolId, userId, accessToken, text?, feedUrl? }
 *
 * Schedule auto-sync, honestly labelled:
 *  - text: a pasted/uploaded CSV or ICS file — parsed by lib/schoolSchedule.
 *  - feedUrl: a schedule-feed URL (SIS / Google Workspace / Canvas ICS
 *    feed) — fetched server-side and parsed the same way.
 * Every stored period records its source_type ('csv' | 'ics' | 'feed')
 * and source_ref, so the admin dashboard can always tell a real import
 * from a manual entry. Rows that fail to parse are returned in `errors`
 * and never silently invented. Only school staff can import.
 */
export const maxDuration = 30;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const schoolId = typeof body?.schoolId === "string" ? body.schoolId : "";
    const userId = typeof body?.userId === "string" ? body.userId : "";
    const token =
      typeof body?.accessToken === "string" && body.accessToken.trim()
        ? body.accessToken.trim()
        : null;
    const text = typeof body?.text === "string" ? body.text : "";
    const feedUrl = typeof body?.feedUrl === "string" ? body.feedUrl.trim() : "";
    if (!schoolId || !userId) {
      return NextResponse.json({ ok: false, error: "schoolId and userId are required." }, { status: 400 });
    }
    if (!text && !feedUrl) {
      return NextResponse.json({ ok: false, error: "Paste CSV/ICS text or give a schedule-feed URL." }, { status: 400 });
    }
    // The membership lookup MUST run as the caller: this route is
    // server-side with no session of its own, and the memberships
    // select policy needs auth.uid(). Without the token the lookup
    // silently returned nothing and every import was refused 403 —
    // REGRESSION (live test 2026-12-05): the admin saw "1 period(s)
    // found", "Importing…", then "No schedule imported yet" and
    // nothing ever persisted, because the import could never pass
    // this check. The token is the same one insertSchedulePeriods
    // below already receives.
    const membership = await getMySchoolMembership(schoolId, userId, token);
    if (!membership || membership.status !== "approved" || membership.role === "student") {
      return NextResponse.json({ ok: false, error: "Only your school's teachers or admin can import a schedule." }, { status: 403 });
    }

    let content = text;
    let sourceType: "csv" | "ics" | "feed" = "csv";
    let sourceRef = "pasted text";
    if (feedUrl) {
      let url: URL;
      try {
        url = new URL(feedUrl);
      } catch {
        return NextResponse.json({ ok: false, error: "That feed URL is not a valid URL." }, { status: 400 });
      }
      if (url.protocol !== "https:" && url.protocol !== "http:") {
        return NextResponse.json({ ok: false, error: "Schedule feeds must be http(s) URLs." }, { status: 400 });
      }
      const res = await fetch(url.toString(), { headers: { Accept: "text/calendar,text/csv,*/*" } });
      if (!res.ok) {
        return NextResponse.json({ ok: false, error: `Could not fetch the feed (HTTP ${res.status}). Check the URL and that the feed is public.` }, { status: 502 });
      }
      content = await res.text();
      sourceType = "feed";
      sourceRef = feedUrl;
    }

    const parsed = parseSchedule(content);
    if (parsed.periods.length === 0) {
      return NextResponse.json({ ok: false, inserted: 0, errors: parsed.errors }, { status: 422 });
    }
    if (sourceType !== "feed") {
      sourceType = content.trim().startsWith("BEGIN:VCALENDAR") ? "ics" : "csv";
    }
    const result = await insertSchedulePeriods(
      schoolId,
      parsed.periods.map((p) => ({
        period: p.period,
        className: p.className,
        startTime: p.startTime,
        endTime: p.endTime,
        days: p.days,
        room: p.room,
        teacher: p.teacher,
        sourceType,
        sourceRef: p.source,
      })),
      token
    );
    if (result.error) {
      return NextResponse.json({ ok: false, inserted: 0, errors: [result.error, ...parsed.errors] }, { status: 500 });
    }
    return NextResponse.json({
      ok: true,
      inserted: result.inserted,
      sourceType,
      errors: parsed.errors,
    });
  } catch {
    return NextResponse.json({ ok: false, error: "Could not import the schedule right now." }, { status: 500 });
  }
}
