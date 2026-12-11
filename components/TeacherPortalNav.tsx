"use client";

import { useEffect, useState } from "react";
import {
  ArrowLeft,
  Bell,
  BookOpen,
  CalendarDays,
  ChevronDown,
  Eye,
  GraduationCap,
  Loader2,
  Lock,
  LogOut,
  Menu,
  Settings,
  ShieldCheck,
  Sparkles,
  User,
  Users,
  Wrench,
  X,
} from "lucide-react";
import type { RegisteredSchool } from "@/lib/school";
import { authedFetch } from "@/lib/authedFetch";
import { portalLinksForRole } from "@/lib/school";
import {
  createStudyModeSession,
  endStudyModeSession,
  listActiveStudyModeSessions,
  listSchedulePeriods,
  type SchedulePeriodRow,
  type StudyModeSession,
} from "@/lib/schoolSupabase";
import { DEFAULT_STUDY_MODE_SETTINGS, isSessionActive } from "@/lib/studyMode";
import Avatar from "@/components/Avatar";

/**
 * TeacherPortalNav — the sticky top navigation bar for the Teacher &
 * Administrator Portal (/school-admin), Wave 6 (Dec 5).
 *
 * Layout: LEFT brand + "Educator Portal" badge + school badge +
 * class-period switcher; CENTER the 5 core tabs (deep-linkable
 * ?tab= links, reusing Wave 5's mount-only ?tab= mechanism);
 * RIGHT the 1-click Study Mode lockdown, the Student View preview
 * toggle, and the teacher avatar / profile menu.
 *
 * /schools-partner and /admin/outreach are NOT part of /school-admin
 * and are deliberately not linked from this bar.
 *
 * Executive / Tech (Wave 8): the /school-admin/executive and
 * /school-admin/tech routes are NOT center tabs — the width budget
 * pinned by lib/teacherPortalNav.test.ts leaves no room for two
 * more tabs at 1920px, and NAV_TABS must stay exactly 5. They live
 * as role-gated links in the avatar menu (and the mobile slide-out):
 * Executive for school_admin, Tech for school_admin + tech_department.
 * The standalone routes mount this nav with activeHref set, which
 * suppresses the section highlight (no tab matches those routes).
 *
 * LAYOUT FIX (Wave 7, Dec 6): the bar used to cap its content at
 * max-w-7xl (1280px) while the content needs ~1800px, so at a
 * 1920px viewport the center tabs overflowed their flex box and
 * painted over the right group (and the pills over the tabs). The
 * fix: no width cap (full viewport width), and TWO layout modes
 * split at TEACHER_PORTAL_NAV_SINGLE_ROW_MIN_WIDTH (1900px):
 * - < 1900px: TWO ROWS — row 1 is brand + pills + right group,
 *   row 2 (basis-full) is the 5 tabs, centered, icons shown.
 * - >= 1900px: ONE ROW — school pill and period switcher cap at
 *   192px (same as two-row; a tighter cap truncated short names —
 *   see the Dec 6 fix note on the budget below), tab icons
 *   hidden, "Preview Student View" shortened to "Student View",
 *   tab padding px-2. Nothing is dropped in either mode.
 * The nav never gets overflow-x-auto: the tab dropdowns are
 * absolutely positioned inside it, and overflow-x-auto would clip
 * them. Overlap is prevented by the width budget below instead —
 * the numbers are pinned by lib/teacherPortalNav.test.ts, so a
 * future label change that breaks the budget fails a test first.
 *
 * Width budget (estimated px, text-sm bold, system sans):
 * - 1366px viewport, two-row mode: row 1 = brand 274 + school
 *   pill 192 + period 192 + right group 450 + gaps 24 = 1132 of
 *   1342 available; row 2 = tabs with icons 847 + Silent Help
 *   badge 36 = 883 of 1342. Both rows have 200px+ slack.
 * - 1920px viewport, single-row mode: brand 274 + school pill
 *   192 + period 192 + tabs without icons 747 + right group 372
 *   (short Student View label) + gaps 32 = 1809 of 1896
 *   available; worst case (+36 Silent Help badge, +30 active
 *   "End Study Mode (Active)" label) = 1875, still 21px slack.
 *   (Dec 6 fix: the pills used to cap at 144px / 160px here,
 *   which truncated "StudySMART × Test School" and "No periods
 *   yet" even though the bar had free space. The caps are now
 *   192px in both modes so short names render in full; longer
 *   school names still truncate, with the full name in the
 *   title tooltip. The slack floor in the test is 20px, not
 *   50px — the hard guard is worst <= available, which still
 *   fails first on any growth.)
 * - Below xl (1280px) the "Educator Portal" badge hides and the
 *   pills cap tighter, so row 1 still fits at a 1024px viewport
 *   (brand 140 + pill 160 + period 192 + right 372 + gaps 24 =
 *   888 of 1000). Below lg the bar is the hamburger + slide-out
 *   menu. On phones (Wave 14, Job 2) row 1 stays one row: the
 *   period switcher hides below sm (the drawer lists every
 *   period) and Study Mode is icon-only below sm — see
 *   lib/mobileNav.ts for the pinned phone budget. flex-wrap
 *   remains as a safety net rather than the layout.
 *
 * Honesty rules enforced here:
 * - The period switcher is driven by the school's REAL imported
 *   schedule periods (listSchedulePeriods). With no imported schedule
 *   it shows "No schedule imported yet" and links to ?tab=schedule —
 *   it never invents periods.
 * - The Silent Help badge counts unresolved alerts from
 *   /api/silent-help (the same source as the Alerts tab). There is no
 *   read/unread state on Staff Lounge messages anywhere in code, so
 *   the lounge carries NO badge rather than a made-up count.
 * - Every tab item links to a screen that really exists in the
 *   portal; where the named feature has no screen of its own, the
 *   item links to the closest real screen (see NAV_TABS notes).
 *
 * MOBILE DRAWER SCROLL (Wave 9, Item 2, Dec 6): the phone slide-out
 * used to render INSIDE this <header>, whose backdrop-blur makes the
 * header a containing block for fixed-position descendants — so the
 * `fixed inset-0` overlay pinned to the header's box (~one bar tall),
 * not the viewport, and the drawer could never show or scroll its
 * full list. The overlay now renders as a sibling of the header (a
 * fragment root), so `fixed` pins to the viewport, and the drawer
 * scrolls with .nav-drawer-scroll (app/globals.css): overflow-y auto
 * + -webkit-overflow-scrolling touch + overscroll-behavior contain +
 * safe-area insets, sized to 100dvh (.nav-drawer-overlay) so phone
 * Safari's collapsing chrome never cuts the bottom items off.
 */

