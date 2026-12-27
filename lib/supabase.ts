import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";
import { categorize } from "./autoCategorize";
import { autoImageUrl, isUserCover, needsAutoImage } from "./autoImage";
import { publishQualityGate } from "./browseLibrary";

/**
 * Supabase client for StudySMART accounts, saved guides, Browse, favorites,
 * friends, and sharing. Free tier only.
 *
 * If NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY are not set
 * (Supabase project not created yet), getSupabase() returns null and every
 * helper below degrades gracefully — the app still builds and runs, sign-in
 * shows "accounts are not set up yet", and generation still works.
 * Never put a real key in the repo; .env.example only has empty placeholders.
 */

let client: SupabaseClient | null | undefined;

/**
 * Test seam (lib/saveGuideRetry.test.ts only): force getSupabase()
 * to return this client (or null = unconfigured) instead of the
 * real singleton. Pass undefined to clear the override. Production
 * never sets it.
 */
let testClientOverride: SupabaseClient | null | undefined = undefined;
export function setSupabaseClientForTests(
  override: SupabaseClient | null | undefined
): void {
  testClientOverride = override;
}

/**
 * Test seams (lib/messageForwardRoute.test.ts only): force
 * getSupabaseWithToken() / getSupabaseServiceRole() to return these
 * clients (or null = unconfigured / no service key) instead of the
 * real ones. Same pattern as setSupabaseClientForTests above — the
 * forward route's DB work can then be tested with a mocked
 * Supabase client and no network. Pass undefined to clear the
 * override. Production never sets them.
 */
let tokenClientOverride: SupabaseClient | null | undefined = undefined;
export function setSupabaseWithTokenClientForTests(
  override: SupabaseClient | null | undefined
): void {
  tokenClientOverride = override;
}

let serviceRoleClientOverride: SupabaseClient | null | undefined = undefined;
export function setSupabaseServiceRoleClientForTests(
  override: SupabaseClient | null | undefined
): void {
  serviceRoleClientOverride = override;
}

export function isSupabaseConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  );
}

export function getSupabase(): SupabaseClient | null {
  if (testClientOverride !== undefined) return testClientOverride;
  if (client !== undefined) return client;
  if (!isSupabaseConfigured()) {
    client = null;
    return null;
  }
  client = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL as string,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY as string
  );
  return client;
}

/**
 * A Supabase client acting AS one signed-in user, for API routes.
 * The caller passes the user's access token (from
 * sb.auth.getSession() on the client); Postgres then sees the real
 * auth.uid(), so row-level policies that check "is this your own row"
 * work exactly as they do for browser-side calls. When the token is
 * missing or empty, this is just the anonymous client. Never pass a
 * service-role key here — there is none in this app, and the anon key
 * plus RLS is the whole security model.
 */
export function getSupabaseWithToken(
  accessToken?: string | null
): SupabaseClient | null {
  if (tokenClientOverride !== undefined) return tokenClientOverride;
  if (!isSupabaseConfigured()) return null;
  if (!accessToken) return getSupabase();
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL as string,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY as string,
    { global: { headers: { Authorization: `Bearer ${accessToken}` } } }
  );
}

/**
 * Service-role client for SERVER-ONLY webhook/billing writes
 * (Dec 5, plans job). The service-role key bypasses RLS by design,
 * so this client must NEVER be constructed in browser code and its
 * key (SUPABASE_SERVICE_ROLE_KEY, server env only — never
 * NEXT_PUBLIC_) must never be logged or returned. Returns null when
 * the key is absent (local dev without it) — callers fall back to
 * the SECURITY DEFINER rpc functions (migration 0027), which are the
 * audited fallback write path. The key itself is set by the parent
 * in Vercel (Production + Preview), never by this code.
 *
 * Wave 33 Job A — the key's ROLE is logged once per serverless
 * instance (see below): the Dec 10 live failure was a 42501
 * "permission denied for table group_chats" from the FIRST
 * admin-client call, and that error cannot tell "the Vercel value
 * is the anon key" apart from "the table has no GRANT for
 * service_role" — both fail identically. The decoded role claim
 * can: "service_role" means the key is right and a grant is
 * missing; "anon" means the Vercel value is still the anon key.
 * The log line carries ONLY the role string — never the key value
 * or any part of it.
 */
let serviceRoleKeyRoleLogged = false;

/** Test seam (lib/w33-job-a.test.ts only): reset the
 *  once-per-instance role log so a test can observe it again.
 *  Production never calls it. */
export function resetServiceRoleKeyRoleLogForTests(): void {
  serviceRoleKeyRoleLogged = false;
}

export function getSupabaseServiceRole(): SupabaseClient | null {
  if (serviceRoleClientOverride !== undefined)
    return serviceRoleClientOverride;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceRoleKeyRoleLogged) {
    serviceRoleKeyRoleLogged = true;
    // Diagnostic (Wave 33 Job A): log ONLY the role claim of the
    // configured key — never the key value, never any part of it.
    // A re-test reads this one line in the Vercel runtime logs:
    // "service_role" = the deployed key is a service key;
    // "anon" = the Vercel value is still the anon key (re-do the
    // env update); "(not configured)" = the key is absent;
    // "(invalid key format)" = the stored value is truncated or
    // corrupted, not a JWT at all.
    const role = decodeSupabaseKeyRole(serviceKey);
    const label = !serviceKey
      ? "(not configured)"
      : (role ?? "(invalid key format)");
    console.log("[supabase] service-role key role:", label);
  }
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/**
 * Wave 33 Job A — decode the `role` claim of a Supabase API key
 * (a JWT: header.payload.signature, payload is base64url JSON)
 * and return ONLY that role string — "service_role", "anon", ... —
 * or null when the key is absent, not a JWT, or carries no string
 * role. The key itself is never returned, logged, or included in
 * the result in any form: the return value is exactly the role
 * string, nothing else. Pure (no network, no env reads) so
 * lib/w33-job-a.test.ts can prove it against fake JWTs.
 *
 * The decoder is hand-rolled (no Buffer / atob): this module is
 * also bundled for the browser, where neither is guaranteed. The
 * payload is JSON and ASCII in practice (Supabase JWTs carry
 * iss / ref / role / iat / exp); TextDecoder handles any
 * non-ASCII defensively.
 */
export function decodeSupabaseKeyRole(
  key: string | null | undefined
): string | null {
  if (!key) return null;
  const parts = key.trim().split(".");
  if (parts.length !== 3) return null;
  const bytes = decodeBase64UrlBytes(parts[1]);
  if (!bytes) return null;
  let payloadJson: string;
  try {
    payloadJson = new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
  let payload: unknown;
  try {
    payload = JSON.parse(payloadJson);
  } catch {
    return null;
  }
  if (!payload || typeof payload !== "object") return null;
  const role = (payload as Record<string, unknown>).role;
  return typeof role === "string" && role.length > 0 ? role : null;
}

/** Decode a base64url string to bytes, or null when it is not
 *  valid base64url. Hand-rolled alphabet lookup — no Buffer, no
 *  atob — so it works in Node and in the browser bundle alike. */
function decodeBase64UrlBytes(input: string): Uint8Array | null {
  const base64 = input.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(padded)) return null;
  const alphabet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const bytes: number[] = [];
  let bits = 0;
  let bitCount = 0;
  for (const ch of padded) {
    if (ch === "=") break;
    const value = alphabet.indexOf(ch);
    if (value < 0) return null;
    bits = (bits << 6) | value;
    bitCount += 6;
    if (bitCount >= 8) {
      bitCount -= 8;
      bytes.push((bits >> bitCount) & 0xff);
    }
  }
  return new Uint8Array(bytes);
}

