import { NextRequest, NextResponse } from "next/server";
import { DRIP_TEMPLATES, validDripTemplates, type DripTemplate } from "@/lib/outreach";
import { serviceRoleClient } from "@/lib/outreachServer";
import { isOutreachAuthed } from "@/lib/outreachAuth";

/**
 * /api/outreach/templates — persist the founder's drip wording.
 *
 * GET  → { ok, templates, saved: true } when the founder has saved
 *         edits, or { ok, templates: <repo defaults>, saved: false }
 *         when outreach_templates is empty (migration 0031 not
 *         applied yet, or never saved — the scheduled sender then
 *         uses the repo defaults and the dashboard says so).
 * POST { templates: [3 steps] } → upserts all three rows.
 *         Founder cookie required for both.
 */

export const dynamic = "force-dynamic";

function notAuthed() {
  return NextResponse.json(
    { ok: false, error: "Sign in to the outreach dashboard first (founder passcode)." },
    { status: 401 }
  );
}

export async function GET(req: NextRequest) {
  if (!isOutreachAuthed(req)) return notAuthed();
  const sb = serviceRoleClient();
  if (!sb) {
    return NextResponse.json(
      { ok: false, error: "Templates aren't available — SUPABASE_SERVICE_ROLE_KEY isn't set." },
      { status: 503 }
    );
  }
  const { data, error } = await sb
    .from("outreach_templates")
    .select("step, subject, body")
    .order("step", { ascending: true });
  if (error || !data || data.length !== 3) {
    return NextResponse.json({ ok: true, templates: DRIP_TEMPLATES, saved: false });
  }
  const parsed = validDripTemplates(data);
  return NextResponse.json({
    ok: true,
    templates: parsed ?? DRIP_TEMPLATES,
    saved: parsed !== null,
  });
}

export async function POST(req: NextRequest) {
  if (!isOutreachAuthed(req)) return notAuthed();
  const sb = serviceRoleClient();
  if (!sb) {
    return NextResponse.json(
      { ok: false, error: "Templates can't be saved — SUPABASE_SERVICE_ROLE_KEY isn't set." },
      { status: 503 }
    );
  }
  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Request body must be JSON." }, { status: 400 });
  }
  const templates = validDripTemplates(body.templates);
  if (!templates) {
    return NextResponse.json(
      { ok: false, error: "templates must be the 3 drip steps (1, 2, 3), each with a non-empty subject and body." },
      { status: 400 }
    );
  }
  const { error } = await sb.from("outreach_templates").upsert(
    templates.map((t) => ({ step: t.step, subject: t.subject, body: t.body, updated_at: new Date().toISOString() })),
    { onConflict: "step" }
  );
  if (error) {
    return NextResponse.json(
      {
        ok: false,
        error: "Couldn't save the templates — migration 0031 may not be applied yet.",
        detail: error.message,
      },
      { status: 503 }
    );
  }
  return NextResponse.json({ ok: true, templates, saved: true });
}
