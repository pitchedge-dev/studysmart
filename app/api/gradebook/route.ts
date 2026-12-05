import { NextRequest, NextResponse } from "next/server";
import { buildGradebookCsv, type GradebookRowInput } from "@/lib/gradebook";

/**
 * POST /api/gradebook — Gradebook CSV export (Batch 3, item 15).
 *
 * Body: { rows: [{ studentName, finalTestScore, musicStudioScore,
 * arenaGamesPlayed, arenaWinRate }] } — scores the teacher supplies
 * from measured results. Missing scores stay blank in the CSV;
 * nothing is invented. Returns { csv, filename }.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const rows = (Array.isArray(body?.rows) ? body.rows : []) as GradebookRowInput[];
    if (rows.length === 0) {
      return NextResponse.json({ error: "Gradebook export needs at least one student row." }, { status: 400 });
    }
    const csv = buildGradebookCsv(rows);
    return NextResponse.json({ csv, filename: "studysmart-gradebook.csv" });
  } catch {
    return NextResponse.json({ error: "Couldn't build the gradebook CSV." }, { status: 500 });
  }
}