/** The role claim of the configured SUPABASE_SERVICE_ROLE_KEY, or
 *  null when no key is set or it is not a decodable JWT. Reads the
 *  env var directly (never the client) — the forward route uses
 *  this to tell a wrong key (role "anon") apart from a missing
 *  table grant (role "service_role" + 42501). Returns ONLY the
 *  role string; no part of the key is ever returned or logged. */
export function getServiceRoleKeyRole(): string | null {
  return decodeSupabaseKeyRole(process.env.SUPABASE_SERVICE_ROLE_KEY);
}

// ---------------------------------------------------------------------------
// Wave 12 — school role-code RPC helpers (migration 0042).
//
// /api/onboarding/verify-role-code used to read school_role_codes
// with the service-role key; the Dec 7 preview re-test showed that
// check failing generically three times (the key was typed into
// Vercel by hand and may be mistyped or Production-only). The route
// now calls the SECURITY DEFINER function
// verify_school_role_code(p_code) through the anon client, so code
// checks work with no service key at all. These helpers are pure
// (no network) so lib/wave12-verify.test.ts can prove them.
//
// A table-returning function comes back from supabase-js as an
// ARRAY of rows (one row here — codes are unique — or none), never
// a single object; parseVerifyRoleCodeRpcResult normalises that.
// ---------------------------------------------------------------------------

/** One row from verify_school_role_code(): the code's school + role
 *  + kind + expiry, plus the school columns the 30-day expiry check
 *  needs. The code value itself is deliberately NOT in the output —
 *  the caller already knows the code it typed, and stored codes are
 *  never returned. */
export type VerifyRoleCodeRpcRow = {
  schoolId: string;
  role: string;
  kind: string;
  expiresAt: string | null;
  schoolName: string | null;
  subscriptionStatus: string | null;
  pilotRedeemedAt: string | null;
};

/**
 * True when a Supabase error means "this RPC function does not
 * exist" — i.e. its migration has not been applied live yet — as
 * opposed to a lookup that ran and failed. PostgREST reports a
 * missing function as code PGRST202 ("Could not find the function
 * ... in the schema cache"); Postgres itself reports 42883. The
 * message match is deliberately narrow — a bare "does not exist"
 * would also match a missing COLUMN (42703), which is a lookup
 * failure, not a missing function. Same detection shape as the
 * redeem_teacher_invite fallback in lib/teacherInvites.ts.
 */
export function isRpcFunctionMissing(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  if (!error) return false;
  if (error.code === "PGRST202" || error.code === "42883") return true;
  const message = error.message ?? "";
  return (
    /could not find the function/i.test(message) ||
    /function [a-z0-9_."]+\([^)]*\) does not exist/i.test(message)
  );
}

/**
 * Normalise the raw result of rpc("verify_school_role_code") into
 * one typed row, or null when there is no matching code. Returns
 * null (never throws, never a partial row) when the shape is wrong
 * — a malformed row reads as "not recognised", never as a match.
 * Accepts the array supabase-js returns, or a single object.
 */
export function parseVerifyRoleCodeRpcResult(
  data: unknown
): VerifyRoleCodeRpcRow | null {
  const raw = Array.isArray(data) ? data[0] : data;
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  if (typeof row.school_id !== "string" || row.school_id.trim() === "")
    return null;
  if (typeof row.role !== "string" || row.role.trim() === "") return null;
  if (typeof row.kind !== "string" || row.kind.trim() === "") return null;
  const nullableString = (value: unknown): string | null => {
    if (value === null || value === undefined) return null;
    return typeof value === "string" ? value : null;
  };
  if (
    row.expires_at !== null &&
    row.expires_at !== undefined &&
    typeof row.expires_at !== "string"
  )
    return null;
  return {
    schoolId: row.school_id,
    role: row.role,
    kind: row.kind,
    expiresAt: nullableString(row.expires_at),
    schoolName: nullableString(row.school_name),
    subscriptionStatus: nullableString(row.subscription_status),
    pilotRedeemedAt: nullableString(row.pilot_redeemed_at),
  };
}

/**
 * True when a Supabase error is a row-level-security denial — code
 * 42501, or a "row-level security" / "permission denied" message.
 * /api/onboarding/complete uses this to tell "the signed-in user's
 * own client is not allowed to write this row" (fall back to the
 * service role) apart from any other write failure.
 */
export function isRlsDenied(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  if (!error) return false;
  if (error.code === "42501") return true;
  return /row-level security|permission denied/i.test(error.message ?? "");
}

export type AppUser = User;

import type { AgeTierId } from "./ageTier";
import type { SiteVersion } from "./accessCodes";
import type { OnboardingRole } from "./roleCodes";
import { isSiteVersion } from "./accessCodes";
import { isValidAvatarChoice } from "./avatar";

export type Profile = {
  user_id: string;
  username: string;
  display_name: string;
  /** Age & grade tier (Batch 4, B8). Absent on pre-migration rows —
   *  the app treats a missing tier as Middle. */
  age_tier?: AgeTierId | null;
  /** Built-in avatar choice (migration 0034). Null = no choice yet,
   *  the app shows display-name initials instead. */
  avatar_choice?: string | null;
  /** Wave 101 (migration 0111): test accounts are hidden from real
   *  accounts everywhere. Absent pre-migration — username patterns
   *  in lib/testAccounts.ts are the fallback. */
  is_test_account?: boolean | null;
  /** Google profile photo URL, from the provider's user_metadata
   *  (migration 0047, Wave 15 Job 1). Null = no photo supplied.
   *  Shown only when no built-in avatar_choice is picked. */
  avatar_url?: string | null;
  /** Site version the account last chose (migration 0035).
   *  Null = never chose; the app treats that as 'student'. */
  site_version?: SiteVersion | null;
  /** Whether the version switcher is unlocked for this account
   *  (migration 0035). False = Account info shows the code entry. */
  version_toggle_unlocked?: boolean | null;
  /** Whether group-chat messages are forwarded to the account's
   *  email (migration 0052, Wave 28 Job C). Null / never read =
   *  ON — the forward route treats a missing pref as on, and the
   *  Account modal shows the toggle checked until the column
   *  exists and says otherwise. */
  email_forward_messages?: boolean | null;
  /** The account's school role from onboarding (migration 0037),
   *  written by /api/onboarding/complete for both the wizard and
   *  the in-app role-code entry. Null = individual learner, or a
   *  legacy account that onboarded before the columns existed.
   *  PROFILE_COLUMNS selects it, so the runtime row already
   *  carries it — the type just never declared it. Read by the
   *  site-version resolver (Wave 19 Job C): a teacher-role account
   *  with no stored site_version reads Teacher from this, stably
   *  across sessions, instead of the per-device mirror. */
  onboarding_school_role?: OnboardingRole | null;
  /** Onboarding completion + chosen school (migration 0037).
   *  PROFILE_COLUMNS already selects both; the type just never
   *  declared them. Undefined on a narrow fallback select (the
   *  columns not applied live yet) or a pre-migration row. Read by
   *  the portal account classification (lib/portalGuard.ts). */
  onboarding_completed?: boolean | null;
  onboarding_school_id?: string | null;
  created_at?: string;
};

export type StudyGuideRow = {
  id: string;
  user_id: string;
  topic: string;
  education_level?: string | null;
  test_timing?: string | null;
  /** Optional course label (migration 0006). Null = Uncategorized.
   *  Undefined when the column has not been applied live yet. */
  course?: string | null;
  subject_tag?: string | null;
  subtopic?: string | null;
  cover_image_url?: string | null;
  guide: Record<string, unknown>;
  quiz?: unknown;
  kind: "guide" | "game";
  game?: Record<string, unknown> | null;
  is_public: boolean;
  published_at?: string | null;
  author_name: string;
  created_at: string;
};

export type FavoriteRow = {
  id: string;
  user_id: string;
  guide_id: string;
  created_at: string;
};

export type FriendshipRow = {
  id: string;
  requester_id: string;
  addressee_id: string;
  status: "pending" | "accepted";
  created_at: string;
};

export type SharedGuideRow = {
  id: string;
  sender_id: string;
  recipient_id: string;
  guide_id?: string | null;
  guide_snapshot: Record<string, unknown>;
  created_at: string;
};

export type PublicItem = StudyGuideRow & { is_favorite?: boolean };

function displayNameOf(user: AppUser, profile?: Profile | null): string {
  const metaName =
    (user.user_metadata?.display_name as string | undefined) ||
    (user.user_metadata?.username as string | undefined);
  return (profile?.display_name || metaName || profile?.username || "Anonymous").trim() || "Anonymous";
}

export async function getMyProfile(userId: string): Promise<Profile | null> {
  const sb = getSupabase();
  if (!sb) return null;
  const { data, error } = await sb
    .from("profiles")
    .select(PROFILE_COLUMNS)
    .eq("user_id", userId)
    .maybeSingle();
  if (!error) return (data as Profile | null) ?? null;
  // age_tier (migration 0020), avatar_choice (migration 0034),
  // site_version / version_toggle_unlocked (migration 0035), and
  // onboarding_* (migration 0037) may not be applied live yet —
  // retry without the missing column(s) instead of reporting the
  // profile as missing.
  if (PROFILE_MISSING_COLUMN_PATTERN.test(error.message ?? "")) {
    return selectProfileWithoutNewColumns(async (columns) => {
      const res = await sb
        .from("profiles")
        .select(columns)
        .eq("user_id", userId)
        .maybeSingle();
      return res;
    });
  }
  return null;
}

/** Column names a profile select may name that only exist once
 *  their migration is applied live (age_tier 0020, avatar_choice
 *  0034, site_version / version_toggle_unlocked 0035,
 *  onboarding_* 0037, email_forward_messages 0052). A 42703 — or a message naming one of
 *  them — means "retry with the older column set", never "the
 *  profile is missing". Shared so the helpers and the tests can
 *  never disagree about which columns degrade. */
export const PROFILE_MISSING_COLUMN_PATTERN =
  /age_tier|avatar_choice|avatar_url|site_version|version_toggle_unlocked|email_forward_messages|onboarding_completed|onboarding_school_id|onboarding_school_role/i;

/** The ONE shared profile column set (Wave 7): every profile read
 *  in the app selects exactly these columns, so the main app and
 *  the Educator Portal can never disagree about what a profile
 *  carries — in particular site_version + version_toggle_unlocked
 *  (migration 0035) and onboarding_completed + onboarding_school_id
 *  + onboarding_school_role (migration 0037, Wave 8). getMyProfile,
 *  getProfileByUsername and ensureProfile (lib/profileRepair.ts)
 *  all read through this constant. The fallback sets below exist
 *  only so a select still degrades gracefully when a migration has
 *  not been applied live yet. */
export const PROFILE_COLUMNS =
  "user_id, username, display_name, age_tier, avatar_choice, avatar_url, site_version, version_toggle_unlocked, email_forward_messages, onboarding_completed, onboarding_school_id, onboarding_school_role, created_at";

/** Profile column sets, newest first. A select that names a column
 *  from a migration not yet applied live fails with 42703, so the
 *  helpers below retry with the older sets instead of failing. */
export const PROFILE_SELECTS = [
  PROFILE_COLUMNS,
  "user_id, username, display_name, age_tier, created_at",
  "user_id, username, display_name, created_at",
] as const;

type ProfileQueryResult = {
  data: unknown;
  error: { code?: string; message?: string } | null;
};

/** Run a profile select, retrying with older column sets when the
 *  failure is only a column from an unapplied migration. Any other
 *  error returns null — the caller reports the profile as missing. */
async function selectProfileWithoutNewColumns(
  run: (columns: string) => Promise<ProfileQueryResult>
): Promise<Profile | null> {
  for (const columns of PROFILE_SELECTS.slice(1)) {
    const { data, error } = await run(columns);
    if (!error) return (data as Profile | null) ?? null;
    const missingColumn =
      error.code === "42703" ||
      PROFILE_MISSING_COLUMN_PATTERN.test(error.message ?? "");
    if (!missingColumn) return null;
  }
  return null;
}

/** Change the signed-in user's age & grade tier (Batch 4, B8).
 *  RLS allows a user to update their own profile row. Returns false
 *  when the column does not exist yet (migration 0020 not applied)
 *  or the update was refused — the caller reports that honestly. */
export async function updateProfileAgeTier(
  userId: string,
  tier: AgeTierId
): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return false;
  const { error } = await sb
    .from("profiles")
    .update({ age_tier: tier })
    .eq("user_id", userId);
  return !error;
}

