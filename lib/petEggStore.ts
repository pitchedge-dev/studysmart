/**
 * Study Mascot — client persistence for the one egg per account
 * (Wave 34 Job A, Dec 10 2026).
 *
 * The egg lives in localStorage under a PER-USER key — the same
 * pattern as lib/activity.ts `storageKeyFor` — so one browser never
 * shows another account's egg. A signed-out guest gets NO egg at
 * all (Wave 35 Job D: the old shared guest bucket leaked the last
 * session's pet onto the signed-out home). The Supabase `study_mascots` table
 * (migration 0055) is the server mirror: best-effort only, local
 * state is the source of truth, and a missing table / RLS refusal
 * silently no-ops exactly like `syncDayToSupabase` in lib/activity.ts.
 *
 * Legacy adoption (one-time, at egg creation only): shields and
 * accessories bought through the old shop (lib/shopStore.ts, which
 * kept them in a shared localStorage bucket with no egg identity)
 * are adopted onto the new egg, so a student who already bought a
 * Streak Shield does not lose it when the egg becomes the shield's
 * owner. After adoption the egg state is the only owner — the shop
 * ledger keeps only the coins spend.
 */

import { getSupabase } from "./supabase";
import { isValidPetSpecies } from "./petSpecies";
import {
  createPetEgg,
  isValidDateKey,
  type PetDeathEmailStatus,
  type PetEggState,
} from "./petEgg";

const LEGACY_STORAGE_KEY = "studysmart-pet-egg:v1";

export function petEggStorageKeyFor(userId: string | null): string | null {
  // Wave 35 Job D: a guest has NO egg. The old code returned the
  // shared legacy bucket for signed-out visitors, so the
  // signed-out home showed (and kept mutating) an egg that
  // belonged to no account — and clearGuestPetEgg only ran on a
  // sign-out transition, so a fresh signed-out load inherited
  // whatever the last session left there. The legacy bucket is
  // never read again: it carries no owner id, so it cannot be
  // migrated to anyone without risking the cross-account leak.
  if (!userId) return null;
  const safe = userId.replace(/[^a-zA-Z0-9_-]/g, "");
  if (!safe) return null;
  return `${LEGACY_STORAGE_KEY}:${safe}`;
}

/**
 * Remove the shared signed-out egg bucket. Called ONLY on a real
 * sign-out transition (same rule as `clearGuestActivity` in
 * lib/activity.ts) — never on a plain page load while signed out,
 * or a guest's pre-sign-in egg would vanish on every reload.
 */
export function clearGuestPetEgg(): void {
  try {
    window.localStorage.removeItem(LEGACY_STORAGE_KEY);
  } catch {
    // Private mode / unavailable storage: nothing to clear.
  }
}

