import { NextRequest, NextResponse } from "next/server";
import { configuredPasscode, isOutreachAuthed } from "@/lib/outreachAuth";
import { getSupabaseServiceRole } from "@/lib/supabase";
import {
  buildMarketingWeekQueue,
  canTransitionMarketingStatus,
  isMarketingStatus,
  isWeekKey,
  weekKeyForDate,
  type MarketingQueueDraft,
} from "@/lib/marketingEngine";

/**
 * /api/admin/marketing — viral marketing engine backend (Wave 46).
 *
 * Founder-gated with the SAME passcode cookie as /admin/outreach,
 * /admin/codes, and /admin/ai-lab (lib/outreachAuth.ts, validated
 * server-side on every request). All reads/writes go through the
 * service-role client over marketing_queue + marketing_trend_scans
 * (migration 0077, RLS service-role only).
 *
 * Nothing auto-posts: there are no posting integrations here.
 * 'approved' means the founder signed off on the exact
 * wording/video; 'posted' is recorded by hand after posting.
 *
 * Honest degradation before migration 0077 is applied (or without
 * the service-role key): GET returns the seed-structure preview
 * for the week, clearly labelled preview/needsMigration, with no
 * trend data (trend notes empty — never invented); every write
 * is refused with a plain note instead of pretending to save.
 */

function gate(req: NextRequest): NextResponse | null {
  if (!configuredPasscode()) {
    return NextResponse.json(
      {
        ok: false,
        configured: false,
        error:
          "The founder dashboards aren't configured yet — set OUTREACH_PASSCODE in the environment.",
      },
      { status: 503 }
    );
  }
  if (!isOutreachAuthed(req)) {
    return NextResponse.json(
      { ok: false, error: "Sign in with the founder passcode first." },
      { status: 401 }
    );
  }
  return null;
}

function fail(error: string, status = 400, extra?: Record<string, unknown>) {
  return NextResponse.json({ ok: false, error, ...extra }, { status });
}

const MIGRATION_NOTE =
  "Marketing tables aren't set up yet — apply migration 0077_marketing_queue.sql, then this panel goes live. Nothing was saved.";

function isMissingTable(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    /relation .* does not exist/i.test(error.message ?? "") ||
    /could not find the table/i.test(error.message ?? "")
  );
}

interface QueueRow extends MarketingQueueDraft {
  id: string;
  createdAt: string | null;
}

function mapQueueRow(r: Record<string, unknown>): QueueRow {
  return {
    id: String(r.id),
    weekKey: String(r.week_key),
    day: r.day as QueueRow["day"],
    scheduledTimeEst: String(r.scheduled_time_est),
    audienceFormat: r.audience_format as QueueRow["audienceFormat"],
    series: String(r.series),
    title: String(r.title),
    script: String(r.script ?? ""),
    caption: String(r.caption ?? ""),
    hashtags: String(r.hashtags ?? ""),
    videoUrl: typeof r.video_url === "string" ? r.video_url : null,
    status: r.status as QueueRow["status"],
    trendNotes: String(r.trend_notes ?? ""),
    createdAt: typeof r.created_at === "string" ? r.created_at : null,
  };
}

function draftToInsert(d: MarketingQueueDraft) {
  return {
    week_key: d.weekKey,
    day: d.day,
    scheduled_time_est: d.scheduledTimeEst,
    audience_format: d.audienceFormat,
    series: d.series,
    title: d.title,
    script: d.script,
    caption: d.caption,
    hashtags: d.hashtags,
    video_url: d.videoUrl,
    status: d.status,
    trend_notes: d.trendNotes,
  };
}

function previewResponse(weekKey: string, reason: string) {
  return NextResponse.json({
    ok: true,
    preview: true,
    needsMigration: true,
    note: reason,
    weekKey,
    queue: buildMarketingWeekQueue(weekKey).map((d, i) => ({
      ...d,
      id: `preview-${i}`,
      createdAt: null,
    })),
    scans: [],
  });
}

