import { NextRequest, NextResponse } from "next/server";
import { getSupabase } from "@/lib/supabase";
import { z } from "zod";

export const maxDuration = 30;

function isTableMissing(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  if (error.code === "42P01") return true;
  return (
    typeof error.message === "string" &&
    error.message.includes("exit_ticket") &&
    error.message.includes("does not exist")
  );
}

/** Exact (case-insensitive, trimmed) text match — the only grading
 *  this route does, labelled as such in the UI. */
function matchesExpected(answer: string, expected: string): boolean {
  return answer.trim().toLowerCase() === expected.trim().toLowerCase();
}

/**
 * Live Classroom Pulse — exit tickets (Batch 4, B5).
 *
 * GET ?schoolId=<id> — open tickets for a school, WITHOUT the
 * expected answer: students see the question only, never the key.
 * POST { action: "respond", ticketId, studentId, studentName, answer,
 * secondsTaken } — the server fetches the ticket, grades the answer
 * by exact text match, and stores the response. One answer per
 * student per ticket (upsert on ticket_id + student_id).
 *
 * Until migration 0019 is applied live the tables are missing: both
 * routes report { needsMigration: true } instead of failing.
 */
export async function GET(req: NextRequest) {
  const schoolId = req.nextUrl.searchParams.get("schoolId");
  if (!schoolId) {
    return NextResponse.json({ error: "schoolId is required." }, { status: 400 });
  }
  const sb = getSupabase();
  if (!sb) {
    return NextResponse.json({ error: "Accounts are not set up yet." }, { status: 500 });
  }
  const { data, error } = await sb
    .from("exit_tickets")
    .select("id, school_id, teacher_id, question, status, created_at")
    .eq("school_id", schoolId)
    .eq("status", "open")
    .order("created_at", { ascending: false });
  if (error) {
    if (isTableMissing(error)) return NextResponse.json({ needsMigration: true }, { status: 503 });
    return NextResponse.json({ error: "Could not load exit tickets." }, { status: 500 });
  }
  return NextResponse.json({ tickets: data ?? [] });
}

const RespondSchema = z.object({
  action: z.literal("respond"),
  ticketId: z.string().min(1),
  studentId: z.string().min(1).max(100),
  studentName: z.string().min(1).max(100),
  answer: z.string().min(1).max(500),
  secondsTaken: z.number().int().min(0).max(600),
});

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as unknown;
    const parsed = RespondSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "That answer isn't valid — try again." }, { status: 400 });
    }
    const { ticketId, studentId, studentName, answer, secondsTaken } = parsed.data;
    const sb = getSupabase();
    if (!sb) {
      return NextResponse.json({ error: "Accounts are not set up yet." }, { status: 500 });
    }
    const { data: ticket, error: ticketError } = await sb
      .from("exit_tickets")
      .select("id, correct_answer, status")
      .eq("id", ticketId)
      .single();
    if (ticketError) {
      if (isTableMissing(ticketError)) {
        return NextResponse.json({ needsMigration: true }, { status: 503 });
      }
      return NextResponse.json({ error: "That exit ticket could not be found." }, { status: 404 });
    }
    if (!ticket || ticket.status !== "open") {
      return NextResponse.json({ error: "That exit ticket is closed — answers are no longer accepted." }, { status: 409 });
    }
    const correct = matchesExpected(answer, ticket.correct_answer as string);
    const { data, error } = await sb
      .from("exit_ticket_responses")
      .upsert(
        {
          ticket_id: ticketId,
          student_id: studentId,
          student_name: studentName,
          answer: answer.trim(),
          correct,
          seconds_taken: secondsTaken,
        },
        { onConflict: "ticket_id,student_id" }
      )
      .select()
      .single();
    if (error || !data) {
      return NextResponse.json({ error: "Could not save that answer — try again." }, { status: 500 });
    }
    return NextResponse.json({ ok: true, correct });
  } catch {
    return NextResponse.json({ error: "Could not read that request." }, { status: 400 });
  }
}
