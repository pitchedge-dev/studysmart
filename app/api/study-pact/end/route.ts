import { NextRequest, NextResponse } from "next/server";
import {
  STUDY_PACT_NOT_SET_UP_MESSAGE,
  isMissingStudyPactTable,
} from "@/lib/studyPact";
import {
  STUDY_PACTS_TABLE,
  authenticatePactCaller,
  insertPactNotification,
  loadPactById,
  otherParticipant,
} from "@/lib/studyPactServer";

/**
 * POST /api/study-pact/end { pactId, accessToken }
 *
 * Either participant may end an ACTIVE pact (the plain "End
 * pact" control on the card); the other person is told in the
 * top banner. A pending outgoing request may also be withdrawn
 * by its requester through this route (no notification — the
 * banner card simply disappears for the addressee). After an
 * end, a fresh request between the pair is allowed again.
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
    const pactId = typeof record.pactId === "string" ? record.pactId : "";
    if (!pactId) return fail("That pact no longer exists.", 404);

    const caller = await authenticatePactCaller(record.accessToken);
    if (!caller) {
      return fail("Sign in again to end the Study Pact.", 401);
    }
    const { userId, sb } = caller;

    const loaded = await loadPactById(sb, pactId);
    if (!loaded.pact) {
      if (loaded.needsMigration) {
        return fail(STUDY_PACT_NOT_SET_UP_MESSAGE, 503, {
          needsMigration: true,
        });
      }
      return fail("That pact no longer exists.", 404);
    }
    const pact = loaded.pact;
    if (pact.requester_id !== userId && pact.addressee_id !== userId) {
      return fail("That pact no longer exists.", 404);
    }
    const withdrawingPending =
      pact.status === "pending" && pact.requester_id === userId;
    if (pact.status !== "active" && !withdrawingPending) {
      return fail("That pact is not active.", 409);
    }

    const now = new Date().toISOString();
    const { error } = await sb
      .from(STUDY_PACTS_TABLE)
      .update({
        status: "ended",
        ended_at: now,
        ended_by: userId,
        updated_at: now,
      })
      .eq("id", pactId)
      .eq("status", pact.status);
    if (error) {
      if (isMissingStudyPactTable(error)) {
        return fail(STUDY_PACT_NOT_SET_UP_MESSAGE, 503, {
          needsMigration: true,
        });
      }
      console.error("[study-pact/end] update failed:", error.message);
      return fail("Could not end the pact. Try again.", 500);
    }

    if (!withdrawingPending) {
      await insertPactNotification(sb, {
        pactId,
        recipientId: otherParticipant(pact, userId),
        actorId: userId,
        type: "pact_ended",
      });
    }

    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch {
    return fail("Could not end the pact. Try again.", 500);
  }
}
