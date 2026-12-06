import { NextRequest, NextResponse } from "next/server";
import {
  CROSS_SCHOOL_FRIEND_MESSAGE,
  checkFriendshipAllowed,
  listApprovedMemberIdsForSchool,
  listApprovedSchoolIdsForUser,
} from "@/lib/friends";
import {
  getSupabaseServiceRole,
  getSupabaseWithToken,
} from "@/lib/supabase";

/**
 * POST /api/friends/respond { friendshipId, accept, accessToken }
 *
 * Server-side enforcement for ANSWERING a friend request (school-only
 * friending, Dec 6, Wave 9 item 1). Accepting re-checks the school
 * rule against both users' CURRENT approved memberships: a request
 * sent before the rule existed, or sent while the two people were in
 * the same school and accepted after one of them left / changed
 * school, cannot become a cross-school friendship. A blocked accept
 * is rejected with 403 and the row is LEFT pending — the recipient
 * can still decline it, and nothing is ever deleted by this route
 * except an explicit decline (same as the old client-side path).
 *
 * Only the addressee may answer a request (the friendships update /
 * delete RLS policies enforce the same thing — this check is what
 * produces the honest error message). The membership-read fallback
 * when SUPABASE_SERVICE_ROLE_KEY is absent is the same conservative
 * one as /api/friends/request: without the service role the route
 * can only see the addressee's own school roster, so a school
 * addressee may only accept someone on that roster.
 */
export async function POST(req: NextRequest) {
  try {
    const body: unknown = await req.json().catch(() => null);
    const friendshipId =
      body && typeof body === "object" &&
      typeof (body as { friendshipId?: unknown }).friendshipId === "string"
        ? (body as { friendshipId: string }).friendshipId
        : "";
    const accept =
      body && typeof body === "object"
        ? (body as { accept?: unknown }).accept === true
        : false;
    const accessToken =
      body && typeof body === "object" &&
      typeof (body as { accessToken?: unknown }).accessToken === "string"
        ? (body as { accessToken: string }).accessToken
        : "";
    if (!friendshipId || !accessToken) {
      return NextResponse.json(
        { ok: false, message: "Sign in again to answer friend requests." },
        { status: 401 }
      );
    }

    const serviceRole = getSupabaseServiceRole();
    const tokenClient = getSupabaseWithToken(accessToken);
    if (!tokenClient) {
      return NextResponse.json(
        { ok: false, message: "Accounts are not set up yet." },
        { status: 500 }
      );
    }
    const verifier = serviceRole ?? tokenClient;
    const { data: authData, error: authError } = await verifier.auth.getUser(
      accessToken
    );
    if (authError || !authData.user) {
      return NextResponse.json(
        { ok: false, message: "Sign in again to answer friend requests." },
        { status: 401 }
      );
    }
    const callerId = authData.user.id;

    // The row, as the caller (RLS: only the two people involved can
    // see a friendship — anyone else gets "no longer exists").
    const { data: row, error: rowError } = await tokenClient
      .from("friendships")
      .select("id, requester_id, addressee_id, status")
      .eq("id", friendshipId)
      .maybeSingle();
    if (rowError || !row) {
      return NextResponse.json(
        { ok: false, message: "That request no longer exists." },
        { status: 404 }
      );
    }
    const friendship = row as {
      id: string;
      requester_id: string;
      addressee_id: string;
      status: string;
    };
    if (friendship.addressee_id !== callerId) {
      return NextResponse.json(
        {
          ok: false,
          message: "Only the person who received the request can answer it.",
        },
        { status: 403 }
      );
    }
    if (friendship.status !== "pending") {
      return NextResponse.json(
        { ok: false, message: "That request was already answered." },
        { status: 409 }
      );
    }

    if (accept) {
      // School rule (server-side, current memberships).
      let allowed: boolean;
      if (serviceRole) {
        allowed = (
          await checkFriendshipAllowed(
            friendship.requester_id,
            friendship.addressee_id,
            serviceRole
          )
        ).allowed;
      } else {
        const addresseeSchools = await listApprovedSchoolIdsForUser(
          callerId,
          tokenClient
        );
        if (addresseeSchools.length === 0) {
          allowed = true;
        } else {
          const roster = new Set<string>();
          for (const schoolId of addresseeSchools) {
            for (const id of await listApprovedMemberIdsForSchool(
              schoolId,
              tokenClient
            )) {
              roster.add(id);
            }
          }
          allowed = roster.has(friendship.requester_id);
        }
      }
      if (!allowed) {
        // Row stays pending on purpose: the recipient can decline it,
        // and no friendship is created. Nothing is deleted here.
        return NextResponse.json(
          { ok: false, message: CROSS_SCHOOL_FRIEND_MESSAGE },
          { status: 403 }
        );
      }
      const { error } = await tokenClient
        .from("friendships")
        .update({ status: "accepted" })
        .eq("id", friendshipId);
      if (error) {
        console.error("[friends/respond] accept failed:", error.message);
        return NextResponse.json(
          { ok: false, message: "Could not accept the request. Try again." },
          { status: 500 }
        );
      }
      return NextResponse.json({ ok: true });
    }

    // Decline: delete the pending row (same as before, RLS allows
    // either side; the addressee check above already ran).
    const { error } = await tokenClient
      .from("friendships")
      .delete()
      .eq("id", friendshipId);
    if (error) {
      console.error("[friends/respond] decline failed:", error.message);
      return NextResponse.json(
        { ok: false, message: "Could not decline the request. Try again." },
        { status: 500 }
      );
    }
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json(
      { ok: false, message: "Could not answer the request. Try again." },
      { status: 500 }
    );
  }
}
