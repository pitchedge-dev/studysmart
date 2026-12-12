import { NextRequest, NextResponse } from "next/server";
import { isDateKey, isPlausibleLocalDate } from "@/lib/studyPact";
import {
  authenticatePactCaller,
  loadPactList,
} from "@/lib/studyPactServer";

/**
 * POST /api/study-pact/list { accessToken, localDate, localHour }
 *
 * Everything the top banner + Study Hub/Friends card render:
 * pending (in/out) + active pacts with friend profiles, today's
 * real progress, streaks, and unseen notifications. Also
 * generates today's streak-at-risk alert when due (after 8pm the
 * caller's local time, own goal incomplete, streak on the line)
 * so it appears in this same response — in-app only.
 *
 * localDate/localHour come from the caller's device clock; the
 * date must be within a day of the server's UTC date. When
 * migration 0063 is not applied yet: { needsMigration: true }
 * and the UI says "Study Pacts aren't set up yet" — never fake
 * pacts or invented progress.
 */
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(req: NextRequest) {
  try {
    const body: unknown = await req.json().catch(() => null);
    const record =
      body && typeof body === "object"
        ? (body as Record<string, unknown>)
        : {};
    const caller = await authenticatePactCaller(record.accessToken);
    if (!caller) {
      return NextResponse.json(
        { ok: false, message: "Sign in again to see your Study Pacts." },
        { status: 401, headers: NO_STORE }
      );
    }
    const localDate = isDateKey(record.localDate)
      ? record.localDate
      : new Date().toISOString().slice(0, 10);
    if (!isPlausibleLocalDate(localDate)) {
      return NextResponse.json(
        { ok: false, message: "Your device date looks wrong — check it and try again." },
        { status: 400, headers: NO_STORE }
      );
    }
    const localHour =
      typeof record.localHour === "number" &&
      Number.isFinite(record.localHour)
        ? Math.floor(record.localHour)
        : -1;

    const result = await loadPactList(
      caller.sb,
      caller.userId,
      localDate,
      localHour
    );
    if (result.needsMigration) {
      return NextResponse.json(
        { ok: true, needsMigration: true, pacts: [], notifications: [] },
        { headers: NO_STORE }
      );
    }
    return NextResponse.json(
      {
        ok: true,
        needsMigration: false,
        pacts: result.pacts,
        notifications: result.notifications,
      },
      { headers: NO_STORE }
    );
  } catch {
    return NextResponse.json(
      { ok: false, message: "Could not load your Study Pacts. Try again." },
      { status: 500, headers: NO_STORE }
    );
  }
}
