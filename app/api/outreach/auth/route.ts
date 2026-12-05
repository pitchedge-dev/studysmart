import { NextRequest, NextResponse } from "next/server";
import {
  OUTREACH_COOKIE,
  OUTREACH_COOKIE_MAX_AGE_SECONDS,
  configuredPasscode,
  isOutreachAuthed,
  passcodeHash,
  verifyPasscode,
} from "@/lib/outreachAuth";

/**
 * POST /api/outreach/auth { passcode } — founder gate for /admin/outreach.
 *
 * The passcode lives ONLY in the OUTREACH_PASSCODE env var (set in
 * Vercel; never in the repo, never hardcoded here). If the env var is
 * unset, the dashboard is not configured and this route says so
 * (503, configured: false) instead of accepting anything.
 *
 * On success it sets an httpOnly cookie whose value is the SHA-256 of
 * the passcode — the cookie can only be minted by someone who knows
 * the passcode, so it cannot be forged by guessing the cookie name.
 * The cookie is checked by the other /api/outreach/* routes and by
 * the dashboard page (via GET, which reports authed/configured).
 *
 * Cookie lifetime: 30 days. The founder re-enters the passcode after
 * it expires or after clearing cookies. There is no "log out" UI yet;
 * clearing the cookie (or POSTing { action: "logout" }) removes it.
 */

export async function GET(req: NextRequest) {
  const configured = configuredPasscode() !== null;
  if (!configured) {
    return NextResponse.json({ ok: false, configured: false, authed: false });
  }
  return NextResponse.json({ ok: true, configured: true, authed: isOutreachAuthed(req) });
}

export async function POST(req: NextRequest) {
  const expected = configuredPasscode();
  if (!expected) {
    return NextResponse.json(
      { ok: false, configured: false, error: "Outreach dashboard isn't configured yet — set OUTREACH_PASSCODE in the environment." },
      { status: 503 }
    );
  }
  let body: unknown = null;
  try {
    body = await req.json();
  } catch {
    body = null;
  }
  if ((body as { action?: unknown } | null)?.action === "logout") {
    const res = NextResponse.json({ ok: true, authed: false });
    res.cookies.set(OUTREACH_COOKIE, "", { path: "/", maxAge: 0 });
    return res;
  }
  const passcode = (body as { passcode?: unknown } | null)?.passcode;
  if (typeof passcode !== "string" || passcode.length === 0) {
    return NextResponse.json({ ok: false, error: "A passcode is required." }, { status: 400 });
  }
  if (!verifyPasscode(passcode)) {
    return NextResponse.json({ ok: false, error: "That passcode isn't right." }, { status: 401 });
  }
  const res = NextResponse.json({ ok: true, authed: true });
  res.cookies.set(OUTREACH_COOKIE, passcodeHash(passcode).toString("hex"), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: OUTREACH_COOKIE_MAX_AGE_SECONDS,
  });
  return res;
}
