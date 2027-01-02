/**
 * Wave 74 — Friends consolidated into ONE findable section.
 * Wave 95 — separate screens, not scroll (Aarav Dec 27): each
 * Friends option is a completely separate screen. Tapping a tab
 * replaces the screen — the other screens are unmounted, not
 * scrolled to further down one long page.
 *
 * Routing: the tab lives in the URL hash (`#friends/quests`), so
 * deep links land on the right screen and the browser Back button
 * walks back through tabs. Nav/hub deep-links use the panel id as
 * the anchor; app/page maps that to the hash instead of scrolling.
 * Keep these ids in sync with lib/navGroups.ts.
 */
export type FriendsPanelId =
  | "friends-people"
  | "friends-squads"
  | "friends-quests"
  | "friends-leaderboard"
  | "friends-invite"
  | "friends-messages";

export type FriendsPanel = {
  id: FriendsPanelId;
  /** Short tab slug used in the URL hash: #friends/<slug>. */
  slug: string;
  label: string;
  blurb: string;
};

export const FRIENDS_PANELS: FriendsPanel[] = [
  {
    id: "friends-people",
    slug: "people",
    label: "My friends",
    blurb: "Your friends and friend requests.",
  },
  {
    id: "friends-squads",
    slug: "squads",
    label: "Squads & Pact",
    blurb: "Your study squads and your daily Study Pact with a friend.",
  },
  {
    id: "friends-quests",
    slug: "quests",
    label: "Quests & challenges",
    blurb: "Daily quests with friends and multiplayer Arena challenges.",
  },
  {
    id: "friends-leaderboard",
    slug: "leaderboard",
    label: "Leaderboard",
    blurb: "Opt-in class leaderboard — only classmates who joined show up.",
  },
  {
    id: "friends-invite",
    slug: "invite",
    label: "Invite a friend",
    blurb: "Search for someone by name and send them a friend request.",
  },
  {
    id: "friends-messages",
    slug: "messages",
    label: "Messages",
    blurb: "Group chats with your accepted friends.",
  },
];

export const DEFAULT_FRIENDS_PANEL: FriendsPanelId = "friends-people";

export function isFriendsPanelId(value: string): value is FriendsPanelId {
  return FRIENDS_PANELS.some((p) => p.id === value);
}

export function friendsPanel(id: FriendsPanelId): FriendsPanel {
  return FRIENDS_PANELS.find((p) => p.id === id) ?? FRIENDS_PANELS[0];
}

/** URL hash for a tab, e.g. "#friends/quests". */
export function hashForFriendsPanel(id: FriendsPanelId): string {
  return `#friends/${friendsPanel(id).slug}`;
}

/**
 * Parse a URL hash into a Friends tab. Accepts "#friends/quests",
 * "#friends/friends-quests" and the legacy panel-id hash
 * "#friends-quests". Anything else returns null (not a Friends
 * route — leave the current tab alone).
 */
export function friendsPanelFromHash(
  hash: string | null | undefined,
): FriendsPanelId | null {
  if (!hash) return null;
  const clean = hash.replace(/^#/, "").trim().toLowerCase();
  if (!clean) return null;
  if (isFriendsPanelId(clean)) return clean;
  const match = /^friends\/(.+)$/.exec(clean);
  if (!match) return null;
  const slug = match[1];
  if (isFriendsPanelId(slug)) return slug;
  return FRIENDS_PANELS.find((p) => p.slug === slug)?.id ?? null;
}

/**
 * Map a nav/hub anchor to a Friends tab. Panel ids map to
 * themselves; legacy short anchors ("quests", "invite") from
 * older nav entries still land on the right screen.
 */
export function friendsPanelFromAnchor(
  anchor: string | null | undefined,
): FriendsPanelId | null {
  if (!anchor) return null;
  if (isFriendsPanelId(anchor)) return anchor;
  return FRIENDS_PANELS.find((p) => p.slug === anchor)?.id ?? null;
}