export type AvatarWriteResult = {
  ok: boolean;
  /** True when the write failed only because migration 0034 is not
   *  applied live yet. The profile itself is untouched. */
  needsMigration?: boolean;
};

/** Save the signed-in user's built-in avatar choice (migration 0034).
 *  Only a shipped allowlist id — or null, to clear back to initials —
 *  is ever stored; anything else is rejected here, before any write.
 *  RLS allows a user to update their own profile row. Returns false
 *  when the column does not exist yet (migration 0034 not applied) or
 *  the update was refused — the caller reports that honestly. */
export async function updateProfileAvatarChoice(
  userId: string,
  choice: string | null
): Promise<AvatarWriteResult> {
  if (choice !== null && !isValidAvatarChoice(choice)) return { ok: false };
  const sb = getSupabase();
  if (!sb) return { ok: false };
  const { error } = await sb
    .from("profiles")
    .update({ avatar_choice: choice })
    .eq("user_id", userId);
  if (!error) return { ok: true };
  if (error.code === "42703" || /avatar_choice/i.test(error.message ?? "")) {
    return { ok: false, needsMigration: true };
  }
  console.error("[supabase] save avatar failed:", error.message);
  return { ok: false };
}

export type SiteVersionWriteResult = {
  ok: boolean;
  /** True when the write failed only because migration 0035 is not
   *  applied live yet. The profile itself is untouched — the caller
   *  falls back to per-device localStorage (lib/accessCodes.ts). */
  needsMigration?: boolean;
};

/** Save the signed-in user's chosen site version + whether the
 *  version switcher is unlocked (migration 0035). Only a shipped
 *  version is ever stored; anything else is rejected here, before
 *  any write. RLS allows a user to update their own profile row.
 *  Returns needsMigration when the columns do not exist yet
 *  (migration 0035 not applied) — the caller reports that honestly
 *  and keeps the choice on this device only. */
export async function updateProfileSiteVersion(
  userId: string,
  version: SiteVersion,
  unlocked: boolean
): Promise<SiteVersionWriteResult> {
  if (!isSiteVersion(version)) return { ok: false };
  const sb = getSupabase();
  if (!sb) return { ok: false };
  const { error } = await sb
    .from("profiles")
    .update({ site_version: version, version_toggle_unlocked: unlocked })
    .eq("user_id", userId);
  if (!error) return { ok: true };
  if (
    error.code === "42703" ||
    /site_version|version_toggle_unlocked/i.test(error.message ?? "")
  ) {
    return { ok: false, needsMigration: true };
  }
  console.error("[supabase] save site version failed:", error.message);
  return { ok: false };
}

export type EmailForwardWriteResult = {
  ok: boolean;
  /** True when the write failed only because migration 0052 is not
   *  applied live yet. The profile itself is untouched — the caller
   *  reports that honestly and leaves the toggle where it was. */
  needsMigration?: boolean;
};

