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
 * POST /api/friends/request { requesterId, addresseeId, accessToken }
 *
 * Server-side enforcement for NEW friend requests (school-only
 * friending, Dec 6, Wave 9 item 1): a school account may only friend
 * people in its own school. The rule is checked HERE, not just by
 * hiding names in the search UI — a client that calls the friendships
 * table directly is a separate hole (see below), but every in-app
 * send path goes through this route.
 *
 * Flow: verify the access token belongs to the requester, check the
 * school rule, then insert the pending row as the requester (the
 * token client, so the friendships insert RLS — auth.uid() =
 * requester_id — still applies exactly as for a browser insert).
 *
 * Membership reads use the service-role client when available
 * (SUPABASE_SERVICE_ROLE_KEY, set in Vercel Production + Preview):
 * it sees both users' approved school_memberships, so the exact rule
 * applies — including school → individual, which is allowed. When
 * the key is absent (local dev without it) the route falls back to
 * the requester's own token client, which can only see the
 * requester's school roster — so a school requester may only friend
 * someone ON that roster, and school → individual is conservatively
 * blocked. Fail closed, never open.
 *
 * Direct-insert bypass (known, out of scope for this route): the
 * friendships insert RLS lets any signed-in user insert a row with
 * themselves as requester, so a client that skips this route can
 * still insert a cross-school request — Browse.tsx and
 * YourGuides.tsx still call sendFriendRequest directly, and closing
 * that needs either those call sites switching to this route or a
 * DB trigger / tighter RLS policy (a future migration, not this
 * wave). Accepting is fully closed: /api/friends/respond re-checks
 * before any accept, so a cross-school request can never become a
 * friendship through the app.
 */
export async function POST(req: NextRequest) {
  try {
    const body: unknown = await req.json().catch(() => null);
    const requesterId =
      body && typeof body === "object" &&
      typeof (body as { requesterId?: unknown }).requesterId === "string"
        ? (body as { requesterId: string }).requesterId
        : "";
    const addresseeId =
      body && typeof body === "object" &&
      typeof (body as { addresseeId?: unknown }).addresseeId === "string"
        ? (body as { addresseeId: string }).addresseeId
        : "";
    const accessToken =
      body && typeof body === "object" &&
      typeof (body as { accessToken?: unknown }).accessToken === "string"
        ? (body as { accessToken: string }).accessToken
        : "";
    if (!requesterId || !addresseeId || !accessToken) {
      return NextResponse.json(
        { ok: false, message: "Sign in again to send friend requests." },
        { status: 401 }
      );
    }
    if (requesterId === addresseeId) {
      return NextResponse.json(
        { ok: false, message: "You cannot friend yourself." },
        { status: 400 }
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
    // The token must belong to the requester — nobody may send a
    // request as someone else.
    const verifier = serviceRole ?? tokenClient;
    const { data: authData, error: authError } = await verifier.auth.getUser(
      accessToken
    );
    if (authError || !authData.user || authData.user.id !== requesterId) {
      return NextResponse.json(
        { ok: false, message: "Sign in again to send friend requests." },
        { status: 401 }
      );
    }

    // School rule (server-side).
    let allowed: boolean;
    if (serviceRole) {
      allowed = (
        await checkFriendshipAllowed(requesterId, addresseeId, serviceRole)
      ).allowed;
    } else {
      // No service role: only the requester's own roster is visible.
      // Individual requester → allowed; school requester → the
      // addressee must be on the requester's school roster.
      const requesterSchools = await listApprovedSchoolIdsForUser(
        requesterId,
        tokenClient
      );
      if (requesterSchools.length === 0) {
        allowed = true;
      } else {
        const roster = new Set<string>();
        for (const schoolId of requesterSchools) {
          for (const id of await listApprovedMemberIdsForSchool(
            schoolId,
            tokenClient
          )) {
            roster.add(id);
          }
        }
        allowed = roster.has(addresseeId);
      }
    }
    if (!allowed) {
      return NextResponse.json(
        { ok: false, message: CROSS_SCHOOL_FRIEND_MESSAGE },
        { status: 403 }
      );
    }

    const { error } = await tokenClient.from("friendships").insert({
      requester_id: requesterId,
      addressee_id: addresseeId,
      status: "pending",
    });
    if (error) {
      if (error.code === "23505") {
        return NextResponse.json(
          {
            ok: false,
            message: "You are already friends or a request is pending.",
          },
          { status: 409 }
        );
      }
      console.error("[friends/request] insert failed:", error.message);
      return NextResponse.json(
        { ok: false, message: "Could not send the request. Try again." },
        { status: 500 }
      );
    }
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json(
      { ok: false, message: "Could not send the request. Try again." },
      { status: 500 }
    );
  }
}
