// Profile self-repair — an account whose profile row is missing is
// invisible: friend search can never find it, "People you may know"
// never shows it, and its display name falls back to its email.
//
// HOW A PROFILE GOES MISSING (corrected 2026-11-29 — the earlier
// theory blamed a missing GRANT / 42501, but migration 0014 fixed the
// grants and the inserts still failed): the LIVE public.profiles table
// has an `id uuid PRIMARY KEY default gen_random_uuid()` column that
// migration 0001 never defined, plus a foreign key profiles_id_fkey
// on it — so an insert that does not set `id` gets a random default
// that is not an auth user, and Postgres rejects it with 23503
// "violates foreign key constraint profiles_id_fkey". Both profile
// inserts (sign-up in AuthModal, repair here) must therefore set
// `id` to the auth user id — the same value as `user_id` — which the
// two pre-existing rows (Nov 21) already show. There is no database
// trigger creating profiles.
//
// THE REPAIR: whenever a signed-in user has no profile row, create it
// here, from the username/display name stored in the user's own metadata
// at sign-up (AuthModal stores both in user_metadata), falling back to
// the email prefix. This runs on sign-in, so every stranded account —
// including the ones created before this fix — heals itself the next
// time it signs in, with no SQL and no user action. It never breaks
// sign-in: every failure path returns null and the app carries on
// exactly as before (profile null, email shown).

import { isNameAllowed, safeDisplayName } from "./nameFilter";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AppUser, Profile } from "@/lib/supabase";
import { PROFILE_COLUMNS, PROFILE_SELECTS } from "./supabase";

/** Usernames are 3–20 letters, numbers, or underscores (AuthModal rule). */
export const MIN_USERNAME_LENGTH = 3;
export const MAX_USERNAME_LENGTH = 20;
const MAX_REPAIR_ATTEMPTS = 5;

/**
 * Clean any raw string into a valid username: lowercase, anything that
 * is not a letter/number/underscore becomes one underscore, runs of
 * underscores collapse, leading/trailing underscores go, capped at 20
 * characters. Too short (or empty) becomes "user…" so the result is
 * always usable — never an empty or invalid username.
 */
export function sanitizeUsername(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, MAX_USERNAME_LENGTH);
  if (cleaned.length === 0) return "student";
  if (cleaned.length < MIN_USERNAME_LENGTH) {
    return `user${cleaned}`.slice(0, MAX_USERNAME_LENGTH);
  }
  return cleaned;
}

/**
 * Username candidates for the repair insert, in order: the base name,
 * then the base with a number appended (base2, base3, …) when the name
 * is already taken by someone else. The suffix always fits in 20
 * characters — a 20-character base is trimmed to make room for it.
 */
export function usernameCandidates(base: string): string[] {
  const out: string[] = [];
  for (let n = 1; n <= MAX_REPAIR_ATTEMPTS; n += 1) {
    if (n === 1) {
      out.push(base);
      continue;
    }
    const suffix = String(n);
    out.push(
      base.slice(0, MAX_USERNAME_LENGTH - suffix.length) + suffix
    );
  }
  return out;
}

export type RepairIdentity = {
  username: string;
  displayName: string;
  /** Age tier from sign-up metadata (Batch 4, B8); "middle" default. */
  ageTier: string;
  /** Google profile photo (avatar_url / picture in user_metadata),
   *  null when the provider did not supply one — never invented. */
  avatarUrl: string | null;
};

/**
 * Work out the username + display name a repaired profile should get.
 * Username: the username stored in user_metadata at sign-up, else the
 * email prefix (before the @), else "student". Display name: the display
 * name stored in user_metadata, else the Google full_name / name
 * (Google OAuth supplies full_name, never a typed display_name),
 * else the username. Avatar: Google's avatar_url / picture, else
 * null. Nothing here invents a person's name or photo — it only
 * reuses what the student already entered or what Google supplied.
 */