/** Whether this profile wants group-chat messages forwarded to its
 *  account email (migration 0052, Wave 28 Job C). Default ON:
 *  a null profile, a null/undefined field, or a row read before
 *  the column existed all mean forwarding is on — the forward
 *  route and the Account modal share this rule, so a user is
 *  never silently opted out by a missing column. Never throws. */
export function getProfileEmailForward(profile: Profile | null): boolean {
  if (!profile) return true;
  if (profile.email_forward_messages === null) return true;
  if (profile.email_forward_messages === undefined) return true;
  return profile.email_forward_messages;
}

/** The shared forward decision (Wave 28 Job C): the message-email
 *  forward route and the Account modal toggle both read this, so
 *  "pref off → no forward" can never drift between the two. */
export function shouldForwardMessageEmail(profile: Profile | null): boolean {
  return getProfileEmailForward(profile);
}

/** Save the signed-in user's message-email-forward preference
 *  (migration 0052, Wave 28 Job C). RLS allows a user to update
 *  their own profile row. Returns needsMigration when the column
 *  does not exist yet (migration 0052 not applied) — the caller
 *  reports that honestly and reverts the toggle. Never throws
 *  for a missing column. */
export async function updateProfileEmailForward(
  userId: string,
  enabled: boolean
): Promise<EmailForwardWriteResult> {
  const sb = getSupabase();
  if (!sb) return { ok: false };
  const { error } = await sb
    .from("profiles")
    .update({ email_forward_messages: enabled })
    .eq("user_id", userId);
  if (!error) return { ok: true };
  if (
    error.code === "42703" ||
    /email_forward_messages/i.test(error.message ?? "")
  ) {
    return { ok: false, needsMigration: true };
  }
  console.error("[supabase] save email forward pref failed:", error.message);
  return { ok: false };
}

export async function getProfileByUsername(
  username: string
): Promise<Profile | null> {
  const sb = getSupabase();
  if (!sb) return null;
  const { data, error } = await sb
    .from("profiles")
    .select(PROFILE_COLUMNS)
    .eq("username", username.trim().toLowerCase())
    .maybeSingle();
  if (!error) return (data as Profile | null) ?? null;
  if (PROFILE_MISSING_COLUMN_PATTERN.test(error.message ?? "")) {
    return selectProfileWithoutNewColumns(async (columns) => {
      const res = await sb
        .from("profiles")
        .select(columns)
        .eq("username", username.trim().toLowerCase())
        .maybeSingle();
      return res;
    });
  }
  return null;
}

/** Save a generated guide (or game) to the signed-in user's account. */
export async function saveGuideToAccount(args: {
  user: AppUser;
  profile: Profile | null;
  topic: string;
  educationLevel: string;
  testTiming: string;
  guide: Record<string, unknown>;
  quiz?: unknown;
  kind?: "guide" | "game";
  game?: Record<string, unknown> | null;
  /** Optional course label (migration 0006). Null = Uncategorized. */
  course?: string | null;
  /**
   * Wave 25 Job C — dedupe window for IMPORT saves (the /import →
   * /?imported=guide|flashcards handoff): when set, a guide on
   * this topic (or with this generated title — see
   * findRecentGuideByTopic) the user already saved inside the
   * window is returned INSTEAD of inserting a second row. A
   * re-import of the same text regenerates different content, so
   * the content-match verify below cannot catch it — and the
   * sessionStorage text-hash dedupe (Wave 19 Job D) cannot catch
   * a re-import whose text differs slightly (a longer excerpt,
   * a re-paste), which is how the Dec 9 re-test ended with two
   * "Photosynthesis Study Guide" rows. Same topic/title + same
   * hour = the same import run twice, not a deliberate fresh
   * guide. Deliberately opt-in: the normal generate form passes
   * nothing, so a student who regenerates the same topic on
   * purpose still gets a fresh guide. Only the import handoff
   * sets it (app/page.tsx). Never throws the save: a failed
   * dedupe read just proceeds to the insert.
   */
  dedupeTopicWindowMs?: number;
}): Promise<StudyGuideRow | null> {
  const sb = getSupabase();
  if (!sb) return null;
  // Wave 21 Job B — the save race. The insert below is refused by
  // RLS unless the request carries a live JWT for this user
  // (study_guides insert policy: auth.uid() = user_id), and the
  // browser client can hold a stale session when the save runs: an
  // access token that expired since the page loaded, or a session
  // that had not finished restoring when React's `user` state was
  // set. The Dec 8 re-test's FIRST generation failed exactly this
  // way ("Generated, but could not save it to your account") while
  // the second, after the client's background token refresh,
  // saved fine. So: ensure a live session for this user BEFORE
  // inserting, and retry once after a refresh when the insert is
  // refused for auth reasons (the row was definitely not written
  // then, so the retry cannot create a duplicate). A genuinely
  // signed-out caller never reaches here — the client only calls
  // this when `user` exists — so signed-out behaviour is unchanged.
  if (!(await ensureSessionForSave(sb.auth, args.user.id))) return null;
  // Wave 25 Job C — import dedupe (see the arg comment above):
  // the same topic saved inside the window IS this import's
  // guide already — return it instead of inserting a second row.
  if (args.dedupeTopicWindowMs && args.dedupeTopicWindowMs > 0) {
    const existing = await findRecentGuideByTopic(
      sb,
      args.user.id,
      args.topic.slice(0, 500),
      args.dedupeTopicWindowMs,
      typeof (args.guide as { guideTitle?: unknown } | null)?.guideTitle ===
        "string"
        ? ((args.guide as { guideTitle?: unknown }).guideTitle as string)
        : null
    );
    if (existing) return existing;
  }
  const insertRow: Record<string, unknown> = {
    user_id: args.user.id,
    topic: args.topic.slice(0, 500),
    education_level: args.educationLevel || null,
    test_timing: args.testTiming || null,
    guide: args.guide,
    quiz: args.quiz ?? null,
    kind: args.kind ?? "guide",
    game: args.game ?? null,
    author_name: displayNameOf(args.user, args.profile),
  };
  if (args.course) insertRow.course = args.course;
  // Auto-subject + cover (migration 0081): classify on save, cache cover.
  // Also mirrored into guide JSON so cards work before migration applies.
  // Wave 87 auto-categorization: deterministic signals + margin.
  // High confidence files itself; low confidence is saved as
  // needs-sorting with a suggestion — never a guessed subject.
  const _cat = categorize({
    title: args.topic,
    text: JSON.stringify(args.guide).slice(0, 3000),
    type: args.kind === "game" ? "arena" : "guide",
    course: args.course ?? null,
  });
  // Auto AI topic image (Dec 23): subtle, relevant, deterministic per
  // topic. Stored as cover_image_url + mirrored into guide JSON.
  // A user-chosen cover in the guide JSON always wins at display time.
  const _cover = autoImageUrl({ title: args.topic, subject: _cat.subject ?? "Science", kind: args.kind === "game" ? "arena" : "guide" });
  insertRow.subject_tag = _cat.status === "filed" ? _cat.subject : null;
  insertRow.subtopic = _cat.subtopic; insertRow.cover_image_url = _cover;
  if (args.guide && typeof args.guide === "object") {
    const g = args.guide as Record<string, unknown>;
    g.subject_tag = _cat.status === "filed" ? _cat.subject : null;
    g.subtopic = _cat.subtopic;
    g.category_status = _cat.status;
    g.category_suggestion = _cat.subject;
    g.category_alternative = _cat.alternative;
    g.category_confidence = _cat.confidence;
    g.autoImageUrl = _cover;
    if (!isUserCover(g.coverImage as string)) delete g.coverImage;
  }
  const insertOnce = () =>
    sb.from("study_guides").insert(insertRow).select().single();
  let { data, error } = await insertOnce();
  if (!error) return data as StudyGuideRow;
  // The token may have expired between the check and the insert, or
  // the server rejected it: force ONE refresh and retry once. The
  // refresh is unconditional here — re-reading the session first
  // would just return the same stale session the insert already
  // refused — and the missing-course-column fallback below still
  // applies to the retry's error.
  if (
    isAuthDeniedError(error) &&
    (await refreshSessionForSave(sb.auth, args.user.id))
  ) {
    ({ data, error } = await insertOnce());
    if (!error) return data as StudyGuideRow;
  }
  // The course column comes from migration 0006, which may not be
  // applied live yet. If the insert failed because the column does not
  // exist, retry without it — the guide still gets saved.
  if (isMissingCourseColumn(error) || /subject_tag|subtopic|cover_image_url/i.test(error.message ?? "")) {
    delete insertRow.course; delete insertRow.subject_tag; delete insertRow.subtopic; delete insertRow.cover_image_url;
    const retry = await insertOnce();
    if (!retry.error) return retry.data as StudyGuideRow;
    error = retry.error;
  }
  // Wave 22 Job A — verify before giving up. The Dec 9 re-test's
  // first Water Cycle generation reported "could not save it" once
  // while signed in, and the next two saved fine — and Wave 21's
  // retry only covers AUTH refusals, where the row was definitely
  // not written. Two other failures leave the row in place while
  // reporting failure: the response is lost after the commit
  // (network drop), or the insert's select-back fails while the
  // row itself landed. So before returning null, re-read the most
  // recent row for this user + topic: when its guide content is
  // the guide just attempted, the save DID land and that row is
  // returned instead of a false "could not save". The content
  // match (not just the topic) matters — a student can generate
  // two different guides on the same topic minutes apart, and the
  // verify must never hand back the older one.
  const landed = await findRecentGuideRow(
    sb,
    args.user.id,
    insertRow.topic as string,
    args.guide
  );
  if (landed) return landed;
  // A TRANSIENT failure (network drop, 502/503/504) with no row on
  // the verify above gets exactly one more insert attempt: the
  // verify just proved nothing landed, so the retry cannot create
  // a duplicate. Any other error (constraint, policy, shape) is
  // not retried — the row may already exist, or retrying cannot
  // help.
  if (isTransientSaveError(error)) {
    ({ data, error } = await insertOnce());
    if (!error) return data as StudyGuideRow;
    const landedRetry = await findRecentGuideRow(
      sb,
      args.user.id,
      insertRow.topic as string,
      args.guide
    );
    if (landedRetry) return landedRetry;
  }
  console.error("[supabase] save guide failed:", error.message);
  return null;
}

