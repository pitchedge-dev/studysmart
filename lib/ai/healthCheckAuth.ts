/**
 * Auth for GET /api/ai/health-check (Wave 15 Job 3).
 *
 * Lives here — not in the route file — because a Next.js route
 * file may only export route handlers.
 *
 * Two ways in, either is enough:
 *  1. The founder passcode cookie (same cookie as /admin/outreach,
 *     see lib/outreachAuth.ts).
 *  2. The Vercel Cron secret: when CRON_SECRET is set in the
 *     environment, Vercel Cron sends
 *     `Authorization: Bearer <CRON_SECRET>` automatically, so the
 *     daily cron run authenticates without a cookie.
 */
import type { NextRequest } from "next/server";
import { isOutreachAuthed } from "../outreachAuth";

/** True when the request carries the cron secret bearer token. */
export function isCronAuthed(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.trim().length === 0) return false;
  const header = req.headers.get("authorization");
  return header === `Bearer ${secret}`;
}

/** Founder cookie OR cron secret. */
export function isHealthCheckAuthed(req: NextRequest): boolean {
  return isOutreachAuthed(req) || isCronAuthed(req);
}
