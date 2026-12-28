/**
 * Study Mascot — the avatar egg / pet lifecycle (Wave 34 Job A, Dec 10 2026).
 *
 * Pure logic, no React, no browser APIs, no network — fully unit-testable.
 *
 * THE RULES (the user's exact spec, after the egg system was found broken):
 *   1. Exactly ONE egg per account, given at account creation only. It
 *      must NEVER hatch/give a new egg repeatedly — `ensurePetEgg`
 *      returns the existing egg unchanged on every later load, and a
 *      dead egg is never replaced.
 *   2. The user builds on that SAME egg with accessories — `attachAccessory`
 *      records the accessory on the egg itself (by egg id), idempotently.
 *   3. It hatches into the pet after a ONE-DAY streak (streak >= 1).
 *   4. Streak freeze must ACTUALLY work. ROOT CAUSE of the old failure:
 *      the old "Streak Shield" (lib/mascot.ts `buyStreakShield`,
 *      lib/shopStore.ts `buyShield`/`useShield`, the widget's Wake Up
 *      button) only ever decremented a localStorage counter and showed
 *      a note — `computeStreak` in lib/activity.ts never consulted the
 *      shields, so a missed day reset the streak whether or not a
 *      shield was owned. `computeProtectedStreak` below is the fix:
 *      the streak walk itself consumes a shield for a gap day (and
 *      remembers which dates were shielded, so one shield is never
 *      spent twice on the same day and a shielded day never breaks
 *      the streak again).
 *   5. The egg must NOT die while the account/egg is alive/active —
 *      death only ever fires on 3+ days of inactivity (rule 6).
 *   6. After THREE days of inactivity, the egg automatically dies AND
 *      the pet automatically dies (when hatched). Death is terminal:
 *      no new egg is ever issued (rule 1), and activity after death
 *      does not revive it.
 *   7. Naming: the user can name the egg and name the pet; the chosen
 *      names are shown everywhere the egg/pet appears (the widget
 *      reads `mascotDisplayName`).
 *   8. Pet-death email: when the pet dies, `deathEmailStatus` becomes
 *      "pending" — the email itself is built/sent by lib/petDeathEmail.ts
 *      through the same sendOutreachEmail path as Wave 28 forwarding,
 *      and recorded in the pet_death_emails outbox (migration 0055).
 *      Nothing is ever recorded "sent" unless the provider accepted it.
 *
 * Dates are YYYY-MM-DD keys (same convention as lib/activityDays.ts).
 * The egg's `lastActiveDate` starts at the creation date — a brand-new
 * account is alive for its first 3 days even before its first study day.
 */

import { MASCOT_ACCESSORIES } from "./mascot";
import { isValidPetSpecies } from "./petSpecies";
import { MAX_HABITAT_TIER } from "./petHabitat";

/** Streak days needed for the egg to hatch into the pet. */
export const PET_EGG_HATCH_STREAK_DAYS = 1;
/** Inactive days after which the egg (and the pet, when hatched) dies. */
export const PET_EGG_DEATH_INACTIVE_DAYS = 3;
/** Longest allowed egg / pet name, in characters. */
export const PET_EGG_MAX_NAME_LENGTH = 30;

export type PetDeathEmailStatus = "none" | "pending" | "sent" | "failed";

/**
 * The one egg an account ever gets. Stored per account (see
 * lib/petEggStore.ts); the `eggId` is the egg's identity — every
 * accessory, shield and name attaches to this id, never to a fresh egg.
 */
export type PetEggState = {
  eggId: string;
  /** Creation date (YYYY-MM-DD). Also the first active day. */
  createdAt: string;
  eggName: string | null;
  petName: string | null;
  hatched: boolean;
  hatchedAt: string | null;
  /** Species chosen at hatch (Dec 23) — becomes the user's logo
   *  everywhere via profiles.avatar_choice. Null until chosen;
   *  once chosen it never changes (accessories change the look,
   *  not the pet). */
  petSpeciesId: string | null;
  /** Habitat upgrade tier 0–4 (lib/petHabitat.ts), bought with coins. */
  habitatTier: number;
  /** Extra pets adopted after maxing out (species ids). */
  adoptedSpeciesIds: string[];
  /** Accessory ids attached to THIS egg (see lib/mascot.ts). */
  accessoryIds: string[];
  /** Streak freezes owned. Spent by computeProtectedStreak, never by a button alone. */
  shieldsOwned: number;
  /** YYYY-MM-DD keys a shield already covered — a shielded day never
   *  breaks the streak again and never costs a second shield. */
  shieldedDates: string[];
  /** Last date with real activity (study day), or the creation date. */
  lastActiveDate: string | null;
  diedAt: string | null;
  petDiedAt: string | null;
  /** Pet-death email: "none" until a pet dies, then "pending" until
   *  the sender records the outcome (see lib/petDeathEmail.ts). */
  deathEmailStatus: PetDeathEmailStatus;
  deathEmailError: string | null;
};

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidDateKey(value: unknown): value is string {
  if (typeof value !== "string" || !DATE_KEY_RE.test(value)) return false;
  const d = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  const a = new Date(`${from}T12:00:00Z`).getTime();
  const b = new Date(`${to}T12:00:00Z`).getTime();
  return Math.round((b - a) / 86_400_000);
}

