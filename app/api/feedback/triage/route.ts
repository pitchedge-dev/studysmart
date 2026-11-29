import { NextRequest, NextResponse } from "next/server";
import { getSupabase } from "@/lib/supabase";
import { ratingOnlyTriage, triageSuggestion } from "@/lib/feedbackTriage";
import { isRatingOnly } from "@/lib/feedback";

export const maxDuration = 60;

/**
 * POST /api/feedback/triage — run the triage AI over feedback rows.
 *
 * Body { id } triages one suggestion; no id triages up to 5 untriaged
 * rows, oldest first (a catch-up pass — for example when the student
 * closed the tab before the fire-and-forget triage after their own
 * submit could run). A rating with no suggestion text never calls the
 * AI: it gets the deterministic rating-only verdict (nothing to judge).
 *
 * The verdict is written through the set_feedback_triage() SECURITY
 * DEFINER function (migration 0012), which can only ever touch the
 * triage columns — never status, text, or rating. A row whose triage
 * fails (every provider busy) is LEFT untriaged and reported as such:
 * it stays visible in the queue as "awaiting triage" instead of
 * getting an invented verdict. Nothing here changes a status and
 * nothing here builds anything — Muse reviews the queue and decides.
 *
 * The route stops starting new rows after 40s so a batch cannot run
 * past the serverless wall.
 */

const TRIAGE_BUDGET_MS = 40_000;
const BATCH_LIMIT = 5;

type UntriageRow = {
  id: string;
  rating: number;
  text: string;
  topic: string | null;
};

export async function POST(req: NextRequest) {
  const startedAt = Date.now();
  try {
    const body = (await req.json().catch(() => ({}))) as {
      id?: unknown;
    };
    const id =
      typeof body.id === "string" && body.id.trim() ? body.id.trim() : null;

    const sb = getSupabase();
    if (!sb) {
      return NextResponse.json(
        { error: "Accounts are not set up yet." },
        { status: 503 }
      );
    }

    // Fetch the rows to triage.
    let rows: UntriageRow[] = [];
    if (id) {
      const { data, error } = await sb
        .from("feedback")
        .select("id, rating, text, topic")
        .eq("id", id)
        .maybeSingle();
      if (error || !data) {
        return NextResponse.json(
          { error: "That suggestion was not found." },
          { status: 404 }
        );
      }
      rows = [data as UntriageRow];
    } else {
      const { data, error } = await sb
        .from("feedback")
        .select("id, rating, text, topic")
        .is("triage_verdict", null)
        .order("created_at", { ascending: true })
        .limit(BATCH_LIMIT);
      if (error) {
        if (
          error.code === "42P01" ||
          /relation .* does not exist/i.test(error.message ?? "")
        ) {
          return NextResponse.json(
            { error: "Feedback isn't set up yet.", needsMigration: true },
            { status: 503 }
          );
        }
        console.error("[/api/feedback/triage] list failed:", error.message);
        return NextResponse.json(
          { error: "Could not load suggestions to triage." },
          { status: 500 }
        );
      }
      rows = (data ?? []) as UntriageRow[];
    }

    const results: Array<{
      id: string;
      verdict: string | null;
      triaged: boolean;
    }> = [];
    let triaged = 0;
    let failed = 0;

    for (const row of rows) {
      if (Date.now() - startedAt > TRIAGE_BUDGET_MS) {
        // Out of budget — the remaining rows stay untriaged for the
        // next pass instead of being cut off mid-verdict.
        results.push({ id: row.id, verdict: null, triaged: false });
        failed += 1;
        continue;
      }
      const verdict = isRatingOnly(row.text)
        ? ratingOnlyTriage()
        : await triageSuggestion({
            text: row.text,
            rating: row.rating,
            topic: row.topic,
          });
      if (!verdict) {
        console.error(
          `[/api/feedback/triage] triage failed for ${row.id} — left untriaged`
        );
        results.push({ id: row.id, verdict: null, triaged: false });
        failed += 1;
        continue;
      }
      const { data: saved, error } = await sb.rpc("set_feedback_triage", {
        p_feedback_id: row.id,
        p_verdict: verdict.verdict,
        p_reasoning: verdict.reasoning,
        p_implementation: verdict.implementation,
        p_serious: verdict.serious,
        p_fits_purpose: verdict.fitsPurpose,
      });
      if (error || saved !== true) {
        console.error(
          `[/api/feedback/triage] could not save verdict for ${row.id}:`,
          error?.message ?? "row not found"
        );
        results.push({ id: row.id, verdict: null, triaged: false });
        failed += 1;
        continue;
      }
      triaged += 1;
      results.push({ id: row.id, verdict: verdict.verdict, triaged: true });
    }

    return NextResponse.json({ triaged, failed, results });
  } catch (err) {
    console.error("[/api/feedback/triage] error:", err);
    return NextResponse.json(
      { error: "Triage could not run. Try again." },
      { status: 500 }
    );
  }
}