export type PortalSectionId =
  | "schedule"
  | "tracker"
  | "ai"
  | "tasks"
  | "lounge"
  | "plan"
  | "teaching"
  | "alerts"
  | "class-tools"
  | "assignment-builder";

export type NavTabItem = {
  label: string;
  section: PortalSectionId;
  /** Which badge, if any, rides on this item. */
  badge?: "silent-help";
};

export type NavTab = {
  id: string;
  label: string;
  /** The section the tab itself opens. */
  section: PortalSectionId;
  /** Hide the whole tab for non-admin teachers. */
  adminOnly?: boolean;
  /** Which badge, if any, rides on the tab. */
  badge?: "silent-help";
  items?: NavTabItem[];
};

/**
 * The 5 core tabs. Every item's target is a real portal section:
 *
 * - Classroom & Students → tracker. Live activity, mastery
 *   (struggling concepts) and Pomodoro minutes all live in the
 *   tracker table; there is NO mastery heat-map screen in code, so
 *   "Mastery" points at the tracker's struggling-concepts panel.
 *   Silent Help alerts live in ?tab=alerts; 1-on-1 threads in
 *   ?tab=tasks ("Ask My Teacher"); study groups in ?tab=class-tools.
 * - Create & Assign → assignment-builder. The 1-Click Study Kit
 *   Creator lives in ?tab=tasks ("Push a Study Kit"); bell-ringers in
 *   ?tab=teaching; exit tickets + retake tickets in ?tab=class-tools;
 *   AI remediation is the AI material generator in ?tab=ai.
 * - Schedule & Calendar → schedule (block schedule + import/feed).
 *   There is NO exam-conflict-checker screen and no test-date list in
 *   code — test dates are coordinated in Staff Lounge threads — so
 *   the tab links to the real schedule screen only.
 * - Staff Lounge → lounge (threads, messaging, kit sharing). The
 *   Gradebook CSV export lives in ?tab=teaching, linked from the
 *   dropdown. No unread-count badge: staff messages have no
 *   read/unread state in code.
 * - School Settings → plan (domains, pilot/subscription status,
 *   teacher approvals, VIP codes). Admin-only. There is NO parent
 *   privacy-letter generator in code, so nothing links to one.
 */
export const NAV_TABS: NavTab[] = [
  {
    id: "classroom",
    label: "Classroom & Students",
    section: "tracker",
    badge: "silent-help",
    items: [
      { label: "Live student activity", section: "tracker" },
      { label: "Mastery & struggling concepts", section: "tracker" },
      { label: "Pomodoro study-time", section: "tracker" },
      { label: "Silent Help alerts", section: "alerts", badge: "silent-help" },
      { label: "1-on-1 question threads", section: "tasks" },
      { label: "Auto-balanced study groups", section: "class-tools" },
    ],
  },
  {
    id: "create",
    label: "Create & Assign",
    section: "assignment-builder",
    items: [
      { label: "Assignment Builder", section: "assignment-builder" },
      { label: "1-Click Study Kit Creator", section: "tasks" },
      { label: "Bell-Ringer Warmups", section: "teaching" },
      { label: "Exit Tickets", section: "class-tools" },
      { label: "AI Remediation (AI material generator)", section: "ai" },
      { label: "Retake Tickets", section: "class-tools" },
    ],
  },
  { id: "schedule", label: "Schedule & Calendar", section: "schedule" },
  {
    id: "lounge",
    label: "Staff Lounge",
    section: "lounge",
    items: [
      { label: "Threads & messaging", section: "lounge" },
      { label: "Share a study kit", section: "lounge" },
      { label: "Gradebook CSV export", section: "teaching" },
    ],
  },
  { id: "settings", label: "School Settings", section: "plan", adminOnly: true },
];

/** Deep-link for a portal section (Wave 5's ?tab= mechanism). */
export function teacherPortalTabHref(section: PortalSectionId): string {
  return `/school-admin?tab=${section}`;
}

/**
 * Validate a ?tab= value: only real portal sections pass through;
 * anything else (including the 5 tab ids, which are NOT section ids)
 * returns null and the caller keeps the default section.
 */
export function resolveTeacherPortalTab(value: string | null): PortalSectionId | null {
  if (!value) return null;
  const valid: PortalSectionId[] = [
    "schedule",
    "tracker",
    "ai",
    "tasks",
    "lounge",
    "plan",
    "teaching",
    "alerts",
    "class-tools",
    "assignment-builder",
  ];
  return (valid as string[]).includes(value) ? (value as PortalSectionId) : null;
}

