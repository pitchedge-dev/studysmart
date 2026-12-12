import { NextRequest, NextResponse } from "next/server";
import {
  ArenaRouteError,
  createArenaRoom,
  requireArenaCaller,
} from "@/lib/arenaRoomServer";

/**
 * POST /api/arena-room/create { band, realm, questions, displayName?,
 * settings?, accessToken? } (or Authorization: Bearer header)
 * → { snapshot } with the 6-char code (snapshot.displayCode =
 * "ARENA-XXXXXX"). Questions: 10–100, either {prompt, choices,
 * correctIndex} or the generation shape {question, options,
 * correctAnswer}. Answer keys are stored server-side only and never
 * appear in the response. Logic: lib/arenaRoomServer.ts (Wave 43 D1).
 */
export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const caller = await requireArenaCaller(req.headers.get("authorization"), body);
    const result = await createArenaRoom(caller.userId, {
      band: body.band,
      realm: body.realm,
      questions: body.questions,
      displayName: body.displayName,
      settings: body.settings,
    });
    return NextResponse.json(result, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof ArenaRouteError) {
      return NextResponse.json(error.body, { status: error.status, headers: NO_STORE });
    }
    console.error("[/api/arena-room/create] failed");
    return NextResponse.json(
      { error: "Could not create the Arena room. Try again." },
      { status: 500, headers: NO_STORE }
    );
  }
}
