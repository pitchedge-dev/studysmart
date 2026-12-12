import { NextRequest, NextResponse } from "next/server";
import {
  NOT_FRIENDS_MESSAGE,
  STUDY_PACT_NOT_SET_UP_MESSAGE,
  areAcceptedFriends,
  hasOpenPact,
  isMissingStudyPactTable,
  studyPactGoal,
  type FriendshipLike,
} from "@/lib/studyPact";
import {
  STUDY_PACTS_TABLE,
  authenticatePactCaller,
} from "@/lib/studyPactServer";

/**
 * POST /api/study-pact/create { friendId, goalKind, accessToken }
 *
 * Friends-only, enforced HERE against the real friendships table
 * (and again by the migration-0063 insert RLS policy): the
 * addressee must be on the caller's ACCEPTED Friends list — a
 * pending friend request or a stranger gets a plain 403. The
 * caller id comes from the verified token, never the body. The
 * goal count is derived server-side from the preset kind, so a
 * client cannot propose a trivial goal. One open (pending or
 * active) pact per pair; the partial unique index is the backstop.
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
    const friendId =
      body && typeof body === "object" &&
      typeof (body as { friendId?: unknown }).friendId === "string"
        ? (body as { friendId: string }).friendId
        : "";
    const goal = studyPactGoal(
      body && typeof body === "object"
        ? (body as { goalKind?: unknown }).goalKind
        : null
    );
    if (!friendId || !goal) {
      return fail("Pick a friend and a daily goal first.", 400);
    }

    const caller = await authenticatePactCaller(
      body && typeof body === "object"
        ? (body as { accessToken?: unknown }).accessToken
        : null
    );
    if (!caller) {
      return fail("Sign in again to send a Study Pact request.", 401);
    }
    const { userId, sb } = caller;
    if (friendId === userId) {
      return fail("You cannot start a Study Pact with yourself.", 400);
    }

    // The friends-only gate: an ACCEPTED friendship row between
    // the caller and the addressee, either direction. RLS lets
    // the caller see exactly their own friendship rows.
    const { data: friendshipData, error: friendshipError } = await sb
      .from("friendships")
      .select("requester_id, addressee_id, status")
      .or(
        `and(requester_id.eq.${userId},addressee_id.eq.${friendId}),` +
          `and(requester_id.eq.${friendId},addressee_id.eq.${userId})`
      );
    if (friendshipError) {
      console.error(
        "[study-pact/create] friendship check failed:",
        friendshipError.message
      );
      return fail("Could not send the request. Try again.", 500);
    }
    if (
      !areAcceptedFriends(
        (friendshipData ?? []) as FriendshipLike[],
        userId,
        friendId
      )
    ) {
      return fail(NOT_FRIENDS_MESSAGE, 403);
    }

    // One open pact per pair (pending or active, either direction).
    const { data: openData, error: openError } = await sb
      .from(STUDY_PACTS_TABLE)
      .select("requester_id, addressee_id, status")
      .or(
        `and(requester_id.eq.${userId},addressee_id.eq.${friendId}),` +
          `and(requester_id.eq.${friendId},addressee_id.eq.${userId})`
      )
      .in("status", ["pending", "active"]);
    if (openError) {
      if (isMissingStudyPactTable(openError)) {
        return fail(STUDY_PACT_NOT_SET_UP_MESSAGE, 503, {
          needsMigration: true,
        });
      }
      console.error(
        "[study-pact/create] open-pact check failed:",
        openError.message
      );
      return fail("Could not send the request. Try again.", 500);
    }
    if (
      hasOpenPact(
        (openData ?? []) as Array<{
          requester_id: string;
          addressee_id: string;
          status: string;
        }>,
        userId,
        friendId
      )
    ) {
      return fail(
        "You already have a Study Pact request or pact with this friend.",
        409
      );
    }

    const { data: inserted, error } = await sb
      .from(STUDY_PACTS_TABLE)
      .insert({
        requester_id: userId,
        addressee_id: friendId,
        goal_kind: goal.kind,
        goal_count: goal.count,
        status: "pending",
      })
      .select("id")
      .maybeSingle();
    if (error) {
      if (isMissingStudyPactTable(error)) {
        return fail(STUDY_PACT_NOT_SET_UP_MESSAGE, 503, {
          needsMigration: true,
        });
      }
      if (error.code === "23505") {
        return fail(
          "You already have a Study Pact request or pact with this friend.",
          409
        );
      }
      // RLS friends-only backstop (e.g. the friendship was removed
      // between the check and the insert).
      if (error.code === "42501") {
        return fail(NOT_FRIENDS_MESSAGE, 403);
      }
      console.error("[study-pact/create] insert failed:", error.message);
      return fail("Could not send the request. Try again.", 500);
    }
    return NextResponse.json(
      { ok: true, pactId: (inserted as { id?: string } | null)?.id ?? null },
      { headers: NO_STORE }
    );
  } catch {
    return fail("Could not send the request. Try again.", 500);
  }
}