export async function GET(req: NextRequest) {
  const blocked = gate(req);
  if (blocked) return blocked;
  const weekParam = req.nextUrl.searchParams.get("week");
  const weekKey = isWeekKey(weekParam) ? weekParam : weekKeyForDate(new Date());

  const sb = getSupabaseServiceRole();
  if (!sb) {
    return previewResponse(
      weekKey,
      "SUPABASE_SERVICE_ROLE_KEY isn't configured on the server — showing the seed-structure preview. " +
        MIGRATION_NOTE
    );
  }

  const queueRes = await sb
    .from("marketing_queue")
    .select("*")
    .eq("week_key", weekKey)
    .order("created_at", { ascending: true });
  if (queueRes.error) {
    if (isMissingTable(queueRes.error)) {
      return previewResponse(
        weekKey,
        "Seed-structure preview only — " + MIGRATION_NOTE
      );
    }
    return fail(`marketing_queue unreadable: ${queueRes.error.message}`, 500);
  }

  const scansRes = await sb
    .from("marketing_trend_scans")
    .select("id, week_key, findings, summary, created_at")
    .order("created_at", { ascending: false })
    .limit(8);
  const warnings: string[] = [];
  let scans: unknown[] = [];
  if (scansRes.error) {
    if (isMissingTable(scansRes.error)) {
      return previewResponse(
        weekKey,
        "Seed-structure preview only — " + MIGRATION_NOTE
      );
    }
    warnings.push(`marketing_trend_scans unreadable: ${scansRes.error.message}`);
  } else {
    scans = (scansRes.data ?? []).map((s) => ({
      id: s.id,
      weekKey: s.week_key,
      findings: s.findings ?? {},
      summary: s.summary ?? null,
      createdAt: s.created_at ?? null,
    }));
  }

  const dayOrder = [
    "Monday", "Tuesday", "Wednesday", "Thursday",
    "Friday", "Saturday", "Sunday",
  ];
  const queue = ((queueRes.data ?? []) as Record<string, unknown>[])
    .map(mapQueueRow)
    .sort(
      (a, b) =>
        dayOrder.indexOf(a.day) - dayOrder.indexOf(b.day) ||
        a.audienceFormat.localeCompare(b.audienceFormat)
    );

  return NextResponse.json({
    ok: true,
    preview: false,
    needsMigration: false,
    weekKey,
    queue,
    scans,
    warnings,
  });
}

