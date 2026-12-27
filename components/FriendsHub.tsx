"use client";

/**
 * Wave 74 — Friends, consolidated into ONE findable section.
 * Aarav (Dec 26 night): quests and friend things belong in the
 * friend section, and the friend section must be easy to find.
 *
 * Before: Friends was one row buried in the Tasks dropdown; the
 * Study Pact lived on the Study Hub, squads in My Classroom, the
 * invite link in the account modal + after a guide, and Arena
 * challenges in the Play menu. Now everything friend-shaped is
 * here, in four stacked panels with a sticky jump-tab bar:
 *   My friends (search/requests/list/group chats — Friends.tsx)
 *   Squads & Pact (school study squads + StudyPactCard)
 *   Quests & challenges (pact daily quest + Arena multiplayer)
 *   Invite (ReferralPanel, Wave 62)
 * Panel ids are nav anchor targets (lib/friendsHub.ts).
 * Real data only; honest empty states; signed-out explains + CTA.
 */
import { useState } from "react";
import {
  Crown, Crosshair, Flame, Gift, Handshake, Swords, Trophy, Users,
} from "lucide-react";
import Friends, { type FriendEntry } from "@/components/Friends";
import { StudyPactCard } from "@/components/StudyPact";
import ReferralPanel from "@/components/ReferralPanel";
import ClassLeaderboardPanel from "@/components/ClassLeaderboardPanel";
import { openInvitePopup } from "@/lib/invitePopup";
import { FRIENDS_PANELS, type FriendsPanelId } from "@/lib/friendsHub";
import type { AppUser } from "@/lib/supabase";
import type { StudySquad } from "@/lib/schoolSupabase";
import type { SectionId } from "@/lib/navGroups";

export default function FriendsHub({
  user,
  onFriendsChanged,
  squads,
  onSection,
  onSignIn,
}: {
  user: AppUser | null;
  onFriendsChanged: (friends: FriendEntry[]) => void;
  /** The student's real school study squads (empty for individual accounts). */
  squads: StudySquad[];
  onSection: (section: SectionId) => void;
  onSignIn: () => void;
}) {
  const [active, setActive] = useState<FriendsPanelId>("friends-people");

  function jump(id: FriendsPanelId) {
    setActive(id);
    document
      .getElementById(id)
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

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
          Arena challenges, and invite friends for a free Scholar week.
        </p>
        <button type="button" onClick={onSignIn} className="btn-primary mt-4 px-5 py-2.5">
          Sign in
        </button>
      </div>
    );
  }

  return (
    <div>
      <header>
        <h2 className="flex items-center gap-2 text-2xl font-extrabold tracking-tight text-ink-900">
          <Users className="h-6 w-6 text-brand-600" aria-hidden /> Friends
        </h2>
        <p className="mt-1 text-sm leading-relaxed text-ink-500">
          Your people, squads, daily quests and invites — all in one place.
        </p>
      </header>

      {/* Sticky jump tabs — one tap to any panel, phone-friendly. */}
      <nav
        aria-label="Friends sections"
        className="sticky top-2 z-20 mt-4 flex gap-1.5 overflow-x-auto rounded-2xl border border-ink-100 bg-white/95 p-1.5 shadow-sm backdrop-blur"
      >
        {FRIENDS_PANELS.map((panel) => (
          <button
            key={panel.id}
            type="button"
            onClick={() => jump(panel.id)}
            aria-current={active === panel.id ? "true" : undefined}
            className={`min-h-11 shrink-0 rounded-xl px-3.5 py-2 text-sm font-extrabold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 ${
              active === panel.id
                ? "bg-brand-600 text-white shadow-sm"
                : "text-ink-600 hover:bg-brand-50 hover:text-brand-700"
            }`}
          >
            {panel.label}
          </button>
        ))}
      </nav>

      <section id="friends-people" aria-label="My friends" className="mt-6 scroll-mt-20">
        <Friends user={user} onFriendsChanged={onFriendsChanged} />
      </section>

      <section id="friends-squads" aria-label="Squads and Study Pact" className="mt-8 scroll-mt-20 space-y-4">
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
            <ul className="mt-3 space-y-2">
              {squads.map((squad) => (
                <li
                  key={squad.id}
                  className="rounded-2xl border border-ink-100 bg-white px-4 py-3 text-sm font-bold text-ink-800 shadow-sm"
                >
                  <span className="flex flex-wrap items-center justify-between gap-2">
                    {squad.name}
                    <button type="button" onClick={() => jump("friends-people")}
                      className="btn-primary px-3 py-1.5 text-xs">
                      Squad chat
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <StudyPactCard key={user.id} userId={user.id} />
      </section>

      <section id="friends-quests" aria-label="Quests and challenges" className="mt-8 scroll-mt-20">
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
              onClick={() => jump("friends-squads")}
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

      <section id="friends-leaderboard" aria-label="Class leaderboard" className="mt-8 scroll-mt-20">
        <ClassLeaderboardPanel key={user.id} userId={user.id} />
      </section>

      <section id="friends-invite" aria-label="Invite a friend" className="mt-8 scroll-mt-20">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h3 className="flex items-center gap-2 text-base font-extrabold text-ink-900">
            <Gift className="h-5 w-5 text-violet-600" aria-hidden /> Invite a friend
          </h3>
          <button
            type="button"
            onClick={openInvitePopup}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-fuchsia-500 px-4 py-2.5 text-sm font-extrabold text-white shadow transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
          >
            <Gift className="h-4 w-4" aria-hidden /> Invite
          </button>
        </div>
        <ReferralPanel />
      </section>
    </div>
  );
}