/**
 * Minimal shape of the auth client the save path needs — the real
 * SupabaseAuthClient satisfies it, and the retry tests inject a
 * fake with the same two methods (lib/saveGuideRetry.test.ts).
 * The session carries expires_at (seconds since epoch) when the
 * client knows it — Wave 22 Job A reads it, see below.
 */
export type SaveAuthClient = {
  getSession(): Promise<{
    data: {
      session: {
        user: { id: string };
        /** Access-token expiry, seconds since epoch (supabase-js
         *  sessions carry it; absent on old/fake sessions). */
        expires_at?: number | null;
      } | null;
    };
  }>;
  refreshSession(): Promise<{
    data: {
      session: {
        user: { id: string };
        expires_at?: number | null;
      } | null;
    };
  }>;
};

/**
 * True when the client currently holds a live session for this
 * user. A missing session — or one for a different user, when
 * React's `user` state is stale after a sign-out in another tab —
 * gets exactly one refresh attempt. False means "do not attempt
 * the write": an insert without a live JWT for this user is
 * refused by RLS anyway, so failing here only skips a doomed
 * request. Never throws.
 *
 * Wave 22 Job A — an EXPIRED access token is not a live session:
 * getSession() returns the stored session as-is even after its
 * token expired, so the old check trusted a dead token, the insert
 * burned its one retry on a 401, and the refresh that followed
 * could race the client's own background auto-refresh. When the
 * session carries an expires_at already past (30s of clock-skew
 * margin), refresh FIRST, before any insert is attempted. A
 * session with no expires_at is trusted exactly as before.
 */
export async function ensureSessionForSave(
  auth: SaveAuthClient,
  userId: string
): Promise<boolean> {
  try {
    const { data } = await auth.getSession();
    const session = data.session;
    if (session?.user?.id === userId) {
      const expiresAt = session.expires_at;
      if (
        typeof expiresAt !== "number" ||
        expiresAt * 1000 > Date.now() + 30 * 1000
      ) {
        return true;
      }
      // Token already expired — fall through to the refresh below
      // instead of trusting a dead token for the insert.
    }
  } catch {
    // A failed read is not a live session — fall through to refresh.
  }
  return refreshSessionForSave(auth, userId);
}

/**
 * Force one session refresh and report whether a live session for
 * this user now exists. Used after an auth-denied insert, where
 * re-reading the session would just return the same stale session
 * the insert already refused. Never throws.
 */
export async function refreshSessionForSave(
  auth: SaveAuthClient,
  userId: string
): Promise<boolean> {
  try {
    const { data } = await auth.refreshSession();
    return data.session?.user?.id === userId;
  } catch {
    return false;
  }
}

/**
 * True when a Supabase error means "this write was refused for auth
 * reasons" — an expired/invalid JWT or an RLS denial — i.e. the row
 * was definitely NOT written, so retrying after a session refresh
 * cannot create a duplicate. Any other error (missing column,
 * unique violation, a network drop after commit) must NOT retry on
 * this path: the row may already exist.
 */
export function isAuthDeniedError(
  error: { code?: string; message?: string; status?: number } | null | undefined
): boolean {
  if (!error) return false;
  if (error.status === 401 || error.status === 403) return true;
  if (error.code === "42501") return true; // RLS: insufficient_privilege
  return /jwt|expired|row-level security|permission denied|not authenticated|invalid token/i.test(
    error.message ?? ""
  );
}

/**
 * Wave 22 Job A — true when a save failure looks transient: the
 * request never got a usable answer (network drop, gateway 502 /
 * 503 / 504), so retrying after the verify step proved no row
 * landed cannot duplicate anything. Auth refusals, constraint
 * violations and shape errors are NOT transient — retrying those
 * is either useless or risks a duplicate.
 */
export function isTransientSaveError(
  error: { code?: string; message?: string; status?: number } | null | undefined
): boolean {
  if (!error) return false;
  if (error.status === 502 || error.status === 503 || error.status === 504)
    return true;
  return /failed to fetch|network error|network request failed|econnreset|etimedout|timed out|socket hang up/i.test(
    error.message ?? ""
  );
}

/**
 * Wave 22 Job A — order-insensitive deep equality for JSON values
 * (the guide objects the verify step compares). Object key order
 * never matters — Postgres jsonb does not preserve it — but array
 * order does, and every leaf must match exactly.
 */
export function deepEqualJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b) return false;
  if (a === null || b === null) return a === b;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) return false;
    if (a.length !== b.length) return false;
    return a.every((item, i) => deepEqualJson(item, b[i]));
  }
  if (typeof a === "object") {
    const aObj = a as Record<string, unknown>;
    const bObj = b as Record<string, unknown>;
    const aKeys = Object.keys(aObj);
    const bKeys = Object.keys(bObj);
    if (aKeys.length !== bKeys.length) return false;
    return aKeys.every(
      (key) =>
        Object.prototype.hasOwnProperty.call(bObj, key) &&
        deepEqualJson(aObj[key], bObj[key])
    );
  }
  return false;
}