export function deriveProfileIdentity(user: {
  email?: string | null;
  user_metadata?: Record<string, unknown> | null;
}): RepairIdentity {
  const meta = user.user_metadata ?? {};
  const metaUsername =
    typeof meta.username === "string" ? meta.username : "";
  const emailPrefix =
    typeof user.email === "string" ? user.email.split("@")[0] ?? "" : "";
  const rawUsername = sanitizeUsername(
    metaUsername.trim() || emailPrefix || "student"
  );
  // Name filter (Wave 38): a blocked username (typed pre-filter or
  // via OAuth metadata) never lands on a profile.
  const username = isNameAllowed(rawUsername) ? rawUsername : "student";
  const metaDisplay =
    typeof meta.display_name === "string" ? meta.display_name.trim() : "";
  // Google OAuth (Wave 15 Job 1): Supabase stores the Google
  // profile's full_name in user_metadata — a Google sign-in has no
  // typed display_name, so this is the name the profile gets.
  const metaFullName =
    typeof meta.full_name === "string"
      ? meta.full_name.trim()
      : typeof meta.name === "string"
        ? meta.name.trim()
        : "";
  // Age tier picked at sign-up (Batch 4, B8) — stored in metadata so
  // a profile repaired after email confirmation still gets it.
  const metaTier =
    typeof meta.age_tier === "string" ? meta.age_tier : "";
  const ageTier =
    ["early-elementary", "upper-elementary", "middle", "high", "college-adult"].includes(metaTier)
      ? metaTier
      : "middle";
  // Google profile photo (Wave 15 Job 1): avatar_url, falling back
  // to picture — both are values Google itself supplied.
  const avatarUrl =
    typeof meta.avatar_url === "string" && meta.avatar_url.trim() !== ""
      ? meta.avatar_url.trim()
      : typeof meta.picture === "string" && meta.picture.trim() !== ""
        ? meta.picture.trim()
        : null;
  return {
    username,
    displayName: safeDisplayName(metaDisplay || metaFullName || username, username),
    ageTier,
    avatarUrl,
  };
}

export type ProfileStore = {
  loadProfile: (userId: string) => Promise<Profile | null>;
  insertProfile: (row: {
    id: string;
    user_id: string;
    username: string;
    display_name: string;
    age_tier?: string;
    /** Google profile photo (migration 0047). Absent when the
     *  provider supplied none, or the column is not live yet. */
    avatar_url?: string | null;
  }) => Promise<{
    ok: boolean;
    code?: string;
    message?: string;
    profile?: Profile | null;
  }>;
  /** Best-effort backfill of a Google photo onto an existing
   *  profile that has none (Wave 15 Job 1). Optional — fake stores
   *  in tests omit it, and a missing implementation just skips the
   *  backfill. Never blocks sign-in. */
  updateAvatarUrl?: (userId: string, avatarUrl: string) => Promise<boolean>;
  /** Best-effort backfill of a Google display name onto an
   *  existing profile whose display_name is blank (Wave 50).
   *  Optional, same contract as updateAvatarUrl. Note there is
   *  deliberately no email backfill: profiles has no email
   *  column — the address lives on the Supabase auth record,
   *  which Google sign-in already populates. */
  updateDisplayName?: (userId: string, displayName: string) => Promise<boolean>;
};

/**
 * Make sure a signed-in user has a profile row, creating it when it is
 * missing. Returns the existing or newly created profile, or null when
 * it could not be created (username taken even after retries, a
 * permissions problem, the network down). Never throws, never blocks
 * sign-in — a null just means the app behaves as it did before (the
 * profile shows as missing until the next sign-in tries again).
 */
