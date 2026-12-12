/**
 * Server-only helpers for the School Vault routes (Wave 43 Job Q).
 *
 * Every read/write runs with the CALLER'S OWN token, so Postgres
 * RLS (migration 0072) is the floor: approved members of one school
 * read that school's Vault, nobody else reads anything. The routes
 * additionally verify approved membership server-side before any
 * Vault query and filter by that single school_id — a client-sent
 * schoolId is only ever honoured when the caller's own approved
 * membership row matches it. Never service role here.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseWithToken } from "@/lib/supabase";
import {
  isSchoolVaultCreatorRole,
  type SchoolVaultCreatorRole,
} from "@/lib/schoolVault";

export const NO_STORE = { "Cache-Control": "no-store" };

export type VaultCaller = { userId: string; sb: SupabaseClient };

export async function authenticateVaultCaller(
  accessToken: unknown
): Promise<VaultCaller | null> {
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

export type ApprovedMembership = {
  schoolId: string;
  role: SchoolVaultCreatorRole;
};

/**
 * The caller's APPROVED school memberships, from the DB — the only
 * membership signal the Vault trusts. Pending/rejected rows and
 * profile/onboarding claims never count. Null = read failed (the
 * caller must fail closed, never treat it as "no memberships" when
 * deciding access — both answers lock the Vault, but only one is
 * honest about why).
 */
export async function approvedMemberships(
  caller: VaultCaller
): Promise<ApprovedMembership[] | null> {
  const { data, error } = await caller.sb
    .from("school_memberships")
    .select("school_id, role, status")
    .eq("user_id", caller.userId)
    .eq("status", "approved");
  if (error) {
    console.error("[school-vault] membership read failed:", error.message);
    return null;
  }
  const out: ApprovedMembership[] = [];
  for (const row of (data ?? []) as Array<Record<string, unknown>>) {
    if (
      typeof row.school_id === "string" &&
      isSchoolVaultCreatorRole(row.role)
    ) {
      out.push({ schoolId: row.school_id, role: row.role });
    }
  }
  return out;
}
