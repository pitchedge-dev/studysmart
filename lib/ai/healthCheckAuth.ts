/**
 * Auth for GET /api/ai/health-check (Wave 15 Job 3, hardened Wave 24 Job B).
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
 *     daily cron run authenticates without a cookie. The same
 *     secret is used by the daily drip cron (which also triggers
 *     the health check — see lib/ai/dailyRun.ts), so the secret is
 *     read from process.env.CRON_SECRET. OUTREACH_CRON_SECRET is
 *     accepted as well, matching lib/outreachServer.ts, so a
 *     deployment that only set the outreach secret is not locked
 *     out of the health endpoint.
 *
 * SECURITY:
 *  - The bearer token is compared in constant time
 *    (timingSafeEqual), never with `===` on the secret — a plain
 *    string comparison leaks the secret byte-by-byte through
 *    timing.
 *  - The secret is NEVER logged: this module logs nothing at all,
 *    and callers must never log the Authorization header or the
 *    comparison result in a way that includes the token.
 *  - When no secret is configured, the bearer path is closed
 *    (isCronAuthed returns false); the founder cookie is the only
 *    way in.
 */
import { timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { isOutreachAuthed } from "../outreachAuth";

/** Configured cron secrets (CRON_SECRET first). Never logged. */
export function configuredCronSecrets(): string[] {
  return [process.env.CRON_SECRET, process.env.OUTREACH_CRON_SECRET].filter(
    (s): s is string => Boolean(s && s.trim().length > 0)
  );
}

/** Constant-time bearer comparison against one configured secret. */
function bearerMatchesSecret(token: string, secret: string): boolean {
  const tokenBuf = Buffer.from(token, "utf8");
  const secretBuf = Buffer.from(secret, "utf8");
  if (tokenBuf.length !== secretBuf.length) return false;
  try {
    return timingSafeEqual(tokenBuf, secretBuf);
  } catch {
    return false;
  }
}

/** True when the request carries a correct cron secret bearer token. */
export function isCronAuthed(req: NextRequest): boolean {
  const header = req.headers.get("authorization") ?? "";
  if (!header.startsWith("Bearer ")) return false;
  const token = header.slice("Bearer ".length);
  if (token.length === 0) return false;
  const secrets = configuredCronSecrets();
  if (secrets.length === 0) return false;
  return secrets.some((secret) => bearerMatchesSecret(token, secret));
}

/** Founder cookie OR cron secret. */
export function isHealthCheckAuthed(req: NextRequest): boolean {
  return isOutreachAuthed(req) || isCronAuthed(req);
}