function newEggId(): string {
  try {
    const uuid = globalThis.crypto?.randomUUID?.();
    if (uuid) return `egg-${uuid}`;
  } catch {
    // Fall through to the timestamp fallback.
  }
  return `egg-${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
}

function isPetEggShape(value: unknown): value is PetEggState {
  if (!value || typeof value !== "object") return false;
  const v = value as Partial<PetEggState>;
  if (typeof v.eggId !== "string" || !v.eggId) return false;
  if (!isValidDateKey(v.createdAt)) return false;
  if (!Array.isArray(v.accessoryIds)) return false;
  if (!Array.isArray(v.shieldedDates)) return false;
  if (typeof v.shieldsOwned !== "number") return false;
  if (typeof v.hatched !== "boolean") return false;
  return true;
}

/** Parse a stored egg, repairing only what is safe to repair;
 *  anything unrecognisable is null (the caller then creates the
 *  account's egg once, via ensurePetEggForUser). */
export function parsePetEgg(raw: string | null): PetEggState | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PetEggState>;
    if (!isPetEggShape(parsed)) return null;
    const deathStatus: PetDeathEmailStatus =
      parsed.deathEmailStatus === "pending" ||
      parsed.deathEmailStatus === "sent" ||
      parsed.deathEmailStatus === "failed"
        ? parsed.deathEmailStatus
        : "none";
    return {
      eggId: parsed.eggId as string,
      createdAt: parsed.createdAt as string,
      eggName:
        typeof parsed.eggName === "string" && parsed.eggName ? parsed.eggName : null,
      petName:
        typeof parsed.petName === "string" && parsed.petName ? parsed.petName : null,
      hatched: parsed.hatched === true,
      petSpeciesId: isValidPetSpecies(parsed.petSpeciesId)
        ? (parsed.petSpeciesId as string)
        : null,
      habitatTier:
        typeof parsed.habitatTier === "number" &&
        Number.isFinite(parsed.habitatTier)
          ? Math.min(6, Math.max(0, Math.floor(parsed.habitatTier)))
          : 0,
      adoptedSpeciesIds: Array.isArray(parsed.adoptedSpeciesIds)
        ? parsed.adoptedSpeciesIds.filter((id) => isValidPetSpecies(id))
        : [],
      hatchedAt:
        typeof parsed.hatchedAt === "string" && parsed.hatchedAt
          ? parsed.hatchedAt
          : null,
      accessoryIds: (parsed.accessoryIds as string[]).filter(
        (id) => typeof id === "string" && id
      ),
      shieldsOwned: Math.max(0, Math.floor(parsed.shieldsOwned as number)),
      shieldedDates: (parsed.shieldedDates as string[]).filter((d) =>
        isValidDateKey(d)
      ),
      lastActiveDate:
        typeof parsed.lastActiveDate === "string" &&
        isValidDateKey(parsed.lastActiveDate)
          ? parsed.lastActiveDate
          : (parsed.createdAt as string),
      diedAt:
        typeof parsed.diedAt === "string" && parsed.diedAt ? parsed.diedAt : null,
      petDiedAt:
        typeof parsed.petDiedAt === "string" && parsed.petDiedAt
          ? parsed.petDiedAt
          : null,
      deathEmailStatus: deathStatus,
      deathEmailError:
        typeof parsed.deathEmailError === "string" ? parsed.deathEmailError : null,
    };
  } catch {
    return null;
  }
}

export function loadPetEgg(userId: string | null): PetEggState | null {
  const key = petEggStorageKeyFor(userId);
  if (!key) return null; // Guest: no egg (see petEggStorageKeyFor).
  try {
    const raw = window.localStorage.getItem(key);
    return parsePetEgg(raw);
  } catch {
    return null;
  }
}

export function savePetEgg(userId: string | null, state: PetEggState): void {
  const key = petEggStorageKeyFor(userId);
  if (!key) return; // Guest: nothing persists.
  try {
    window.localStorage.setItem(key, JSON.stringify(state));
  } catch {
    // Storage unavailable — the egg stays in memory for this session.
  }
}

/**
 * Load the account's egg, creating it exactly once when there is
 * none. Second and later calls return the stored egg unchanged —
 * this is the persistence half of the one-egg guarantee (the pure
 * half is `ensurePetEgg` in lib/petEgg.ts). Legacy shields /
 * accessories are adopted ONLY at creation, never on later loads.
 */
export function ensurePetEggForUser(
  userId: string | null,
  today: string,
  legacy?: { shieldsOwned?: number; accessoryIds?: string[] }
): PetEggState | null {
  // Guest: no egg is created or loaded (Wave 35 Job D).
  if (!userId) return null;
  const existing = loadPetEgg(userId);
  if (existing) return existing;
  const created = createPetEgg(newEggId(), today);
  const adopted: PetEggState = {
    ...created,
    shieldsOwned: Math.max(
      0,
      Math.floor(legacy?.shieldsOwned ?? 0)
    ),
    accessoryIds: (legacy?.accessoryIds ?? []).filter(
      (id) => typeof id === "string" && id
    ),
  };
  savePetEgg(userId, adopted);
  return adopted;
}

/** Best-effort mirror of the egg to Supabase. Silently no-ops when
 *  the study_mascots table does not exist yet (migration 0055 not
 *  applied live) or the user is signed out. Local state is the
 *  source of truth; a failed sync never blocks the UI. */
export async function syncPetEggToSupabase(
  userId: string | null,
  state: PetEggState
): Promise<void> {
  if (!userId) return;
  const sb = getSupabase();
  if (!sb) return;
  try {
    const { error } = await sb.from("study_mascots").upsert(
      {
        user_id: userId,
        egg_id: state.eggId,
        egg_name: state.eggName,
        pet_name: state.petName,
        hatched: state.hatched,
        hatched_at: state.hatchedAt,
        accessory_ids: state.accessoryIds,
        shields_owned: state.shieldsOwned,
        shielded_dates: state.shieldedDates,
        last_active_date: state.lastActiveDate,
        died_at: state.diedAt,
        pet_died_at: state.petDiedAt,
        death_email_status: state.deathEmailStatus,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" }
    );
    if (error) throw error;
  } catch {
    // Table missing / RLS / offline — local state is the source of truth.
  }
}

/**
 * Mirror the chosen pet to the server so it is the user's logo on
 * every device and to everyone else: profiles.avatar_choice is what
 * the shared Avatar component reads in Arena / Friends / chats /
 * profile, and study_mascots.pet_species (migration 0084) records it
 * on the mascot row. Best-effort and separate from the main egg sync
 * so a missing column can never break that sync; local state is the
 * source of truth on this device.
 */
export async function syncPetChoiceToSupabase(
  userId: string | null,
  speciesId: string
): Promise<void> {
  if (!userId || !isValidPetSpecies(speciesId)) return;
  const sb = getSupabase();
  if (!sb) return;
  try {
    await sb
      .from("profiles")
      .update({ avatar_choice: speciesId })
      .eq("user_id", userId);
  } catch {
    // Offline / RLS — the local choice still shows on this device.
  }
  try {
    await sb
      .from("study_mascots")
      .update({ pet_species: speciesId })
      .eq("user_id", userId);
  } catch {
    // Migration 0084 not applied yet — profiles mirror above is live.
  }
}
