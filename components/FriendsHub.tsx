"use client";

/**
 * Wave 74 — Friends, consolidated into ONE findable section.
 * Wave 95 — separate screens, not scroll (Aarav Dec 27): each
 * Friends option is a completely separate screen. Selecting a
 * tab shows ONLY that screen; the others are unmounted. No long
 * stacked page, no anchor-scroll jump tabs.
 *
 * Screens: My friends / Squads & Pact / Quests & challenges /
 * Leaderboard / Invite / Messages. The active screen lives in
 * the URL hash (#friends/quests) so deep links land correctly
 * and Back walks back through tabs (lib/friendsHub.ts).
 * Real data only; honest empty states; signed-out explains + CTA.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Crown, Crosshair, Flame, Gift, Handshake, MessageCircle, Swords,
  Trophy, Users,
} from "lucide-react";
import Friends, { type FriendEntry } from "@/components/Friends";
import GroupChats from "@/components/GroupChats";
import { StudyPactCard } from "@/components/StudyPact";
import ReferralPanel from "@/components/ReferralPanel";
import {
  DEFAULT_FRIENDS_PANEL, FRIENDS_PANELS, friendsPanel,
  friendsPanelFromHash, hashForFriendsPanel, type FriendsPanelId,
} from "@/lib/friendsHub";
import type { AppUser } from "@/lib/supabase";
import type { StudySquad } from "@/lib/schoolSupabase";
import type { SectionId } from "@/lib/navGroups";

export default function FriendsHub({
  user,
  friends,
  onFriendsChanged,
  squads,
  onSection,
  onSignIn,
}: {
  user: AppUser | null;
  /** Accepted friends (Messages screen group-chat picks). */
  friends?: FriendEntry[];
  onFriendsChanged: (friends: FriendEntry[]) => void;
  /** The student's real school study squads (empty for individual accounts). */
  squads: StudySquad[];
  onSection: (section: SectionId) => void;
  onSignIn: () => void;
}) {
  const [active, setActive] = useState<FriendsPanelId>(DEFAULT_FRIENDS_PANEL);
  const tabBarRef = useRef<HTMLElement | null>(null);

  // Keep the active tab visible inside the (horizontally
  // scrollable) tab bar on phone — internal bar scroll only,
  // never page scroll.
  useEffect(() => {
    const bar = tabBarRef.current;
    const btn = bar?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (bar && btn) {
      bar.scrollTo({
        left: btn.offsetLeft - (bar.clientWidth - btn.clientWidth) / 2,
        behavior: "smooth",
      });
    }
  }, [active]);

  // Deep link on mount + Back/Forward: the hash is the route.
  useEffect(() => {
    const fromHash = friendsPanelFromHash(window.location.hash);
    if (fromHash) setActive(fromHash);
    const onHashChange = () => {
      const next = friendsPanelFromHash(window.location.hash);
      if (next) {
        setActive(next);
        window.scrollTo({ top: 0 });
      }
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  const select = useCallback((id: FriendsPanelId) => {
    setActive(id);
    window.scrollTo({ top: 0 });
    // Setting the hash pushes a history entry, so Back returns
    // to the previous Friends screen instead of leaving the app.
    if (window.location.hash !== hashForFriendsPanel(id)) {
      window.location.hash = hashForFriendsPanel(id);
    }
  }, []);

  if (!user) {
    return (
      <div className="card p-6 text-center sm:p-8">
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-50 text-brand-600">
          <Users className="h-6 w-6" aria-hidden />
        </span>
        <h2 className="mt-3 text-xl font-extrabold tracking-tight text-ink-900">
          Friends live here
        </h2>
        <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-ink-500">
          Sign in to find friends, join study squads, keep a daily
          Study Pact quest going with a friend, battle in multiplayer
          Arena challenges, message your group chats, and invite
          friends for a free Scholar week.
        </p>
        <button type="button" onClick={onSignIn} className="btn-primary mt-4 px-5 py-2.5">
          Sign in
        </button>
      </div>
    );
  }

  const panel = friendsPanel(active);

  return (
    <div>
      <header>
        <h2 className="flex items-center gap-2 text-2xl font-extrabold tracking-tight text-ink-900">
          <Users className="h-6 w-6 text-brand-600" aria-hidden /> Friends
        </h2>
        <p className="mt-1 text-sm leading-relaxed text-ink-500">{panel.blurb}</p>
      </header>

      {/* Screen tabs — each one is its own screen, not a scroll
          target. Only the selected screen below is mounted. */}
      <nav
        ref={tabBarRef}
        aria-label="Friends screens"
        role="tablist"
        className="sticky top-2 z-20 mt-4 flex gap-1.5 overflow-x-auto rounded-2xl border border-ink-100 bg-white/95 p-1.5 shadow-sm backdrop-blur"
      >
        {FRIENDS_PANELS.map((p) => (
          <button
            key={p.id}
            type="button"
            role="tab"
            aria-selected={active === p.id}
            onClick={() => select(p.id)}
            className={`min-h-11 shrink-0 rounded-xl px-3.5 py-2 text-sm font-extrabold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 ${
              active === p.id
                ? "bg-brand-600 text-white shadow-sm"
                : "text-ink-600 hover:bg-brand-50 hover:text-brand-700"
            }`}
          >
            {p.label}
          </button>
        ))}
      </nav>

      {active === "friends-people" && (
        <section id="friends-people" aria-label="My friends" className="mt-6">
          <Friends user={user} onFriendsChanged={onFriendsChanged} showGroupChats={false} />
        </section>
      )}

      {active === "friends-squads" && (
        <section id="friends-squads" aria-label="Squads and Study Pact" className="mt-6 space-y-4">
          <div className="card p-5">
            <h3 className="flex items-center gap-2 text-base font-bold text-ink-900">
              <Users className="h-5 w-5 text-brand-600" aria-hidden /> My Study Squads
            </h3>
            {squads.length === 0 ? (
              <p className="mt-2 text-sm leading-relaxed text-ink-500">
                No squads yet. Squads are set up by your school — when your
                teacher puts you in one, it will show up here. Meanwhile,
                a Study Pact below works with any friend.
              </p>
            ) : (
              <ul className="mt-3 max-h-[50dvh] space-y-2 overflow-y-auto pr-1">
                {squads.map((squad) => (
                  <li
                    key={squad.id}
                    className="rounded-2xl border border-ink-100 bg-white px-4 py-3 text-sm font-bold text-ink-800 shadow-sm"
                  >
                    {squad.name}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <StudyPactCard key={user.id} userId={user.id} />
        </section>
      )}

      {active === "friends-quests" && (
        <section id="friends-quests" aria-label="Quests and challenges" className="mt-6">
          <div className="card p-5">
            <h3 className="flex items-center gap-2 text-base font-bold text-ink-900">
              <Flame className="h-5 w-5 text-orange-500" aria-hidden /> Quests &amp; challenges
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-ink-500">
              Your daily quest is your Study Pact goal — finish it and your
              friend finishes theirs, and your shared streak grows. For a
              bigger challenge, take your friends into Battle Arena.
            </p>
            <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => select("friends-squads")}
                className="flex min-h-11 items-center gap-3 rounded-2xl border border-orange-200 bg-orange-50 px-4 py-3 text-left transition hover:border-orange-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400"
              >
                <Flame className="h-5 w-5 shrink-0 text-orange-500" aria-hidden />
                <span>
                  <span className="block text-sm font-extrabold text-ink-900">Daily Pact quest</span>
                  <span className="block text-xs text-ink-500">Today&apos;s goal + streak with your pact friend</span>
                </span>
              </button>
              {[
                { icon: Handshake, label: "Co-Op Relay", desc: "Team up with friends in Battle Arena" },
                { icon: Swords, label: "Multiplayer battle", desc: "Live quiz battle against friends" },
                { icon: Crosshair, label: "Bounty Hunter", desc: "Hunt the bounty in a multiplayer game" },
                { icon: Crown, label: "Tournament", desc: "Bracket challenge — last one standing" },
              ].map((challenge) => (
                <button
                  key={challenge.label}
                  type="button"
                  onClick={() => onSection("arena")}
                  className="flex min-h-11 items-center gap-3 rounded-2xl border border-ink-100 bg-white px-4 py-3 text-left shadow-sm transition hover:border-brand-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
                >
                  <challenge.icon className="h-5 w-5 shrink-0 text-brand-600" aria-hidden />
                  <span>
                    <span className="block text-sm font-extrabold text-ink-900">{challenge.label}</span>
                    <span className="block text-xs text-ink-500">{challenge.desc}</span>
                  </span>
                </button>
              ))}
              <button
                type="button"
                onClick={() => onSection("achievements")}
                className="flex min-h-11 items-center gap-3 rounded-2xl border border-ink-100 bg-white px-4 py-3 text-left shadow-sm transition hover:border-brand-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
              >
                <Trophy className="h-5 w-5 shrink-0 text-amber-500" aria-hidden />
                <span>
                  <span className="block text-sm font-extrabold text-ink-900">Achievements</span>
                  <span className="block text-xs text-ink-500">Milestones from your real studying</span>
                </span>
              </button>
            </div>
          </div>
        </section>
      )}

      {active === "friends-leaderboard" && (
        <section id="friends-leaderboard" aria-label="Class leaderboard" className="mt-6">
          {/* Wave 82 integration point: ClassLeaderboardPanel mounts
              here when that wave merges. Until then this screen is
              honest about the opt-in rule — no invented rankings. */}
          <div className="card p-5 text-center sm:p-8">
            <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-50 text-amber-500">
              <Trophy className="h-6 w-6" aria-hidden />
            </span>
            <h3 className="mt-3 text-base font-bold text-ink-900">Class leaderboard</h3>
            <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-ink-500">
              The leaderboard is opt-in: only classmates who choose to
              join ever appear on it, ranked by real studying this week.
              Nobody is listed until they turn it on.
            </p>
            <button
              type="button"
              onClick={() => select("friends-squads")}
              className="btn-primary mt-4 px-5 py-2.5"
            >
              See my squads
            </button>
          </div>
        </section>
      )}

      {active === "friends-invite" && (
        <section id="friends-invite" aria-label="Invite a friend" className="mt-6">
          <h3 className="sr-only">
            <Gift className="h-4 w-4" aria-hidden /> Invite
          </h3>
          <ReferralPanel />
        </section>
      )}

      {active === "friends-messages" && (
        <section id="friends-messages" aria-label="Messages" className="mt-6">
          <h3 className="mb-3 flex items-center gap-2 text-base font-bold text-ink-900">
            <MessageCircle className="h-5 w-5 text-brand-600" aria-hidden /> Messages
          </h3>
          <GroupChats user={user} friends={friends ?? []} />
        </section>
      )}
    </div>
  );
}
