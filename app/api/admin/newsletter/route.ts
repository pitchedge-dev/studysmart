import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServiceRole } from "@/lib/supabase";
import { isOutreachAuthed } from "@/lib/outreachAuth";
import { isMissingNewsletterTable } from "@/lib/newsletter";
import {
  collectNewsletterStats,
  createNewsletterIssue,
  createWeeklyDraft,
} from "@/lib/newsletterServer";
import type { NewsletterIssueContent } from "@/lib/newsletterTemplate";

export const maxDuration = 60;

/**
 * /api/admin/newsletter — founder-only newsletter control room
 * data (Wave 60). Same founder passcode cookie gate as
 * /admin/outreach + /admin/marketing (lib/outreachAuth).
 *
 * GET: subscriber count, queued/draft/sent issues, live stats.
 * POST { action: "weekly-draft" } — build this week's draft from
 *   real stats.
 * POST { action: "create", content, queue? } — milestone/feature
 *   issue from explicit founder-supplied content.
 * POST { action: "queue", id } — draft → queued.
 *
 * SENDING IS OFF: there is deliberately no send action. Nothing
 * leaves until Aarav buys the domain email, names the
 * from-address, and sending is wired + switched on.
 */

function gate(req: NextRequest): NextResponse | null {
  if (!isOutreachAuthed(req)) {
    return NextResponse.json({ error: "Founder passcode required." }, { status: 401 });
  }
  return null;
}

export async function GET(req: NextRequest) {
  const denied = gate(req);
  if (denied) return denied;
  const sb = getSupabaseServiceRole();
  const stats = await collectNewsletterStats();
  if (!sb) {
    return NextResponse.json({
      ok: true,
      unconfigured: true,
      needsMigration: false,
      subscriberCount: null,
      issues: [],
      stats: stats.stats,
      sending: "off — waiting on founder domain email",
    });
  }
  const [subs, issues] = await Promise.all([
    sb
      .from("newsletter_subscribers")
      .select("*", { count: "exact", head: true })
      .eq("status", "subscribed"),
    sb
      .from("newsletter_issues")
      .select("id,type,subject,status,created_at,queued_at,sent_at")
      .order("created_at", { ascending: false })
      .limit(30),
  ]);
  const needsMigration =
    isMissingNewsletterTable(subs.error) || isMissingNewsletterTable(issues.error);
  return NextResponse.json({
    ok: true,
    unconfigured: false,
    needsMigration,
    subscriberCount: needsMigration ? null : subs.count ?? 0,
    issues: needsMigration ? [] : issues.data ?? [],
    stats: stats.stats,
    sending: "off — waiting on founder domain email",
  });
}

export async function POST(req: NextRequest) {
  const denied = gate(req);
  if (denied) return denied;
  let body: {
    action?: string;
    id?: string;
    queue?: boolean;
    content?: NewsletterIssueContent;
    majorItems?: { heading: string; body: string }[];
  } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Bad request." }, { status: 400 });
  }

  if (body.action === "weekly-draft") {
    const r = await createWeeklyDraft({ majorItems: body.majorItems });
    return NextResponse.json(r, { status: r.ok ? 200 : r.needsMigration || r.unconfigured ? 503 : 500 });
  }
  if (body.action === "create") {
    const c = body.content;
    if (
      !c ||
      (c.type !== "weekly" && c.type !== "milestone" && c.type !== "feature") ||
      !c.subject?.trim() ||
      !c.headline?.trim() ||
      !Array.isArray(c.sections)
    ) {
      return NextResponse.json({ error: "Issue content is incomplete." }, { status: 400 });
    }
    const { stats, raw } = await collectNewsletterStats();
    const r = await createNewsletterIssue(
      { ...c, stats: c.stats ?? stats },
      { status: body.queue ? "queued" : "draft", statsRaw: raw },
    );
    return NextResponse.json(r, { status: r.ok ? 200 : r.needsMigration || r.unconfigured ? 503 : 500 });
  }
  if (body.action === "queue" && body.id) {
    const sb = getSupabaseServiceRole();
    if (!sb) return NextResponse.json({ error: "Not configured." }, { status: 503 });
    const { data, error } = await sb
      .from("newsletter_issues")
      .update({ status: "queued", queued_at: new Date().toISOString() })
      .eq("id", body.id)
      .eq("status", "draft")
      .select("id,status");
    if (error || !data?.length) {
      return NextResponse.json({ error: "Could not queue that issue." }, { status: 500 });
    }
    return NextResponse.json({ ok: true, id: data[0].id, status: "queued" });
  }
  return NextResponse.json({ error: "Unknown action." }, { status: 400 });
}