/** Human label for a schedule period: class name first, period after. */
export function periodDisplayLabel(p: {
  period?: string | null;
  class_name?: string | null;
}): string {
  const name = (p.class_name ?? "").trim();
  const per = (p.period ?? "").trim();
  if (name && per) return `${name} · Period ${per}`;
  if (name) return name;
  if (per) return `Period ${per}`;
  return "Unnamed period";
}

/** Unread Silent Help count: alerts that are not resolved. */
export function unreadSilentHelpCount(
  alerts: Array<{ resolved?: boolean | null }>
): number {
  return alerts.filter((a) => a.resolved !== true).length;
}

/**
 * Single-row breakpoint for the nav bar (Wave 7 layout fix): at or
 * above this viewport width the bar fits on one row; below it the
 * tabs wrap to a second full-width row. The `min-[1900px]:` classes
 * in the JSX below must use this exact value.
 */
export const TEACHER_PORTAL_NAV_SINGLE_ROW_MIN_WIDTH = 1900;

export type TeacherPortalNavLayoutMode = "two-row" | "single-row";

/** Which layout mode a viewport width gets (see the budget above). */
export function teacherPortalNavLayoutMode(
  viewportWidthPx: number
): TeacherPortalNavLayoutMode {
  return viewportWidthPx >= TEACHER_PORTAL_NAV_SINGLE_ROW_MIN_WIDTH
    ? "single-row"
    : "two-row";
}

/**
 * Estimated per-group widths (px) behind the budget in the file
 * header. These are estimates for text-sm bold system sans, not DOM
 * measurements — they exist so the budget is checkable in a test
 * instead of living only in a comment.
 */
export const TEACHER_PORTAL_NAV_WIDTH_BUDGET = {
  /** Wordmark + cap icon + "Educator Portal" badge. */
  leftGroup: 274,
  /** Same, with the badge hidden below xl (1024–1279px). */
  leftGroupNoBadge: 140,
  /** School pill: 192px in both modes (Dec 6 fix — the 144px
   *  single-row cap truncated even a short name: "StudySMART ×
   *  Test School" rendered "StudySMART × Tes…" at 1920px despite
   *  free space in the bar. Longer names still truncate, with the
   *  full name in the title tooltip). */
  schoolPillSingleRow: 192,
  schoolPillTwoRow: 192,
  schoolPillCompact: 160,
  /** Period switcher: 192px in both modes (Dec 6 fix — the 160px
   *  single-row cap truncated "No periods yet" to "No periods …";
   *  the button holds a clock icon + text + chevron, ~170px). */
  periodSwitcherSingleRow: 192,
  periodSwitcherTwoRow: 192,
  /** All 5 tabs, labels + chevrons + padding, with / without icons. */
  tabsWithIcons: 847,
  tabsNoIcons: 747,
  /** Single-row right group uses the short "Student View" label. */
  rightGroupSingleRow: 372,
  /** Two-row right group uses the full "Preview Student View" label. */
  rightGroupTwoRow: 450,
  /** Silent Help badge on the Classroom tab (up to 2 digits). */
  silentHelpBadge: 36,
  /** "End Study Mode (Active)" is longer than "Activate Study Mode". */
  activeStudyModeExtra: 30,
  /** gap-x-2 between the groups (4 gaps single-row, 3 gaps two-row). */
  groupGapsSingleRow: 32,
  groupGapsTwoRow: 24,
  /** Container px-3 on both sides. */
  containerPadding: 24,
} as const;

/** Worst-case single-row width: badge present + Study Mode active. */
export function teacherPortalNavSingleRowWorstCasePx(): number {
  const b = TEACHER_PORTAL_NAV_WIDTH_BUDGET;
  return (
    b.leftGroup +
    b.schoolPillSingleRow +
    b.periodSwitcherSingleRow +
    b.tabsNoIcons +
    b.rightGroupSingleRow +
    b.groupGapsSingleRow +
    b.silentHelpBadge +
    b.activeStudyModeExtra
  );
}

/** Two-row mode at 1366px: width of row 1 (brand + pills + right). */
export function teacherPortalNavTwoRowFirstRowPx(): number {
  const b = TEACHER_PORTAL_NAV_WIDTH_BUDGET;
  return (
    b.leftGroup +
    b.schoolPillTwoRow +
    b.periodSwitcherTwoRow +
    b.rightGroupTwoRow +
    b.groupGapsTwoRow
  );
}

/** Two-row mode at 1366px: width of row 2 (tabs + Silent Help badge). */
export function teacherPortalNavTwoRowSecondRowPx(): number {
  const b = TEACHER_PORTAL_NAV_WIDTH_BUDGET;
  return b.tabsWithIcons + b.silentHelpBadge;
}

/**
 * Two-row mode at 1024px: width of row 1. The badge is hidden below
 * xl, the school pill caps at 160px, and the right group uses the
 * short "Student View" label (all per the JSX classes).
 */
export function teacherPortalNavTwoRowFirstRowAt1024Px(): number {
  const b = TEACHER_PORTAL_NAV_WIDTH_BUDGET;
  return (
    b.leftGroupNoBadge +
    b.schoolPillCompact +
    b.periodSwitcherTwoRow +
    b.rightGroupSingleRow +
    b.groupGapsTwoRow
  );
}

const STUDY_MODE_POLL_MS = 10_000;
const SILENT_HELP_POLL_MS = 30_000;

function findActiveSession(sessions: StudyModeSession[]): StudyModeSession | null {
  return (
    sessions.find((s) =>
      isSessionActive({
        id: s.id,
        school_id: s.school_id,
        teacher_id: s.teacher_id,
        assignment_id: s.assignment_id,
        status: s.status,
        settings: s.settings ?? {},
        ends_at: s.ends_at,
      })
    ) ?? null
  );
}