export async function ensureProfileWithDeps(
  store: ProfileStore,
  user: {
    id: string;
    email?: string | null;
    user_metadata?: Record<string, unknown> | null;
  }
): Promise<Profile | null> {
  const existing = await store.loadProfile(user.id).catch(() => null);
  const identity = deriveProfileIdentity(user);
  if (existing) {
    // Wave 15 Job 1: an account created before Google sign-in (or
    // before the avatar column existed) gets its Google photo
    // backfilled — only when the profile has none yet, only the
    // photo (never the display name: that is already theirs), and
    // only when the update actually lands. A failed backfill
    // (column not live yet, network down) returns the profile
    // unchanged and the next sign-in retries it.
    let repaired = existing;
    if (
      !existing.avatar_url &&
      identity.avatarUrl &&
      store.updateAvatarUrl
    ) {
      const saved = await store
        .updateAvatarUrl(user.id, identity.avatarUrl)
        .catch(() => false);
      if (saved) repaired = { ...repaired, avatar_url: identity.avatarUrl };
    }
    // Wave 50: same backfill for the name — an existing profile
    // with a BLANK display_name gets the Google full_name/name
    // (or typed display_name) from auth metadata. A name already
    // on the profile is theirs and is never overwritten, and the
    // username fallback in deriveProfileIdentity is never written
    // as if it were a supplied name.
    const meta = user.user_metadata ?? {};
    const metaName =
      (typeof meta.full_name === "string" && meta.full_name.trim()) ||
      (typeof meta.name === "string" && meta.name.trim()) ||
      (typeof meta.display_name === "string" && meta.display_name.trim()) ||
      "";
    if (
      !existing.display_name?.trim() &&
      metaName &&
      store.updateDisplayName
    ) {
      const saved = await store
        .updateDisplayName(user.id, identity.displayName)
        .catch(() => false);
      if (saved) repaired = { ...repaired, display_name: identity.displayName };
    }
    return repaired;
  }
  for (const username of usernameCandidates(identity.username)) {
    const result: {
      ok: boolean;
      code?: string;
      message?: string;
      profile?: Profile | null;
    } = await store
      .insertProfile({
        id: user.id,
        user_id: user.id,
        username,
        display_name: identity.displayName,
        age_tier: identity.ageTier,
        ...(identity.avatarUrl ? { avatar_url: identity.avatarUrl } : {}),
      })
      .catch(() => ({ ok: false as const }));
    if (result.ok && result.profile) return result.profile;
    if (result.ok) {
      // Inserted but the row was not returned — reload it once.
      const reloaded = await store.loadProfile(user.id).catch(() => null);
      if (reloaded) return reloaded;
      return null;
    }
    // Username taken (unique violation) — try the next candidate.
    // Anything else (permissions, network, foreign key) — warn once,
    // with the username attempted and nothing else personal, then
    // stop. Silently swallowing this is what hid the 23503 for days.
    if (result.code !== "23505") {
      console.warn(
        "[profileRepair] profile insert failed:",
        result.code ?? "unknown",
        result.message ?? "",
        "username:",
        username
      );
      return null;
    }
  }
  return null;
}

/** The real store, wired to the Supabase client. Reads and writes
 *  through the ONE shared column set (PROFILE_COLUMNS, Wave 7) —
 *  the same set the Educator Portal reads via getMyProfile — so
 *  the main app's profile carries site_version /
 *  version_toggle_unlocked (and age_tier / avatar_choice) instead
 *  of the old narrow "user_id, username, display_name, created_at"
 *  select, which left those fields undefined on the main app and
 *  hid the version-toggle unlock there. When a migration has not
 *  been applied live yet (42703 / missing-column message) the load
 *  and the insert retry with the older column sets instead of
 *  stranding the account. */
