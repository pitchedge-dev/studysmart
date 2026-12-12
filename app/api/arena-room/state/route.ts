import { NextRequest, NextResponse } from "next/server";
import {
  ArenaRouteError,
  getArenaRoomState,
  requireArenaCaller,
} from "@/lib/arenaRoomServer";

/**
 * POST /api/arena-room/state { code, sinceVersion?, accessToken? }
 * (Wave 43.6: the client poll is POST — identical body-token auth
 * to create/join/start/answer, the path proven live; the GET form
 * below is kept for diagnostics/back-compat.)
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

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const caller = await requireArenaCaller(req.headers.get("authorization"), body);
    const result = await getArenaRoomState(caller.userId, {
      code: body.code,
      sinceVersion: body.sinceVersion,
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
