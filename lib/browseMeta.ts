/**
 * Server-derived Browse metadata aggregation (Wave 43 Job C) — pure.
 *
 * app/api/browse/meta reads, with the service-role client:
 * - favorites rows for PUBLIC guides only (favorites RLS lets a
 *   user read only their own rows, so no client-side count exists;
 *   this is the real "Most Popular" signal — there is no per-guide
 *   rating, play count, or clone count in the data),
 * - approved school_memberships for the authors of those public
 *   guides (the real Teacher-Created / School-Verified signal).
 * These helpers turn those rows into per-guide / per-creator facts.
 * Nothing here invents a count or a verification: absent rows mean
 * zero favorites / not school-verified.
 */

import type { BrowseCreatorMeta } from "./browseSearch";

/** Staff roles in school_memberships (migration 0016; a principal
 *  code grants school_admin — there is no separate principal role). */
export const BROWSE_STAFF_ROLES = ["teacher", "school_admin"] as const;

export function favoriteCountsFromRows(
  rows: Array<{ guide_id?: unknown }>,
  publicGuideIds: ReadonlySet<string>
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const id of publicGuideIds) counts[id] = 0;
  for (const row of rows) {
    const id = typeof row.guide_id === "string" ? row.guide_id : null;
    // Only public guides are counted/reported — a favorite on a
    // private guide never leaks into Browse metadata.
    if (id && publicGuideIds.has(id)) counts[id] += 1;
  }
  return counts;
}

export function creatorMetaFromMemberships(
  rows: Array<{ user_id?: unknown; role?: unknown; status?: unknown }>,
  authorIds: ReadonlySet<string>
): Record<string, BrowseCreatorMeta> {
  const creators: Record<string, BrowseCreatorMeta> = {};
  for (const id of authorIds) {
    creators[id] = { schoolVerified: false, teacher: false };
  }
  for (const row of rows) {
    const userId = typeof row.user_id === "string" ? row.user_id : null;
    if (!userId || !authorIds.has(userId)) continue;
    // Only an APPROVED membership verifies anyone — pending or
    // rejected rows never do, whatever the query already filtered.
    if (row.status !== "approved") continue;
    const meta = creators[userId];
    meta.schoolVerified = true;
    if (
      typeof row.role === "string" &&
      (BROWSE_STAFF_ROLES as readonly string[]).includes(row.role)
    ) {
      meta.teacher = true;
    }
  }
  return creators;
}

/** Validate + cap the guide id list a client may ask about. */
export function sanitizeBrowseGuideIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const ids = new Set<string>();
  for (const v of value) {
    if (typeof v !== "string") continue;
    const id = v.trim();
    // UUID shape only — anything else cannot be a study_guides id.
    if (
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        id
      )
    ) {
      ids.add(id);
    }
    if (ids.size >= 500) break;
  }
  return [...ids];
}
