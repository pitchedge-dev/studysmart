import { NextRequest, NextResponse } from "next/server";
import {
  ArenaRouteError,
  arenaRoomAction,
  requireArenaCaller,
} from "@/lib/arenaRoomServer";

/**
 * POST /api/arena-room/action { code, action, realmState?,
 * expectedVersion?, accessToken? } → { snapshot, advanced }.
 * action: "start" | "advance" | "finish" | "realm-state" (host-only;
 * realm-state replaces the opaque room realm_state with an
 * expectedVersion optimistic-concurrency check) or "sync" (any member:
 * advance due phases + host migration — server-driven progression).
 */
export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const caller = await requireArenaCaller(req.headers.get("authorization"), body);
    const result = await arenaRoomAction(caller.userId, {
      code: body.code,
      action: body.action,
      realmState: body.realmState,
      expectedVersion: body.expectedVersion,
    });
    return NextResponse.json(result, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof ArenaRouteError) {
      return NextResponse.json(error.body, { status: error.status, headers: NO_STORE });
    }
    console.error("[/api/arena-room/action] failed");
    return NextResponse.json(
      { error: "That Arena room action failed. Try again." },
      { status: 500, headers: NO_STORE }
    );
  }
}
