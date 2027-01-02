"use client";

import { useEffect, useRef, useState } from "react";
import {
  Check,
  Loader2,
  Search,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import {
  getProfileByUsername,
  getProfilesByIds,
  listFriendships,
  listMyFavorites,
  listSharedWithMe,
  removeFriend,
  type AppUser,
  type FriendshipRow,
  type Profile,
} from "@/lib/supabase";
import {
  CROSS_SCHOOL_FRIEND_MESSAGE,
  filterProfilesToSchoolMembers,
  filterShareableFriends,
  friendSearchEmptyMessage,
  friendsListState,
  listSameSchoolUserIds,
  loadOpenedAuthorIds,
  respondToFriendRequestChecked,
  searchProfilesByUsername,
  sendFriendRequestChecked,
} from "@/lib/friends";
import Avatar from "@/components/Avatar";
import GroupChats from "./GroupChats";
import type { StaffRosterEntry } from "@/lib/staffLounge";

export type FriendEntry = {
  friendshipId: string;
  profile: Profile | null;
};

export default function Friends({
  user,
  onFriendsChanged,
  staffOnlyIds,
  roster,
  showGroupChats = true,
  variant = "all",
}: {
  user: AppUser;
  onFriendsChanged: (friends: FriendEntry[]) => void;
  /**
   * Wave 30 Job D — Staff Lounge scope. When non-null, this Friends
   * section runs staff-only: search, suggestions, the friends list
   * and the group-chat picks only ever offer the user ids in this
   * set (the school's approved teachers / admins / tech staff —
   * never students, never other schools). Undefined = the plain
   * Friends page: the school scope from listSameSchoolUserIds.
   */
  staffOnlyIds?: ReadonlySet<string> | null;
  /**
   * Wave 30 Job D — the staff roster to show above the friends
   * list (Staff Lounge only). Null / undefined = no roster section.
   * Each row reuses the same Add-friend / status logic as search
   * results; entries without a profile show an honest note and no
   * Add button, never an invented name.
   */
  roster?: StaffRosterEntry[] | null;
  /** Wave 95: Friends hub gives group chats their own Messages
      screen, so the people screen hides the embedded copy. */
  showGroupChats?: boolean;
  /** Wave 120: "people" = your friends + requests only;
      "invite" = search people's names and friend them only.
      "all" = legacy combined (Staff Lounge). */
  variant?: "all" | "people" | "invite";
}) {
  const [rows, setRows] = useState<FriendshipRow[]>([]);
  const [profiles, setProfiles] = useState<Record<string, Profile>>({});
  // Wave 32 Job F — loading starts TRUE (was false): the first
  // paint happens before the mount effect's first list load runs,
  // and with false + zero rows it rendered "Your friends (0) /
  // No friends yet" for an account that has friends — the same
  // class as the Wave 31 group-chats fix (loading initialised
  // false). The list renders through friendsListState below:
  // empty only after a completed load with zero friends.
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  /** Live partial-search matches (up to 8) — not just one exact hit. */
  const [results, setResults] = useState<Profile[]>([]);
  const [searchMessage, setSearchMessage] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [dmRequest, setDmRequest] = useState<{ friendId: string; friendName: string; nonce: number } | null>(null);
  /** Wave 30 Job A — the sent request gets a LARGE, BOLD popup, not a
   *  small notice: the recipient's profile (avatar + name) so the
   *  modal can say who the request went to. null = no popup showing. */
  const [sentPopup, setSentPopup] = useState<Profile | null>(null);
  /** People you may know: { profile, reason } — never built from emails. */
  const [suggestions, setSuggestions] = useState<
    { profile: Profile; reason: string }[]
  >([]);
  /** User ids a request was just sent to (shows "Request sent"). */
  const [sentIds, setSentIds] = useState<Set<string>>(new Set());
  /**
   * School scope (school-only friending, Dec 6): the user ids this
   * account may friend — the caller plus every approved member of
   * every school the caller is an approved member of. null = the
   * caller is an individual account (no approved school), unrestricted.
   * Loaded once per user; the single-flight ref below means search /
   * suggestions never run unrestricted while the scope is still
   * loading — they wait for it instead.
   */
  const [schoolScope, setSchoolScope] = useState<{
    loaded: boolean;
    sameSchoolIds: Set<string> | null;
  }>({ loaded: false, sameSchoolIds: null });
  const schoolScopePromiseRef = useRef<Promise<{
    loaded: boolean;
    sameSchoolIds: Set<string> | null;
  }> | null>(null);
  /**
   * Wave 29 Job E — generation counter for friend search. The
   * debounced live search and the exact Search-button lookup run
   * concurrently (type, then hit Enter inside the 300 ms debounce),
   * and without this the one that resolves LAST wins: a stale live
   * search resolving late could wipe the exact search's results and
   * message, leaving an empty search with no feedback at all. Only
   * the latest search may write results / message / spinner state.
   */
  const searchSeqRef = useRef(0);

  async function getSchoolScope(): Promise<{
    loaded: boolean;
    sameSchoolIds: Set<string> | null;
  }> {
    if (schoolScopePromiseRef.current) return schoolScopePromiseRef.current;
    const p = (async () => {
      const ids = await listSameSchoolUserIds(user.id);
      const scope = { loaded: true, sameSchoolIds: ids };
      setSchoolScope(scope);
      return scope;
    })();
    schoolScopePromiseRef.current = p;
    return p;
  }

  async function refresh(
    scopeArg?: { loaded: boolean; sameSchoolIds: Set<string> | null }
  ) {
    const scope = scopeArg ?? (await getSchoolScope());
    setLoading(true);
    let list: FriendshipRow[] | null = null;
    try {
      list = await listFriendships(user.id);
      setRows(list);
      const ids = list.flatMap((r) => [r.requester_id, r.addressee_id]);
      const found = await getProfilesByIds([...new Set(ids)]);
      const byId: Record<string, Profile> = {};
      for (const p of found) byId[p.user_id] = p;
      setProfiles(byId);
      const accepted = list
        .filter((r) => r.status === "accepted")
        .map((r) => ({
          friendshipId: r.id,
          profile:
            byId[r.requester_id === user.id ? r.addressee_id : r.requester_id] ??
            null,
        }));
      // Sharing surfaces (GroupChats picker, YourGuides send-to-friend
      // dropdown) only ever offer same-school friends to a school
      // account. Until the scope has loaded, offer nothing — fail
      // closed, never an unrestricted list. The "Your friends" list
      // below is NOT filtered: grandfathered friendships stay visible.
      // Staff Lounge (Wave 30 Job D): when staffOnlyIds is set, the
      // staff set IS the scope — it is already loaded by the parent,
      // so there is nothing to wait for, and it never includes
      // students.
      const shareScope = staffOnlyIds ?? scope.sameSchoolIds;
      onFriendsChanged(
        staffOnlyIds != null
          ? filterShareableFriends(accepted, staffOnlyIds)
          : scope.loaded
            ? filterShareableFriends(accepted, shareScope)
            : []
      );
    } finally {
      // Wave 32 Job F — the load always settles: a throw mid-load
      // must never strand the list on "Loading…" (with loading
      // starting true now, the old code's missing finally would
      // strand it there instead of on the false empty state).
      setLoading(false);
    }
    if (list) void loadSuggestions(list, scope);
  }

  /**
   * "People you may know" — built only from things you already did in
   * the app: authors of guides you favorited, people who shared a guide
   * with you, and authors of published guides you opened. Never email,
   * never strangers at random. People you already friended (or already
   * have a pending request with) are left out.
   */
  async function loadSuggestions(
    list: FriendshipRow[],
    scope: { loaded: boolean; sameSchoolIds: Set<string> | null }
  ) {
    const known = new Set<string>([user.id]);
    for (const r of list) {
      known.add(r.requester_id);
      known.add(r.addressee_id);
    }
    const [favs, withMe] = await Promise.all([
      listMyFavorites(user.id),
      listSharedWithMe(user.id),
    ]);
    const reasonById = new Map<string, string>();
    for (const s of withMe) {
      if (!known.has(s.sender_id))
        reasonById.set(s.sender_id, "Shared a guide with you");
    }
    for (const f of favs) {
      if (!known.has(f.user_id) && !reasonById.has(f.user_id))
        reasonById.set(f.user_id, "You favorited their guide");
    }
    for (const id of loadOpenedAuthorIds()) {
      if (!known.has(id) && !reasonById.has(id))
        reasonById.set(id, "You opened their guide");
    }
    const ids = [...reasonById.keys()].slice(0, 6);
    if (ids.length === 0) {
      setSuggestions([]);
      return;
    }
    const found = await getProfilesByIds(ids);
    // School accounts only ever see same-school suggestions.
    // Staff Lounge (Wave 30 Job D): staffOnlyIds narrows that
    // further to staff — a suggestion is never a student.
    setSuggestions(
      filterProfilesToSchoolMembers(
        found,
        staffOnlyIds ?? scope.sameSchoolIds
      ).map((p) => ({
        profile: p,
        reason: reasonById.get(p.user_id) ?? "",
      }))
    );
  }

  useEffect(() => {
    schoolScopePromiseRef.current = null;
    setSchoolScope({ loaded: false, sameSchoolIds: null });
    // Wave 32 Job F — a new user never sees the previous account's
    // rows (or their zero count) while the new load runs: clear the
    // list and re-arm loading before the scope await, which
    // refresh() below only sets after it resolves.
    setRows([]);
    setProfiles({});
    setSuggestions([]);
    setLoading(true);
    void (async () => {
      const scope = await getSchoolScope();
      await refresh(scope);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user.id]);

  const incoming = rows.filter(
    (r) => r.status === "pending" && r.addressee_id === user.id
  );
  const outgoing = rows.filter(
    (r) => r.status === "pending" && r.requester_id === user.id
  );
  const accepted = rows.filter((r) => r.status === "accepted");

  function otherProfile(row: FriendshipRow): Profile | null {
    const otherId =
      row.requester_id === user.id ? row.addressee_id : row.requester_id;
    return profiles[otherId] ?? null;
  }

  /** Accepted friends as FriendEntry rows — what GroupChats picks from.
   *  School accounts only ever pick same-school friends there (the
   *  same filter as the send-to-friend dropdown); until the scope has
   *  loaded, nothing is offered. Grandfathered cross-school friends
   *  still show in "Your friends" below — they just cannot be added
   *  to a new group. Staff Lounge (Wave 30 Job D): staffOnlyIds
   *  narrows the picks to staff — a student can never be picked
   *  into a lounge group, and the staff set needs no scope load. */
  const acceptedEntries: FriendEntry[] = (
    staffOnlyIds != null
      ? filterShareableFriends(
          accepted.map((row) => ({
            friendshipId: row.id,
            profile: otherProfile(row),
          })),
          staffOnlyIds
        )
      : schoolScope.loaded
        ? filterShareableFriends(
            accepted.map((row) => ({
              friendshipId: row.id,
              profile: otherProfile(row),
            })),
            schoolScope.sameSchoolIds
          )
        : []
  );

  /** One-tap add from any result/suggestion row. Goes through
   *  /api/friends/request, which enforces the school rule
   *  server-side — a school account cannot request someone outside
   *  its school even if the name was reached another way. Requests
   *  still need the other person to accept. */
  async function addFriend(profile: Profile) {
    const res = await sendFriendRequestChecked(user.id, profile.user_id);
    if (res.ok) {
      // Wave 30 Job A — a BIG, BOLD popup, not the small notice: the
      // request went to this person, with their avatar + name.
      setSentPopup(profile);
      setSentIds((prev) => new Set(prev).add(profile.user_id));
      setResults((prev) => prev.filter((p) => p.user_id !== profile.user_id));
      setSuggestions((prev) =>
        prev.filter((s) => s.profile.user_id !== profile.user_id)
      );
      refresh();
    } else {
      setNotice(res.message ?? "Could not send the request.");
    }
  }

  /** Live partial search: type a few letters, get matching usernames.
   *  A school account only ever sees its own school's members. */
  async function runSearch(query: string) {
    const name = query.trim().toLowerCase();
    if (name.length < 2) {
      setResults([]);
      setSearchMessage(
        name.length === 1 ? "Type at least 2 letters to search." : null
      );
      return;
    }
    const seq = ++searchSeqRef.current;
    // A new search clears the previous empty-state message at once —
    // it must not linger under "Searching…" while the new search runs.
    setSearchMessage(null);
    setSearching(true);
    const scope = await getSchoolScope();
    if (searchSeqRef.current !== seq) return;
    // Staff Lounge (Wave 30 Job D): the staff set overrides the
    // school scope — search only ever sees staff, never students.
    const searchScope = staffOnlyIds ?? scope.sameSchoolIds;
    const found = await searchProfilesByUsername(
      name,
      [],
      8,
      searchScope ? [...searchScope] : null
    );
    if (searchSeqRef.current !== seq) return;
    setSearching(false);
    setResults(found);
    setSearchMessage(
      found.length === 0
        ? friendSearchEmptyMessage(
            name,
            searchScope !== null,
            staffOnlyIds != null
          )
        : null
    );
  }

  // Debounced live search while typing (exact lookup kept as a
  // fallback for the rare case the partial list misses someone).
  useEffect(() => {
    const t = setTimeout(() => void runSearch(search), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  function statusOf(profile: Profile): "self" | "friend" | "pending" | "add" {
    if (profile.user_id === user.id) return "self";
    const row = rows.find(
      (r) =>
        (r.requester_id === profile.user_id &&
          r.addressee_id === user.id) ||
        (r.addressee_id === profile.user_id && r.requester_id === user.id)
    );
    if (!row) return "add";
    return row.status === "accepted" ? "friend" : "pending";
  }

  async function doSearch() {
    const name = search.trim().toLowerCase();
    if (!name) return;
    const seq = ++searchSeqRef.current;
    setSearching(true);
    setSearchMessage(null);
    setResults([]);
    const found = await getProfileByUsername(name);
    if (searchSeqRef.current !== seq) return;
    setSearching(false);
    if (!found) {
      const scope = await getSchoolScope();
      if (searchSeqRef.current !== seq) return;
      setSearchMessage(
        friendSearchEmptyMessage(
          name,
          (staffOnlyIds ?? scope.sameSchoolIds) !== null,
          staffOnlyIds != null
        )
      );
      return;
    }
    if (found.user_id === user.id) {
      setSearchMessage("That is your own account.");
      return;
    }
    // Exact lookup bypasses the live-search scope filter, so check
    // the school rule here too — a school account may not request
    // someone outside its school, even by exact username.
    const scope = await getSchoolScope();
    if (searchSeqRef.current !== seq) return;
    // Staff Lounge (Wave 30 Job D): the exact lookup is checked
    // against the staff set, not the whole school — a student found
    // by exact username is still out of scope here.
    const exactScope = staffOnlyIds ?? scope.sameSchoolIds;
    if (
      exactScope !== null &&
      !exactScope.has(found.user_id)
    ) {
      setSearchMessage(CROSS_SCHOOL_FRIEND_MESSAGE);
      return;
    }
    setResults([found]);
  }

  /**
   * Wave 30 Job D — the friends list the lounge shows. The plain
   * Friends page shows every accepted friendship (grandfathered
   * cross-school friends stay visible); the Staff Lounge shows
   * only staff friendships — a student friend never appears here,
   * and a row whose profile failed to load is dropped rather than
   * shown unverified (fail closed, same as filterShareableFriends).
   */
  const visibleAccepted: FriendshipRow[] =
    staffOnlyIds == null
      ? accepted
      : accepted.filter((row) => {
          const other = otherProfile(row);
          return other !== null && staffOnlyIds.has(other.user_id);
        });

  // Wave 32 Job F — computed once: loading / empty / list (see the
  // helper's contract — the empty state is only earned by a
  // completed load with zero friends). The heading count is honest
  // only after a load too: while loading it shows no count, never
  // "(0)" for an account whose friends have not loaded yet.
  const listState = friendsListState(loading, visibleAccepted.length);

  return (
    <div className="card p-5 sm:p-6">
      <h2 className="flex items-center gap-2 text-lg font-extrabold tracking-tight">
        <Users className="h-5 w-5 text-brand-600" />{" "}
        {staffOnlyIds != null ? "Staff friends" : variant === "invite" ? "Invite a friend" : variant === "people" ? "My friends" : "Friends"}
      </h2>
      <p className="mt-1 text-sm text-ink-400">
        {staffOnlyIds != null ? (
          <>
            Find staff by username — emails are never shown. Only staff
            in your school (teachers, admins, and tech staff) can be
            friended here, and only accepted staff friends can receive
            messages from you.
          </>
        ) : (
          <>
            Search for someone by name or username and send them a friend request — emails are never shown. Only accepted
            friends can receive guides from you.
          </>
        )}
        {schoolScope.loaded && schoolScope.sameSchoolIds !== null && (
          <>
            {" "}
            Your school account can only friend people in your school.
          </>
        )}
      </p>
      {notice && <p className="feedback-neutral mt-3">{notice}</p>}

      {/* Wave 30 Job A — an incoming request is IMPOSSIBLE TO MISS:
          a large, bold card at the top of the Friends page (above the
          search), with a big avatar, the sender's name in large bold
          type, and big Accept / Decline buttons. Same respond flow as
          before — respondToFriendRequestChecked, server-enforced. */}
      {incoming.length > 0 && (
        <div className="mt-4 space-y-3" role="alert" aria-label="New friend requests">
          {incoming.map((row) => {
            const p = otherProfile(row);
            return (
              <div
                key={row.id}
                className="rounded-3xl border-2 border-brand-500 bg-brand-50 p-5 shadow-lg"
              >
                <p className="flex items-center gap-2 text-xl font-extrabold tracking-tight text-ink-900">
                  <UserPlus className="h-6 w-6 text-brand-600" /> New friend request!
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-4">
                  <Avatar
                    displayName={p?.display_name}
                    avatarChoice={p?.avatar_choice ?? null}
                    size={56}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-lg font-extrabold text-ink-900">
                      {p?.display_name ?? "Someone"}
                    </p>
                    {p?.username ? (
                      <p className="text-base font-bold text-ink-500">
                        @{p.username}
                      </p>
                    ) : null}
                    <p className="mt-0.5 text-base font-semibold text-ink-700">
                      wants to be your friend.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        // Accept re-checks the school rule server-side:
                        // a cross-school request can never become a
                        // friendship. A blocked accept leaves the row
                        // pending — the recipient can still decline it.
                        const res = await respondToFriendRequestChecked(
                          row.id,
                          true
                        );
                        if (res.ok) {
                          setNotice("Friend request accepted.");
                          refresh();
                        } else {
                          setNotice(
                            res.message ?? "Could not accept the request."
                          );
                          refresh();
                        }
                      }}
                      className="btn-primary px-5 py-3 text-base font-bold"
                    >
                      <Check className="h-5 w-5" /> Accept
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await respondToFriendRequestChecked(
                          row.id,
                          false
                        );
                        if (!res.ok) {
                          setNotice(
                            res.message ?? "Could not decline the request."
                          );
                        }
                        refresh();
                      }}
                      className="btn-ghost px-5 py-3 text-base font-bold"
                    >
                      <X className="h-5 w-5" /> Decline
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {variant !== "people" && (<>
      <div className="mt-4 flex flex-wrap gap-2">
        <div className="relative min-w-0 flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") doSearch();
            }}
            placeholder="Search by username…"
            className="input pl-9"
          />
        </div>
        <button
          type="button"
          onClick={doSearch}
          disabled={searching || !search.trim()}
          className="btn-primary px-4"
        >
          {searching && <Loader2 className="h-4 w-4 animate-spin" />}
          Search
        </button>
      </div>
      {searching && (
        <p className="mt-3 flex items-center gap-2 text-sm text-ink-400">
          <Loader2 className="h-4 w-4 animate-spin" /> Searching…
        </p>
      )}
      {searchMessage && (
        <p className="feedback-neutral mt-3">{searchMessage}</p>
      )}
      {results.length > 0 && (
        <div className="mt-3 space-y-2">
          {results.map((profile) => {
            const status = statusOf(profile);
            const sent = sentIds.has(profile.user_id);
            return (
              <div
                key={profile.user_id}
                className="flex flex-wrap items-center gap-3 rounded-2xl border border-ink-100 bg-white p-3 shadow-sm"
              >
                <Avatar
                  displayName={profile.display_name}
                  avatarChoice={profile.avatar_choice ?? null}
                  size={36}
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-bold text-ink-900">
                    {profile.display_name}
                  </p>
                  <p className="text-xs font-medium text-ink-400">
                    @{profile.username}
                  </p>
                </div>
                {status === "self" ? (
                  <span className="text-xs font-semibold text-ink-400">
                    That&apos;s you
                  </span>
                ) : status === "friend" ? (
                  <span className="text-xs font-semibold text-emerald-600">
                    Already friends
                  </span>
                ) : status === "pending" || sent ? (
                  <span className="text-xs font-semibold text-ink-400">
                    Request sent
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => void addFriend(profile)}
                    className="btn-primary px-3 py-2 text-sm"
                  >
                    <UserPlus className="h-4 w-4" /> Add friend
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Wave 30 Job D — Staff Lounge roster: every approved staff
          member of the school (teachers, admins, tech staff — never
          students). Each row reuses the same Add-friend / status
          logic as search results, so a request sent here goes
          through the same server-checked sendFriendRequestChecked.
          Entries without a profile show an honest note and no Add
          button — never an invented name. */}
      {roster != null && (
        <div className="mt-5">
          <h3 className="text-sm font-bold tracking-tight">
            Staff in your school ({roster.length})
          </h3>
          <p className="mt-0.5 text-xs text-ink-400">
            Teachers, admins, and tech staff — students are not listed
            here.
          </p>
          {roster.length === 0 ? (
            <p className="mt-2 text-sm text-ink-500">
              No other staff members found yet — new staff appear here
              once their school membership is approved.
            </p>
          ) : (
            <div className="mt-2 space-y-2">
              {roster.map((entry) => {
                const p = entry.profile;
                if (!p) {
                  return (
                    <div
                      key={entry.userId}
                      className="flex flex-wrap items-center gap-3 rounded-2xl border border-ink-100 bg-white p-3 shadow-sm"
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-ink-100 text-sm font-extrabold text-ink-500">
                        ?
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-bold text-ink-900">
                          {entry.roleLabel}
                        </p>
                        <p className="text-xs font-medium text-ink-400">
                          No profile yet — they need to sign in once to
                          appear here.
                        </p>
                      </div>
                    </div>
                  );
                }
                const status = statusOf(p);
                const sent = sentIds.has(p.user_id);
                return (
                  <div
                    key={entry.userId}
                    className="flex flex-wrap items-center gap-3 rounded-2xl border border-ink-100 bg-white p-3 shadow-sm"
                  >
                    <a href={`/profile/${p.username}`} aria-label={`View ${p.display_name}'s profile`}
                      className="shrink-0 transition-transform duration-300 hover:scale-105">
                      <Avatar
                        displayName={p.display_name}
                        avatarChoice={p.avatar_choice ?? null}
                        size={36}
                      />
                    </a>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-bold text-ink-900">
                        <a href={`/profile/${p.username}`} className="hover:text-brand-700 hover:underline">
                          {p.display_name}
                        </a>{" "}
                        <span className="font-medium text-ink-400">
                          (@{p.username})
                        </span>
                      </p>
                      <p className="text-xs font-medium text-ink-400">
                        {entry.roleLabel}
                      </p>
                    </div>
                    {status === "self" ? (
                      <span className="text-xs font-semibold text-ink-400">
                        That&apos;s you
                      </span>
                    ) : status === "friend" ? (
                      <span className="text-xs font-semibold text-emerald-600">
                        Already friends
                      </span>
                    ) : status === "pending" || sent ? (
                      <span className="text-xs font-semibold text-ink-400">
                        Request sent
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void addFriend(p)}
                        className="btn-primary px-3 py-2 text-sm"
                      >
                        <UserPlus className="h-4 w-4" /> Add friend
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {suggestions.length > 0 && (
        <div className="mt-5">
          <h3 className="text-sm font-bold tracking-tight">
            People you may know
          </h3>
          <p className="mt-0.5 text-xs text-ink-400">
            From guides you favorited, guides shared with you, and guides you
            opened — never from email.
          </p>
          <div className="mt-2 space-y-2">
            {suggestions.map(({ profile, reason }) => (
              <div
                key={profile.user_id}
                className="flex flex-wrap items-center gap-3 rounded-2xl border border-ink-100 bg-white p-3 shadow-sm"
              >
                <Avatar
                  displayName={profile.display_name}
                  avatarChoice={profile.avatar_choice ?? null}
                  size={36}
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-bold text-ink-900">
                    {profile.display_name}{" "}
                    <span className="font-medium text-ink-400">
                      (@{profile.username})
                    </span>
                  </p>
                  <p className="text-xs font-medium text-ink-400">{reason}</p>
                </div>
                {sentIds.has(profile.user_id) ? (
                  <span className="text-xs font-semibold text-ink-400">
                    Request sent
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => void addFriend(profile)}
                    className="btn-primary px-3 py-2 text-sm"
                  >
                    <UserPlus className="h-4 w-4" /> Add friend
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      </>)}

      {outgoing.length > 0 && (
        <div className="mt-5">
          <h3 className="text-sm font-bold tracking-tight">
            Requests you sent
          </h3>
          <div className="mt-2 space-y-2">
            {outgoing.map((row) => {
              const p = otherProfile(row);
              return (
                <p key={row.id} className="text-sm text-ink-600">
                  Waiting for {p?.display_name ?? "someone"}
                  {p?.username ? ` (@${p.username})` : ""} to accept.
                </p>
              );
            })}
          </div>
        </div>
      )}

      {variant !== "invite" && (
      <div className="mt-5">
        <h3 className="text-sm font-bold tracking-tight">
          {staffOnlyIds != null ? "Your staff friends" : "Your friends"}
          {listState !== "loading" && ` (${visibleAccepted.length})`}
        </h3>
        {/* Wave 32 Job F — the list renders through
            friendsListState: "loading" while the first (or any)
            load is in flight, "empty" only after a load completed
            with zero friends, "list" otherwise. The old render
            keyed the empty state on `!loading && length === 0`
            with loading starting false, so the first paint —
            before the mount effect's first list load ran —
            rendered "Your friends (0) / No friends yet" for an
            account that has friends. */}
        {listState === "loading" ? (
          <p className="mt-2 flex items-center gap-2 text-sm text-ink-400">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading…
          </p>
        ) : listState === "empty" ? (
          <div className="mt-2 rounded-2xl border border-dashed border-brand-300 bg-white/70 p-5 text-center">
            <p className="text-sm font-bold text-ink-900">
              {staffOnlyIds != null
                ? "No staff friends yet — add staff from the list above"
                : "No friends yet — your study crew will live here"}
            </p>
            <p className="mx-auto mt-1 max-w-sm text-sm leading-relaxed text-ink-500">
              {staffOnlyIds != null
                ? "Add a colleague above, or search for a staff username. Once you are friends, you can message each other and start group chats."
                : "Search for a username above to add a friend. Once you are friends, you can send each other study guides."}
            </p>
          </div>
        ) : null}
        <div className="mt-2 space-y-2">
          {visibleAccepted.map((row) => {
            const p = otherProfile(row);
            return (
              <div
                key={row.id}
                className="flex flex-wrap items-center gap-3 rounded-2xl border border-ink-100 bg-white p-3 shadow-sm"
              >
                <Avatar
                  displayName={p?.display_name}
                  avatarChoice={p?.avatar_choice ?? null}
                  size={32}
                />
                <p className="min-w-0 flex-1 text-sm font-semibold text-ink-900">
                  {p?.display_name ?? "Friend"}
                  {p?.username ? (
                    <span className="text-ink-400"> (@{p.username})</span>
                  ) : (
                    ""
                  )}
                </p>
                {p && (
                  <button
                    type="button"
                    onClick={() => {
                      setDmRequest({ friendId: p.user_id, friendName: p.display_name ?? "Friend", nonce: Date.now() });
                      window.location.hash = "#friends/messages";
                    }}
                    className="btn-primary px-3 py-2 text-sm"
                  >
                    Message
                  </button>
                )}
                <button
                  type="button"
                  onClick={async () => {
                    await removeFriend(row.id);
                    setNotice("Friend removed.");
                    refresh();
                  }}
                  className="btn-ghost text-rose-600 hover:bg-rose-50"
                >
                  <X className="h-4 w-4" /> Remove
                </button>
              </div>
            );
          })}
        </div>
      </div>

      )}

      {showGroupChats && (
        <div className="mt-6 border-t border-ink-100 pt-5">
          <GroupChats
            dmRequest={dmRequest}
            user={user}
            friends={acceptedEntries}
            schoolOnly={
              staffOnlyIds != null ||
              (schoolScope.loaded && schoolScope.sameSchoolIds !== null)
            }
          />
        </div>
      )}

      {/* Wave 30 Job A — LARGE, BOLD confirmation popup when a friend
          request is sent: a centered modal over a dimmed backdrop with
          the recipient's big avatar and name in large bold type, and
          a clear dismiss button. Dismiss by the button, the X, or
          tapping the backdrop. The request itself still goes through
          sendFriendRequestChecked — this is presentation only. */}
      {sentPopup && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Friend request sent to ${sentPopup.display_name}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/60 p-4"
          onClick={() => setSentPopup(null)}
        >
          <div
            className="w-full max-w-md rounded-3xl border-2 border-brand-500 bg-white p-6 text-center shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setSentPopup(null)}
              aria-label="Close"
              className="btn-ghost float-right px-2 py-1"
            >
              <X className="h-5 w-5" />
            </button>
            <div className="flex justify-center">
              <Avatar
                displayName={sentPopup.display_name}
                avatarChoice={sentPopup.avatar_choice ?? null}
                size={72}
              />
            </div>
            <p className="mt-4 text-2xl font-extrabold tracking-tight text-ink-900">
              Friend request sent!
            </p>
            <p className="mt-2 text-xl font-extrabold text-ink-900">
              {sentPopup.display_name}
            </p>
            <p className="text-base font-bold text-ink-500">
              @{sentPopup.username}
            </p>
            <p className="mt-2 text-base font-semibold text-ink-600">
              They&apos;ll see it on their Friends page. Once they accept,
              you can send each other study guides.
            </p>
            <button
              type="button"
              onClick={() => setSentPopup(null)}
              className="btn-primary mt-5 w-full px-5 py-3 text-lg font-extrabold"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
