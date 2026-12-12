import { NextRequest, NextResponse } from "next/server";
import {
  ArenaRouteError,
  joinArenaRoom,
  requireArenaCaller,
} from "@/lib/arenaRoomServer";

/**
 * POST /api/arena-room/join { code, displayName?, accessToken? }
 * → { snapshot, rejoined, lateJoin }. Code parsing is forgiving
 * ("arena-abc234", spaces, case). Existing members REJOIN with score,
 * streak, answers, and current question intact (F1) — never reset,
 * never kicked home. New players may late-join mid-game.
 */
export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const caller = await requireArenaCaller(req.headers.get("authorization"), body);
    const result = await joinArenaRoom(caller.userId, {
      code: body.code,
      displayName: body.displayName,
    });
    return NextResponse.json(result, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof ArenaRouteError) {
      return NextResponse.json(error.body, { status: error.status, headers: NO_STORE });
    }
    console.error("[/api/arena-room/join] failed");
    return NextResponse.json(
      { error: "Could not join that Arena room. Try again." },
      { status: 500, headers: NO_STORE }
    );
  }
}