export async function ensureProfile(
  sb: SupabaseClient,
  user: AppUser
): Promise<Profile | null> {
  return ensureProfileWithDeps(
    {
      loadProfile: async (userId) => {
        for (const columns of PROFILE_SELECTS) {
          const { data, error } = await sb
            .from("profiles")
            .select(columns)
            .eq("user_id", userId)
            .maybeSingle();
          if (!error) return (data as Profile | null) ?? null;
          const missingColumn =
            error.code === "42703" ||
            /age_tier|avatar_choice|site_version|version_toggle_unlocked/i.test(
              error.message ?? ""
            );
          if (!missingColumn) return null;
        }
        return null;
      },
      insertProfile: async (row) => {
        // Keep the row type exact (not a rest-destructured union):
        // the Supabase builder infers the returned row from the
        // inserted row's type, and a union here mistypes `.single()`.
        let currentRow: {
          id: string;
          user_id: string;
          username: string;
          display_name: string;
          age_tier?: string;
          avatar_url?: string | null;
        } = row;
        // Keep the column set literal-typed (not `string`): the
        // Supabase builder infers the returned row from it, and a
        // plain `string` mistypes `.single()`'s data.
        let columns: (typeof PROFILE_SELECTS)[number] = PROFILE_COLUMNS;
        for (let attempt = 0; attempt < 3; attempt += 1) {
          const { data, error } = await sb
            .from("profiles")
            .insert(currentRow)
            .select(columns)
            .single();
          if (!error) {
            // Cast via unknown: the type-level select parser cannot
            // parse the 8-column shared set (it handled the old
            // 4-column list), so `data` is a ParserError type here.
            // At runtime the select is just a PostgREST string and
            // returns the row — the portal already selects this same
            // set via getMyProfile.
            return { ok: true, profile: (data as unknown as Profile | null) ?? null };
          }
          const missingColumn =
            error.code === "42703" ||
            /age_tier|avatar_choice|site_version|version_toggle_unlocked|avatar_url/i.test(
              error.message ?? ""
            );
          if (!missingColumn) {
            return { ok: false, code: error.code, message: error.message };
          }
          // age_tier is migration 0020, avatar_url migration 0047:
          // until either is applied live the column does not exist
          // — drop the named one from the row and retry so the
          // profile still gets created now (the value is repaired
          // on next sign-in from the auth metadata above).
          let dropped = false;
          if (/age_tier/i.test(error.message ?? "") && "age_tier" in currentRow) {
            const { age_tier: _dropped, ...withoutTier } = currentRow;
            currentRow = withoutTier;
            dropped = true;
          }
          if (/avatar_url/i.test(error.message ?? "") && "avatar_url" in currentRow) {
            const { avatar_url: _dropped, ...withoutAvatar } = currentRow;
            currentRow = withoutAvatar;
            dropped = true;
          }
          if (dropped) continue;
          // Otherwise the select names the missing column — retry
          // with the oldest set, which only names pre-migration
          // columns.
          const oldest = PROFILE_SELECTS[PROFILE_SELECTS.length - 1];
          if (columns !== oldest) {
            columns = oldest;
            continue;
          }
          return { ok: false, code: error.code, message: error.message };
        }
        return { ok: false };
      },
      // Wave 15 Job 1: backfill a Google photo onto an existing
      // profile that has none. A 42703 (migration 0047 not applied
      // live yet) is a clean false — the next sign-in retries it.
      updateAvatarUrl: async (userId, avatarUrl) => {
        try {
          const { error } = await sb
            .from("profiles")
            .update({ avatar_url: avatarUrl })
            .eq("user_id", userId);
          if (!error) return true;
          if (
            error.code === "42703" ||
            /avatar_url/i.test(error.message ?? "")
          ) {
            return false;
          }
          console.error("[profileRepair] avatar backfill failed:", error.message);
          return false;
        } catch {
          return false;
        }
      },
      // Wave 50: backfill a blank display_name from Google
      // metadata. display_name predates every migration, so any
      // failure is transient — return false, retry next sign-in.
      updateDisplayName: async (userId, displayName) => {
        try {
          const { error } = await sb
            .from("profiles")
            .update({ display_name: displayName })
            .eq("user_id", userId);
          if (!error) return true;
          console.error("[profileRepair] display-name backfill failed:", error.message);
          return false;
        } catch {
          return false;
        }
      },
    },
    user
  );
}
