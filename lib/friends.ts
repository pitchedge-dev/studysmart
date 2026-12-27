// Friend finding + sharing helpers — finding people and sending guides
// should be one tap, never a hunt for an exact username.
//
// Privacy: profiles carry NO email address (the profiles table has none),
// so every helper here can only ever surface a username + display name.
// Nothing here auto-adds anyone — sending a request still needs the other
// person to accept.

import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabase, type Profile } from "@/lib/supabase";
import {
  filterVisibleToViewer,
  isTestProfile,
  isTestUsername,
} from "@/lib/testAccounts";

const SAFE_PROFILE_COLUMNS =
  "user_id, username, display_name, avatar_choice, created_at";

/** Escape LIKE wildcards so a search term is matched literally. */
function escapeLike(value: string): string {
  return value.replace(/[%_\\]/g, (ch) => `\\${ch}`);
}

/** Wave 101: is the signed-in viewer a test account? Username
 *  pattern fallback works pre-migration 0111. Signed-out = real. */
async function viewerIsTestAccount(
  sb: NonNullable<ReturnType<typeof getSupabase>>
): Promise<boolean> {
  try {
    const { data } = await sb.auth.getUser();
    const uid = data.user?.id;
    if (!uid) return false;
    const { data: row } = await sb
      .from("profiles")
      .select("username")
      .eq("user_id", uid)
      .maybeSingle();
    return isTestUsername(
      (row as { username?: string } | null)?.username
    );
  } catch {
    return false;
  }
}

/**
 * Partial, case-insensitive username search (prefix or substring).
 * Returns at most `limit` profiles, excluding `excludeIds` (yourself,
 * people you are already friends with, people with a pending request).
 * Needs at least 2 characters — a 1-letter search would match everyone.
 *
 * `onlyUserIds` (school-only friending, Dec 6): when non-null, only
 * profiles whose user id is in the list are returned — a school
 * account's search only ever sees members of its own school(s). Null
 * (the default) means unrestricted: individual accounts search everyone.
 */
export async function searchProfilesByUsername(
  query: string,
  excludeIds: string[] = [],
  limit = 8,
  onlyUserIds: string[] | null = null
): Promise<Profile[]> {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  if (onlyUserIds !== null && onlyUserIds.length === 0) return [];
  const sb = getSupabase();
  if (!sb) return [];
  const applyScope = <T extends { in: (col: string, vals: string[]) => T }>(
    queryBuilder: T
  ): T =>
    onlyUserIds !== null
      ? queryBuilder.in("user_id", onlyUserIds)
      : queryBuilder;
  const { data, error } = await applyScope(
    sb
      .from("profiles")
      .select(SAFE_PROFILE_COLUMNS)
      .ilike("username", `%${escapeLike(q)}%`)
      .order("username", { ascending: true })
      .limit(limit + excludeIds.length)
  );
  if (error) {
    // avatar_choice is migration 0034: until it is applied live the
    // column does not exist — retry without it so search still works,
    // with initials as the fallback.
    if (
      error.code === "42703" ||
      /avatar_choice/i.test(error.message ?? "")
    ) {
      const retry = await applyScope(
        sb
          .from("profiles")
          .select("user_id, username, display_name, created_at")
          .ilike("username", `%${escapeLike(q)}%`)
          .order("username", { ascending: true })
          .limit(limit + excludeIds.length)
      );
      if (retry.error) {
        console.error("[friends] username search failed:", retry.error.message);
        return [];
      }
      const excluded = new Set(excludeIds);
      return filterVisibleToViewer(
        ((retry.data as Profile[]) ?? []).filter(
          (p) => !excluded.has(p.user_id)
        ),
        await viewerIsTestAccount(sb)
      ).slice(0, limit);
    }
    console.error("[friends] username search failed:", error.message);
    return [];
  }
  const excluded = new Set(excludeIds);
  // Wave 101: test accounts are invisible across the boundary —
  // a real student searching "test" never sees test101, and a test
  // account searching never sees real students.
  return filterVisibleToViewer(
    ((data as Profile[]) ?? []).filter((p) => !excluded.has(p.user_id)),
    await viewerIsTestAccount(sb)
  ).slice(0, limit);
}

