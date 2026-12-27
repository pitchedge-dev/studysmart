/**
 * Wave 64 — server-only loader for the public Browse library.
 *
 * Privacy contract: every query here filters is_public = true
 * explicitly, in BOTH the anon attempt (RLS: public rows only) and
 * the service-role fallback. The fallback exists because migration
 * 0072's Vault policy once broke every anon SELECT on study_guides
 * (42501); 0083 fixed it, but Browse must never silently show 0 —
 * or worse, a private row — if a future policy breaks anon again.
 * Only columns the public pages render are selected; user_id is
 * included solely for creator-meta joins, never rendered.
 *
 * Import from server components / route handlers / sitemap only.
 */

import { getSupabase, getSupabaseServiceRole } from "./supabase";
import type { PublicRowLike } from "./browseLibrary";
import type { BrowseCounts } from "./browseFeed";
import { isTestProfile } from "./testAccounts";

export const PUBLIC_GUIDE_COLS =
  "id,user_id,topic,education_level,course,guide,quiz,kind,game,published_at,author_name,created_at,subject_tag,subtopic,cover_image_url,is_public";

export type PublicGuideRow = PublicRowLike & {
  education_level?: string | null;
  course?: string | null;
  quiz?: unknown;
  game?: Record<string, unknown> | null;
};

async function queryPublic<T>(
  run: (sb: NonNullable<ReturnType<typeof getSupabase>>) => PromiseLike<{
    data: T | null;
    error: { code?: string; message: string } | null;
  }>
): Promise<T | null> {
  for (const sb of [getSupabase(), getSupabaseServiceRole()]) {
    if (!sb) continue;
    const { data, error } = await run(sb);
    if (!error) return data;
    console.error("[browse] public query failed:", error.code, error.message);
  }
  return null;
}

/** All public items, newest published first. */
export async function loadPublicGuides(limit = 200): Promise<PublicGuideRow[]> {
  const data = await queryPublic((sb) =>
    sb
      .from("study_guides")
      .select(PUBLIC_GUIDE_COLS)
      .eq("is_public", true)
      .order("published_at", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false })
      .limit(limit)
  );
  const rows = (data as PublicGuideRow[] | null) ?? [];
  // Wave 101: test accounts' published items never appear in the
  // public Browse library real students see.
  return excludeTestAuthors(rows);
}

/** Drop rows whose author is a test account (flag or username pattern). */
async function excludeTestAuthors(
  rows: PublicGuideRow[]
): Promise<PublicGuideRow[]> {
  const authorIds = [...new Set(rows.map((r) => r.user_id).filter(Boolean))];
  if (authorIds.length === 0) return rows;
  const sb = getSupabaseServiceRole() ?? getSupabase();
  if (!sb) return rows;
  const { data, error } = await sb
    .from("profiles")
    .select("user_id, username")
    .in("user_id", authorIds);
  if (error || !data) return rows;
  const testIds = new Set(
    (data as Array<{ user_id: string; username?: string | null }>)
      .filter((r) => isTestProfile(r))
      .map((r) => r.user_id)
  );
  return rows.filter((r) => !testIds.has(r.user_id));
}

/** One public item by id, or null (private/missing both null). */
export async function loadPublicGuideById(
  id: string
): Promise<PublicGuideRow | null> {
  const data = await queryPublic((sb) =>
    sb
      .from("study_guides")
      .select(PUBLIC_GUIDE_COLS)
      .eq("id", id)
      .eq("is_public", true)
      .maybeSingle()
  );
  return (data as PublicGuideRow | null) ?? null;
}


/**
 * Wave 78 — real like/view counts for public items via the
 * browse_feed_counts RPC (migration 0102). Returns null when the
 * migration is not applied yet so cards hide counts honestly
 * instead of showing invented zeros-as-truth... except a public
 * item missing from a successful response truly has 0/0.
 */
export async function loadBrowseCounts(
  ids: string[]
): Promise<Record<string, BrowseCounts> | null> {
  if (ids.length === 0) return {};
  for (const sb of [getSupabase(), getSupabaseServiceRole()]) {
    if (!sb) continue;
    const { data, error } = await sb.rpc("browse_feed_counts", {
      p_guide_ids: ids,
    });
    if (!error && data && typeof data === "object") {
      const out: Record<string, BrowseCounts> = {};
      for (const [id, v] of Object.entries(data as Record<string, unknown>)) {
        const rec = v as { likes?: unknown; views?: unknown };
        out[id] = {
          likes: typeof rec.likes === "number" ? rec.likes : 0,
          views: typeof rec.views === "number" ? rec.views : 0,
        };
      }
      return out;
    }
    if (error) console.error("[browse] counts rpc failed:", error.message);
  }
  return null;
}
