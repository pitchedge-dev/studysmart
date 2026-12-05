import { createHash, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";

/**
 * Founder gate for /admin/outreach (Dec 5, job 1).
 *
 * The passcode lives ONLY in the OUTREACH_PASSCODE env var (set in
 * Vercel; never in the repo, never hardcoded here). This module holds
 * the check so the /api/outreach/* routes can share it — a Next.js
 * route file may only export route handlers, so the helper cannot live
 * in app/api/outreach/auth/route.ts.
 *
 * On success the auth route sets an httpOnly cookie whose value is the
 * SHA-256 of the passcode — the cookie can only be minted by someone
 * who knows the passcode, so it cannot be forged by guessing the
 * cookie name. Cookie lifetime: 30 days.
 */

export const OUTREACH_COOKIE = "studysmart_outreach";
export const OUTREACH_COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

export function passcodeHash(passcode: string): Buffer {
  return createHash("sha256").update(passcode, "utf8").digest();
}

export function configuredPasscode(): string | null {
  const value = process.env.OUTREACH_PASSCODE;
  return value && value.trim().length > 0 ? value : null;
}

/** True when the request carries the founder cookie for the configured passcode. */
export function isOutreachAuthed(req: NextRequest): boolean {
  const expected = configuredPasscode();
  if (!expected) return false;
  const cookie = req.cookies.get(OUTREACH_COOKIE)?.value;
  if (!cookie) return false;
  const expectedHash = passcodeHash(expected);
  const given = Buffer.from(cookie, "hex");
  if (given.length !== expectedHash.length) return false;
  try {
    return timingSafeEqual(given, expectedHash);
  } catch {
    return false;
  }
}

/** True when the supplied passcode matches the configured one (constant-time). */
export function verifyPasscode(passcode: string): boolean {
  const expected = configuredPasscode();
  if (!expected) return false;
  const expectedHash = passcodeHash(expected);
  const givenHash = passcodeHash(passcode);
  if (expectedHash.length !== givenHash.length) return false;
  try {
    return timingSafeEqual(expectedHash, givenHash);
  } catch {
    return false;
  }
}
