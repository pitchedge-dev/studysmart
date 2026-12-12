import { NextRequest, NextResponse } from "next/server";
import {
  ArenaRouteError,
  leaveArenaRoom,
  requireArenaCaller,
} from "@/lib/arenaRoomServer";

/**
 * POST /api/arena-room/leave { code, accessToken? } → { ok, hostId }.
 * Marks the player disconnected but KEEPS their row — rejoining with
 * the code restores score/streak/current question (F1). Host leaving
 * migrates hosting to the next connected player.
 */
export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const caller = await requireArenaCaller(req.headers.get("authorization"), body);
    const result = await leaveArenaRoom(caller.userId, { code: body.code });
    return NextResponse.json(result, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof ArenaRouteError) {
      return NextResponse.json(error.body, { status: error.status, headers: NO_STORE });
    }
    console.error("[/api/arena-room/leave] failed");
    return NextResponse.json(
      { error: "Could not leave that Arena room cleanly." },
      { status: 500, headers: NO_STORE }
    );
  }
}
