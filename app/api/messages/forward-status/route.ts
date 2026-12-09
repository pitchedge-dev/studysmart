import { NextResponse } from "next/server";
import { mailConfigured } from "@/lib/outreachMail";

/**
 * GET /api/messages/forward-status — { mailConfigured: boolean }.
 *
 * No auth: it reveals only whether a mail sender is configured —
 * no secrets, no addresses. Job C's toggle UI calls this to show
 * the "waiting for setup" note when mail is not configured; the
 * shape must stay exactly { mailConfigured: boolean }.
 */
export async function GET() {
  return NextResponse.json({ mailConfigured: mailConfigured() });
}
