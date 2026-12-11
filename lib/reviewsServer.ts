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
};

/** Resolve the caller from their session token. Null = not signed in. */
export async function authenticateReviewCaller(
  accessToken: unknown
): Promise<{ userId: string; sb: SupabaseClient } | null> {
  const token =
    typeof accessToken === "string" && accessToken.trim()
      ? accessToken.trim()
      : null;
  if (!token) return null;
  const sb = getSupabaseWithToken(token);
  if (!sb) return null;
  const { data, error } = await sb.auth.getUser(token);
  if (error || !data.user) return null;
  return { userId: data.user.id, sb };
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
  };
}