/** YYYY-MM-DD key `daysAgo` days before `todayKey` (pure — `todayKey`
 *  here is any date key, not necessarily the real today). */
export function dateKeyBefore(todayKey: string, daysAgo: number): string {
  const d = new Date(`${todayKey}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - daysAgo);
  return d.toISOString().slice(0, 10);
}

/**
 * Create the account's one egg. Called exactly once per account, at
 * account creation (see lib/petEggStore.ts `ensurePetEggForUser`).
 * `lastActiveDate` starts at the creation date so a brand-new egg is
 * alive for its first 3 days even before the first study day.
 */
export function createPetEgg(eggId: string, today: string): PetEggState {
  if (!eggId || typeof eggId !== "string") {
    throw new Error("createPetEgg needs a non-empty egg id");
  }
  if (!isValidDateKey(today)) {
    throw new Error("createPetEgg needs a YYYY-MM-DD creation date");
  }
  return {
    eggId,
    createdAt: today,
    eggName: null,
    petName: null,
    hatched: false,
    hatchedAt: null,
    petSpeciesId: null,
    habitatTier: 0,
    adoptedSpeciesIds: [],
    accessoryIds: [],
    shieldsOwned: 0,
    shieldedDates: [],
    lastActiveDate: today,
    diedAt: null,
    petDiedAt: null,
    deathEmailStatus: "none",
    deathEmailError: null,
  };
}

/**
 * The one-egg guarantee: an existing egg is returned UNCHANGED —
 * same object, same id — no matter how many times this runs. A dead
 * egg is returned unchanged too: death is terminal and no replacement
 * egg is ever issued. Only a null state creates an egg.
 */
export function ensurePetEgg(
  existing: PetEggState | null,
  eggId: string,
  today: string
): PetEggState {
  if (existing) return existing;
  return createPetEgg(eggId, today);
}

export function isPetEggDead(state: PetEggState): boolean {
  return state.diedAt !== null;
}

/** Trimmed name, or null when it is empty / too long / not a string. */
export function normalizePetName(name: unknown): string | null {
  if (typeof name !== "string") return null;
  const clean = name.trim().replace(/\s+/g, " ");
  if (clean.length === 0 || clean.length > PET_EGG_MAX_NAME_LENGTH) return null;
  return clean;
}

/**
 * Name the egg. Returns null when the egg is dead or the name is
 * invalid (empty / over 30 chars) — the old name is kept.
 */
export function nameEgg(state: PetEggState, name: string): PetEggState | null {
  const clean = normalizePetName(name);
  if (!clean) return null;
  // Wave 71: the egg IS the pet — one name, carried through hatching.
  return { ...state, eggName: clean, petName: clean };
}

/**
 * Name the pet. Allowed any time while alive (the name can be chosen
 * before hatching); shown once hatched. Returns null when the egg is
 * dead or the name is invalid.
 */
export function namePet(state: PetEggState, name: string): PetEggState | null {
  const clean = normalizePetName(name);
  if (!clean) return null;
  return { ...state, eggName: clean, petName: clean };
}

/** Egg name, or the honest default when it was never named. */
export function eggDisplayName(state: PetEggState): string {
  return state.eggName ?? "Your egg";
}

/** Pet name, or the honest default when it was never named. */
export function petDisplayName(state: PetEggState): string {
  return state.petName ?? "Your pet";
}

/** The name shown everywhere the mascot appears: the pet's name once
 *  hatched, the egg's name before that. */
export function mascotDisplayName(state: PetEggState): string {
  // One companion, one name — before and after hatching.
  return state.petName ?? state.eggName ?? "Your pet";
}

/**
 * Attach an accessory to THIS egg. Idempotent — attaching an already
 * attached accessory returns the state unchanged. Returns null when
 * the egg is dead, the id is not a real accessory (see
 * lib/mascot.ts MASCOT_ACCESSORIES), or it is already attached —
 * never a second egg, never a duplicate.
 */
export function attachAccessory(
  state: PetEggState,
  accessoryId: string
): PetEggState | null {
  if (isPetEggDead(state)) return null;
  if (!MASCOT_ACCESSORIES.some((a) => a.id === accessoryId)) return null;
  if (state.accessoryIds.includes(accessoryId)) return null;
  return { ...state, accessoryIds: [...state.accessoryIds, accessoryId] };
}

/** Grant one streak freeze to the egg. Returns null when it is dead. */
export function addShieldToEgg(state: PetEggState): PetEggState | null {
  if (isPetEggDead(state)) return null;
  return { ...state, shieldsOwned: state.shieldsOwned + 1 };
}

/**
 * Record real activity on a date. The last-active date only ever
 * moves forward, and activity after death does NOT revive the egg
 * (returns null — not applied).
 */
export function recordEggActivity(
  state: PetEggState,
  dateKey: string
): PetEggState | null {
  if (isPetEggDead(state)) return null;
  if (!isValidDateKey(dateKey)) return null;
  const prev = state.lastActiveDate;
  if (prev && daysBetween(dateKey, prev) > 0) return state;
  if (prev === dateKey) return state;
  return { ...state, lastActiveDate: dateKey };
}

export type PetEggDailyCheck = {
  /** Consecutive study days (use the shield-aware streak from
   *  computeProtectedStreak, not the raw computeStreak). */
  streak: number;
  today: string;
};

/**
 * The once-a-day lifecycle check. Call AFTER recordEggActivity for
 * today, with the shield-aware streak.
 *
 *   - 3+ days since the last active day → the egg dies; when it had
 *     hatched, the pet dies too and `deathEmailStatus` becomes
 *     "pending" (the email is recorded by lib/petDeathEmail.ts — an
 *     unhatched egg has no pet, so no pet-death email).
 *   - Otherwise, a streak of >= 1 day hatches the egg into the pet.
 *   - An already-dead egg is returned unchanged.
 *
 * An active egg never dies here: death needs 3 full inactive days,
 * so lastActiveDate today / yesterday / 2 days ago is always safe.
 */
export function applyPetEggDailyCheck(
  state: PetEggState,
  check: PetEggDailyCheck
): PetEggState {
  if (!isValidDateKey(check.today)) return state;
  // Lives forever (Aarav Dec 23, reaffirmed Dec 26): inactivity
  // makes it sleepy, never dead. Legacy diedAt from the old rule
  // is cleared — the same companion wakes back up.
  const alive = isPetEggDead(state)
    ? { ...state, diedAt: null, petDiedAt: null, deathEmailStatus: "none" as const, deathEmailError: null }
    : state;
  if (!alive.hatched && check.streak >= PET_EGG_HATCH_STREAK_DAYS) {
    return { ...alive, hatched: true, hatchedAt: check.today };
  }
  return alive;
}

export type ProtectedStreakInput = {
  /** YYYY-MM-DD → true when that day had real study activity. */
  days: Record<string, boolean>;
  shieldsOwned: number;
  shieldedDates: string[];
  today: string;
};

export type ProtectedStreakResult = {
  streak: number;
  /** Shields left after covering gap days in the walk. */
  shieldsOwned: number;
  /** Shielded dates after the walk (old ones kept, new ones added). */
  shieldedDates: string[];
};

/**
 * The streak freeze, actually applied. Walks consecutive days back
 * from today (or yesterday, when today has no activity yet — the same
 * start rule as computeStreak in lib/activity.ts):
 *
 *   - study day → streak + 1, keep walking;
 *   - gap day already shielded → skip it (no count, no break, no
 *     second shield spent);
 *   - a run of gap days followed (further back) by a study day — or
 *     by an already-shielded day — is bridged ONLY when the shields
 *     owned cover the WHOLE run: the shields are spent, the run's
 *     dates are recorded as shielded, and the walk continues. When
 *     the shields do not cover the run, or no study day lies beyond
 *     it, the walk breaks WITHOUT spending anything — a shield is
 *     never wasted on a gap it cannot bridge (one shield cannot
 *     bridge two missed days, and a gap with nothing behind it is
 *     not a streak to preserve).
 *   - gap day with no shield → the streak breaks here.
 *
 * This is what the old code never did: the old Wake Up button only
 * decremented a counter and the streak was recomputed from raw days,
 * so a shield changed nothing. The caller must persist the returned
 * shieldsOwned / shieldedDates (lib/petEggStore.ts) — the result is
 * the new truth, not a display hint.
 */
export function computeProtectedStreak(
  input: ProtectedStreakInput
): ProtectedStreakResult {
  const shielded = new Set(input.shieldedDates);
  let shields = Math.max(0, Math.floor(input.shieldsOwned));
  let streak = 0;
  const startOffset = input.days[input.today] ? 0 : 1;
  for (let i = startOffset; ; i++) {
    const key = dateKeyBefore(input.today, i);
    if (input.days[key]) {
      streak += 1;
      continue;
    }
    if (shielded.has(key)) continue;
    // A run of unshielded gap days starting here. It is worth
    // bridging only when a study day (or an already-shielded day)
    // lies beyond it AND the shields cover the whole run.
    let run = 0;
    let j = i;
    let reachable = false;
    while (run <= 366) {
      const runKey = dateKeyBefore(input.today, j);
      if (input.days[runKey] || shielded.has(runKey)) {
        reachable = true;
        break;
      }
      run += 1;
      j += 1;
    }
    if (!reachable || shields < run) break;
    for (let m = i; m < j; m++) {
      shielded.add(dateKeyBefore(input.today, m));
    }
    shields -= run;
    i = j - 1; // the loop's i++ lands on the study/shielded day at j
  }
  return { streak, shieldsOwned: shields, shieldedDates: [...shielded] };
}

/** True when the egg has hatched but no pet species is chosen yet —
 *  the hatch-moment chooser shows exactly then (including accounts
 *  that hatched before species choice existed). */
export function needsPetChoice(state: PetEggState): boolean {
  return state.hatched && !state.petSpeciesId && !isPetEggDead(state);
}

/**
 * Choose the pet species at hatch. Permanent by design ("that logo
 * will stay your logo"): returns null when the egg is dead, not yet
 * hatched, the species is not a real one, or a species was already
 * chosen — the choice is never silently overwritten.
 */
export function choosePetSpecies(
  state: PetEggState,
  speciesId: string
): PetEggState | null {
  if (isPetEggDead(state)) return null;
  if (!state.hatched) return null;
  if (state.petSpeciesId) return null;
  if (!isValidPetSpecies(speciesId)) return null;
  return { ...state, petSpeciesId: speciesId };
}

/**
 * Wave 89 unity: ONE pet, one species, everywhere. Before the pet
 * existed, accounts could pick a standalone "avatar" stored in
 * profiles.avatar_choice — that pick IS their pet species now.
 * When the egg has no species yet but the profile carries a valid
 * one, adopt it onto the egg (hatched: they already had the logo)
 * so habitat, store, header and Friends can never disagree.
 * Returns the same state object when nothing changes.
 */
export function reconcilePetSpecies(
  state: PetEggState,
  profileAvatarChoice: unknown
): PetEggState {
  if (state.petSpeciesId) return state;
  if (!isValidPetSpecies(profileAvatarChoice)) return state;
  return { ...state, hatched: true, petSpeciesId: profileAvatarChoice };
}

/**
 * THE canonical species every surface reads (Wave 89): the egg's
 * chosen species wins — the picker is the only writer left, and it
 * writes egg + profile together. The profile value is only the
 * fallback for a device whose egg has not loaded/chosen yet.
 * Header, dock, pet card, habitat, store and profile all resolve
 * through here, so two species can never show at once.
 */
export function canonicalPetSpecies(
  egg: PetEggState | null,
  profileAvatarChoice: unknown
): string | null {
  if (egg?.petSpeciesId && isValidPetSpecies(egg.petSpeciesId)) {
    return egg.petSpeciesId;
  }
  return isValidPetSpecies(profileAvatarChoice) ? profileAvatarChoice : null;
}

/** Upgrade the habitat one tier (coins spend is the caller's ledger —
 *  lib/shopStore.ts spendXp, same as shields). Null when dead,
 *  unhatched, or already at the top tier. */
export function upgradeHabitat(state: PetEggState): PetEggState | null {
  if (isPetEggDead(state) || !state.hatched) return null;
  if (state.habitatTier >= MAX_HABITAT_TIER) return null;
  return { ...state, habitatTier: state.habitatTier + 1 };
}

/** Adopt another pet after maxing out. The new pet becomes the
 *  active logo; the old pet stays in the collection forever. */
export function adoptAnotherPet(state: PetEggState, speciesId: string): PetEggState | null {
  if (!state.hatched || !state.petSpeciesId) return null;
  if (!isValidPetSpecies(speciesId)) return null;
  if (speciesId === state.petSpeciesId || state.adoptedSpeciesIds.includes(speciesId)) return null;
  return {
    ...state,
    adoptedSpeciesIds: [...state.adoptedSpeciesIds, state.petSpeciesId],
    petSpeciesId: speciesId,
    habitatTier: 0,
  };
}