// ---------------------------------------------------------------------------
// School-only friending (Dec 6, Wave 9 item 1; user: "for schools you
// can only friend people within your school").
//
// Rule: a friend request is allowed only when the two people share an
// approved school membership (same school_id), OR when either person
// has no approved school membership at all (an individual /
// non-school account — those keep friending anyone). Pending or
// rejected memberships do not count: until a membership is approved
// the user is not yet a member of that school.
//
// The rule is enforced server-side in /api/friends/request and
// /api/friends/respond (canFriend + checkFriendshipAllowed below);
// the search / suggestions / group-chat / send-to-friend surfaces
// only ever OFFER same-school people to a school account, so the
// restriction is visible before anyone taps anything.
//
// Grandfathering: NOTHING here deletes, declines, or hides an
// existing friendship. Accepted rows stay accepted whatever schools
// their two people are in now — the rule only gates NEW requests
// (send + accept). The sharing surfaces (group chats, send-to-friend
// chips) filter to same-school friends, which is a display filter on
// those surfaces, not a deletion of the friendship.
// ---------------------------------------------------------------------------

/** Message shown when the school rule blocks a request / accept. */
export const CROSS_SCHOOL_FRIEND_MESSAGE =
  "School accounts can only friend people in their own school.";

/**
 * Wave 29 Job E — the ONE empty state for friend search, shared by
 * the live (partial) search and the exact Search-button lookup, so
 * a search that finds nobody always says so in the same plain
 * words. It deliberately never claims the account does not exist:
 * a school-scoped search hides outside-school accounts that do
 * exist, so for a school account it says the search only covers
 * the caller's school instead. Wave 30 Job D adds `staffRestricted`:
 * the Staff Lounge search covers staff only, so it says so instead
 * of claiming the person is not in the school.
 */
export function friendSearchEmptyMessage(
  query: string,
  schoolRestricted: boolean,
  staffRestricted = false
): string {
  const base = `No results found for "${query}". Try a different name or username.`;
  if (staffRestricted)
    return `${base} Only staff in your school can be found here.`;
  return schoolRestricted
    ? `${base} Only people in your school can be found here.`
    : base;
}

/**
 * Wave 32 Job F — the friends list's render state, mirroring
 * lib/groupChats.ts groupChatsListState (same class, same fix):
 * "loading" while the first (or any) load is in flight, "empty"
 * only after a load completed with zero friends, "list"
 * otherwise. The empty state is earned by a completed load, never
 * assumed from a zero count — the count is zero before the first
 * load has even started, and rendering the empty state then is
 * the "Your friends (0) / No friends yet" flash.
 */
export type FriendsListState = "loading" | "empty" | "list";

export function friendsListState(
  loading: boolean,
  friendCount: number,
): FriendsListState {
  if (loading) return "loading";
  return friendCount === 0 ? "empty" : "list";
}

/**
 * Pure school rule: may these two people become friends?
 * `actorSchoolIds` / `otherSchoolIds` are each person's APPROVED
 * school_memberships school ids (empty = individual account).
 * Allowed when either side has no school, or when they share one.
 */
export function canFriend(
  actorSchoolIds: string[],
  otherSchoolIds: string[]
): boolean {
  if (actorSchoolIds.length === 0 || otherSchoolIds.length === 0) return true;
  const other = new Set(otherSchoolIds);
  return actorSchoolIds.some((id) => other.has(id));
}

/** True when this user is school-restricted (has an approved school). */
export function isSchoolRestricted(schoolIds: string[]): boolean {
  return schoolIds.length > 0;
}

/**
 * Pure filter for a profile list: keep only members of the caller's
 * school(s). `sameSchoolIds === null` means the caller is an
 * individual account — unrestricted, the list passes through.
 * Used for suggestions and any other profile list a school account
 * is offered (search goes through the `onlyUserIds` query filter
 * instead, so the limit is spent on in-school matches only).
 */
export function filterProfilesToSchoolMembers(
  profiles: Profile[],
  sameSchoolIds: ReadonlySet<string> | null
): Profile[] {
  if (sameSchoolIds === null) return profiles;
  return profiles.filter((p) => sameSchoolIds.has(p.user_id));
}

