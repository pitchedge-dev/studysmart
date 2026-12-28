/**
 * Wave 61 — What's New changelog + announcements logic.
 *
 * Changelog entries live HERE, in code, in one place: when a feature
 * ships, add one entry to CHANGELOG_ENTRIES (newest first) in the
 * same commit that ships it. Code (not DB) on purpose — entries are
 * part of the release, reviewed with it, and can never drift from
 * what actually went live. The /whats-new page and the returning-
 * user "New since you were here" card both read this list.
 *
 * Announcements (the slim top bar) are the opposite: short-lived,
 * admin-set, expiring — those live in the DB (migration 0088,
 * site_announcements) and are managed at /admin/announcements.
 * The pure selection/expiry logic for both lives here so it is
 * unit-tested (lib/changelog.test.ts).
 */

export type ChangelogTag =
  | "New feature"
  | "Improved"
  | "Fixed"
  | "Community";

export type ChangelogEntry = {
  /** Stable id — never reuse; seen-state is keyed on it. */
  id: string;
  /** ISO date the feature actually went live (yyyy-mm-dd). */
  date: string;
  tag: ChangelogTag;
  title: string;
  /** Plain English: what it is and why it helps. */
  body: string;
  /** Where to try it. Internal path, or full URL for off-site. */
  href: string;
  linkLabel: string;
};

/**
 * Real shipped features only — newest first. Seeded Dec 26, 2026
 * with that evening's Waves 55–59 launches (all production-verified
 * live that night) plus the Facebook Page launch.
 */
export const CHANGELOG_ENTRIES: ChangelogEntry[] = [
  {
    id: "2026-12-26-founder-page",
    date: "2026-12-26",
    tag: "Community",
    title: "Meet the founder — and talk to him",
    body: "StudySMART is built by Aarav Khanna, an 8th grader at The Rivers School. His story now has a proper home that's easy to find — from the homepage, the footer, and your account — with a note box that goes straight to the feedback queue he reviews himself.",
    href: "/founder",
    linkLabel: "About the Founder",
  },
  {
    id: "2026-12-26-music-onboarding",
    date: "2026-12-26",
    tag: "New feature",
    title: "Music Studio now asks what you play",
    body: "The first time you open Music Studio it asks your instrument, your experience level, and what you're working toward — then saves it to your account. Exercises, technique coaching, and your practice plan now match your level, and the studio is organized into three tabs instead of one long scroll.",
    href: "/",
    linkLabel: "Open Music Studio",
  },
  {
    id: "2026-12-26-cover-images",
    date: "2026-12-26",
    tag: "Fixed",
    title: "Real cover images on every guide and game",
    body: "Saved guides and Battle Arena games used to show broken or generic covers. We rebuilt the image system from scratch: covers are now real, topic-matched images, and every saved item in every account was repaired — 212 out of 212 now have a proper cover and subject.",
    href: "/browse",
    linkLabel: "See them in Browse",
  },
  {
    id: "2026-12-26-arena-organizer-coins",
    date: "2026-12-26",
    tag: "Improved",
    title: "Battle Arena: one-page organizer + coins and a shop",
    body: "Generate a Battle Arena is now right at the top, with game modes grouped by level so you can find the right game fast. In classic games you now earn Arena Coins for correct answers (more for speed and streaks), wrong answers cost coins, and between questions you can spend them in a shop — coin multipliers, streak insurance, extra time, and 50/50.",
    href: "/features/battle-arena",
    linkLabel: "Play Battle Arena",
  },
  {
    id: "2026-12-26-homework-toggle",
    date: "2026-12-26",
    tag: "Improved",
    title: "Homework Help: AI Video or AI Text — your choice",
    body: "Homework Help is now one screen with a big toggle. AI Video is a face-to-face call with your tutor; AI Text Assistance is a clean chat that gives hints, not just answers. Both fit your screen properly now, on laptop and phone. Your Path was redesigned too — a clean progress map of what you've actually mastered, by subject.",
    href: "/features/homework-help",
    linkLabel: "Try Homework Help",
  },
  {
    id: "2026-12-26-grand-homepage",
    date: "2026-12-26",
    tag: "Improved",
    title: "A grander homepage, and everything easier to find",
    body: "The homepage got a proper front door: type what you want to learn, or jump straight to guides, Arena, Homework Help, Music, the calculator, your pet, or Talk to the Founder. Classroom blocks moved into My Classroom where they belong, Memorization is now a simple Normal / Memorization toggle in guide creation, and new accounts get a short, clear walkthrough.",
    href: "/",
    linkLabel: "See the new homepage",
  },
  {
    id: "2026-12-26-facebook-page",
    date: "2026-12-26",
    tag: "Community",
    title: "StudySMART is on Facebook",
    body: "Our Facebook Page is live with short videos for students, parents, and teachers — a new one every day. Follow along and share it with a teacher or parent who'd find StudySMART useful.",
    href: "https://www.facebook.com/studysmartapp",
    linkLabel: "Visit the Facebook Page",
  },
];

export const LATEST_CHANGELOG_DATE = CHANGELOG_ENTRIES[0]?.date ?? "";

/** Entries sorted newest first (defensive; the list is authored so). */
export function sortedEntries(
  entries: ChangelogEntry[] = CHANGELOG_ENTRIES,
): ChangelogEntry[] {
  return [...entries].sort((a, b) => b.date.localeCompare(a.date));
}