async function readBody(req: NextRequest): Promise<Record<string, unknown>> {
  try {
    const body = (await req.json()) as unknown;
    return body && typeof body === "object"
      ? (body as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export async function POST(req: NextRequest) {
  const blocked = gate(req);
  if (blocked) return blocked;
  const sb = getSupabaseServiceRole();
  if (!sb) {
    return fail(
      "SUPABASE_SERVICE_ROLE_KEY isn't configured on the server. " + MIGRATION_NOTE,
      503,
      { needsMigration: true }
    );
  }
  const body = await readBody(req);
  const action = body.action;

  // Fill a week's queue from the seed structure. Idempotent: the
  // unique (week_key, day, audience_format) index + ignoreDuplicates
  // means re-running never duplicates or overwrites founder edits.
  if (action === "seed-week") {
    const weekKey = isWeekKey(body.weekKey)
      ? body.weekKey
      : weekKeyForDate(new Date());
    const drafts = buildMarketingWeekQueue(weekKey);
    const { error } = await sb
      .from("marketing_queue")
      .upsert(drafts.map(draftToInsert), {
        onConflict: "week_key,day,audience_format",
        ignoreDuplicates: true,
      });
    if (error) {
      if (isMissingTable(error)) {
        return fail(MIGRATION_NOTE, 409, { needsMigration: true });
      }
      return fail(error.message, 500);
    }
    return NextResponse.json({ ok: true, weekKey, seeded: drafts.length });
  }

  // Record a Sunday-night trend scan (the weekly engine run writes
  // its real findings here; the panel only displays them).
  if (action === "trend-scan") {
    const weekKey = isWeekKey(body.weekKey)
      ? body.weekKey
      : weekKeyForDate(new Date());
    const findings =
      body.findings && typeof body.findings === "object" && !Array.isArray(body.findings)
        ? body.findings
        : null;
    if (!findings) return fail("A trend scan needs its findings object.");
    const summary = typeof body.summary === "string" ? body.summary : null;
    const { error } = await sb.from("marketing_trend_scans").insert({
      week_key: weekKey,
      findings,
      summary,
    });
    if (error) {
      if (isMissingTable(error)) {
        return fail(MIGRATION_NOTE, 409, { needsMigration: true });
      }
      return fail(error.message, 500);
    }
    return NextResponse.json({ ok: true, weekKey });
  }

  // Status change — validated against the transition table and the
  // row's current status, server-side. This is the founder's
  // approve / reject / mark-posted action; it posts nothing.
  if (action === "status") {
    const id = typeof body.id === "string" ? body.id : "";
    const to = body.status;
    if (!id || !isMarketingStatus(to)) {
      return fail("Say which queue row and which status.");
    }
    const { data: row, error: readErr } = await sb
      .from("marketing_queue")
      .select("id, status")
      .eq("id", id)
      .maybeSingle();
    if (readErr) {
      if (isMissingTable(readErr)) {
        return fail(MIGRATION_NOTE, 409, { needsMigration: true });
      }
      return fail(readErr.message, 500);
    }
    if (!row) return fail("That queue row wasn't found.", 404);
    const from = row.status as string;
    if (!isMarketingStatus(from) || !canTransitionMarketingStatus(from, to)) {
      return fail(
        `A row that is "${from}" can't move to "${to}".`,
        409
      );
    }
    const { error } = await sb
      .from("marketing_queue")
      .update({ status: to, updated_at: new Date().toISOString() })
      .eq("id", id);
    if (error) return fail(error.message, 500);
    return NextResponse.json({ ok: true, id, status: to });
  }

  // Founder edits: exact wording is his to change before approval.
  if (action === "update") {
    const id = typeof body.id === "string" ? body.id : "";
    if (!id) return fail("Say which queue row to update.");
    const patch: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };
    for (const [field, column] of [
      ["title", "title"],
      ["script", "script"],
      ["caption", "caption"],
      ["hashtags", "hashtags"],
      ["trendNotes", "trend_notes"],
    ] as const) {
      if (typeof body[field] === "string") patch[column] = body[field];
    }
    if (body.videoUrl === null || typeof body.videoUrl === "string") {
      patch.video_url = body.videoUrl || null;
    }
    if (Object.keys(patch).length === 1) return fail("Nothing to update.");
    const { error } = await sb
      .from("marketing_queue")
      .update(patch)
      .eq("id", id);
    if (error) {
      if (isMissingTable(error)) {
        return fail(MIGRATION_NOTE, 409, { needsMigration: true });
      }
      return fail(error.message, 500);
    }
    return NextResponse.json({ ok: true, id });
  }

  return fail("Unknown marketing action.");
}

export async function DELETE(req: NextRequest) {
  const blocked = gate(req);
  if (blocked) return blocked;
  const sb = getSupabaseServiceRole();
  if (!sb) {
    return fail(
      "SUPABASE_SERVICE_ROLE_KEY isn't configured on the server. " + MIGRATION_NOTE,
      503,
      { needsMigration: true }
    );
  }
  const body = await readBody(req);
  const id = typeof body.id === "string" ? body.id : "";
  if (!id) return fail("Say which queue row to delete.");
  const { data: row, error: readErr } = await sb
    .from("marketing_queue")
    .select("id, status")
    .eq("id", id)
    .maybeSingle();
  if (readErr) {
    if (isMissingTable(readErr)) {
      return fail(MIGRATION_NOTE, 409, { needsMigration: true });
    }
    return fail(readErr.message, 500);
  }
  if (!row) return fail("That queue row wasn't found.", 404);
  if (row.status === "posted") {
    return fail("Posted rows are the record of what went out — they can't be deleted.", 409);
  }
  const { error } = await sb.from("marketing_queue").delete().eq("id", id);
  if (error) return fail(error.message, 500);
  return NextResponse.json({ ok: true });
}