/**
 * Pure filter for the friend entries handed to the sharing surfaces
 * (GroupChats member picker, YourGuides send-to-friend dropdown via
 * onFriendsChanged). A school account only ever offers same-school
 * friends there; an individual account offers all accepted friends.
 * Entries with no loaded profile are dropped for school accounts —
 * their school cannot be verified, so they fail closed — and kept
 * for individual accounts. This never touches the friendship rows:
 * the Friends section's own "Your friends" list is unfiltered.
 */
export function filterShareableFriends<T extends { profile: Profile | null }>(
  entries: T[],
  sameSchoolIds: ReadonlySet<string> | null
): T[] {
  if (sameSchoolIds === null) return entries;
  return entries.filter(
    (e) => e.profile !== null && sameSchoolIds.has(e.profile.user_id)
  );
}

/**
 * Approved school ids for one user. `client` defaults to the browser
 * anon client (RLS lets a user read their own membership rows); the
 * API routes pass the service-role client, which sees every row.
 * Only "approved" counts — pending / rejected are not membership.
 */
export async function listApprovedSchoolIdsForUser(
  userId: string,
  client?: SupabaseClient
): Promise<string[]> {
  const sb = client ?? getSupabase();
  if (!sb) return [];
  const { data, error } = await sb
    .from("school_memberships")
    .select("school_id")
    .eq("user_id", userId)
    .eq("status", "approved");
  if (error) {
    console.error("[friends] list school ids failed:", error.message);
    return [];
  }
  return [
    ...new Set(
      ((data ?? []) as Array<{ school_id: string }>).map((r) => r.school_id)
    ),
  ];
}

/**
 * Approved member user ids of one school. The browser client can
 * read this only for a school the caller belongs to (the "Members
 * can view their school roster" policy, migration 0016); the API
 * routes pass the service-role client instead.
 */
export async function listApprovedMemberIdsForSchool(
  schoolId: string,
  client?: SupabaseClient
): Promise<string[]> {
  const sb = client ?? getSupabase();
  if (!sb) return [];
  const { data, error } = await sb
    .from("school_memberships")
    .select("user_id")
    .eq("school_id", schoolId)
    .eq("status", "approved");
  if (error) {
    console.error("[friends] list school members failed:", error.message);
    return [];
  }
  return [
    ...new Set(
      ((data ?? []) as Array<{ user_id: string }>).map((r) => r.user_id)
    ),
  ];
}

/**
 * The user ids a school account may friend: the caller plus every
 * approved member of every school the caller is an approved member
 * of. Returns null for an individual account (no approved school) —
 * unrestricted, no filtering. Callers treat null as "show everyone".
 */
export async function listSameSchoolUserIds(
  userId: string
): Promise<Set<string> | null> {
  const schoolIds = await listApprovedSchoolIdsForUser(userId);
  if (schoolIds.length === 0) return null;
  const ids = new Set<string>([userId]);
  for (const schoolId of schoolIds) {
    for (const id of await listApprovedMemberIdsForSchool(schoolId)) {
      ids.add(id);
    }
  }
  return ids;
}

/**
 * Server-side enforcement (called by /api/friends/* with a client
 * that can see both users' memberships — the service-role client in
 * production/preview). Returns { allowed } under the pure canFriend
 * rule; the route turns a false into the 403 + message.
 */
export async function checkFriendshipAllowed(
  requesterId: string,
  addresseeId: string,
  client: SupabaseClient
): Promise<{ allowed: boolean }> {
  const [requesterSchools, addresseeSchools, flags] = await Promise.all([
    listApprovedSchoolIdsForUser(requesterId, client),
    listApprovedSchoolIdsForUser(addresseeId, client),
    client
      .from("profiles")
      .select("user_id, username")
      .in("user_id", [requesterId, addresseeId]),
  ]);
  // Wave 101: real <-> test friend requests are blocked server-side
  // (send + accept both come through here); test <-> test still works.
  const rows = (flags.data ?? []) as Array<{
    user_id: string;
    username?: string | null;
  }>;
  const byId = new Map(rows.map((r) => [r.user_id, r]));
  const requesterIsTest = isTestProfile(byId.get(requesterId));
  const addresseeIsTest = isTestProfile(byId.get(addresseeId));
  if (requesterIsTest !== addresseeIsTest) return { allowed: false };
  return { allowed: canFriend(requesterSchools, addresseeSchools) };
}

