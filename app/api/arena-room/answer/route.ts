import { NextRequest, NextResponse } from "next/server";
import {
  ArenaRouteError,
  requireArenaCaller,
  submitArenaAnswer,
} from "@/lib/arenaRoomServer";

/**
 * POST /api/arena-room/answer { code, questionIndex, choiceIndex,
 * accessToken? } → { event: {questionIndex, choiceIndex, correct,
 * points, streak, speedMs}, duplicate, snapshot }. Idempotent: a
 * duplicate submit returns the original event with duplicate=true and
 * never double-scores. Scored from the server-received timestamp.
 */
export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const caller = await requireArenaCaller(req.headers.get("authorization"), body);
    const result = await submitArenaAnswer(caller.userId, {
      code: body.code,
      questionIndex: body.questionIndex,
      choiceIndex: body.choiceIndex,
    });
    return NextResponse.json(result, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof ArenaRouteError) {
      return NextResponse.json(error.body, { status: error.status, headers: NO_STORE });
    }
    console.error("[/api/arena-room/answer] failed");
    return NextResponse.json(
      { error: "Could not record that answer. Try again." },
      { status: 500, headers: NO_STORE }
    );
  }
}
