import { NextRequest, NextResponse } from "next/server";
import { pickPanicFacts, panicCheckSize, type PanicFact } from "@/lib/panic";

/**
 * POST /api/panic — Panic Mode (Batch 3, item 11).
 *
 * Body: { facts: [{ title, detail, weight }] } — the guide's concepts
 * with a weight the caller measured (e.g. how often the concept
 * appears in the guide). Returns the top 20% highest-probability
 * facts plus the size of the closing 3-minute rapid-fire check.
 * No AI call: pure ranking, so it works even when the providers are
 * down — which is exactly when Panic Mode matters.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const facts = (Array.isArray(body?.facts) ? body.facts : []) as PanicFact[];
    const clean = facts
      .filter((f) => f && typeof f.title === "string" && f.title.trim())
      .map((f) => ({
        title: f.title.trim(),
        detail: typeof f.detail === "string" ? f.detail : "",
        weight: Number.isFinite(f.weight) ? f.weight : 1,
      }));
    if (clean.length === 0) {
      return NextResponse.json({ error: "Panic Mode needs the guide's concepts to rank." }, { status: 400 });
    }
    const top = pickPanicFacts(clean);
    return NextResponse.json({ facts: top, totalRanked: clean.length, checkSize: panicCheckSize(top.length) });
  } catch {
    return NextResponse.json({ error: "Couldn't build the Panic Mode list." }, { status: 500 });
  }
}
