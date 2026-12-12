import { NextRequest, NextResponse } from "next/server";
import {
  NOT_FRIENDS_MESSAGE,
  STUDY_PACT_NOT_SET_UP_MESSAGE,
  areAcceptedFriends,
  isMissingStudyPactTable,
  type FriendshipLike,
} from "@/lib/studyPact";
import {
  STUDY_PACTS_TABLE,
  authenticatePactCaller,
  insertPactNotification,
  loadPactById,
} from "@/lib/studyPactServer";

/**
 * POST /api/study-pact/respond { pactId, accept, accessToken }
 *
 * Only the ADDRESSEE may answer a pending Study Pact request
 * (Accept Pact / Decline inside the big top banner). Accepting
 * activates the pact for both dashboards; declining closes it
 * and a fresh request may be sent later. Either way the
 * requester gets a banner notification. The caller id comes
 * from the verified token, never the body.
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
    const accept = record.accept === true;
    if (!pactId) return fail("That request no longer exists.", 404);

    const caller = await authenticatePactCaller(record.accessToken);
    if (!caller) {
      return fail("Sign in again to answer the Study Pact request.", 401);
    }
    const { userId, sb } = caller;

    const loaded = await loadPactById(sb, pactId);
    if (!loaded.pact) {
      if (loaded.needsMigration) {
        return fail(STUDY_PACT_NOT_SET_UP_MESSAGE, 503, {
          needsMigration: true,
        });
      }
      return fail("That request no longer exists.", 404);
    }
    const pact = loaded.pact;
    if (pact.addressee_id !== userId) {
      return fail(
        "Only the person who received the request can answer it.",
        403
      );
    }
    if (pact.status !== "pending") {
      return fail("That request was already answered.", 409);
    }

    if (accept) {
      // Friends-only still holds at accept time: if the friendship
      // was removed after the request was sent, accepting cannot
      // create a pact between non-friends. The request stays
      // pending so it can still be declined.
      const { data: friendshipData, error: friendshipError } = await sb
        .from("friendships")
        .select("requester_id, addressee_id, status")
        .or(
          `and(requester_id.eq.${pact.requester_id},addressee_id.eq.${pact.addressee_id}),` +
            `and(requester_id.eq.${pact.addressee_id},addressee_id.eq.${pact.requester_id})`
        );
      if (friendshipError) {
        console.error(
          "[study-pact/respond] friendship check failed:",
          friendshipError.message
        );
        return fail("Could not answer the request. Try again.", 500);
      }
      if (
        !areAcceptedFriends(
          (friendshipData ?? []) as FriendshipLike[],
          pact.requester_id,
          pact.addressee_id
        )
      ) {
        return fail(NOT_FRIENDS_MESSAGE, 403);
      }
    }

    const now = new Date().toISOString();
    const { error } = await sb
      .from(STUDY_PACTS_TABLE)
      .update({
        status: accept ? "active" : "declined",
        responded_at: now,
        updated_at: now,
      })
      .eq("id", pactId)
      .eq("status", "pending");
    if (error) {
      if (isMissingStudyPactTable(error)) {
        return fail(STUDY_PACT_NOT_SET_UP_MESSAGE, 503, {
          needsMigration: true,
        });
      }
      console.error("[study-pact/respond] update failed:", error.message);
      return fail("Could not answer the request. Try again.", 500);
    }

    // Tell the requester in the same top banner. Non-fatal if the
    // notification write fails — the pact state itself is saved.
    await insertPactNotification(sb, {
      pactId,
      recipientId: pact.requester_id,
      actorId: userId,
      type: accept ? "pact_accepted" : "pact_declined",
    });

    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch {
    return fail("Could not answer the request. Try again.", 500);
  }
}
