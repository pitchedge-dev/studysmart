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
  return (data as PublicGuideRow[] | null) ?? [];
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
