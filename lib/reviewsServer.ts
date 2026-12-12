/**
 * Server-only helpers for the review routes (Wave 38 Job B).
 *
 * The verified identity snapshot (role tag, byline, school) is
 * derived HERE from the real account — approved school membership
 * first, then onboarding role / site version / age tier — never
 * from anything the client sends. A client can send a rating, a
 * comment, the milestone that prompted it, and whether to show
 * their (verified) school; it cannot claim a role or a school.
 *
 * Do not import this from a client component.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseWithToken } from "./supabase";
import {
  deriveReviewRoleTag,
  reviewDisplayName,
  type ReviewAuthorIdentity,
  type ReviewMilestone,
  type ReviewRoleGroup,
} from "./reviews";

export type ReviewIdentitySnapshot = {
  displayName: string;
  roleTag: string;
  roleGroup: ReviewRoleGroup;
  /** Verified school name, only with an APPROVED membership and
   *  only when the reviewer opted to show it. */
  schoolName: string | null;
  /** Raw profile username / display name, server-side only: the
   *  genuine-review guard (lib/reviews.ts isTestReviewAccount)
   *  checks them at submit time. Never stored on the review row,
   *  never returned to the client. */
  username: string | null;
  profileDisplayName: string | null;
};

/** Resolve the caller from their session token. Null = not signed
 *  in. The email comes from the auth user behind the token — the
 *  genuine-review guard trusts this, never a client-sent identity. */
export async function authenticateReviewCaller(
  accessToken: unknown
): Promise<{ userId: string; email: string | null; sb: SupabaseClient } | null> {
  const token =
    typeof accessToken === "string" && accessToken.trim()
      ? accessToken.trim()
      : null;
  if (!token) return null;
  const sb = getSupabaseWithToken(token);
  if (!sb) return null;
  const { data, error } = await sb.auth.getUser(token);
  if (error || !data.user) return null;
  return {
    userId: data.user.id,
    email: typeof data.user.email === "string" ? data.user.email : null,
    sb,
  };
}

/**
 * Derive the identity snapshot for a review by this account.
 * Every read is best-effort: a missing profile/membership degrades
 * to the honest generic tag ("Student" / "Verified member"), never
 * to an invented role, name, or school.
 */
export async function deriveReviewIdentity(
  sb: SupabaseClient,
  userId: string,
  args: { milestone?: ReviewMilestone | null; showSchool?: boolean }
): Promise<ReviewIdentitySnapshot> {
  let displayName: string | null = null;
  let username: string | null = null;
  let ageTier: string | null = null;
  let siteVersion: string | null = null;
  let onboardingRole: string | null = null;
  try {
    const { data } = await sb
      .from("profiles")
      .select(
        "display_name, username, age_tier, site_version, onboarding_school_role"
      )
      .eq("user_id", userId)
      .maybeSingle();
    if (data) {
      const row = data as Record<string, unknown>;
      displayName =
        typeof row.display_name === "string" ? row.display_name : null;
      username = typeof row.username === "string" ? row.username : null;
      ageTier = typeof row.age_tier === "string" ? row.age_tier : null;
      siteVersion =
        typeof row.site_version === "string" ? row.site_version : null;
      onboardingRole =
        typeof row.onboarding_school_role === "string"
          ? row.onboarding_school_role
          : null;
    }
  } catch {
    // Profile read failed — generic snapshot below.
  }

  let membershipRole: string | null = null;
  let schoolName: string | null = null;
  try {
    const { data } = await sb
      .from("school_memberships")
      .select("role, status, school_id")
      .eq("user_id", userId)
      .eq("status", "approved")
      .limit(1)
      .maybeSingle();
    if (data) {
      const row = data as Record<string, unknown>;
      membershipRole = typeof row.role === "string" ? row.role : null;
      // The school name is opt-in AND verified: only an approved
      // membership's real school row can supply it.
      if (args.showSchool && typeof row.school_id === "string") {
        const { data: school } = await sb
          .from("schools")
          .select("name")
          .eq("id", row.school_id)
          .maybeSingle();
        const name = (school as Record<string, unknown> | null)?.name;
        schoolName =
          typeof name === "string" && name.trim() ? name.trim() : null;
      }
    }
  } catch {
    // Membership read failed — no school claim is made.
  }

  const { roleTag, roleGroup } = deriveReviewRoleTag({
    membershipRole,
    onboardingRole,
    siteVersion,
    ageTier,
    milestone: args.milestone ?? null,
  });
  return {
    displayName: reviewDisplayName(displayName, username),
    roleTag,
    roleGroup,
    schoolName,
    username,
    profileDisplayName: displayName,
  };
}

