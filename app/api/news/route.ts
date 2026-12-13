import { NextResponse } from "next/server";
import { getStories } from "@/lib/newsServer";
export const revalidate=3600;
export async function GET(){const stories=await getStories();return NextResponse.json({stories,generatedAt:new Date().toISOString()})}
