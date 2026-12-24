import { NextResponse } from "next/server";
import { getStories } from "@/lib/newsServer";
// Fresh ingest must show in the ticker at once; the 1h ISR cache hid
// the new set (and kept duplicates/unsafe rows visible) after ingest.
export const dynamic="force-dynamic";
export async function GET(){const stories=await getStories();return NextResponse.json({stories,generatedAt:new Date().toISOString()})}