export default function TeacherPortalNav({
  school,
  userId,
  token,
  email,
  displayName,
  avatarChoice,
  isAdmin,
  isTech,
  roleLabel,
  activeSection,
  activeHref,
  onNavigate,
  periods,
  selectedPeriodId,
  onSelectPeriod,
  previewingStudentView,
  onToggleStudentPreview,
  onOpenAccount,
  onSignOut,
  signingOut,
  onNotice,
}: {
  school: RegisteredSchool;
  userId: string;
  token: string | null;
  email: string | null;
  displayName: string | null;
  avatarChoice: string | null;
  isAdmin: boolean;
  /** True when the signed-in member's role is tech_department —
   *  shows the Tech portal link (school_admin sees it too). */
  isTech?: boolean;
  roleLabel: string;
  activeSection: PortalSectionId;
  /** When set (the Executive/Tech standalone routes), no section
   *  tab is highlighted — neither route is a portal section. */
  activeHref?: string | null;
  onNavigate: (section: PortalSectionId) => void;
  /** Real imported schedule periods (listSchedulePeriods). */
  periods: SchedulePeriodRow[];
  selectedPeriodId: string | null;
  onSelectPeriod: (periodId: string | null) => void;
  previewingStudentView: boolean;
  onToggleStudentPreview: () => void;
  onOpenAccount: () => void;
  onSignOut: () => void;
  signingOut: boolean;
  onNotice: (msg: string) => void;
}) {
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [activeSession, setActiveSession] = useState<StudyModeSession | null>(null);
  const [studyModeBusy, setStudyModeBusy] = useState(false);
  const [unreadHelp, setUnreadHelp] = useState<number | null>(null);

  // Wave 33 Job F — which portal links this nav may offer, through
  // the single tested predicate (lib/school.ts portalLinksForRole):
  // Executive for school_admin only, Tech for school_admin +
  // tech_department, neither for teachers or students. The props
  // stay booleans; the role is re-derived here so the avatar menu
  // and the mobile drawer cannot drift apart.
  const portalLinks = portalLinksForRole(
    isAdmin ? "school_admin" : isTech ? "tech_department" : "teacher",
  );

  const toggleMenu = (id: string) => setOpenMenu((cur) => (cur === id ? null : id));
  const closeMenus = () => setOpenMenu(null);

  /** Live Study Mode state — polled like StudyModeBar so the nav
   *  button and the full control bar below never disagree for long. */
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const list = await listActiveStudyModeSessions(school.id);
      if (!cancelled) setActiveSession(findActiveSession(list));
    };
    void load();
    const id = window.setInterval(load, STUDY_MODE_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [school.id]);

  /** Unread Silent Help count from the same API the Alerts tab
   *  reads. needsMigration / fetch failure → null → no badge. */
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const res = await authedFetch(
          `/api/silent-help?schoolId=${encodeURIComponent(school.id)}`,
          { cache: "no-store" }
        );
        const data = (await res.json()) as {
          alerts?: Array<{ resolved?: boolean | null }>;
          needsMigration?: boolean;
        };
        if (cancelled) return;
        if (!res.ok || data.needsMigration) {
          setUnreadHelp(null);
          return;
        }
        setUnreadHelp(unreadSilentHelpCount(data.alerts ?? []));
      } catch {
        if (!cancelled) setUnreadHelp(null);
      }
    };
    void load();
    const id = window.setInterval(load, SILENT_HELP_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [school.id]);

  /** Mobile slide-out (Wave 14, Job 2): Escape closes it, and
   *  while it is open the page behind it does not scroll — the
   *  drawer is the scroll container (.nav-drawer-scroll). Tapping
   *  outside closes it via the overlay button in the drawer JSX. */
  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [mobileOpen]);

  /** 1-click lockdown from the nav: same defaults as the full
   *  Study Mode bar (default locks, 45 minutes, whole class). The
   *  full bar below stays for custom settings. */
  async function activateStudyMode() {
    setStudyModeBusy(true);
    const endsAt = new Date(Date.now() + 45 * 60 * 1000).toISOString();
    const session = await createStudyModeSession(
      {
        school_id: school.id,
        teacher_id: userId,
        assignment_id: null,
        settings: DEFAULT_STUDY_MODE_SETTINGS as Record<string, boolean>,
        ends_at: endsAt,
      },
      token
    );
    setStudyModeBusy(false);
    if (session) {
      setActiveSession(session);
      onNotice("Study Mode is live for 45 minutes — students see the lock badge now.");
    } else {
      onNotice(
        "Could not start Study Mode — the study-mode tables may not be set up yet (migration 0018). Use the Live Classroom panel below for details."
      );
    }
  }

  async function endStudyMode() {
    if (!activeSession) return;
    setStudyModeBusy(true);
    const ok = await endStudyModeSession(activeSession.id, token);
    setStudyModeBusy(false);
    if (ok) {
      setActiveSession(null);
      onNotice("Study Mode ended — every student is unlocked instantly.");
    } else {
      onNotice("Could not end Study Mode — try again, or use the Live Classroom panel below.");
    }
  }

  const selectedPeriod = periods.find((p) => p.id === selectedPeriodId) ?? null;
  const visibleTabs = NAV_TABS.filter((t) => !t.adminOnly || isAdmin);
  /** Standalone routes (Executive/Tech) highlight no section tab. */
  const highlightSection: PortalSectionId | null = activeHref ? null : activeSection;

  const goTo = (section: PortalSectionId) => {
    closeMenus();
    setMobileOpen(false);
    onNavigate(section);
  };

  const tabLink = (section: PortalSectionId) => ({
    href: teacherPortalTabHref(section),
    onClick: (e: React.MouseEvent<HTMLAnchorElement>) => {
      // No reload: switch the section in place and keep the URL
      // deep-linkable (Wave 5's ?tab=). A plain middle-click /
      // open-in-new-tab still works — the mount effect reads ?tab=.
      e.preventDefault();
      goTo(section);
    },
  });

  const badge = (count: number | null) =>
    count !== null && count > 0 ? (
      <span className="ml-1 inline-flex min-w-5 items-center justify-center rounded-full bg-rose-600 px-1.5 py-0.5 text-[11px] font-extrabold leading-none text-white">
        {count > 99 ? "99+" : count}
      </span>
    ) : null;

  /**
   * Study Mode button. `fullLabelOnMobile` is true for the
   * slide-out drawer, where the full label fits; in the top bar it
   * is false, so below sm the button is icon-only (Wave 14, Job 2:
   * the full "Activate Study Mode" label made row 1 ~503px at
   * 360px, so the bar wrapped to two rows on every phone).
   * aria-label carries the meaning when the label is hidden.
   */
  const studyModeButtonEl = (fullLabelOnMobile: boolean) => (
    <button
      type="button"
      onClick={() => void (activeSession ? endStudyMode() : activateStudyMode())}
      disabled={studyModeBusy}
      aria-label={
        activeSession ? "End Study Mode (Active)" : "Activate Study Mode"
      }
      title={
        activeSession
          ? "End the live Study Mode session — every student unlocks instantly"
          : "Lock student tabs for 45 minutes with the default blocks (same as the Live Classroom panel below)"
      }
      className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-extrabold text-white shadow disabled:opacity-60 ${
        activeSession ? "animate-pulse bg-rose-700" : "bg-rose-600 hover:bg-rose-700"
      }`}
    >
      {studyModeBusy ? (
        <Loader2 className="h-4 w-4 animate-spin" />
      ) : (
        <Lock className="h-4 w-4" />
      )}
      {studyModeBusy ? (
        <span>{activeSession ? "Ending…" : "Starting…"}</span>
      ) : activeSession ? (
        <span>
          <span className="hidden sm:inline">End Study Mode (Active)</span>
          {fullLabelOnMobile && <span className="sm:hidden">End Study Mode</span>}
        </span>
      ) : (
        <span>
          <span className="hidden sm:inline">Activate Study Mode</span>
          {fullLabelOnMobile && <span className="sm:hidden">Study Mode</span>}
        </span>
      )}
    </button>
  );

  const studentViewButton = (
    <button
      type="button"
      onClick={onToggleStudentPreview}
      title={
        previewingStudentView
          ? "Back to the Educator Portal"
          : "Preview what students at this school see on the Study Hub home"
      }
      aria-pressed={previewingStudentView}
      className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-bold ${
        previewingStudentView
          ? "border-indigo-600 bg-indigo-600 text-white"
          : "border-ink-300 text-ink-700 hover:bg-ink-50 dark:border-ink-600 dark:text-ink-200 dark:hover:bg-ink-800"
      }`}
    >
      <Eye className="h-4 w-4" />
      {/* Full label up to the single-row breakpoint; the short label
          in single-row mode saves ~76px toward the 1920px budget. */}
      <span className="hidden xl:inline min-[1900px]:hidden">
        {previewingStudentView ? "Back to Educator Portal" : "Preview Student View"}
      </span>
      <span className="xl:hidden min-[1900px]:inline">Student View</span>
    </button>
  );

  return (
    <>
    <header className="sticky top-0 z-50 border-b border-ink-200 bg-white/95 shadow-sm backdrop-blur dark:border-ink-700 dark:bg-ink-900/95">
      {/* No max-w cap (Wave 7): the bar uses the full viewport width.
          flex-wrap + the nav's basis-full below 1900px gives the
          two-row mode; min-[1900px]:flex-nowrap is the single row. */}
      <div className="relative z-50 mx-auto flex w-full flex-wrap items-center gap-x-2 gap-y-1 px-2 py-2 sm:px-3 min-[1900px]:flex-nowrap">
        {/* Hamburger — mobile / tablet slide-out menu. */}
        <button
          type="button"
          onClick={() => setMobileOpen(true)}
          aria-label="Open portal menu"
          className="inline-flex shrink-0 rounded-lg border border-ink-300 p-2 dark:border-ink-600 lg:hidden"
        >
          <Menu className="h-5 w-5" />
        </button>

        {/* LEFT — brand, portal tag, school badge, period switcher. */}
        <a
          href="/"
          className="flex shrink-0 items-center gap-1.5"
          title="StudySMART — back to the Study Hub"
        >
          <GraduationCap className="h-6 w-6 text-indigo-600" />
          <span className="text-base font-extrabold tracking-tight text-ink-900 dark:text-white">
            StudySMART
          </span>
          {/* Badge hides below xl: same responsive-compression pattern
              as the short button labels — it is visible at both
              pinned widths (1366px and 1920px). */}
          <span className="hidden rounded-full bg-indigo-100 px-2 py-0.5 text-[11px] font-extrabold uppercase tracking-wide text-indigo-800 dark:bg-indigo-900/50 dark:text-indigo-200 xl:inline-block">
            Educator Portal
          </span>
        </a>
        {/* School pill: 192px cap in both modes (Dec 6 fix — a
            144px cap truncated "StudySMART × Test School"). */}
        <span
          className="hidden max-w-40 truncate rounded-full border border-ink-200 px-2.5 py-1 text-xs font-bold text-ink-600 dark:border-ink-700 dark:text-ink-300 md:inline-block xl:max-w-48 min-[1900px]:max-w-48"
          title={`StudySMART × ${school.name}`}
        >
          StudySMART × {school.name}
        </span>

        {/* Period switcher — real imported schedule periods only.
            Hidden below sm (Wave 14, Job 2): at 360px it cost
            ~144px and pushed row 1 to two rows. The slide-out
            drawer already lists every period, so nothing is lost
            on phones. */}
        <div className="relative hidden shrink-0 sm:block">
          <button
            type="button"
            onClick={() => toggleMenu("period")}
            aria-expanded={openMenu === "period"}
            aria-label="Switch class period"
            title={
              periods.length === 0
                ? "No schedule imported yet — open Schedule to import one"
                : selectedPeriod
                  ? `Current period: ${periodDisplayLabel(selectedPeriod)} — switch class period`
                  : "Switch class period"
            }
            className="inline-flex max-w-36 items-center gap-1 rounded-lg border border-ink-300 px-2.5 py-2 text-xs font-bold text-ink-700 hover:bg-ink-50 dark:border-ink-600 dark:text-ink-200 dark:hover:bg-ink-800 sm:max-w-48 sm:text-sm min-[1900px]:max-w-48"
          >
            <ClockIcon />
            <span className="truncate">
              {periods.length === 0
                ? "No periods yet"
                : selectedPeriod
                  ? periodDisplayLabel(selectedPeriod)
                  : "All classes"}
            </span>
            <ChevronDown className="h-4 w-4 shrink-0" />
          </button>
          {openMenu === "period" && (
            <div className="absolute left-0 top-full z-50 mt-1 w-72 rounded-xl border border-ink-200 bg-white p-1 shadow-lg dark:border-ink-700 dark:bg-ink-800">
              {periods.length === 0 ? (
                <div className="px-3 py-2 text-sm">
                  <p className="font-bold text-ink-900 dark:text-white">No schedule imported yet</p>
                  <p className="mt-0.5 text-xs text-ink-500 dark:text-ink-400">
                    Periods come from your imported schedule — nothing is guessed.
                  </p>
                  <a
                    {...tabLink("schedule")}
                    className="mt-2 inline-block rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white"
                  >
                    Import a schedule
                  </a>
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      onSelectPeriod(null);
                      closeMenus();
                    }}
                    className={`block w-full rounded-lg px-3 py-2 text-left text-sm font-bold hover:bg-ink-50 dark:hover:bg-ink-900 ${
                      selectedPeriodId === null ? "text-indigo-700 dark:text-indigo-300" : ""
                    }`}
                  >
                    All classes
                  </button>
                  {periods.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        onSelectPeriod(p.id);
                        closeMenus();
                        onNavigate("schedule");
                      }}
                      aria-current={selectedPeriodId === p.id ? "true" : undefined}
                      className={`block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-ink-50 dark:hover:bg-ink-900 ${
                        selectedPeriodId === p.id
                          ? "font-extrabold text-indigo-700 dark:text-indigo-300"
                          : "font-semibold"
                      }`}
                    >
                      {periodDisplayLabel(p)}
                      <span className="block text-xs font-medium text-ink-500 dark:text-ink-400">
                        {p.start_time}–{p.end_time}
                        {p.room ? ` · ${p.room}` : ""}
                        {p.days ? ` · ${p.days}` : ""}
                      </span>
                    </button>
                  ))}
                </>
              )}
            </div>
          )}
        </div>

        {/* CENTER — the 5 core tabs (desktop). Below 1900px this is
            a full-width second row (order-3 + basis-full); at 1900px+
            it sits between the left and right groups as flex-1
            min-w-0, so it can never paint over the right group.
            NO overflow-x-auto here: it would clip the tab dropdowns
            (absolutely positioned inside this nav). */}
        <nav
          className="order-3 hidden min-w-0 basis-full items-center justify-center gap-0.5 lg:flex min-[1900px]:order-none min-[1900px]:basis-auto min-[1900px]:flex-1"
          aria-label="Teacher portal"
        >
          {visibleTabs.map((tab) => {
            const isActive = highlightSection === tab.section;
            const tabBadge = tab.badge === "silent-help" ? unreadHelp : null;
            const icon =
              tab.id === "classroom" ? (
                <Users className="h-4 w-4" />
              ) : tab.id === "create" ? (
                <Sparkles className="h-4 w-4" />
              ) : tab.id === "schedule" ? (
                <CalendarDays className="h-4 w-4" />
              ) : tab.id === "lounge" ? (
                <BookOpen className="h-4 w-4" />
              ) : (
                <Settings className="h-4 w-4" />
              );
            const tabLinkEl = (
              <a
                {...tabLink(tab.section)}
                aria-current={isActive ? "page" : undefined}
                className={`relative inline-flex items-center whitespace-nowrap rounded-t-lg px-2 py-2 text-sm font-bold ${
                  isActive
                    ? "text-indigo-700 dark:text-indigo-300"
                    : "text-ink-600 hover:text-ink-900 dark:text-ink-300 dark:hover:text-white"
                }`}
              >
                {/* Icons show in two-row mode; hidden in single-row
                    mode to save ~100px toward the 1920px budget —
                    the labels carry the meaning. */}
                <span className="mr-1 inline-flex min-[1900px]:hidden">{icon}</span>
                {tab.label}
                {badge(tabBadge)}
                <span
                  className={`absolute inset-x-2 bottom-0 h-0.5 rounded-full ${
                    isActive ? "bg-indigo-600" : "bg-transparent"
                  }`}
                />
              </a>
            );
            if (!tab.items) return <div key={tab.id}>{tabLinkEl}</div>;
            return (
              <div key={tab.id} className="relative flex items-center">
                {tabLinkEl}
                <button
                  type="button"
                  onClick={() => toggleMenu(tab.id)}
                  aria-expanded={openMenu === tab.id}
                  aria-label={`${tab.label} — more links`}
                  className={`rounded-md p-1 ${
                    isActive
                      ? "text-indigo-700 dark:text-indigo-300"
                      : "text-ink-600 hover:text-ink-900 dark:text-ink-300 dark:hover:text-white"
                  }`}
                >
                  <ChevronDown className="h-3.5 w-3.5" />
                </button>
                {openMenu === tab.id && (
                  <div className="absolute left-1/2 top-full z-50 mt-1 w-72 -translate-x-1/2 rounded-xl border border-ink-200 bg-white p-1 shadow-lg dark:border-ink-700 dark:bg-ink-800">
                    {tab.items.map((item) => (
                      <a
                        key={item.label}
                        {...tabLink(item.section)}
                        className={`flex items-center justify-between rounded-lg px-3 py-2 text-sm font-semibold hover:bg-ink-50 dark:hover:bg-ink-900 ${
                          highlightSection === item.section
                            ? "text-indigo-700 dark:text-indigo-300"
                            : "text-ink-700 dark:text-ink-200"
                        }`}
                      >
                        <span>{item.label}</span>
                        {item.badge === "silent-help" ? badge(unreadHelp) : null}
                      </a>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        {/* RIGHT — lockdown, student view, avatar menu. ml-auto puts
            it at the right edge of row 1 in two-row mode; in
            single-row mode the flex-1 nav already pushes it right. */}
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {studyModeButtonEl(false)}
          <div className="hidden md:block">{studentViewButton}</div>

          {/* Teacher avatar / profile menu. */}
          <div className="relative">
            <button
              type="button"
              onClick={() => toggleMenu("profile")}
              aria-expanded={openMenu === "profile"}
              aria-label="Teacher account menu"
              className="flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-full p-0.5 hover:bg-ink-50 dark:hover:bg-ink-800"
            >
              <Avatar displayName={displayName ?? email} avatarChoice={avatarChoice} size={34} />
              <ChevronDown className="hidden h-4 w-4 text-ink-500 sm:block" />
            </button>
            {openMenu === "profile" && (
              <div className="absolute right-0 top-full z-50 mt-1 w-72 rounded-xl border border-ink-200 bg-white p-1 shadow-lg dark:border-ink-700 dark:bg-ink-800">
                <div className="border-b border-ink-100 px-3 py-2 dark:border-ink-700">
                  <p className="truncate text-sm font-extrabold text-ink-900 dark:text-white">
                    {displayName ?? email ?? "Teacher"}
                  </p>
                  <p className="truncate text-xs text-ink-500 dark:text-ink-400">
                    {email ?? ""} · {roleLabel} · {school.name}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    closeMenus();
                    onOpenAccount();
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-semibold hover:bg-ink-50 dark:hover:bg-ink-900"
                >
                  <User className="h-4 w-4" /> Account settings
                </button>
                <a
                  {...tabLink("schedule")}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-semibold hover:bg-ink-50 dark:hover:bg-ink-900"
                >
                  <CalendarDays className="h-4 w-4" /> Schedule import &amp; feed
                </a>
                {/* Executive / Tech portals (Wave 8): role-gated links,
                    not center tabs — the pinned width budget leaves no
                    room for two more tabs (see the file header). The
                    gate is portalLinksForRole (Wave 33 Job F): the
                    same predicate the Account modal uses, so the two
                    menus cannot disagree about who sees which link. */}
                {portalLinks.executive && (
                  <a
                    href="/school-admin/executive"
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-semibold hover:bg-ink-50 dark:hover:bg-ink-900"
                  >
                    <ShieldCheck className="h-4 w-4" /> Executive portal
                  </a>
                )}
                {portalLinks.tech && (
                  <a
                    href="/school-admin/tech"
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-semibold hover:bg-ink-50 dark:hover:bg-ink-900"
                  >
                    <Wrench className="h-4 w-4" /> Tech portal
                  </a>
                )}
                <a
                  href="/"
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-semibold hover:bg-ink-50 dark:hover:bg-ink-900"
                >
                  <ArrowLeft className="h-4 w-4" /> Back to Study Hub
                </a>
                <button
                  type="button"
                  onClick={() => {
                    closeMenus();
                    onSignOut();
                  }}
                  disabled={signingOut}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-60 dark:text-rose-300 dark:hover:bg-rose-950/40"
                >
                  <LogOut className="h-4 w-4" /> {signingOut ? "Signing out…" : "Sign out"}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Click-away + Escape closes any open dropdown. */}
      {openMenu !== null && (
        <button
          type="button"
          aria-label="Close menu"
          className="fixed inset-0 z-40 cursor-default"
          onClick={closeMenus}
        />
      )}
    </header>

      {/* Mobile / tablet slide-out menu. Rendered OUTSIDE the <header>
          above (see the file header): the header's backdrop-blur
          makes it a containing block for fixed-position descendants,
          so a `fixed inset-0` overlay inside it would pin to the
          header's box instead of the viewport. As a sibling of the
          header it pins to the viewport; .nav-drawer-overlay sizes
          it to the visible viewport (100dvh) on phone Safari, and
          .nav-drawer-scroll makes the drawer itself the momentum
          scroll container (app/globals.css). */}
      {mobileOpen && (
        <div className="nav-drawer-overlay fixed inset-x-0 top-0 z-[60] lg:hidden">
          <button
            type="button"
            aria-label="Close menu"
            className="absolute inset-0 bg-black/40"
            onClick={() => setMobileOpen(false)}
          />
          <div className="nav-drawer-scroll absolute inset-y-0 left-0 flex w-80 max-w-[85vw] flex-col bg-white shadow-xl dark:bg-ink-900">
            <div className="flex items-center justify-between gap-2 border-b border-ink-100 px-4 py-3 dark:border-ink-700">
              <span className="min-w-0 truncate text-sm font-extrabold text-ink-900 dark:text-white">
                StudySMART × {school.name}
              </span>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                aria-label="Close menu"
                className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg p-2 hover:bg-ink-50 dark:hover:bg-ink-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="border-b border-ink-100 px-4 py-3 dark:border-ink-700">
              <p className="text-xs font-extrabold uppercase tracking-wide text-ink-500 dark:text-ink-400">
                Class period
              </p>
              {periods.length === 0 ? (
                <a
                  {...tabLink("schedule")}
                  className="mt-1 flex min-h-11 items-center text-sm font-semibold text-indigo-700 dark:text-indigo-300"
                >
                  No schedule imported yet — import one
                </a>
              ) : (
                <div className="mt-1 space-y-1">
                  <button
                    type="button"
                    onClick={() => {
                      onSelectPeriod(null);
                      setMobileOpen(false);
                    }}
                    className={`block min-h-11 w-full rounded-lg px-2 py-2.5 text-left text-sm font-semibold ${
                      selectedPeriodId === null ? "bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300" : ""
                    }`}
                  >
                    All classes
                  </button>
                  {periods.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        onSelectPeriod(p.id);
                        setMobileOpen(false);
                        onNavigate("schedule");
                      }}
                      className={`block min-h-11 w-full rounded-lg px-2 py-2.5 text-left text-sm font-semibold ${
                        selectedPeriodId === p.id
                          ? "bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300"
                          : ""
                      }`}
                    >
                      {periodDisplayLabel(p)}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <nav className="flex-1 px-2 py-2" aria-label="Teacher portal menu">
              {visibleTabs.map((tab) => (
                <div key={tab.id} className="py-1">
                  <a
                    {...tabLink(tab.section)}
                    className={`flex min-h-11 items-center justify-between rounded-lg px-3 py-3 text-sm font-extrabold ${
                      highlightSection === tab.section
                        ? "bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300"
                        : "text-ink-900 dark:text-white"
                    }`}
                  >
                    <span>{tab.label}</span>
                    {tab.badge === "silent-help" ? badge(unreadHelp) : null}
                  </a>
                  {tab.items?.map((item) => (
                    <a
                      key={item.label}
                      {...tabLink(item.section)}
                      className={`ml-4 flex min-h-11 items-center justify-between rounded-lg px-3 py-2.5 text-sm font-semibold ${
                        highlightSection === item.section
                          ? "text-indigo-700 dark:text-indigo-300"
                          : "text-ink-600 dark:text-ink-300"
                      }`}
                    >
                      <span>{item.label}</span>
                      {item.badge === "silent-help" ? badge(unreadHelp) : null}
                    </a>
                  ))}
                </div>
              ))}
            </nav>

            {/* Executive / Tech portals (Wave 8) — same role gating
                as the avatar menu above (portalLinksForRole). */}
            {portalLinks.tech && (
              <div className="border-t border-ink-100 px-2 py-2 dark:border-ink-700">
                {portalLinks.executive && (
                  <a
                    href="/school-admin/executive"
                    className="flex min-h-11 items-center gap-2 rounded-lg px-3 py-2 text-sm font-extrabold text-ink-900 dark:text-white"
                  >
                    <ShieldCheck className="h-4 w-4" /> Executive portal
                  </a>
                )}
                <a
                  href="/school-admin/tech"
                  className="flex min-h-11 items-center gap-2 rounded-lg px-3 py-2 text-sm font-extrabold text-ink-900 dark:text-white"
                >
                  <Wrench className="h-4 w-4" /> Tech portal
                </a>
              </div>
            )}

            <div className="space-y-2 border-t border-ink-100 px-4 py-3 dark:border-ink-700">
              {studyModeButtonEl(true)}
              <div className="md:hidden">{studentViewButton}</div>
              <button
                type="button"
                onClick={() => {
                  setMobileOpen(false);
                  onOpenAccount();
                }}
                className="flex min-h-11 w-full items-center gap-2 rounded-lg border border-ink-300 px-3 py-2 text-sm font-bold dark:border-ink-600"
              >
                <User className="h-4 w-4" /> Account settings
              </button>
              <a
                href="/"
                className="flex min-h-11 w-full items-center gap-2 rounded-lg border border-ink-300 px-3 py-2 text-sm font-bold dark:border-ink-600"
              >
                <ArrowLeft className="h-4 w-4" /> Back to Study Hub
              </a>
              <button
                type="button"
                onClick={() => {
                  setMobileOpen(false);
                  onSignOut();
                }}
                disabled={signingOut}
                className="flex min-h-11 w-full items-center gap-2 rounded-lg border border-rose-300 px-3 py-2 text-sm font-bold text-rose-700 disabled:opacity-60 dark:border-rose-800 dark:text-rose-300"
              >
                <LogOut className="h-4 w-4" /> {signingOut ? "Signing out…" : "Sign out"}
              </button>
              <p className="flex items-center gap-1 text-xs text-ink-500 dark:text-ink-400">
                <Bell className="h-3.5 w-3.5" />
                Signed in as {email ?? "teacher"} · {roleLabel}
              </p>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function ClockIcon() {
  return (
    <svg
      className="h-4 w-4 shrink-0"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <circle cx="12" cy="12" r="10" />
      <polyline points="12 6 12 12 16 14" />
    </svg>
  );
}
