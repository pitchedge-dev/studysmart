/**
 * Newsletter server helpers (Wave 60) — SERVER ONLY.
 *
 * Real stats for the weekly digest, and draft-issue creation.
 * Every number here is queried live from Supabase with the
 * service-role client; a stat that cannot be queried (no service
 * key, migration 0087 not applied, query error) is OMITTED —
 * never estimated, never invented.
 *
 * Sending is OFF: there is no sender until Aarav buys the domain
 * email and names the from-address. Issues created here are
 * 'draft' (weekly cron) or 'queued' only when explicitly queued
 * from the founder admin preview. Nothing here sends mail.
 */

import { getSupabaseServiceRole } from "./supabase";
import {
  isMissingNewsletterTable,
  type NewsletterIssueType,
} from "./newsletter";
import {
  renderNewsletterIssue,
  type NewsletterIssueContent,
  type NewsletterStat,
} from "./newsletterTemplate";

export type NewsletterStatsResult = {
  stats: NewsletterStat[];
  /** Raw counts for the admin preview / issue stats snapshot. */
  raw: Record<string, number>;
  /** True when migration 0087 tables are missing. */
  needsMigration: boolean;
  /** True when no service-role key is configured server-side. */
  unconfigured: boolean;
};

async function countRows(
  table: string,
  build: (q: any) => any,
): Promise<number | null> {
  const sb = getSupabaseServiceRole();
  if (!sb) return null;
  try {
    const { count, error } = await build(
      sb.from(table).select("*", { count: "exact", head: true }),
    );
    if (error || typeof count !== "number") return null;
    return count;
  } catch {
    return null;
  }
}

/**
 * "How the site is doing" — real counts only:
 * guides + arena games created in the last 7 days and all-time
 * (study_guides.kind), accounts (profiles), newsletter
 * subscribers. Any count that fails is left out of the block.
 */
export async function collectNewsletterStats(
  now: Date = new Date(),
): Promise<NewsletterStatsResult> {
  const sb = getSupabaseServiceRole();
  if (!sb) return { stats: [], raw: {}, needsMigration: false, unconfigured: true };

  const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const [guidesWeek, gamesWeek, guidesTotal, accounts, subscribers] =
    await Promise.all([
      countRows("study_guides", (q) =>
        q.eq("kind", "guide").gte("created_at", weekAgo),
      ),
      countRows("study_guides", (q) =>
        q.eq("kind", "game").gte("created_at", weekAgo),
      ),
      countRows("study_guides", (q) => q.eq("kind", "guide")),
      countRows("profiles", (q) => q),
      countRows("newsletter_subscribers", (q) =>
        q.eq("status", "subscribed"),
      ),
    ]);

  const raw: Record<string, number> = {};
  const stats: NewsletterStat[] = [];
  const add = (key: string, value: number | null, label: string, note?: string) => {
    if (value === null) return;
    raw[key] = value;
    if (stats.length < 4) {
      stats.push({ label, value: value.toLocaleString("en-US"), note });
    }
  };
  add("guides_this_week", guidesWeek, "Guides this week", "Made from students' own notes");
  add("games_this_week", gamesWeek, "Arena games this week", "Quiz battles generated");
  add("guides_total", guidesTotal, "Guides all-time");
  add("accounts", accounts, "Accounts");
  if (subscribers !== null) raw.subscribers = subscribers;

  return {
    stats,
    raw,
    needsMigration: subscribers === null,
    unconfigured: false,
  };
}

export type CreateIssueResult =
  | { ok: true; id: string; status: string }
  | { ok: false; needsMigration: boolean; unconfigured: boolean; error: string };

/** Render + store one issue as draft (default) or queued. Never sends. */
export async function createNewsletterIssue(
  content: NewsletterIssueContent,
  opts: { status?: "draft" | "queued"; statsRaw?: Record<string, number> } = {},
): Promise<CreateIssueResult> {
  const sb = getSupabaseServiceRole();
  if (!sb) {
    return {
      ok: false,
      needsMigration: false,
      unconfigured: true,
      error: "Newsletter storage isn't configured on the server yet.",
    };
  }
  const rendered = renderNewsletterIssue(content);
  const status = opts.status ?? "draft";
  const { data, error } = await sb
    .from("newsletter_issues")
    .insert({
      type: content.type,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      status,
      stats: opts.statsRaw ?? {},
      queued_at: status === "queued" ? new Date().toISOString() : null,
    })
    .select("id,status")
    .single();
  if (error) {
    return {
      ok: false,
      needsMigration: isMissingNewsletterTable(error),
      unconfigured: false,
      error: isMissingNewsletterTable(error)
        ? "Newsletter tables aren't set up yet (migration 0087)."
        : "Could not save the issue draft.",
    };
  }
  return { ok: true, id: data.id as string, status: data.status as string };
}

/**
 * Build the weekly digest DRAFT from real stats. The "major this
 * week" items are supplied by the caller (founder/Muse from the
 * week's actual shipped work); the cron passes none and the draft
 * says so plainly for the admin preview — a draft is never sent,
 * and no subscriber ever sees draft scaffolding.
 */
export async function createWeeklyDraft(args: {
  majorItems?: { heading: string; body: string }[];
  now?: Date;
}): Promise<CreateIssueResult & { stats: NewsletterStat[] }> {
  const now = args.now ?? new Date();
  const { stats, raw } = await collectNewsletterStats(now);
  const weekLabel = now.toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
  const sections =
    args.majorItems && args.majorItems.length
      ? args.majorItems.map((m) => ({ heading: m.heading, body: m.body }))
      : [
          {
            heading: "Major this week",
            body: "Draft — add this week's major items in the admin preview before queueing. Nothing here is sent automatically.",
          },
        ];
  const result = await createNewsletterIssue(
    {
      type: "weekly",
      subject: `StudySMART this week — ${weekLabel}`,
      preheader: "How the site is doing, and the major stuff that happened this week.",
      headline: "This week on StudySMART",
      intro:
        "Here's how the site is doing, whether everything's fine, and the major stuff that happened this week — straight from the founder.",
      stats,
      statsHeading: "How the site is doing",
      sections,
    },
    { status: "draft", statsRaw: raw },
  );
  return { ...result, stats };
}

export type { NewsletterIssueType };
