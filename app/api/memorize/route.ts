import { NextRequest, NextResponse } from "next/server";
import { buildDeck, gradeBlankPage } from "@/lib/memorize";
export async function POST(req: NextRequest) {
  const b = await req.json().catch(() => ({}));
  if (b.action === "grade" && b.deck && typeof b.submission === "string")
    return NextResponse.json(gradeBlankPage(b.deck, b.submission.slice(0, 20000)));
  const source = typeof b.source === "string" ? b.source.trim().slice(0, 30000) : "";
  if (source.length < 80) return NextResponse.json({ error: "Paste at least a paragraph of notes (or a topic with your notes) — Memorize builds from your real material, nothing invented." }, { status: 400 });
  const deck = buildDeck(typeof b.title === "string" ? b.title.slice(0, 120) : "Memorize deck", source);
  if (!deck.cloze.length) return NextResponse.json({ error: "Not enough distinct terms in that text yet — paste fuller notes." }, { status: 400 });
  return NextResponse.json(deck);
}
