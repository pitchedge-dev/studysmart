import { NextRequest, NextResponse } from "next/server";
import { getSupabase, isSupabaseConfigured } from "@/lib/supabase";
import {
  countsFromRows,
  normalizePollPeriod,
  normalizePollTopic,
} from "@/lib/classPoll";

/**
 * /api/class-poll — shared Class Confessions votes (Wave 34 Job E).
 *
 * GET ?period=… → { ok: true, counts: { topic: n } } — the live
 * totals for one poll period, counted from class_poll_votes
 * (migration 0056). POST { period, topic } → inserts one anonymous
 * vote row and returns the fresh counts.
 *
 * No auth: votes are anonymous by design (no user id is stored or
 * returned), and the table's RLS allows anyone to insert/select.
 * When the table is not applied live yet (or Supabase is not
 * configured), both methods answer 503 { error:
 * "poll_unavailable" } and the caller falls back to on-device
 * votes — never a fake success, never a fake count.
 */

export const dynamic = "force-dynamic";

/** Live totals must never come from an HTTP cache: a cached GET
 *  from before another student's vote made the totals look like
 *  they never aggregated across accounts (Wave 35 Job C). */
const NO_STORE = { "Cache-Control": "no-store" };

function unavailable() {
  return NextResponse.json(
    {
      error: "poll_unavailable",
      message:
        "Shared poll votes aren't set up yet — votes stay on this device for now.",
    },
    { status: 503, headers: NO_STORE },
  );
}

export async function GET(req: NextRequest) {
  const period = normalizePollPeriod(
    req.nextUrl.searchParams.get("period") ?? "",
  );
  if (!period) {
    return NextResponse.json(
      { error: "Send a poll period to read." },
      { status: 400, headers: NO_STORE },
    );
  }
  if (!isSupabaseConfigured()) return unavailable();
  const sb = getSupabase();
  if (!sb) return unavailable();
  const { data, error } = await sb
    .from("class_poll_votes")
    .select("topic")
    .eq("period", period);
  if (error) {
    console.error("[class-poll] read failed:", error.message);
    return unavailable();
  }
  return NextResponse.json(
    {
      ok: true,
      counts: countsFromRows((data ?? []) as Array<{ topic?: unknown }>),
    },
    { headers: NO_STORE },
  );
}

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: "Send a poll period and a topic to vote." },
      { status: 400, headers: NO_STORE },
    );
  }
  const period = normalizePollPeriod(
    typeof body?.period === "string" ? body.period : "",
  );
  const topic = normalizePollTopic(
    typeof body?.topic === "string" ? body.topic : "",
  );
  if (!period || !topic) {
    return NextResponse.json(
      { error: "Send a poll period and a topic to vote." },
      { status: 400, headers: NO_STORE },
    );
  }
  if (!isSupabaseConfigured()) return unavailable();
  const sb = getSupabase();
  if (!sb) return unavailable();
  const { error } = await sb
    .from("class_poll_votes")
    .insert({ period, topic });
  if (error) {
    console.error("[class-poll] insert failed:", error.message);
    return unavailable();
  }
  const { data, error: readError } = await sb
    .from("class_poll_votes")
    .select("topic")
    .eq("period", period);
  if (readError) {
    console.error("[class-poll] re-read failed:", readError.message);
    // The vote landed; only the fresh counts could not be read —
    // say so honestly instead of failing the vote.
    return NextResponse.json({ ok: true, counts: null }, { headers: NO_STORE });
  }
  return NextResponse.json(
    {
      ok: true,
      counts: countsFromRows((data ?? []) as Array<{ topic?: unknown }>),
    },
    { headers: NO_STORE },
  );
}
