"use client";
import { getSupabase } from "./supabase";
import {
  MUSIC_PROFILE_STORAGE_KEY, parseMusicProfile, type MusicProfile,
} from "./musicProfile";
import { INSTRUMENT_STORAGE_KEY } from "./musicInstrumentCoach";

/** Wave 59 — persistence for the music profile.
 *  Source of truth once signed in: profiles.music_profile (jsonb,
 *  migration 0085). Until that migration is applied — and for
 *  signed-out use — localStorage carries it, so onboarding works
 *  today and the account copy takes over when available. All
 *  Supabase calls are best-effort: a missing column must never
 *  break the studio (same pattern as petEggStore). */

/** Local key scoped per account (Wave 110): a brand-new account on a
 *  shared device must not inherit the previous user's instrument/level
 *  (audit: fresh account preset Violin/Intermediate). Signed-out keeps
 *  the legacy key; signed-in reads only its own key. */
export function musicProfileLocalKey(userId: string | null): string {
  return userId ? `${MUSIC_PROFILE_STORAGE_KEY}:${userId}` : MUSIC_PROFILE_STORAGE_KEY;
}

export function loadMusicProfileLocal(userId: string | null = null): MusicProfile | null {
  try {
    const raw = localStorage.getItem(musicProfileLocalKey(userId));
    if (raw) return parseMusicProfile(JSON.parse(raw));
  } catch { /* private mode / corrupt JSON */ }
  return null;
}

export function saveMusicProfileLocal(profile: MusicProfile, userId: string | null = null): void {
  try {
    localStorage.setItem(musicProfileLocalKey(userId), JSON.stringify(profile));
    // Keep the Dec 23 instrument key in sync for any older surface.
    localStorage.setItem(INSTRUMENT_STORAGE_KEY, profile.instrument);
  } catch { /* ignore */ }
}

/** Account copy, or null (signed out / column not applied yet). */
export async function loadMusicProfileFromAccount(
  userId: string | null
): Promise<MusicProfile | null> {
  if (!userId) return null;
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data, error } = await sb
      .from("profiles")
      .select("music_profile")
      .eq("user_id", userId)
      .maybeSingle();
    if (error || !data) return null;
    return parseMusicProfile(
      (data as { music_profile?: unknown }).music_profile);
  } catch {
    return null; // migration 0085 not applied yet
  }
}

/** Save locally first (instant), then mirror to the account.
 *  Returns true when the account write was accepted. */
export async function saveMusicProfile(
  userId: string | null, profile: MusicProfile
): Promise<boolean> {
  saveMusicProfileLocal(profile, userId);
  if (!userId) return false;
  const sb = getSupabase();
  if (!sb) return false;
  try {
    const { error } = await sb
      .from("profiles")
      .update({ music_profile: profile })
      .eq("user_id", userId);
    return !error;
  } catch {
    return false; // column missing until 0085 is applied
  }
}

/** Newest wins when local and account copies disagree. */
export function newestMusicProfile(
  a: MusicProfile | null, b: MusicProfile | null
): MusicProfile | null {
  if (!a) return b;
  if (!b) return a;
  return (b.updatedAt || "") > (a.updatedAt || "") ? b : a;
}