/**
 * Which entries a returning user hasn't seen yet.
 *
 * Rules (Aarav, Dec 26): current accounts get told what's new;
 * brand-new accounts are NOT spammed with old news — entries that
 * shipped before the account existed are excluded. Seen ids are
 * persisted per account + locally by the card component.
 */
export function unseenEntries(args: {
  entries?: ChangelogEntry[];
  seenIds: readonly string[];
  /** ISO timestamp the account was created; null/unknown = treat as long-standing. */
  accountCreatedAt: string | null;
  limit?: number;
}): ChangelogEntry[] {
  const seen = new Set(args.seenIds);
  const createdDay = args.accountCreatedAt
    ? args.accountCreatedAt.slice(0, 10)
    : null;
  return sortedEntries(args.entries)
    .filter((e) => !seen.has(e.id))
    .filter((e) => createdDay === null || e.date >= createdDay)
    .slice(0, args.limit ?? 3);
}

/**
 * Should the returning-user card show at all? Only for signed-in
 * users with unseen entries, never on test/exam surfaces, and never
 * stacked on top of another open popup/modal.
 */
export function shouldShowWhatsNewCard(args: {
  signedIn: boolean;
  unseenCount: number;
  pathname: string;
  anotherPopupOpen: boolean;
}): boolean {
  if (!args.signedIn || args.unseenCount <= 0) return false;
  if (args.anotherPopupOpen) return false;
  const p = args.pathname.toLowerCase();
  if (
    p.startsWith("/final-test") ||
    p.includes("/test") ||
    p.includes("exam")
  ) {
    return false;
  }
  return true;
}

/* ------------------------------------------------------------------ */
/* Announcements bar (DB-backed, admin-set, auto-expiring)            */
/* ------------------------------------------------------------------ */

export type Announcement = {
  id: string;
  message: string;
  linkUrl: string | null;
  linkLabel: string | null;
  /** Higher shows first when several are active. */
  priority: number;
  startsAt: string | null;
  endsAt: string | null;
  isActive: boolean;
  createdAt: string;
};

export function isAnnouncementLive(a: Announcement, now: Date): boolean {
  if (!a.isActive) return false;
  const t = now.getTime();
  if (a.startsAt && new Date(a.startsAt).getTime() > t) return false;
  if (a.endsAt && new Date(a.endsAt).getTime() <= t) return false;
  return true;
}

/**
 * The one announcement to show: live, not dismissed by this user,
 * highest priority first (newest wins ties). Null = render nothing.
 */
export function pickAnnouncement(
  announcements: readonly Announcement[],
  dismissedIds: readonly string[],
  now: Date,
): Announcement | null {
  const dismissed = new Set(dismissedIds);
  const live = announcements
    .filter((a) => isAnnouncementLive(a, now) && !dismissed.has(a.id))
    .sort(
      (a, b) =>
        b.priority - a.priority ||
        b.createdAt.localeCompare(a.createdAt),
    );
  return live[0] ?? null;
}

/** Validate/normalise admin input. Returns error string or clean values. */
export function validateAnnouncementInput(input: {
  message?: unknown;
  linkUrl?: unknown;
  linkLabel?: unknown;
  priority?: unknown;
  startsAt?: unknown;
  endsAt?: unknown;
}):
  | { ok: true; value: Omit<Announcement, "id" | "isActive" | "createdAt"> }
  | { ok: false; error: string } {
  const message =
    typeof input.message === "string" ? input.message.trim() : "";
  if (!message) return { ok: false, error: "Message is required." };
  if (message.length > 180) {
    return { ok: false, error: "Keep the message under 180 characters." };
  }
  let linkUrl: string | null = null;
  if (typeof input.linkUrl === "string" && input.linkUrl.trim()) {
    linkUrl = input.linkUrl.trim();
    const internal = linkUrl.startsWith("/") && !linkUrl.startsWith("//");
    let external = false;
    try {
      external = new URL(linkUrl).protocol === "https:";
    } catch {
      external = false;
    }
    if (!internal && !external) {
      return {
        ok: false,
        error: "Link must be an internal path (/…) or an https:// URL.",
      };
    }
  }
  const linkLabel =
    typeof input.linkLabel === "string" && input.linkLabel.trim()
      ? input.linkLabel.trim().slice(0, 40)
      : null;
  const priorityRaw =
    typeof input.priority === "number" ? input.priority : 0;
  const priority = Number.isFinite(priorityRaw)
    ? Math.max(-100, Math.min(100, Math.round(priorityRaw)))
    : 0;
  const parseDate = (v: unknown): string | null | undefined => {
    if (v === null || v === undefined || v === "") return null;
    if (typeof v !== "string") return undefined;
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
  };
  const startsAt = parseDate(input.startsAt);
  const endsAt = parseDate(input.endsAt);
  if (startsAt === undefined || endsAt === undefined) {
    return { ok: false, error: "Start/end dates must be valid dates." };
  }
  if (startsAt && endsAt && endsAt <= startsAt) {
    return { ok: false, error: "End must be after start." };
  }
  return {
    ok: true,
    value: { message, linkUrl, linkLabel, priority, startsAt, endsAt },
  };
}
