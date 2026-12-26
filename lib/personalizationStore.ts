"use client";
import { getSupabase, updateProfileAgeTier } from "./supabase";
import {
  PERSONALIZATION_CHANGED_EVENT,
  PERSONALIZATION_DISMISS_KEY,
  PERSONALIZATION_STORAGE_KEY,
  parsePersonalization,
  type Personalization,
} from "./personalization";

/** Wave 66 — persistence for the personalization quiz.
 *  Source of truth once signed in: profiles.personalization
 *  (jsonb, migration 0093). Until that migration is applied — and
 *  for signed-out use — localStorage carries it (same best-effort
 *  pattern as musicProfileStore). The grade band also syncs the
 *  existing profiles.age_tier so generation prompts use it. */

export function loadPersonalizationLocal(): Personalization | null {
  try {
    const raw = localStorage.getItem(PERSONALIZATION_STORAGE_KEY);
    if (raw) return parsePersonalization(JSON.parse(raw));
  } catch { /* private mode / corrupt JSON */ }
  return null;
}

export function savePersonalizationLocal(p: Personalization): void {
  try {
    localStorage.setItem(PERSONALIZATION_STORAGE_KEY, JSON.stringify(p));
  } catch { /* ignore */ }
  try {
    window.dispatchEvent(new CustomEvent(PERSONALIZATION_CHANGED_EVENT, { detail: p }));
  } catch { /* ignore */ }
}

/** Account copy, or null (signed out / column not applied yet). */
export async function loadPersonalizationFromAccount(
  userId: string | null
): Promise<Personalization | null> {
  if (!userId) return null;
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data, error } = await sb
      .from("profiles")
      .select("personalization")
      .eq("user_id", userId)
      .maybeSingle();
    if (error || !data) return null;
    return parsePersonalization(
      (data as { personalization?: unknown }).personalization);
  } catch {
    return null; // migration 0093 not applied yet
  }
}

/** Save locally first (instant), then mirror to the account and
 *  sync age_tier. Returns true when the account write landed. */
export async function savePersonalization(
  userId: string | null, p: Personalization
): Promise<boolean> {
  savePersonalizationLocal(p);
  if (!userId) return false;
  void updateProfileAgeTier(userId, p.gradeBand).catch(() => false);
  const sb = getSupabase();
  if (!sb) return false;
  try {
    const { error } = await sb
      .from("profiles")
      .update({ personalization: p })
      .eq("user_id", userId);
    return !error;
  } catch {
    return false; // column missing until 0093 is applied
  }
}

/** Newest wins when local and account copies disagree. */
export function newestPersonalization(
  a: Personalization | null, b: Personalization | null
): Personalization | null {
  if (!a) return b;
  if (!b) return a;
  return (b.updatedAt || "") > (a.updatedAt || "") ? b : a;
}

/** Dismissals are per-account (shared devices must not spend
 *  another student's two offers). */
function dismissKey(userId: string | null): string {
  return `${PERSONALIZATION_DISMISS_KEY}:${userId ?? "signed-out"}`;
}
export function personalizationDismissals(userId: string | null): number {
  try {
    const n = Number(localStorage.getItem(dismissKey(userId)));
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  } catch {
    return 0;
  }
}
export function recordPersonalizationDismissal(userId: string | null): number {
  const next = personalizationDismissals(userId) + 1;
  try {
    localStorage.setItem(dismissKey(userId), String(next));
  } catch { /* ignore */ }
  return next;
}
