import { NextRequest, NextResponse } from "next/server";
import { getSupabase } from "@/lib/supabase";
import { z } from "zod";

export const maxDuration = 30;

/**
 * Parent/Teacher progress snapshot share links (Batch 4, A9).
 *
 * POST: create a snapshot from the progress summary the student
 * supplies (their real numbers — the server validates the shape but
 * never invents values). Returns a shareable token + URL.
 * GET ?token=: read one snapshot back. Anyone with the link can read
 * it — the link itself is the secret.
 *
 * Until migration 0018 is applied live the table is missing: both
 * routes report { needsMigration: true } instead of failing.
 */

const SnapshotSchema = z.object({
  studentName: z.string().min(1).max(100),
  createdAt: z.string(),
  totalXp: z.number().int().min(0),
  streakDays: z.number().int().min(0),
  questionsAnswered: z.number().int().min(0),
  questionsCorrect: z.number().int().min(0),
  accuracyPct: z.number().int().min(0).max(100).nullable(),
  focusSessions: z.number().int().min(0),
  arenaWins: z.number().int().min(0),
  last7Days: z.array(z.object({
    date: z.string(),
    questions: z.number().int().min(0),
    xp: z.number().int().min(0),
  })).max(7),
  weakConcepts: z.array(z.string()).max(10),
});

function isTableMissing(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  if (error.code === "42P01") return true;
  return typeof error.message === "string" && error.message.includes("progress_snapshots") && error.message.includes("does not exist");
}

function makeToken(): string {
  const chars = "abcdefghjkmnpqrstuvwxyz23456789";
  let out = "";
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  for (const b of bytes) out += chars[b % chars.length];
  return out;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = SnapshotSchema.safeParse(body?.snapshot);
    if (!parsed.success || typeof body?.studentName !== "string") {
      return NextResponse.json({ error: "That snapshot isn't valid — try sharing again from your Progress page." }, { status: 400 });
    }
    const sb = getSupabase();
    if (!sb) {
      return NextResponse.json({ error: "Sharing isn't available right now — the app isn't connected to its database." }, { status: 500 });
    }
    const token = makeToken();
    const { error } = await sb.from("progress_snapshots").insert({
      token,
      student_id: null,
      student_name: parsed.data.studentName.slice(0, 100),
      snapshot: parsed.data,
    });
    if (error) {
      if (isTableMissing(error)) {
        return NextResponse.json({ error: "Snapshot sharing isn't set up yet — the progress_snapshots table (migration 0018) hasn't been applied live.", needsMigration: true }, { status: 503 });
      }
      console.error("[/api/share-snapshot] insert failed:", error.message);
      return NextResponse.json({ error: "Could not save that snapshot — try again." }, { status: 500 });
    }
    return NextResponse.json({ token, url: `/share/${token}` });
  } catch {
    return NextResponse.json({ error: "Could not read that request." }, { status: 400 });
  }
}

export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token") ?? "";
  if (!token) return NextResponse.json({ error: "No snapshot token given." }, { status: 400 });
  const sb = getSupabase();
  if (!sb) {
    return NextResponse.json({ error: "Sharing isn't available right now." }, { status: 500 });
  }
  const { data, error } = await sb
    .from("progress_snapshots")
    .select("student_name, snapshot, created_at")
    .eq("token", token)
    .maybeSingle();
  if (error) {
    if (isTableMissing(error)) {
      return NextResponse.json({ error: "Snapshot sharing isn't set up yet — the progress_snapshots table (migration 0018) hasn't been applied live.", needsMigration: true }, { status: 503 });
    }
    console.error("[/api/share-snapshot] read failed:", error.message);
    return NextResponse.json({ error: "Could not load that snapshot." }, { status: 500 });
  }
  if (!data) return NextResponse.json({ error: "That snapshot link doesn't exist — it may have been deleted." }, { status: 404 });
  return NextResponse.json({
    studentName: (data as { student_name: string }).student_name,
    snapshot: (data as { snapshot: unknown }).snapshot,
    createdAt: (data as { created_at: string }).created_at,
  });
}
