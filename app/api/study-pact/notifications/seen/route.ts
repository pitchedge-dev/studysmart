import { NextRequest, NextResponse } from "next/server";
import {
  STUDY_PACT_NOT_SET_UP_MESSAGE,
  isMissingStudyPactTable,
} from "@/lib/studyPact";
import {
  STUDY_PACT_NOTIFICATIONS_TABLE,
  authenticatePactCaller,
} from "@/lib/studyPactServer";

/**
 * POST /api/study-pact/notifications/seen { notificationId, accessToken }
 *
 * Dismiss one top-banner notification. RLS + the recipient check
 * in the update filter mean you can only ever mark your OWN
 * notifications seen. Incoming pact REQUESTS are not dismissible
 * this way — they stay in the banner until accepted/declined.
 */
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

function fail(message: string, status: number, extra?: object) {
  return NextResponse.json(
    { ok: false, message, ...extra },
    { status, headers: NO_STORE }
  );
}

export async function POST(req: NextRequest) {
  try {
    const body: unknown = await req.json().catch(() => null);
    const record =
      body && typeof body === "object"
        ? (body as Record<string, unknown>)
        : {};
    const notificationId =
      typeof record.notificationId === "string"
        ? record.notificationId
        : "";
    if (!notificationId) return fail("That notification is gone.", 404);

    const caller = await authenticatePactCaller(record.accessToken);
    if (!caller) {
      return fail("Sign in again to dismiss notifications.", 401);
    }

    const { error } = await caller.sb
      .from(STUDY_PACT_NOTIFICATIONS_TABLE)
      .update({ seen_at: new Date().toISOString() })
      .eq("id", notificationId)
      .eq("recipient_id", caller.userId)
      .is("seen_at", null);
    if (error) {
      if (isMissingStudyPactTable(error)) {
        return fail(STUDY_PACT_NOT_SET_UP_MESSAGE, 503, {
          needsMigration: true,
        });
      }
      console.error("[study-pact/seen] update failed:", error.message);
      return fail("Could not dismiss that. Try again.", 500);
    }
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch {
    return fail("Could not dismiss that. Try again.", 500);
  }
}