// ---------------------------------------------------------------------------
// Author identities for the public-wall backstop (Wave 43).
//
// GET /api/reviews filters test-account reviews out of the wall and
// the average before curation. That needs each published review's
// author identity, resolved HERE on the server: username/display
// name from profiles (public-read), email from auth via the
// service-role client (auth.admin.listUsers — the same pattern as
// app/api/school-admin/accounts). Identities stay server-side; the
// public response carries only the curated public review shape.
//
// Best-effort by design: a failed lookup yields missing fields, and
// filterGenuineReviews then relies on the byline snapshot check.
// Without a service-role key the email-domain half of the backstop
// cannot run (username/display patterns still filter); the
// submit-time guard, which reads the email straight off the
// caller's token, is unaffected and remains the airtight line.
// ---------------------------------------------------------------------------

const AUTHOR_EMAIL_CACHE_TTL_MS = 5 * 60 * 1000;
/** listUsers page cap: 10 × 1000 auth users per refresh. Authors
 *  beyond the cap resolve without an email (username/display
 *  checks still apply) rather than paging forever on a footer read. */
const AUTHOR_EMAIL_MAX_PAGES = 10;

let authorEmailCache: {
  at: number;
  /** True when the scan reached the end of the auth user list, so
   *  "not in cache" really means "no such author email". */
  complete: boolean;
  byId: Map<string, string>;
} | null = null;

/** Test seam: drop the cached auth-email scan. Production never
 *  calls this. */
export function resetReviewAuthorEmailCacheForTests(): void {
  authorEmailCache = null;
}

async function resolveAuthorEmails(
  service: SupabaseClient,
  authorIds: string[]
): Promise<Map<string, string>> {
  const now = Date.now();
  if (
    authorEmailCache &&
    now - authorEmailCache.at < AUTHOR_EMAIL_CACHE_TTL_MS &&
    (authorEmailCache.complete ||
      authorIds.every((id) => authorEmailCache!.byId.has(id)))
  ) {
    return authorEmailCache.byId;
  }
  const byId = new Map<string, string>();
  let complete = false;
  try {
    for (let page = 1; page <= AUTHOR_EMAIL_MAX_PAGES; page++) {
      const { data, error } = await service.auth.admin.listUsers({
        page,
        perPage: 1000,
      });
      if (error || !data?.users) break;
      for (const user of data.users) {
        if (user.id && typeof user.email === "string" && user.email) {
          byId.set(user.id, user.email);
        }
      }
      if (data.users.length < 1000) {
        complete = true;
        break;
      }
      // Every author found — no need to scan the rest of the
      // directory for this read (cache stays "incomplete", so a
      // later read with a new author rescans).
      if (authorIds.every((id) => byId.has(id))) break;
    }
  } catch {
    // Auth-admin unavailable — username/display filtering still runs.
  }
  // Only cache a scan that found something or provably finished;
  // a total failure retries on the next read instead of pinning an
  // empty map for five minutes.
  if (byId.size > 0 || complete) {
    authorEmailCache = { at: now, complete, byId };
  }
  return byId;
}

/**
 * Resolve server-side identities for the given review authors.
 * `sb` is the ordinary (anon) client — profiles are public-read;
 * `service` is the service-role client when configured, used for
 * auth emails and as the profiles fallback. Never throws.
 */
export async function resolveReviewAuthorIdentities(args: {
  sb: SupabaseClient;
  service: SupabaseClient | null;
  authorIds: string[];
}): Promise<Map<string, ReviewAuthorIdentity>> {
  const identities = new Map<string, ReviewAuthorIdentity>();
  const ids = [...new Set(args.authorIds.filter(Boolean))];
  if (ids.length === 0) return identities;
  for (const id of ids) {
    identities.set(id, { email: null, username: null, displayName: null });
  }

  const readProfiles = (client: SupabaseClient) =>
    client
      .from("profiles")
      .select("user_id, username, display_name")
      .in("user_id", ids);
  try {
    let profRes = await readProfiles(args.sb);
    if (profRes.error && args.service) {
      profRes = await readProfiles(args.service);
    }
    for (const row of (profRes.data ?? []) as Array<{
      user_id: string;
      username: string | null;
      display_name: string | null;
    }>) {
      const identity = identities.get(row.user_id);
      if (!identity) continue;
      identity.username =
        typeof row.username === "string" ? row.username : null;
      identity.displayName =
        typeof row.display_name === "string" ? row.display_name : null;
    }
  } catch {
    // Profiles unreadable — byline-snapshot check still applies.
  }

  if (args.service) {
    const emails = await resolveAuthorEmails(args.service, ids);
    for (const id of ids) {
      const email = emails.get(id);
      if (email) identities.get(id)!.email = email;
    }
  }
  return identities;
}