/**
 * Wave 25 Job C — the import dedupe read: the user's most recent
 * row for this topic (or with this generated title), created
 * inside `windowMs`. Unlike findRecentGuideRow below (the
 * post-failure verify, which also demands an exact content
 * match), this deliberately does NOT match content: a re-import
 * regenerates the guide, so the content differs while the topic
 * is the same — content matching would never dedupe a true
 * re-import. The title match matters too: the guides list shows
 * guideTitle first ("Photosynthesis Study Guide"), and a
 * re-import pasted from a slightly different excerpt keeps that
 * title while the topic column (the pasted text, first 500
 * chars) differs — topic alone would miss exactly the duplicate
 * the Dec 9 re-test found. Topic + title + window is the
 * identity: the same import run twice within the window. Never
 * throws: any read failure is "not found", and the caller
 * proceeds to the insert.
 */
export async function findRecentGuideByTopic(
  sb: SupabaseClient,
  userId: string,
  topic: string,
  windowMs: number,
  guideTitle?: string | null
): Promise<StudyGuideRow | null> {
  try {
    const since = new Date(Date.now() - windowMs).toISOString();
    const { data, error } = await sb
      .from("study_guides")
      .select("id, topic, guide, created_at")
      .eq("user_id", userId)
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(10);
    if (error || !data) return null;
    for (const row of data as StudyGuideRow[]) {
      if (!row?.created_at) continue;
      if (row.topic === topic) return row;
      const title = (row.guide as { guideTitle?: unknown } | null)
        ?.guideTitle;
      if (
        guideTitle &&
        typeof title === "string" &&
        title === guideTitle
      ) {
        return row;
      }
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Wave 22 Job A — did the guide row land despite the insert error?
 * Reads the user's most recent row for this topic and returns it
 * only when it was created within the last 5 minutes AND its guide
 * content is the guide just attempted. Never throws: any read
 * failure is "not found", and the caller reports the save failure
 * honestly. The 5-minute window + content match keep a genuinely
 * older guide on the same topic from ever being handed back as
 * this save.
 */
async function findRecentGuideRow(
  sb: SupabaseClient,
  userId: string,
  topic: string,
  guide: Record<string, unknown>
): Promise<StudyGuideRow | null> {
  try {
    const { data, error } = await sb
      .from("study_guides")
      .select("*")
      .eq("user_id", userId)
      .eq("topic", topic)
      .order("created_at", { ascending: false })
      .limit(1);
    if (error || !data || data.length === 0) return null;
    const row = (data as StudyGuideRow[])[0];
    if (!row?.created_at) return null;
    if (Date.now() - new Date(row.created_at).getTime() > 5 * 60 * 1000)
      return null;
    if (!deepEqualJson(row.guide, guide)) return null;
    return row;
  } catch {
    return null;
  }
}

/** Fetch one saved guide by id — used by the dedicated guide page
 *  (/guide/[id]). Row-level security decides who may read it: public
 *  guides are readable by anyone, private ones only by their owner. */
export async function getGuideById(id: string): Promise<StudyGuideRow | null> {
  const sb = getSupabase();
  if (!sb) return null;
  const { data, error } = await sb
    .from("study_guides")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) {
    console.error("[supabase] get guide failed:", error.message);
    return null;
  }
  return (data as StudyGuideRow | null) ?? null;
}

/**
 * Wave 27 Job B — the same read as listMyGuides, but the error is
 * REPORTED instead of swallowed. listMyGuides returns [] on any
 * failure, so a refused read (an expired token at mount is refused
 * by RLS) reads exactly like "no saved guides" — which is how the
 * Dec 9 re-test's Arena showed "No saved games yet" for an account
 * full of games, while Your Study Guides (a later read, after the
 * client's background token refresh) listed them. Callers that
 * must tell "failed" apart from "empty" — the Arena's saved-games
 * section — use this and show the honest error + Retry; callers
 * that treat failure as empty keep listMyGuides, unchanged.
 */
export async function listMyGuidesDetailed(
  userId: string
): Promise<{ rows: StudyGuideRow[]; error: string | null }> {
  const sb = getSupabase();
  if (!sb)
    return { rows: [], error: "Couldn't connect — check your connection." };
  const { data, error } = await sb
    .from("study_guides")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });
  if (error) {
    console.error("[supabase] list guides failed:", error.message);
    return { rows: [], error: "Couldn't load your saved games." };
  }
  return { rows: (data as StudyGuideRow[]) ?? [], error: null };
}

export async function listMyGuides(userId: string): Promise<StudyGuideRow[]> {
  return (await listMyGuidesDetailed(userId)).rows;
}

export async function deleteGuide(id: string): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return false;
  const { error } = await sb.from("study_guides").delete().eq("id", id);
  if (error) console.error("[supabase] delete guide failed:", error.message);
  return !error;
}

/**
 * Update the saved content of a guide — used by Builder Bot after the
 * student asks for a change. Owner-only: the update matches BOTH the
 * guide id AND the signed-in user's id (and row-level security enforces
 * the same), so a bot can never edit another user's guide, and a
 * published guide can only be edited by its owner. The `quiz` column
 * is updated alongside the guide JSON when the edit touched it.
 */
export async function updateGuideContent(args: {
  id: string;
  userId: string;
  guide: Record<string, unknown>;
  quiz?: unknown;
}): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return false;
  const patch: Record<string, unknown> = { guide: args.guide };
  if (args.quiz !== undefined) patch.quiz = args.quiz;
  const { error } = await sb
    .from("study_guides")
    .update(patch)
    .eq("id", args.id)
    .eq("user_id", args.userId);
  if (error) {
    console.error("[supabase] update guide failed:", error.message);
    return false;
  }
  return true;
}

export type SetGuidePublicResult = { ok: boolean; reasons: string[] };

/**
 * Publish / unpublish with the Wave 64 quality gate. Publishing is
 * explicit owner opt-in to the public SEO library ("anyone on
 * Google can find this"), so it is gated centrally here — every
 * surface (GuideView, YourGuides, Battle Arena) gets the same
 * minimum-questions / completeness / personal-info checks.
 * Unpublishing is never gated. Already-public rows are
 * grandfathered (the gate runs only on the publish transition).
 * Fails closed: if the row cannot be read, nothing is published.
 */
export async function setGuidePublicChecked(
  id: string,
  isPublic: boolean
): Promise<SetGuidePublicResult> {
  const sb = getSupabase();
  if (!sb) return { ok: false, reasons: ["Accounts are not set up yet."] };
  if (isPublic) {
    const { data: row, error: readError } = await sb
      .from("study_guides")
      .select("topic,kind,guide,game,quiz,author_name")
      .eq("id", id)
      .maybeSingle();
    if (readError || !row) {
      console.error("[supabase] publish gate read failed:", readError?.message);
      return {
        ok: false,
        reasons: ["Could not check this guide before publishing — try again."],
      };
    }
    const gate = publishQualityGate(row);
    if (!gate.ok) return { ok: false, reasons: gate.reasons };
  }
  const { error } = await sb
    .from("study_guides")
    .update({
      is_public: isPublic,
      published_at: isPublic ? new Date().toISOString() : null,
    })
    .eq("id", id);
  if (error) console.error("[supabase] publish failed:", error.message);
  return {
    ok: !error,
    reasons: error ? ["Publishing failed — try again."] : [],
  };
}

export async function setGuidePublic(
  id: string,
  isPublic: boolean
): Promise<boolean> {
  return (await setGuidePublicChecked(id, isPublic)).ok;
}

// ---------------------------------------------------------------------------
// Courses (study_guides.course, migration 0006).
//
// A course is a user-typed label on a guide — there is no courses table
// and no premade list. The helpers below return needsMigration: true
// when the write failed only because the course column has not been
// applied live yet, so the UI can say so plainly instead of failing
// silently. Guides are never deleted by any course operation.
// ---------------------------------------------------------------------------

export type CourseWriteResult = {
  ok: boolean;
  /** True when the write failed only because migration 0006 is not
   *  applied live yet. The guides themselves are untouched. */
  needsMigration?: boolean;
};