// ---------------------------------------------------------------------------
// API-route client wrappers — friend requests go through
// /api/friends/* so the school rule is enforced server-side, not just
// by hiding names in the UI. The caller's session token is sent with
// the request; the route verifies it belongs to the caller before it
// reads any membership or touches the friendships table. Declining
// needs no school check and still uses respondToFriendRequest in
// lib/supabase.ts directly.
// ---------------------------------------------------------------------------

async function getSessionAccessToken(): Promise<string | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data } = await sb.auth.getSession();
    return data.session?.access_token ?? null;
  } catch {
    return null;
  }
}

/** Send a friend request through /api/friends/request (server-enforced). */
export async function sendFriendRequestChecked(
  requesterId: string,
  addresseeId: string
): Promise<{ ok: boolean; message?: string }> {
  if (requesterId === addresseeId)
    return { ok: false, message: "You cannot friend yourself." };
  const accessToken = await getSessionAccessToken();
  if (!accessToken)
    return { ok: false, message: "Sign in again to send friend requests." };
  let res: Response;
  try {
    res = await fetch("/api/friends/request", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requesterId, addresseeId, accessToken }),
    });
  } catch {
    return { ok: false, message: "Could not send the request. Try again." };
  }
  const body: unknown = await res.json().catch(() => null);
  const message =
    body && typeof body === "object" && typeof (body as { message?: unknown }).message === "string"
      ? (body as { message: string }).message
      : "Could not send the request. Try again.";
  return { ok: res.ok && (body as { ok?: unknown })?.ok === true, message };
}

/**
 * Answer a friend request through /api/friends/respond. Accepting
 * re-checks the school rule server-side (a request sent before the
 * rule, or after a school change, cannot be accepted across schools);
 * declining just deletes the row, as before.
 */
export async function respondToFriendRequestChecked(
  friendshipId: string,
  accept: boolean
): Promise<{ ok: boolean; message?: string }> {
  const accessToken = await getSessionAccessToken();
  if (!accessToken)
    return { ok: false, message: "Sign in again to answer friend requests." };
  let res: Response;
  try {
    res = await fetch("/api/friends/respond", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ friendshipId, accept, accessToken }),
    });
  } catch {
    return { ok: false, message: "Could not answer the request. Try again." };
  }
  const body: unknown = await res.json().catch(() => null);
  const message =
    body && typeof body === "object" && typeof (body as { message?: unknown }).message === "string"
      ? (body as { message: string }).message
      : "Could not answer the request. Try again.";
  return { ok: res.ok && (body as { ok?: unknown })?.ok === true, message };
}

// ---------------------------------------------------------------------------
// Recently opened authors (local only — no table, no server call).
// When you open someone's published guide in Browse, their author id is
// remembered here so Friends can suggest "people whose guides you opened".
// Only user ids are stored — no names, no emails.
// ---------------------------------------------------------------------------

const OPENED_AUTHORS_KEY = "studysmart-opened-authors";
const MAX_OPENED_AUTHORS = 10;

export function recordOpenedAuthor(authorId: string): void {
  try {
    if (typeof window === "undefined" || !authorId) return;
    const prev = loadOpenedAuthorIds().filter((id) => id !== authorId);
    const next = [authorId, ...prev].slice(0, MAX_OPENED_AUTHORS);
    window.localStorage.setItem(OPENED_AUTHORS_KEY, JSON.stringify(next));
  } catch {
    // localStorage unavailable — suggestions just lose this signal.
  }
}

export function loadOpenedAuthorIds(): string[] {
  try {
    if (typeof window === "undefined") return [];
    const raw = window.localStorage.getItem(OPENED_AUTHORS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is string => typeof id === "string");
  } catch {
    return [];
  }
}

/** Avatar initials from a display name ("Ada Lovelace" -> "AL"). */
export function initialsFor(displayName: string | null | undefined): string {
  const parts = (displayName ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}
