/**
 * Wave 74 — Friends consolidated into ONE findable section.
 * Aarav (Dec 26 night): quests and friend things move into the
 * friend section, and the friend section must be easy to find
 * (it was buried inside the Tasks dropdown).
 *
 * The hub is one stacked page with a sticky jump-tab bar; each
 * panel id below is also the nav anchor target, so the desktop
 * Friends dropdown and the mobile menu can deep-link straight
 * to a panel. Keep these ids in sync with lib/navGroups.ts.
 */
export type FriendsPanelId =
  | "friends-people"
  | "friends-squads"
  | "friends-quests"
  | "friends-leaderboard"
  | "friends-invite";

export type FriendsPanel = {
  id: FriendsPanelId;
  label: string;
  blurb: string;
};

export const FRIENDS_PANELS: FriendsPanel[] = [
  {
    id: "friends-people",
    label: "My friends",
    blurb: "Find friends, requests, group chats and guides shared with you.",
  },
  {
    id: "friends-squads",
    label: "Squads & Pact",
    blurb: "Your study squads and your daily Study Pact with a friend.",
  },
  {
    id: "friends-quests",
    label: "Quests & challenges",
    blurb: "Daily quests with friends and multiplayer Arena challenges.",
  },
  {
    id: "friends-leaderboard",
    label: "Leaderboard",
    blurb: "Opt-in class leaderboard — this week's XP, resets Monday.",
  },
  {
    id: "friends-invite",
    label: "Invite",
    blurb: "Invite a friend — you both get a week of Scholar.",
  },
];

export function isFriendsPanelId(value: string): value is FriendsPanelId {
  return FRIENDS_PANELS.some((p) => p.id === value);
}
