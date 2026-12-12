import { NextRequest, NextResponse } from "next/server";
import {
  ArenaRouteError,
  getArenaRoomState,
  requireArenaCaller,
} from "@/lib/arenaRoomServer";

/**
 * GET /api/arena-room/state?code=ABC234&sinceVersion=12
 * (Authorization: Bearer header) → { unchanged: false, snapshot } or,
 * when sinceVersion is current, the tiny { unchanged: true, version,
 * serverNowMs } delta stub (F3). Member-only. Runs server-driven phase
 * progression first, so polling this alone keeps a room moving even if
 * the host disconnects.
 */
export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(req: NextRequest) {
  try {
    const caller = await requireArenaCaller(req.headers.get("authorization"));
    const params = req.nextUrl.searchParams;
    const result = await getArenaRoomState(caller.userId, {
      code: params.get("code"),
      sinceVersion: params.get("sinceVersion") ?? undefined,
    });
    return NextResponse.json(result, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof ArenaRouteError) {
      return NextResponse.json(error.body, { status: error.status, headers: NO_STORE });
    }
    console.error("[/api/arena-room/state] failed");
    return NextResponse.json(
      { error: "Could not load the Arena room. Try again." },
      { status: 500, headers: NO_STORE }
    );
  }
}