function isMissingCourseColumn(error: { code?: string; message?: string }): boolean {
  return (
    error.code === "42703" || /column .*course/i.test(error.message ?? "")
  );
}

/** 1-click subject override; regenerates the auto AI image. Falls back to guide JSON pre-migration. */
export async function setGuideSubject(row: StudyGuideRow, subject: string): Promise<boolean> {
  const sb = getSupabase(); if (!sb) return false;
  const cover = autoImageUrl({ title: row.topic, subject, kind: row.kind === "game" ? "arena" : "guide" });
  const guide: Record<string, unknown> = { ...(row.guide||{}), subject_tag: subject, autoImageUrl: cover };
  if (!isUserCover(guide.coverImage as string)) delete guide.coverImage;
  let { error } = await sb.from("study_guides").update({ subject_tag: subject, cover_image_url: cover, guide }).eq("id", row.id);
  if (error && /subject_tag|cover_image_url/i.test(error.message)) {
    ({ error } = await sb.from("study_guides").update({ guide }).eq("id", row.id));
  }
  return !error;
}
/**
 * Backfill auto AI images onto already-created guides/games owned by
 * the signed-in user (Dec 23: "edit everything in everybody's
 * account"). Rows whose cover is missing or only the old SVG get the
 * deterministic AI image URL written to cover_image_url + guide JSON.
 * User-chosen covers are never overwritten. Fire-and-forget safe:
 * returns how many rows were updated; failures are counted, not thrown.
 * (Migration 0082 does the same for every account server-side; this
 * lazy path covers each account on load until/unless it is applied.)
 */
export async function backfillGuideAutoImages(
  rows: StudyGuideRow[]
): Promise<{ updated: number; failed: number }> {
  const sb = getSupabase();
  if (!sb) return { updated: 0, failed: 0 };
  let updated = 0;
  let failed = 0;
  for (const row of rows) {
    const g = (row.guide ?? {}) as Record<string, unknown>;
    if (!needsAutoImage(row.cover_image_url) && !needsAutoImage(g.autoImageUrl as string)) continue;
    const url = autoImageUrl({
      title: row.topic,
      subject: row.subject_tag ?? undefined,
      kind: row.kind === "game" ? "arena" : "guide",
    });
    const guide: Record<string, unknown> = { ...g, autoImageUrl: url };
    if (!isUserCover(guide.coverImage as string)) delete guide.coverImage;
    let { error } = await sb
      .from("study_guides")
      .update({ cover_image_url: url, guide })
      .eq("id", row.id);
    if (error && /cover_image_url/i.test(error.message)) {
      ({ error } = await sb.from("study_guides").update({ guide }).eq("id", row.id));
    }
    if (error) failed++;
    else {
      updated++;
      row.cover_image_url = url;
      row.guide = guide;
    }
  }
  return { updated, failed };
}

/** Move one guide into a course (null = Uncategorized). */
export async function setGuideCourse(
  id: string,
  course: string | null
): Promise<CourseWriteResult> {
  const sb = getSupabase();
  if (!sb) return { ok: false };
  const { error } = await sb
    .from("study_guides")
    .update({ course: course || null })
    .eq("id", id);
  if (!error) return { ok: true };
  if (isMissingCourseColumn(error)) return { ok: false, needsMigration: true };
  console.error("[supabase] set guide course failed:", error.message);
  return { ok: false };
}

/** Rename a course: every one of the user's guides in the old course
 *  moves to the new name. Guides are never deleted. */
export async function renameCourseGuides(
  userId: string,
  oldName: string,
  newName: string
): Promise<CourseWriteResult> {
  const sb = getSupabase();
  if (!sb) return { ok: false };
  const { error } = await sb
    .from("study_guides")
    .update({ course: newName })
    .eq("user_id", userId)
    .eq("course", oldName);
  if (!error) return { ok: true };
  if (isMissingCourseColumn(error)) return { ok: false, needsMigration: true };
  console.error("[supabase] rename course failed:", error.message);
  return { ok: false };
}

/** Delete a course: its guides move to Uncategorized (course = NULL).
 *  The guides themselves are never deleted. */
export async function clearCourseGuides(
  userId: string,
  courseName: string
): Promise<CourseWriteResult> {
  const sb = getSupabase();
  if (!sb) return { ok: false };
  const { error } = await sb
    .from("study_guides")
    .update({ course: null })
    .eq("user_id", userId)
    .eq("course", courseName);
  if (!error) return { ok: true };
  if (isMissingCourseColumn(error)) return { ok: false, needsMigration: true };
  console.error("[supabase] clear course failed:", error.message);
  return { ok: false };
}

export async function listPublicGuides(): Promise<StudyGuideRow[]> {
  const sb = getSupabase();
  if (!sb) return [];
  const { data, error } = await sb
    .from("study_guides")
    .select("*")
    .eq("is_public", true)
    .order("published_at", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false });
  if (error) {
    console.error("[supabase] list public failed:", error.message);
    return [];
  }
  return (data as StudyGuideRow[]) ?? [];
}

export async function listMyFavorites(userId: string): Promise<StudyGuideRow[]> {
  const sb = getSupabase();
  if (!sb) return [];
  const { data, error } = await sb
    .from("favorites")
    .select("guide_id, study_guides(*)")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });
  if (error) {
    console.error("[supabase] list favorites failed:", error.message);
    return [];
  }
  return ((data ?? []) as unknown as Array<{ study_guides: StudyGuideRow | null }>)
    .map((row) => row.study_guides)
    .filter((g): g is StudyGuideRow => Boolean(g));
}

export async function listMyFavoriteIds(userId: string): Promise<Set<string>> {
  const sb = getSupabase();
  if (!sb) return new Set();
  const { data } = await sb
    .from("favorites")
    .select("guide_id")
    .eq("user_id", userId);
  return new Set(((data ?? []) as Array<{ guide_id: string }>).map((r) => r.guide_id));
}

export async function addFavorite(userId: string, guideId: string): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return false;
  const { error } = await sb
    .from("favorites")
    .insert({ user_id: userId, guide_id: guideId });
  if (error) console.error("[supabase] favorite failed:", error.message);
  return !error;
}

export async function removeFavorite(userId: string, guideId: string): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return false;
  const { error } = await sb
    .from("favorites")
    .delete()
    .eq("user_id", userId)
    .eq("guide_id", guideId);
  if (error) console.error("[supabase] unfavorite failed:", error.message);
  return !error;
}

// ---------------------------------------------------------------------------
// Friends
// ---------------------------------------------------------------------------

export async function listFriendships(userId: string): Promise<FriendshipRow[]> {
  const sb = getSupabase();
  if (!sb) return [];
  const { data, error } = await sb
    .from("friendships")
    .select("*")
    .or(`requester_id.eq.${userId},addressee_id.eq.${userId}`)
    .order("created_at", { ascending: false });
  if (error) {
    console.error("[supabase] list friendships failed:", error.message);
    return [];
  }
  return (data as FriendshipRow[]) ?? [];
}

export async function getProfilesByIds(ids: string[]): Promise<Profile[]> {
  const sb = getSupabase();
  if (!sb || ids.length === 0) return [];
  const { data, error } = await sb
    .from("profiles")
    .select("user_id, username, display_name, avatar_choice, created_at")
    .in("user_id", ids);
  if (!error) return (data as Profile[]) ?? [];
  // avatar_choice is migration 0034: until it is applied live the
  // column does not exist — retry without it so friends still load,
  // with initials as the fallback.
  if (error.code === "42703" || /avatar_choice/i.test(error.message ?? "")) {
    const retry = await sb
      .from("profiles")
      .select("user_id, username, display_name, created_at")
      .in("user_id", ids);
    return (retry.data as Profile[]) ?? [];
  }
  return [];
}

