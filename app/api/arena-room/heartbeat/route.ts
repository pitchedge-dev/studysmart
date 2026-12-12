import { NextRequest, NextResponse } from "next/server";
import {
  ArenaRouteError,
  arenaHeartbeat,
  requireArenaCaller,
} from "@/lib/arenaRoomServer";

/**
 * POST /api/arena-room/heartbeat { code, knownVersion?, accessToken? }
 * → { serverNowMs, version, phase, hostId, isHost } (light — no
 * snapshot, F3). Refreshes presence, drives host migration and due
 * phase progression. Clients heartbeat ~every 10s and fetch state when
 * version moves.
 */
export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const caller = await requireArenaCaller(req.headers.get("authorization"), body);
    const result = await arenaHeartbeat(caller.userId, {
      code: body.code,
      knownVersion: body.knownVersion,
    });
    return NextResponse.json(result, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof ArenaRouteError) {
      return NextResponse.json(error.body, { status: error.status, headers: NO_STORE });
    }
    console.error("[/api/arena-room/heartbeat] failed");
    return NextResponse.json(
      { error: "Arena room heartbeat failed." },
      { status: 500, headers: NO_STORE }
    );
  }
}
