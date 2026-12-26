import { NextResponse } from "next/server";
import { isAnnouncementLive } from "@/lib/changelog";
import { listLiveAnnouncements } from "@/lib/announcementsServer";

/**
 * GET /api/announcements — currently-live announcements for the
 * top bar (Wave 61). Public, read-only. Before migration 0088 is
 * applied this returns an empty list and the bar renders nothing.
 */
export const dynamic = "force-dynamic";

export async function GET() {
  const now = new Date();
  const announcements = (await listLiveAnnouncements()).filter((a) =>
    isAnnouncementLive(a, now),
  );
  return NextResponse.json(
    { ok: true, announcements },
    { headers: { "Cache-Control": "public, max-age=60" } },
  );
}