export async function sendFriendRequest(
  requesterId: string,
  addresseeId: string
): Promise<{ ok: boolean; message?: string }> {
  const sb = getSupabase();
  if (!sb) return { ok: false, message: "Accounts are not set up yet." };
  if (requesterId === addresseeId)
    return { ok: false, message: "You cannot friend yourself." };
  const { error } = await sb.from("friendships").insert({
    requester_id: requesterId,
    addressee_id: addresseeId,
    status: "pending",
  });
  if (error) {
    if (error.code === "23505")
      return { ok: false, message: "You are already friends or a request is pending." };
    console.error("[supabase] friend request failed:", error.message);
    return { ok: false, message: "Could not send the request. Try again." };
  }
  return { ok: true };
}

export async function respondToFriendRequest(
  id: string,
  accept: boolean
): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return false;
  if (accept) {
    const { error } = await sb
      .from("friendships")
      .update({ status: "accepted" })
      .eq("id", id);
    if (error) console.error("[supabase] accept failed:", error.message);
    return !error;
  }
  const { error } = await sb.from("friendships").delete().eq("id", id);
  if (error) console.error("[supabase] decline failed:", error.message);
  return !error;
}

export async function removeFriend(id: string): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return false;
  const { error } = await sb.from("friendships").delete().eq("id", id);
  if (error) console.error("[supabase] remove friend failed:", error.message);
  return !error;
}

// ---------------------------------------------------------------------------
// Sharing guides with friends (private, one friend at a time — never public)
// ---------------------------------------------------------------------------

export async function sendGuideToFriend(args: {
  senderId: string;
  recipientId: string;
  guideId: string | null;
  snapshot: Record<string, unknown>;
}): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return false;
  const { error } = await sb.from("shared_guides").insert({
    sender_id: args.senderId,
    recipient_id: args.recipientId,
    guide_id: args.guideId,
    guide_snapshot: args.snapshot,
  });
  if (error) console.error("[supabase] send guide failed:", error.message);
  return !error;
}

export async function listSharedWithMe(userId: string): Promise<SharedGuideRow[]> {
  const sb = getSupabase();
  if (!sb) return [];
  const { data, error } = await sb
    .from("shared_guides")
    .select("*")
    .eq("recipient_id", userId)
    .order("created_at", { ascending: false });
  if (error) {
    console.error("[supabase] list shared failed:", error.message);
    return [];
  }
  return (data as SharedGuideRow[]) ?? [];
}

export async function listSentByMe(userId: string): Promise<SharedGuideRow[]> {
  const sb = getSupabase();
  if (!sb) return [];
  const { data, error } = await sb
    .from("shared_guides")
    .select("*")
    .eq("sender_id", userId)
    .order("created_at", { ascending: false });
  if (error) {
    console.error("[supabase] list sent failed:", error.message);
    return [];
  }
  return (data as SharedGuideRow[]) ?? [];
}

export async function deleteSharedGuide(id: string): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return false;
  const { error } = await sb.from("shared_guides").delete().eq("id", id);
  if (error) console.error("[supabase] delete shared failed:", error.message);
  return !error;
}

// ---------------------------------------------------------------------------
// Per-user error tracking (guide_errors).
//
// Errors belong ONLY to the user who made them, on ONE copy of a guide.
// guide_key identifies that copy: "guide:<study_guides row id>" for a saved,
// published, or shared guide, or "local:<content hash>" for an unsaved
// in-session guide. RLS only ever returns the signed-in user's own rows,
// and error rows are never stored inside the guide JSON that gets
// published or shared — so another user opening the same published guide
// starts with a clean slate and never sees your errors.
// ---------------------------------------------------------------------------

export type GuideErrorRow = {
  id?: string;
  user_id: string;
  guide_key: string;
  concept_title: string;
  module_title: string;
  misses: number;
  correct_streak: number;
  total_attempts: number;
  last_question?: string | null;
  last_picked?: string | null;
  last_correct?: string | null;
  last_explanation?: string | null;
  /** Spaced-repetition schedule (migration 0004). Null until set. */
  next_review_at?: string | null;
  review_interval_days?: number | null;
  /** SM-2 scheduler state (migration 0009). Null on old rows — the
   *  app falls back to the SM-2 defaults (ease 2.5, 0 reps). */
  ease_factor?: number | null;
  review_reps?: number | null;
  updated_at?: string;
};

export async function listGuideErrors(
  userId: string,
  guideKey: string
): Promise<GuideErrorRow[]> {
  const sb = getSupabase();
  if (!sb) return [];
  const { data, error } = await sb
    .from("guide_errors")
    .select("*")
    .eq("user_id", userId)
    .eq("guide_key", guideKey)
    .order("misses", { ascending: false });
  if (error) {
    console.error("[supabase] list guide errors failed:", error.message);
    return [];
  }
  return (data as GuideErrorRow[]) ?? [];
}

/** All of one user's error rows, across every guide copy — the raw
 *  material for the spaced-repetition Review queue. Returns [] when
 *  Supabase is not configured or the table is unreachable. */
export async function listAllGuideErrors(
  userId: string
): Promise<GuideErrorRow[]> {
  const sb = getSupabase();
  if (!sb) return [];
  const { data, error } = await sb
    .from("guide_errors")
    .select("*")
    .eq("user_id", userId)
    .order("updated_at", { ascending: false });
  if (error) {
    console.error("[supabase] list all guide errors failed:", error.message);
    return [];
  }
  return (data as GuideErrorRow[]) ?? [];
}

export async function upsertGuideErrors(
  userId: string,
  guideKey: string,
  records: GuideErrorRow[]
): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return false;
  if (records.length === 0) return true;
  const rows = records.map((r) => ({
    user_id: userId,
    guide_key: guideKey,
    concept_title: r.concept_title,
    module_title: r.module_title,
    misses: r.misses,
    correct_streak: r.correct_streak,
    total_attempts: r.total_attempts,
    last_question: r.last_question ?? null,
    last_picked: r.last_picked ?? null,
    last_correct: r.last_correct ?? null,
    last_explanation: r.last_explanation ?? null,
    next_review_at: r.next_review_at ?? null,
    review_interval_days: r.review_interval_days ?? null,
    ease_factor: r.ease_factor ?? null,
    review_reps: r.review_reps ?? null,
    updated_at: new Date().toISOString(),
  }));
  const { error } = await sb
    .from("guide_errors")
    .upsert(rows, { onConflict: "user_id,guide_key,concept_title" });
  if (!error) return true;
  // The spaced-repetition columns come from migrations 0004 (schedule)
  // and 0009 (SM-2 ease/reps), which may not be applied live yet. If the
  // upsert failed because those columns do not exist, retry without
  // them — the errors still get saved.
  const missingColumn =
    error.code === "42703" ||
    /next_review_at|review_interval_days|ease_factor|review_reps/i.test(
      error.message
    );
  if (!missingColumn) {
    console.error("[supabase] save guide errors failed:", error.message);
    return false;
  }
  const legacyRows = rows.map(
    ({
      next_review_at: _n,
      review_interval_days: _i,
      ease_factor: _e,
      review_reps: _r,
      ...rest
    }) => rest
  );
  const retry = await sb
    .from("guide_errors")
    .upsert(legacyRows, { onConflict: "user_id,guide_key,concept_title" });
  if (retry.error) {
    console.error("[supabase] save guide errors failed:", retry.error.message);
    return false;
  }
  return true;
}

export async function deleteGuideErrors(
  userId: string,
  guideKey: string
): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return false;
  const { error } = await sb
    .from("guide_errors")
    .delete()
    .eq("user_id", userId)
    .eq("guide_key", guideKey);
  if (error) {
    console.error("[supabase] delete guide errors failed:", error.message);
    return false;
  }
  return true;
}
