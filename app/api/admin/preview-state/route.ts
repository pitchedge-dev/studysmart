import { NextRequest, NextResponse } from "next/server";
import { configuredPasscode, isOutreachAuthed } from "@/lib/outreachAuth";
import {
  FOUNDER_PREVIEW_COOKIE,
  FOUNDER_PREVIEW_COOKIE_MAX_AGE_SECONDS,
  FOUNDER_PREVIEW_STATES,
  isFounderPreviewState,
  parsePreviewCookie,
  routeForPreviewState,
  type FounderPreviewStateId,
} from "@/lib/founderPreview";

/**
 * /api/admin/preview-state — Founder Preview switch (Wave 48 Part B).
 *
 * GET  -> { ok, founder, state, route, states }
 *         founder is true only with the founder passcode cookie
 *         (lib/outreachAuth.ts). For everyone else state is always
 *         null and the FounderPreviewBar renders nothing. This GET
 *         is the source of truth the bar reads on every page.
 * POST { state: "teacher" } -> set the preview cookie (founder only)
 * POST { state: null }      -> clear it (Exit preview)
 *
 * The cookie is DISPLAY + NAVIGATION ONLY: it grants no plan, role,
 * or entitlement, and no authorization check anywhere reads it (see
 * lib/founderPreview.ts). It is set httpOnly: false deliberately —
 * the value is not a secret and grants nothing, and client surfaces
 * may read it to draw a PREVIEW badge without a fetch. Only a
 * founder-authed POST can set it through this route.
 */

function statePayload(req: NextRequest) {
  const founder = isOutreachAuthed(req);
  const state: FounderPreviewStateId | null = founder
    ? parsePreviewCookie(req.cookies.get(FOUNDER_PREVIEW_COOKIE)?.value)
    : null;
  return {
    ok: true,
    founder,
    state,
    route: state ? routeForPreviewState(state) : null,
    states: FOUNDER_PREVIEW_STATES,
  };
}

export async function GET(req: NextRequest) {
  return NextResponse.json(statePayload(req));
}

export async function POST(req: NextRequest) {
  if (!configuredPasscode()) {
    return NextResponse.json(
      {
        ok: false,
        configured: false,
        founder: false,
        state: null,
        error:
          "The founder dashboards aren't configured yet — set OUTREACH_PASSCODE in the environment.",
      },
      { status: 503 },
    );
  }
  if (!isOutreachAuthed(req)) {
    return NextResponse.json(
      { ok: false, founder: false, state: null, error: "Sign in with the founder passcode first." },
      { status: 401 },
    );
  }

  let body: unknown = null;
  try {
    body = await req.json();
  } catch {
    body = null;
  }
  const requested = (body as { state?: unknown } | null)?.state;
  const exiting =
    requested === null ||
    requested === undefined ||
    (body as { action?: unknown } | null)?.action === "exit";

  if (!exiting && !isFounderPreviewState(requested)) {
    return NextResponse.json(
      {
        ok: false,
        founder: true,
        state: parsePreviewCookie(req.cookies.get(FOUNDER_PREVIEW_COOKIE)?.value),
        error: `Unknown preview state. Valid states: ${FOUNDER_PREVIEW_STATES.map((s) => s.id).join(", ")}, or null to exit.`,
      },
      { status: 400 },
    );
  }

  const state: FounderPreviewStateId | null = exiting
    ? null
    : (requested as FounderPreviewStateId);
  const res = NextResponse.json({
    ok: true,
    founder: true,
    state,
    route: state ? routeForPreviewState(state) : null,
    states: FOUNDER_PREVIEW_STATES,
  });
  res.cookies.set(FOUNDER_PREVIEW_COOKIE, state ?? "", {
    path: "/",
    maxAge: state ? FOUNDER_PREVIEW_COOKIE_MAX_AGE_SECONDS : 0,
    httpOnly: false,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });
  return res;
}
