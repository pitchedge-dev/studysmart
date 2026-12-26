import { NextRequest, NextResponse } from "next/server";
import { createWeeklyDraft } from "@/lib/newsletterServer";
import { isCronAuthed } from "@/lib/ai/healthCheckAuth";

export const maxDuration = 60;

/**
 * GET /api/cron/newsletter-weekly — weekly newsletter DRAFT
 * builder (Wave 60). CRON_SECRET bearer auth via
 * lib/ai/healthCheckAuth (closed when unset). Parent schedule:
 * external weekly pinger or piggyback the daily Hobby cron —
 * vercel.json cannot take a second cron.
 *
 * Creates one weekly-digest draft from real site stats and stops.
 * It SENDS NOTHING: sending is off until Aarav buys the domain
 * email and names the from-address. The founder reviews the
 * draft (adds the week's major items) in /admin/newsletter and
 * queues it there. Parent wires the external weekly schedule;
 * vercel.json's single Hobby cron slot is untouched.
 */
export async function GET(req: NextRequest) {
  // Strongest existing pattern (lib/ai/healthCheckAuth): bearer
  // CRON_SECRET / OUTREACH_CRON_SECRET, constant-time, closed
  // when no secret is configured.
  if (!isCronAuthed(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const r = await createWeeklyDraft({});
  return NextResponse.json(
    { ...r, sent: false, note: "Draft only — sending is off until the founder domain email exists." },
    { status: r.ok ? 200 : r.needsMigration || r.unconfigured ? 503 : 500 },
  );
}
