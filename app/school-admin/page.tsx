"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  PILOT_MAX_TEACHERS,
  SCHOOL_PRICE_MONTHLY_USD,
  SCHOOL_PRICE_YEARLY_USD,
  SCHOOL_STANDARD_NEXT_YEAR_MONTHLY_USD,
  bulkVipCodes,
  canAccessTeacherPortal,
  displayNameWhileLoading,
  formatUsd,
  isPilotActive,
  pilotDaysRemaining,
  resolveStudentDisplayName,
  schoolCodePrefix,
  studyKitBundleForGuide,
  vipCodeForSchool,
  type RegisteredSchool,
  type SchoolRole,
} from "@/lib/school";
import { teacherRequestsListState } from "@/lib/accountModalUx";
import {
  addSchoolDomain,
  answerQuestion,
  createSchoolTask,
  createStaffThread,
  createVipCode,
  findSchoolByEmail,
  getMySchoolMembership,
  getStudentDisplayNames,
  getStudentTracker,
  joinSchool,
  listSchoolDomains,
  listMySchoolMemberships,
  listSchoolMembers,
  listSchoolQuestions,
  listSchoolTasks,
  listSchedulePeriods,
  listSchools,
  listStaffMessages,
  listStaffThreads,
  listStudentMetrics,
  listTaskProgress,
  listVipCodes,
  postStaffMessage,
  registerSchool,
  setMembershipRole,
  setMembershipStatus,
  unansweredSchoolQuestions,
  type SchedulePeriodRow,
  type SchoolMembership,
  type SchoolQuestion,
  type SchoolTask,
  type StaffMessage,
  type StaffThread,
  type StudentMetricsByUser,
  type StudentTrackerRow,
  type VipCodeRow,
} from "@/lib/schoolSupabase";
import {
  createTeacherInvite,
  listTeacherInvites,
  redeemTeacherInvite,
  revokeTeacherInvite,
  type TeacherInviteRow,
} from "@/lib/teacherInvites";
import { generateTeacherInviteCode } from "@/lib/teacherInviteCodes";
import { parseSchedule } from "@/lib/schoolSchedule";
import { panelMembershipForRoster } from "@/lib/classCodesServer";
import { buildGradebookCsv, trackerRowsToGradebookRows } from "@/lib/gradebook";
import { getSupabase, getProfilesByIds, listMyGuides, getMyProfile, type AppUser, type Profile, type StudyGuideRow } from "@/lib/supabase";
import { withDeadline } from "@/lib/withDeadline";
import { applyStyle, getStyle, type StyleId } from "@/lib/style";
import { portalRedirectForAccount } from "@/lib/portalGuard";
import TeacherPortalNav, { type PortalSectionId } from "@/components/TeacherPortalNav";
import Friends from "@/components/Friends";
import { buildStaffRoster, staffUserIds, type StaffRosterEntry } from "@/lib/staffLounge";
import ClassCodeGenerator from "@/components/ClassCodeGenerator";
import AuthModal from "@/components/AuthModal";
import SchoolPilotRedeem from "@/components/SchoolPilotRedeem";
import FoundingSchoolsBanner from "@/components/FoundingSchoolsBanner";
import SchoolInvoiceSplit from "@/components/SchoolInvoiceSplit";
import { BellRingerTool, GradebookExport, SilentHelpAlerts } from "@/components/TeacherTools";
import {
  ExitTicketLive,
  MissingWorkNudges,
  ReadingLevelSplitter,
  RetakeTicketGenerator,
  StandardsTagger,
  StudyGroupsBuilder,
} from "@/components/TeacherPortalExtras";
import StudyModeBar from "@/components/StudyModeBar";
import ReviewPromptHost from "@/components/ReviewPromptHost";
import { announceReviewMilestone } from "@/lib/reviews";
import AssignmentBuilder from "@/components/AssignmentBuilder";
import TeacherQuickAssign from "@/components/TeacherQuickAssign";
import { CALCULATOR_PERMISSION_LABELS, type CalculatorPermission } from "@/lib/studyMode";
import GrowthBadges from "@/components/GrowthBadges";
import AccommodationsPanel from "@/components/AccommodationsPanel";
import ConfessionsPoll from "@/components/ConfessionsPoll";

/**
 * /school-admin — the School Plan portal (Batch 2, Dec 4).
 * Own route, NOT a top-level nav tab.
 *
 * Roles: school_admin (seats, domains, VIP codes, teacher approval) and
 * teacher (tracker, tasks, AI material, Staff Lounge). Students are
 * routed to the Custom School Student Version instead — they never
 * land here.
 *
 * Eight sections: (a) schedule + period switcher + rosters, (b) student
 * activity/mastery tracker, (c) AI material generator, (d) create &
 * share guides/tasks, (e) Staff Lounge, (f) plan/seat management,
 * (g) Teaching Tools — bell-ringer, gradebook export, growth badges,
 * accommodations, confessions poll (Batch 3), (h) Alerts — silent-help
 * pings + tab-switch alerts (Batch 3), (i) Class Tools — reading-level
 * splitter, missing-work/low-score nudges, study groups, exit ticket,
 * standards tagger, retake tickets (Batch 4, B5), (j) Assignment
 * Builder — 3-step setup, drag-and-drop question canvas,
 * subject-adaptive symbol palette, publish (assign / printable PDF /
 * Battle Arena game) (Dec 5).
 *
 * Tracker honesty (b, Dec 5): Music Studio /100, Teach-Back /10,
 * Brain Dump accuracy, Tab-Lock streak and Pomodoro minutes come
 * from the student's own device, synced best-effort into
 * student_metrics (migration 0024) — until a student has synced,
 * or the migration is not applied live yet, those cells say
 * "not measured". Brain Dump only ever shows a real AI-graded
 * score (opt-in check); Tab-Lock only ever shows consecutive days
 * with a real locked focus session. The tracker polls every 10s
 * while it is open.
 */

/** Portal sections — the same ids TeacherPortalNav deep-links to
 *  (?tab=<section>, Wave 5). The nav owns the canonical list. */
type SectionId = PortalSectionId;

const SECTIONS: Array<{ id: SectionId; label: string }> = [
  { id: "schedule", label: "Schedule & Rosters" },
  { id: "tracker", label: "Student Tracker" },
  { id: "ai", label: "AI Material" },
  { id: "tasks", label: "Guides & Tasks" },
  { id: "lounge", label: "Staff Lounge" },
  { id: "plan", label: "Plan & Seats" },
  { id: "teaching", label: "Teaching Tools" },
  { id: "alerts", label: "Alerts" },
  { id: "class-tools", label: "Class Tools" },
  { id: "assignment-builder", label: "Assignment Builder" },
];

export default function SchoolAdminPage() {
  const router = useRouter();
  const [userId, setUserId] = useState<string | null>(null);
  const [email, setEmail] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [school, setSchool] = useState<RegisteredSchool | null>(null);
  const [membership, setMembership] = useState<SchoolMembership | null>(null);
  // Wave 39 Job B — ALL of this account's membership rows (any
  // school), for the shared portal classification below.
  // undefined = not read yet, null = read failed/timed out
  // (unknown — never treated as "no memberships").
  const [myMemberships, setMyMemberships] = useState<
    SchoolMembership[] | null | undefined
  >(undefined);
  // Wave 39 Job B — explicit join intent (?join=1, linked from the
  // For Schools page): the one deliberate entry point where a
  // learner account may reach the join / request-teacher-access
  // flow below. A bare direct visit by a student account redirects
  // to the Study Hub instead. Read in an effect (not the state
  // initializer) so server and first client render agree; the
  // redirect decision waits for joinIntentKnown.
  const [joinIntent, setJoinIntent] = useState(false);
  const [joinIntentKnown, setJoinIntentKnown] = useState(false);
  useEffect(() => {
    setJoinIntent(
      new URLSearchParams(window.location.search).get("join") === "1",
    );
    setJoinIntentKnown(true);
  }, []);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Wave 25 Job C — load timeout state (see load() below): the
  // overall deadline fired, or one lookup timed out on its own.
  // A timed-out lookup is NOT "no school" / "no membership" —
  // the render below shows an honest retry screen instead of the
  // register / join form for a check that never answered.
  const [loadTimedOut, setLoadTimedOut] = useState(false);
  const [schoolTimedOut, setSchoolTimedOut] = useState(false);
  const [membershipTimedOut, setMembershipTimedOut] = useState(false);
  // Bumps on every load() run: a stale run's late state (after a
  // Retry, or a detached load finishing past its deadline) must
  // never overwrite the current run's.
  const loadRunIdRef = useRef(0);
  const [section, setSection] = useState<SectionId>("schedule");
  const [notice, setNotice] = useState<string | null>(null);
  /** Wave 31 Job F — unanswered "Ask My Teacher" questions for
   *  this school, for the banner above the portal content (see the
   *  render below and the effect after handleNavigate). */
  const [unansweredQuestions, setUnansweredQuestions] = useState<
    SchoolQuestion[]
  >([]);
  const [signingOut, setSigningOut] = useState(false);
  /** The signed-in Supabase user + profile (nav avatar menu /
   *  account modal). */
  const [user, setUser] = useState<AppUser | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [style, setStyle] = useState<StyleId>("indigo");
  const [authOpen, setAuthOpen] = useState(false);
  // Wave 39 Job B — student portal blocking: a settled student /
  // learner account (student membership or onboarding, a stored
  // Student/Free version, or no staff source at all once signals
  // settle — the fresh account the Dec 11 preview check caught
  // landing on the join page) opening this URL directly is
  // redirected to the Study Hub. Guests keep the sign-in prompt,
  // pending staff keep the waiting state, approved staff keep the
  // portal, staff-intent keeps the join flow, and ?join=1 keeps
  // the explicit join entry reachable. Classification:
  // lib/portalGuard.ts classifyPortalAccount.
  const portalRedirect = portalRedirectForAccount(
    "/school-admin",
    {
      signedIn: userId !== null,
      signalsSettled: joinIntentKnown && myMemberships !== undefined,
      memberships: myMemberships ?? null,
      membershipRole: membership?.role ?? null,
      membershipStatus: membership?.status ?? null,
      onboardingRole: profile?.onboarding_school_role ?? null,
      storedSiteVersion: profile?.site_version ?? null,
      onboardingCompleted: profile?.onboarding_completed ?? null,
    },
    { explicitJoinIntent: joinIntent },
  );
  useEffect(() => {
    if (portalRedirect) router.replace(portalRedirect);
  }, [portalRedirect, router]);
  /** Class-period switcher (Wave 6 nav): the school's REAL imported
   *  schedule periods; null = "All classes". Selecting one drives
   *  the Schedule section and filters assigned tasks to that class. */
  const [periods, setPeriods] = useState<SchedulePeriodRow[]>([]);
  const [selectedPeriodId, setSelectedPeriodId] = useState<string | null>(null);
  /** Student View preview (Wave 6 nav toggle): the Custom School
   *  Student Version lives on the Study Hub home for student
   *  accounts — there is no /school-student route in code — so the
   *  toggle shows this honest banner + a link home, it does not
   *  pretend to render the student panel inside the portal. */
  const [previewingStudentView, setPreviewingStudentView] = useState(false);
  /** A task the teacher picked "Start Study Mode" on in Guides &
   *  Tasks — the Study Mode bar below preselects it as the session's
   *  assignment. */
  const [studyModeTaskId, setStudyModeTaskId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const sb = getSupabase();
    if (!sb) {
      setError("Accounts are not set up yet — Supabase is not configured.");
      setLoading(false);
      return;
    }
    const runId = ++loadRunIdRef.current;
    const alive = () => loadRunIdRef.current === runId;
    // The load "settles" exactly once per run — either it lands,
    // it fails honestly, or the overall deadline below fires.
    // A late landing after the deadline still applies its state
    // (and clears the timeout flag) — settle only guards the
    // loading flag itself.
    let settled = false;
    const settle = (fn: () => void) => {
      if (settled || !alive()) return;
      settled = true;
      fn();
    };
    // Wave 25 Job C — the Dec 9 re-test hung on "Loading your
    // school…" for ~50s. The old load() ran FIVE awaits strictly
    // in sequence (session → profile → school → membership →
    // periods) with no try/catch and no timeout, so any single
    // slow or throwing call — a network drop after one query, a
    // hanging getSession — stranded the page on the blank loading
    // screen: setLoading(false) sat at the end of the chain and
    // was unreachable once anything threw. Three fixes:
    // (1) PARALLEL: profile + school lookup run together (both
    // need only the session), then membership + periods together
    // (both need only the school) — the chain is 2 hops, not 5.
    // (2) DEADLINES: every call races a withDeadline (8s; 6s for
    // the profile, which the portal renders without), so a hung
    // query resolves to its fallback instead of hanging the page.
    // A lookup that times out is RECORDED (schoolTimedOut /
    // membershipTimedOut) so the render below shows an honest
    // "check timed out — retry" screen instead of the WRONG
    // screen (the register-school form for a timed-out school
    // lookup, or the join form for a timed-out membership one).
    // (3) OVERALL BOUND: the whole load races a 15s deadline —
    // past it the blank screen ends (the retry screen renders)
    // and the load keeps running detached, filling in when it
    // lands. A Retry bumps the run id, so a stale run's late
    // state can never overwrite the new one.
    setLoadTimedOut(false);
    setSchoolTimedOut(false);
    setMembershipTimedOut(false);
    setError(null);
    const deadline = setTimeout(() => {
      settle(() => {
        setLoadTimedOut(true);
        setLoading(false);
      });
    }, 15000);
    try {
      const session = await withDeadline(
        sb.auth
          .getSession()
          .then((r) => r.data.session ?? null)
          .catch(() => null),
        8000,
        null
      );
      if (!alive()) return;
      if (!session?.user) {
        settle(() => {
          setError("Sign in to open your school's admin portal.");
          setLoading(false);
        });
        return;
      }
      setUserId(session.user.id);
      setEmail(session.user.email ?? null);
      setToken(session.access_token);
      setUser(session.user);
      // Hop 1 (parallel): the profile (display name only — the
      // portal renders without it) and the school for this
      // email's domain.
      const [profile, schoolRes, myMembershipsRes] = await Promise.all([
        withDeadline(
          getMyProfile(session.user.id).catch(() => null),
          6000,
          null
        ),
        withDeadline(
          findSchoolByEmail(session.user.email, session.access_token)
            .catch(() => null)
            .then((school) => ({ timedOut: false, school })),
          8000,
          { timedOut: true, school: null }
        ),
        // Wave 39 Job B — every membership this account holds, for
        // the portal classification. A timeout/failure is null =
        // unknown, which never redirects anyone.
        withDeadline(
          listMySchoolMemberships(session.user.id, session.access_token).catch(
            () => null
          ),
          8000,
          null
        ),
      ]);
      if (!alive()) return;
      setProfile(profile);
      setMyMemberships(myMembershipsRes);
      setSchool(schoolRes.school);
      setSchoolTimedOut(schoolRes.timedOut);
      if (schoolRes.school) {
        // Hop 2 (parallel): this user's membership row and the
        // schedule periods the nav switcher needs. Wave 13 Fix 2:
        // pass the token — getMySchoolMembership's own doc says
        // the read silently returns nothing without it when the
        // caller has no session of its own, and the token-less
        // call left the panel disagreeing with the roster.
        const [membershipRes, loadedPeriods] = await Promise.all([
          withDeadline(
            getMySchoolMembership(
              schoolRes.school.id,
              session.user.id,
              session.access_token
            )
              .catch(() => null)
              .then((membership) => ({ timedOut: false, membership })),
            8000,
            { timedOut: true, membership: null }
          ),
          withDeadline(
            listSchedulePeriods(schoolRes.school.id).catch(() => []),
            8000,
            [] as SchedulePeriodRow[]
          ),
        ]);
        if (!alive()) return;
        setMembership(membershipRes.membership);
        setMembershipTimedOut(membershipRes.timedOut);
        setPeriods(loadedPeriods);
        setSelectedPeriodId((cur) => cur ?? loadedPeriods[0]?.id ?? null);
      }
      // Landed — in time, or late past the deadline (the late
      // landing still clears the timeout flag the deadline set).
      if (alive()) setLoadTimedOut(false);
      settle(() => setLoading(false));
    } catch {
      settle(() => {
        setError(
          "Couldn't load your school — check your connection and try again."
        );
        setLoading(false);
      });
    } finally {
      clearTimeout(deadline);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  /** Nav deep-link (Wave 5): ?tab=<section> opens the portal on
   *  that tab (e.g. /school-admin?tab=tracker). Mount-only — state
   *  is not written back to the URL and history is untouched.
   *  window.location in an effect (not useSearchParams, which
   *  would need a Suspense boundary); an invalid value is ignored
   *  and the default "schedule" tab stands. */
  useEffect(() => {
    const tab = new URLSearchParams(window.location.search).get("tab");
    if (tab && SECTIONS.some((s) => s.id === tab)) {
      setSection(tab as SectionId);
    }
  }, []);

  /** Site style (Wave 6 nav account modal): the saved style wins,
   *  same as the home page. */
  useEffect(() => {
    setStyle(getStyle());
  }, []);

  /** Tab switch from the top nav: switch in place AND keep the URL
   *  deep-linkable (?tab=<section>) so a copied link reopens here. */
  const handleNavigate = useCallback((next: SectionId) => {
    setSection(next);
    window.history.replaceState(null, "", `/school-admin?tab=${next}`);
  }, []);

  /** Wave 31 Job F — keep the unanswered-questions banner fresh:
   *  load on school change and poll every 30s, so a question a
   *  student sends while the portal is already open surfaces
   *  without a reload (the Tasks section itself only loads on
   *  mount). The list is newest-first, so the banner previews the
   *  latest unanswered question. Cleared when there is no school
   *  (or the school changes) — a stale count must never survive
   *  into another school's portal. */
  useEffect(() => {
    if (!school?.id) {
      setUnansweredQuestions([]);
      return;
    }
    const schoolId = school.id;
    let cancelled = false;
    const loadUnanswered = async () => {
      const all = await listSchoolQuestions(schoolId);
      if (!cancelled) setUnansweredQuestions(unansweredSchoolQuestions(all));
    };
    void loadUnanswered();
    const t = setInterval(() => void loadUnanswered(), 30000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, [school?.id]);

  /** Period switcher: pick a period and jump to its schedule detail.
   *  "All classes" (null) clears the task filter without moving tabs. */
  const handleSelectPeriod = useCallback((periodId: string | null) => {
    setSelectedPeriodId(periodId);
    if (periodId) handleNavigate("schedule");
  }, [handleNavigate]);

  const selectedPeriod = periods.find((p) => p.id === selectedPeriodId) ?? null;

  /** Sign out from the portal header — the same mechanism as the
   *  home page account modal (supabase signOut), then back to the
   *  Hub. Safety net for the Dec 5 admin-redirect fix: an admin is
   *  never trapped here without a way out, even if routing
   *  misbehaves. */
  async function handleSignOut() {
    const sb = getSupabase();
    if (!sb) return;
    setSigningOut(true);
    await sb.auth.signOut();
    router.push("/");
  }

  // Wave 39 Job B — a student account being redirected home never
  // sees the join/register/portal UI flash first.
  if (portalRedirect) {
    return (
      <main className="mx-auto max-w-5xl p-4">
        <p className="text-ink-600 dark:text-ink-300">
          Taking you to the Study Hub…
        </p>
      </main>
    );
  }
  if (loading) {
    return (
      <main className="mx-auto max-w-5xl p-4">
        <p className="text-ink-600 dark:text-ink-300">Loading your school…</p>
      </main>
    );
  }
  if (error || !userId) {
    return (
      <main className="mx-auto max-w-5xl p-4">
        <h1 className="text-2xl font-bold text-ink-900 dark:text-white">School Admin</h1>
        <p className="mt-2 text-ink-600 dark:text-ink-300">{error ?? "Sign in to continue."}</p>
        <a
          href="/"
          className="mt-4 inline-block rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white"
        >
          Go to the Study Hub to sign in
        </a>
      </main>
    );
  }

  if (!school) {
    // Wave 25 Job C — a school lookup that never answered is NOT
    // "no school": show the honest retry screen, never the
    // register-school form for a check that timed out. Same for a
    // load that blew the overall 15s deadline with no school yet
    // — the load keeps running detached and fills in when it
    // lands, so this screen resolves itself or the Retry below
    // starts a fresh run.
    if (schoolTimedOut || loadTimedOut) {
      return (
        <main className="mx-auto max-w-5xl space-y-4 p-4">
          <h1 className="text-2xl font-bold text-ink-900 dark:text-white">School Admin</h1>
          <p className="text-ink-600 dark:text-ink-300">
            {schoolTimedOut
              ? "The school check timed out — your school's details didn't come back in time."
              : "Still loading your school — this is taking longer than usual."}{" "}
            Your connection may be slow, or the school service may be busy. Your
            school details will appear here when the check finishes.
          </p>
          <button
            type="button"
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white"
            onClick={() => void load()}
          >
            Try again
          </button>
        </main>
      );
    }
    return (
      <main className="mx-auto max-w-5xl space-y-4 p-4">
        <h1 className="text-2xl font-bold text-ink-900 dark:text-white">School Admin</h1>
        <p className="text-ink-600 dark:text-ink-300">
          No school is registered for {email ?? "your email"} yet. Register your school to open
          the admin portal — or redeem a VIP pilot code once your school is registered.
        </p>
        <RegisterSchoolForm
          email={email}
          userId={userId}
          token={token}
          onDone={() => load()}
        />
        <FoundingSchoolsBanner />
      </main>
    );
  }

  if (!membership) {
    // Wave 25 Job C — same honesty as the school branch: a
    // membership lookup that never answered is NOT "no
    // membership" — never show the join form for a check that
    // timed out.
    if (membershipTimedOut || loadTimedOut) {
      return (
        <main className="mx-auto max-w-5xl space-y-4 p-4">
          <h1 className="text-2xl font-bold text-ink-900 dark:text-white">
            {school.name} — checking your membership
          </h1>
          <p className="text-ink-600 dark:text-ink-300">
            {membershipTimedOut
              ? "The membership check timed out — we couldn't confirm your role at this school yet."
              : "Still checking your membership — this is taking longer than usual."}{" "}
            Your portal will open when the check finishes.
          </p>
          <button
            type="button"
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white"
            onClick={() => void load()}
          >
            Try again
          </button>
        </main>
      );
    }
    return (
      <main className="mx-auto max-w-5xl space-y-4 p-4">
        <h1 className="text-2xl font-bold text-ink-900 dark:text-white">
          {school.name} — join
        </h1>
        <p className="text-ink-600 dark:text-ink-300">
          Your email matches {school.name} ({school.domain}). Join as a teacher — a School Admin
          approves teacher accounts — or as a student to open the school student version.
        </p>
        <div className="flex gap-2">
          <button
            type="button"
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white"
            onClick={async () => {
              await joinSchool(school.id, userId, "teacher", token);
              setNotice("Teacher request sent — a School Admin needs to approve it.");
              load();
            }}
          >
            Request teacher access
          </button>
          <button
            type="button"
            className="rounded-lg border border-ink-300 px-4 py-2 text-sm font-bold dark:border-ink-600"
            onClick={async () => {
              await joinSchool(school.id, userId, "student", token);
              load();
            }}
          >
            Join as a student
          </button>
        </div>
        {notice && <p className="text-sm font-semibold text-emerald-700">{notice}</p>}
        {/* Teacher invite code: a code from the School Admin approves
            the teacher at once — no pending wait (migration 0028). */}
        <TeacherInviteRedeem
          schoolId={school.id}
          userId={userId}
          token={token}
          onDone={() => load()}
        />
      </main>
    );
  }

  if (membership.status === "pending") {
    return (
      <main className="mx-auto max-w-5xl space-y-4 p-4">
        <h1 className="text-2xl font-bold text-ink-900 dark:text-white">{school.name}</h1>
        <p className="mt-2 text-ink-600 dark:text-ink-300">
          Your teacher request is waiting for a School Admin to approve it. You will see the
          admin portal once it is approved.
        </p>
        {/* Already have a code? It skips the wait — the code is the
            admin's pre-approval. */}
        <TeacherInviteRedeem
          schoolId={school.id}
          userId={userId}
          token={token}
          onDone={() => load()}
        />
      </main>
    );
  }

  if (membership.status === "rejected") {
    return (
      <main className="mx-auto max-w-5xl p-4">
        <h1 className="text-2xl font-bold text-ink-900 dark:text-white">{school.name}</h1>
        <p className="mt-2 text-ink-600 dark:text-ink-300">
          Your teacher request was declined by a School Admin. You can keep using the standard
          StudySMART app, or ask your school&apos;s admin about it — a fresh teacher invite
          code from them would also get you in.
        </p>
      </main>
    );
  }

  // Wave 30 Job C — the role gate: a student membership must never
  // see the Educator Portal. Before this, the page only checked
  // pending/rejected and then rendered the full portal for ANY
  // approved role — a signed-in student opening /school-admin (the
  // Account modal linked it for every account) saw rosters, the
  // tracker, tasks and the Staff Lounge. Same honest-blocked-page
  // pattern as the Executive / Tech portals (never a redirect loop):
  // the student gets a clear "not for students" message and a link
  // back to the student home. Tech keeps its existing access (see
  // canAccessTeacherPortal in lib/school.ts).
  if (!canAccessTeacherPortal(membership.role)) {
    return (
      <main className="mx-auto max-w-5xl space-y-4 p-4">
        <h1 className="text-2xl font-bold text-ink-900 dark:text-white">
          {school.name} — Educator Portal
        </h1>
        <p className="mt-2 text-ink-600 dark:text-ink-300">
          This portal is for teachers and school staff — it is not for students. You&apos;re
          signed in as {membership.role.replace("_", " ")} at {school.name}, so your school
          home is the student version instead.
        </p>
        <a
          href="/"
          className="inline-block rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white"
        >
          ← Back to the student home
        </a>
      </main>
    );
  }

  const role: SchoolRole = membership.role;
  const isAdmin = role === "school_admin";

  return (
    <div>
      {/* Wave 38 Job B — milestone review popup host (teacher's
          first Study Kit / Study Mode session; once per account). */}
      <ReviewPromptHost />
      {/* Sticky top nav bar (Wave 6): brand + period switcher, the 5
          core tabs, Study Mode lockdown, Student View preview, avatar
          menu. The old header + pill nav it replaces lived here. */}
      <TeacherPortalNav
        school={school}
        userId={userId}
        token={token}
        email={email}
        displayName={profile?.display_name ?? null}
        avatarChoice={profile?.avatar_choice ?? null}
        isAdmin={isAdmin}
        isTech={role === "tech_department"}
        roleLabel={
          isAdmin ? "School Admin" : role === "tech_department" ? "Tech Department" : "Teacher"
        }
        activeSection={section}
        onNavigate={handleNavigate}
        periods={periods}
        selectedPeriodId={selectedPeriodId}
        onSelectPeriod={handleSelectPeriod}
        previewingStudentView={previewingStudentView}
        onToggleStudentPreview={() => setPreviewingStudentView((v) => !v)}
        onOpenAccount={() => setAuthOpen(true)}
        onSignOut={() => void handleSignOut()}
        signingOut={signingOut}
        onNotice={setNotice}
      />
      <main className="mx-auto max-w-5xl space-y-4 p-4">
        {/* Student View preview banner: the Custom School Student
            Version lives on the Study Hub home for student accounts
            (there is no /school-student route in code), so the
            preview is this honest pointer + a link home — it never
            pretends the student panel is rendered inside the portal. */}
        {previewingStudentView && (
          <div className="rounded-2xl border border-indigo-300 bg-indigo-50 p-4 dark:border-indigo-800 dark:bg-indigo-950/40">
            <p className="font-bold text-indigo-900 dark:text-indigo-100">
              Student View preview — what students at {school.name} see
            </p>
            <p className="mt-1 text-sm text-indigo-800/80 dark:text-indigo-200/70">
              Students signed in with a @{school.domain} email land on the Study Hub home, where
              the Custom School Student Version shows their assigned tasks, squads and teacher
              feedback. This portal cannot render that panel for a teacher account, so open the
              student home to see it as a student does.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <a
                href="/"
                className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white"
              >
                Open the student home
              </a>
              <button
                type="button"
                onClick={() => setPreviewingStudentView(false)}
                className="rounded-lg border border-indigo-300 px-4 py-2 text-sm font-bold dark:border-indigo-700"
              >
                Back to Educator Portal
              </button>
            </div>
          </div>
        )}

        {/* Activate Study Mode — the live classroom control bar (Batch 4,
            B6). The nav bar above carries the 1-click lockdown button;
            this full panel stays for custom settings, assignment and
            duration. */}
        <StudyModeBar
          school={school}
          userId={userId}
          token={token}
          preselectedAssignmentId={studyModeTaskId}
        />

        {notice && (
          <p className="rounded-xl bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
            {notice}
          </p>
        )}

        {/* Wave 31 Job F — unanswered student questions, visible on
            EVERY tab: the "Ask My Teacher" list lives inside the
            Tasks tab (at the bottom of a long page) and the portal
            defaults to Schedule, so the Dec 10 re-test's first
            "Message your teacher" send was never directly seen in
            the portal. The banner names the count and previews the
            newest unanswered question, and jumps to Tasks to reply. */}
        {unansweredQuestions.length > 0 && (
          <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/40">
            <p className="font-bold text-amber-900 dark:text-amber-100">
              {unansweredQuestions.length} unanswered student question
              {unansweredQuestions.length === 1 ? "" : "s"}
            </p>
            <p className="mt-1 text-sm leading-relaxed text-amber-800/90 dark:text-amber-200/80">
              &ldquo;
              {(unansweredQuestions[0]?.question ?? "").slice(0, 160)}
              {(unansweredQuestions[0]?.question ?? "").length > 160
                ? "…"
                : ""}
              &rdquo;
            </p>
            <button
              type="button"
              onClick={() => handleNavigate("tasks")}
              className="mt-3 rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-bold text-white"
            >
              View in Tasks
            </button>
          </div>
        )}

        {section === "schedule" && (
          <ScheduleSection
            school={school}
            userId={userId}
            token={token}
            membership={membership}
            setNotice={setNotice}
            selectedPeriodId={selectedPeriodId}
            onSelectPeriod={handleSelectPeriod}
          />
        )}
        {section === "tracker" && <TrackerSection school={school} />}
        {section === "ai" && (
          <AiMaterialSection school={school} userId={userId} token={token} setNotice={setNotice} />
        )}
        {section === "tasks" && (
          <TasksSection
            school={school}
            userId={userId}
            token={token}
            setNotice={setNotice}
            classFilter={selectedPeriod?.class_name ?? null}
            onClearClassFilter={() => setSelectedPeriodId(null)}
            onStartStudyMode={(task) => {
              setStudyModeTaskId(task.id);
              window.scrollTo({ top: 0, behavior: "smooth" });
            }}
          />
        )}
        {section === "lounge" && (
          <LoungeSection school={school} user={user} userId={userId} token={token} setNotice={setNotice} />
        )}
        {section === "plan" && (
          <PlanSection
            school={school}
            userId={userId}
            token={token}
            isAdmin={isAdmin}
            setNotice={setNotice}
            onSchoolChange={setSchool}
          />
        )}
        {/* Teaching Tools (Batch 3): bell-ringer, gradebook export,
            growth badges, accommodations, confessions poll. Growth
            badges, accommodations and the poll are fed from the live
            tracker data (see TeachingToolsSection) — never empty props. */}
        {section === "teaching" && <TeachingToolsSection school={school} userId={userId} />}
        {section === "alerts" && <SilentHelpAlerts schoolId={school.id} />}
        {/* Class Tools (Batch 4, B5): reading-level splitter, nudges,
            study groups, exit ticket, standards tagger, retake tickets. */}
        {section === "class-tools" && (
          <div className="space-y-4">
            <ReadingLevelSplitter />
            <MissingWorkNudges school={school} userId={userId} token={token} teacherName={email ?? undefined} />
            <StudyGroupsBuilder school={school} userId={userId} token={token} />
            <ExitTicketLive school={school} userId={userId} token={token} />
            <StandardsTagger />
            <RetakeTicketGenerator school={school} userId={userId} token={token} />
          </div>
        )}
        {section === "assignment-builder" && (
          <div className="space-y-4">
            <TeacherQuickAssign />
            <AssignmentBuilder school={school} userId={userId} token={token} email={email} />
          </div>
        )}
      </main>

      {/* Account settings (Wave 6 nav avatar menu): the real "Your
          Account" modal from the Study Hub, opened in-portal.
          Wave 27 Job C — pass the membership role the portal
          already knows (a School Admin's onboarding columns are
          null, so without it the modal read the device mirror and
          showed "Student"), the loaded signal (profile + membership
          both landed), and the school name for the School Plan line
          (a School Plan account must never be presented as Free). */}
      <AuthModal
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        initialAccountSection="account"
        user={user}
        profile={profile}
        profileLoaded={profile !== null && membership !== null}
        membershipRole={role}
        // Wave 29 Job B — the version-ready signal, same value as
        // profileLoaded (profile + membership both landed): the
        // modal's primary gate must never be left to its fallback.
        versionReady={profile !== null && membership !== null}
        schoolPlanName={school.name}
        onAuthChanged={() => {
          load();
        }}
        style={style}
        onStyleChange={(id) => {
          setStyle(id);
          applyStyle(id, userId);
        }}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Teacher invite code redeem (Dec 5, migration 0028).
// A teacher with a code from their School Admin redeems it here and
// becomes an approved teacher at once — the code IS the admin's
// pre-approval, so there is no pending wait. Used in the join gate
// and on the pending screen.
// ---------------------------------------------------------------------------

function TeacherInviteRedeem({
  schoolId,
  userId,
  token,
  onDone,
}: {
  schoolId: string;
  userId: string;
  token: string | null;
  onDone: () => void;
}) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <div className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
      <h2 className="font-bold text-ink-900 dark:text-white">Have a teacher invite code?</h2>
      <p className="mt-1 text-sm text-ink-600 dark:text-ink-300">
        A code from your School Admin approves you as a teacher straight away — no waiting for
        approval. Codes look like SCHOOL-TCHR-XXXX.
      </p>
      <div className="mt-3 flex gap-2">
        <input
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="e.g. MENLO-TCHR-A3F9"
          className="min-w-0 flex-1 rounded-lg border border-ink-300 px-3 py-2 font-mono text-sm uppercase dark:border-ink-600 dark:bg-ink-900"
        />
        <button
          type="button"
          disabled={busy || !code.trim()}
          onClick={async () => {
            setBusy(true);
            setMsg(null);
            const res = await redeemTeacherInvite(code.trim(), userId, token, schoolId);
            setBusy(false);
            setMsg(res.message);
            if (res.ok) onDone();
          }}
          className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
        >
          {busy ? "Redeeming…" : "Redeem code"}
        </button>
      </div>
      {msg && <p className="mt-2 text-sm font-semibold">{msg}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Register a school (no-school state).
// ---------------------------------------------------------------------------

function RegisterSchoolForm({
  email,
  userId,
  token,
  onDone,
}: {
  email: string | null;
  userId: string;
  token: string | null;
  onDone: () => void;
}) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  // Grade range the school serves (Batch 4, B8): K = 0. Used to
  // auto-detect students' age tiers — K–2 → Early Elementary,
  // 3–5 → Upper Elementary, 6–8 → Middle, 9–12 → High School.
  const [gradeMin, setGradeMin] = useState("0");
  const [gradeMax, setGradeMax] = useState("12");
  const domain = email?.split("@")[1] ?? "";
  const GRADE_OPTIONS = [
    { value: "0", label: "Kindergarten" },
    ...Array.from({ length: 12 }, (_, i) => ({
      value: String(i + 1),
      label: `Grade ${i + 1}`,
    })),
  ];
  return (
    <div className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
      <h2 className="font-bold text-ink-900 dark:text-white">Register your school</h2>
      <p className="mt-1 text-sm text-ink-600 dark:text-ink-300">
        Your school&apos;s email domain is {domain || "unknown — sign in with your school email"}.
        Registering makes you the School Admin.
      </p>
      <div className="mt-3 flex gap-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="School name, e.g. Menlo School"
          className="min-w-0 flex-1 rounded-lg border border-ink-300 px-3 py-2 text-sm dark:border-ink-600 dark:bg-ink-900"
        />
        <button
          type="button"
          disabled={busy || !name.trim() || !domain}
          onClick={async () => {
            setBusy(true);
            const created = await registerSchool(name.trim(), domain, userId, token, {
              min: Number(gradeMin),
              max: Math.max(Number(gradeMin), Number(gradeMax)),
            });
            setBusy(false);
            if (created) onDone();
            else setMsg("Could not register the school — it may already be registered, or the school tables are not set up yet (migration 0016).");
          }}
          className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
        >
          {busy ? "Registering…" : "Register school"}
        </button>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
        <label className="font-semibold text-ink-700 dark:text-ink-200" htmlFor="register-grade-min">
          Grades served:
        </label>
        <select
          id="register-grade-min"
          value={gradeMin}
          onChange={(e) => setGradeMin(e.target.value)}
          className="rounded-lg border border-ink-300 px-2 py-1.5 text-sm dark:border-ink-600 dark:bg-ink-900"
        >
          {GRADE_OPTIONS.map((g) => (
            <option key={g.value} value={g.value}>{g.label}</option>
          ))}
        </select>
        <span className="text-ink-500">to</span>
        <select
          id="register-grade-max"
          value={gradeMax}
          onChange={(e) => setGradeMax(e.target.value)}
          className="rounded-lg border border-ink-300 px-2 py-1.5 text-sm dark:border-ink-600 dark:bg-ink-900"
        >
          {GRADE_OPTIONS.map((g) => (
            <option key={g.value} value={g.value}>{g.label}</option>
          ))}
        </select>
        <span className="text-xs text-ink-400">
          Students&apos; age levels are set from this range automatically.
        </span>
      </div>
      {msg && <p className="mt-2 text-sm font-semibold text-red-600">{msg}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Shared: display names for a list of user ids (profiles lookup).
// Returns the profiles map AND a loaded flag: while the lookup is
// in flight the map is empty, and callers must render "Loading…"
// (via displayNameWhileLoading) rather than the truncated-id
// fallback — the empty map used to flash raw id fragments on the
// first paint (live test 2026-12-05). Loads once per id list.
// ---------------------------------------------------------------------------

function useDisplayNames(userIds: string[]) {
  const [names, setNames] = useState<
    Map<string, { displayName: string | null; username: string | null }>
  >(new Map());
  const [namesLoaded, setNamesLoaded] = useState(false);
  const key = userIds.join(",");
  useEffect(() => {
    if (userIds.length === 0) {
      setNames(new Map());
      setNamesLoaded(true);
      return;
    }
    let live = true;
    setNamesLoaded(false);
    getStudentDisplayNames(userIds).then((m) => {
      if (live) {
        setNames(m);
        setNamesLoaded(true);
      }
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return { names, namesLoaded };
}

// ---------------------------------------------------------------------------
// (a) Schedule + period switcher + rosters.
// ---------------------------------------------------------------------------

function ScheduleSection({
  school,
  userId,
  token,
  membership,
  setNotice,
  selectedPeriodId,
  onSelectPeriod,
}: {
  school: RegisteredSchool;
  userId: string;
  token: string | null;
  /** The portal's own membership row (getMySchoolMembership for
   *  this school) — the same source as the pill and the roster.
   *  The class-codes panel reads it, never a re-derived lookup. */
  membership: SchoolMembership | null;
  setNotice: (s: string) => void;
  /** Period selected in the top nav's switcher (Wave 6) — the
   *  section shows that period's detail; null = first period. */
  selectedPeriodId: string | null;
  onSelectPeriod: (periodId: string) => void;
}) {
  const [periods, setPeriods] = useState<SchedulePeriodRow[]>([]);
  const [members, setMembers] = useState<SchoolMembership[]>([]);
  const [importText, setImportText] = useState("");
  const [feedUrl, setFeedUrl] = useState("");
  const [importMsg, setImportMsg] = useState<string | null>(null);
  // A failed import is shown as a real, unmissable error (role=alert,
  // red) and the pasted text is kept so the admin can fix and retry
  // — REGRESSION (live test 2026-12-05): the import silently
  // reverted to "No schedule imported yet" with nothing saying why.
  const [importError, setImportError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Wave 25 Job C — periods + roster load together (the old
  // sequential awaits doubled this section's load time), each
  // with its own empty fallback so one failed read never blocks
  // the other.
  const refresh = useCallback(async () => {
    const [loadedPeriods, loadedMembers] = await Promise.all([
      listSchedulePeriods(school.id).catch(() => []),
      listSchoolMembers(school.id).catch(() => []),
    ]);
    setPeriods(loadedPeriods);
    setMembers(loadedMembers);
  }, [school.id]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  /** Keep the nav's period selection valid: default to the first
   *  period when nothing is picked (or the picked one vanished after
   *  a re-import). The nav and this section share the one selection. */
  useEffect(() => {
    if (periods.length === 0) return;
    if (selectedPeriodId === null || !periods.some((p) => p.id === selectedPeriodId)) {
      onSelectPeriod(periods[0].id);
    }
  }, [periods, selectedPeriodId, onSelectPeriod]);

  const selected = Math.max(
    0,
    periods.findIndex((p) => p.id === selectedPeriodId)
  );

  const doImport = async () => {
    setBusy(true);
    setImportMsg(null);
    setImportError(null);
    try {
      const res = await fetch("/api/school/schedule-import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          schoolId: school.id,
          userId,
          accessToken: token,
          text: importText || undefined,
          feedUrl: feedUrl || undefined,
        }),
      });
      const body = await res.json();
      if (body.ok) {
        setImportMsg(
          `Imported ${body.inserted} period(s) from ${body.sourceType}.` +
            (body.errors?.length ? ` Notes: ${body.errors.join(" ")}` : "")
        );
        setImportText("");
        setFeedUrl("");
        await refresh();
      } else {
        // Never silently revert to "No schedule imported yet": the
        // exact server reason stays on screen (and in the page
        // notice) until the next attempt.
        const reason =
          body.error ?? body.errors?.join(" ") ?? "Import failed.";
        setImportError(`Import failed — ${reason}`);
        setNotice(`Schedule import failed — ${reason}`);
      }
    } catch {
      setImportError(
        "Import failed — could not reach the import service. Check your connection and try again."
      );
      setNotice("Schedule import failed — could not reach the import service.");
    }
    setBusy(false);
  };

  const current = periods[selected];
  const rosterByRole = (role: SchoolRole) => members.filter((m) => m.role === role);
  const { names, namesLoaded } = useDisplayNames(members.map((m) => m.user_id));

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
        <h2 className="font-bold text-ink-900 dark:text-white">Teaching schedule</h2>
        {periods.length === 0 ? (
          <p className="mt-2 text-sm text-ink-500 dark:text-ink-400">
            No schedule imported yet. Paste a CSV/ICS export or give a schedule-feed URL below —
            periods, block times, class names, rooms and teachers come from that file, nothing is
            guessed.
          </p>
        ) : (
          <>
            <div className="mt-3 flex flex-wrap gap-2" role="tablist" aria-label="Periods">
              {periods.map((p, i) => (
                <button
                  key={p.id}
                  type="button"
                  role="tab"
                  aria-selected={i === selected}
                  onClick={() => onSelectPeriod(p.id)}
                  className={`rounded-full px-3 py-1 text-xs font-bold ${
                    i === selected
                      ? "bg-indigo-600 text-white"
                      : "border border-ink-300 dark:border-ink-600"
                  }`}
                >
                  {p.period || p.class_name}
                </button>
              ))}
            </div>
            {current && (
              <div className="mt-3 text-sm text-ink-700 dark:text-ink-200">
                <p className="font-semibold text-ink-900 dark:text-white">{current.class_name}</p>
                <p>
                  {current.start_time}–{current.end_time}
                  {current.days ? ` · ${current.days}` : ""}
                  {current.room ? ` · ${current.room}` : ""}
                  {current.teacher ? ` · ${current.teacher}` : ""}
                </p>
                <p className="text-xs text-ink-500 dark:text-ink-400">
                  Source: {current.source_type} ({current.source_ref || "manual entry"})
                </p>
              </div>
            )}
            <table className="mt-3 w-full text-sm">
              <thead>
                <tr className="text-left text-ink-500 dark:text-ink-400">
                  <th className="pb-1">Period</th>
                  <th className="pb-1">Class</th>
                  <th className="pb-1">Time</th>
                  <th className="pb-1">Room</th>
                  <th className="pb-1">Teacher</th>
                </tr>
              </thead>
              <tbody>
                {periods.map((p) => (
                  <tr key={p.id} className="border-t border-ink-100 dark:border-ink-700">
                    <td className="py-1.5">{p.period || "—"}</td>
                    <td className="py-1.5 font-semibold">{p.class_name}</td>
                    <td className="py-1.5">
                      {p.start_time}–{p.end_time}
                    </td>
                    <td className="py-1.5">{p.room || "—"}</td>
                    <td className="py-1.5">{p.teacher || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>

      <section className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
        <h2 className="font-bold text-ink-900 dark:text-white">Import / sync schedule</h2>
        <p className="mt-1 text-sm text-ink-600 dark:text-ink-300">
          Paste CSV or ICS text, or a schedule-feed URL from your SIS, Google Workspace or Canvas
          calendar. The import parses periods, times, classes, rooms and teachers and stores them
          — rows it cannot read are reported, never guessed.
        </p>
        <textarea
          value={importText}
          onChange={(e) => setImportText(e.target.value)}
          placeholder={"period,class,start,end,room,teacher,days\n1,Algebra II,9:05 AM,9:50 AM,Room 204,Ms. Chen,Mon,Wed,Fri"}
          rows={4}
          className="mt-2 w-full rounded-lg border border-ink-300 px-3 py-2 font-mono text-xs dark:border-ink-600 dark:bg-ink-900"
        />
        <input
          value={feedUrl}
          onChange={(e) => setFeedUrl(e.target.value)}
          placeholder="Or a schedule-feed URL (https://…/calendar.ics)"
          className="mt-2 w-full rounded-lg border border-ink-300 px-3 py-2 text-sm dark:border-ink-600 dark:bg-ink-900"
        />
        <button
          type="button"
          disabled={busy || (!importText.trim() && !feedUrl.trim())}
          onClick={doImport}
          className="mt-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
        >
          {busy ? "Importing…" : "Import schedule"}
        </button>
        {importMsg && <p className="mt-2 text-sm font-semibold">{importMsg}</p>}
        {importError && (
          <p
            role="alert"
            className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-700 dark:bg-red-950 dark:text-red-200"
          >
            {importError}
          </p>
        )}
        <p className="mt-2 text-xs text-ink-500 dark:text-ink-400">
          Tip: a pasted file can also be previewed before saving — the parser reports bad rows
          first. (Preview uses the same parser as the server import.)
        </p>
        <PreviewParsed text={importText} />
      </section>

      <section className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
        <h2 className="font-bold text-ink-900 dark:text-white">Rosters</h2>
        {members.length === 0 ? (
          <p className="mt-2 text-sm text-ink-500 dark:text-ink-400">
            No members yet. Students and teachers join by signing in with a @{school.domain}{" "}
            email.
          </p>
        ) : (
          (["school_admin", "teacher", "student"] as SchoolRole[]).map((role) => (
            <div key={role} className="mt-2">
              <h3 className="text-sm font-bold capitalize text-ink-800 dark:text-ink-100">
                {role.replace("_", " ")}s ({rosterByRole(role).length})
              </h3>
              <ul className="text-sm text-ink-600 dark:text-ink-300">
                {rosterByRole(role).map((m) => (
                  <li key={m.id}>
                    {displayNameWhileLoading(m.user_id, names, namesLoaded)} · {m.status}
                  </li>
                ))}
              </ul>
            </div>
          ))
        )}
      </section>

      {/* Class codes (Wave 8): the teacher's join codes live with the
          rosters — one per period/section, named by the teacher.
          The generator issues the initial CLASS-1 code itself when
          the teacher has none yet.
          Wave 12 Fix 8: the panel reads the SAME membership source
          as the pill and the roster — the portal's own membership
          row (getMySchoolMembership for this school). It used to
          mount unconditionally and let /api/classes/list re-derive
          the school from the user's latest APPROVED membership, a
          different source: the pill could show Test School while
          the panel said "You don't belong to a school yet". The
          generator only mounts when this row says the user is an
          approved member of THIS school; otherwise the panel
          states the truth from that same row (waiting for
          approval, or no school yet) — it can no longer contradict
          the roster sitting above it.
          Wave 13 Fix 2: the roster row wins over the prop
          (panelMembershipForRoster, lib/classCodesServer.ts) — the
          roster above is loaded from listSchoolMembers(school.id)
          and provably renders, so when it holds this user's row,
          THAT row decides the panel, even if the portal's own
          membership load came back empty. While the roster has not
          loaded yet the prop stands, so there is no flash of the
          wrong message. The generator's own data comes from
          /api/classes/list, which now resolves the caller through
          the user's own client instead of the service key alone. */}
      {(() => {
        const panelMembership = panelMembershipForRoster(
          membership,
          members,
          userId,
        );
        return panelMembership !== null &&
          panelMembership.school_id === school.id &&
          panelMembership.status === "approved" ? (
          <ClassCodeGenerator
            schoolId={school.id}
            teacherId={userId}
            schoolName={school.name}
          />
        ) : (
          <section className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
            <h2 className="font-bold text-ink-900 dark:text-white">
              Class codes — {school.name}
            </h2>
            <p className="mt-2 text-sm text-ink-600 dark:text-ink-300">
              {panelMembership?.status === "pending"
                ? "Your teacher request is waiting for a School Admin to approve it — class codes open once you're approved."
                : "You don't belong to a school yet — join your school first."}
            </p>
          </section>
        );
      })()}
    </div>
  );
}

function PreviewParsed({ text }: { text: string }) {
  if (!text.trim()) return null;
  const parsed = parseSchedule(text);
  return (
    <div className="mt-2 rounded-xl bg-ink-50 p-3 text-xs dark:bg-ink-900">
      <p className="font-bold">Preview: {parsed.periods.length} period(s) found.</p>
      {parsed.errors.length > 0 && (
        <ul className="mt-1 list-disc pl-4 text-amber-700 dark:text-amber-300">
          {parsed.errors.map((e, i) => (
            <li key={i}>{e}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// (b) Student tracker.
// ---------------------------------------------------------------------------

function TrackerSection({ school }: { school: RegisteredSchool }) {
  const [rows, setRows] = useState<StudentTrackerRow[]>([]);
  const [metrics, setMetrics] = useState<StudentMetricsByUser>(new Map());
  const [names, setNames] = useState<
    Map<string, { displayName: string | null; username: string | null }>
  >(new Map());
  const [studentCount, setStudentCount] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [exportMsg, setExportMsg] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const members = await listSchoolMembers(school.id);
    const students = members.filter((m) => m.role === "student" && m.status === "approved");
    setStudentCount(students.length);
    const ids = students.map((s) => s.user_id);
    const [trackerRows, profiles, synced] = await Promise.all([
      getStudentTracker(ids, 7),
      getStudentDisplayNames(ids),
      listStudentMetrics(ids, 7),
    ]);
    setRows(trackerRows);
    setNames(profiles);
    setMetrics(synced);
    setLoaded(true);
  }, [school.id]);

  // Poll every 10s while the tracker is open — activity lands as
  // students study, instead of the one load at mount.
  useEffect(() => {
    refresh();
    const id = window.setInterval(refresh, 10_000);
    return () => window.clearInterval(id);
  }, [refresh]);

  const totalXp = rows.reduce((a, r) => a + r.xp_7d, 0);
  const allStruggling = rows.flatMap((r) =>
    r.struggling_concepts.map((c) => ({ concept: c, user: r.user_id }))
  );
  const displayName = (userId: string) =>
    displayNameWhileLoading(userId, names, loaded);
  const musicOf = (userId: string): number | null =>
    metrics.get(userId)?.music_overall?.value ?? null;
  const teachBackOf = (userId: string): number | null =>
    metrics.get(userId)?.teach_back?.value ?? null;
  /** Latest AI-graded Brain Dump score /100 (opt-in check only —
   *  null until the student checks a dump — never invented). */
  const brainDumpOf = (userId: string): number | null =>
    metrics.get(userId)?.brain_dump_accuracy?.value ?? null;
  /** Consecutive days with a finished Tab-Lock focus session —
   *  null until the student's device has synced a real streak. */
  const tabLockOf = (userId: string): number | null =>
    metrics.get(userId)?.tab_lock_streak?.value ?? null;
  const syncedCount = rows.filter(
    (r) =>
      musicOf(r.user_id) !== null ||
      teachBackOf(r.user_id) !== null ||
      brainDumpOf(r.user_id) !== null ||
      tabLockOf(r.user_id) !== null ||
      r.focus_minutes_7d !== null
  ).length;

  const exportTrackerCsv = () => {
    const musicScores = new Map<string, number | null>();
    for (const r of rows) musicScores.set(r.user_id, musicOf(r.user_id));
    const brainDumpScores = new Map<string, number | null>();
    for (const r of rows) brainDumpScores.set(r.user_id, brainDumpOf(r.user_id));
    const tabLockStreaks = new Map<string, number | null>();
    for (const r of rows) tabLockStreaks.set(r.user_id, tabLockOf(r.user_id));
    const nameMap = new Map<string, string>();
    for (const r of rows) nameMap.set(r.user_id, displayName(r.user_id));
    const csv = buildGradebookCsv(
      trackerRowsToGradebookRows(rows, nameMap, musicScores, brainDumpScores, tabLockStreaks)
    );
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "gradebook-tracker.csv";
    a.click();
    URL.revokeObjectURL(url);
    setExportMsg(
      `Exported ${rows.length} student(s) from the tracker. Final-test and arena scores aren't in this export — use the Teaching Tools export for those.`
    );
  };

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
        <h2 className="font-bold text-ink-900 dark:text-white">Student activity — last 7 days</h2>
        {!loaded ? (
          <p className="mt-2 text-sm">Loading…</p>
        ) : rows.length === 0 ? (
          <p className="mt-2 text-sm text-ink-500 dark:text-ink-400">
            No student activity in the last 7 days ({studentCount} approved students). Activity
            appears here as students study — nothing is shown until it really happens.
          </p>
        ) : (
          <>
            <p className="mt-1 text-sm text-ink-600 dark:text-ink-300">
              {studentCount} students · {totalXp} coins earned this week · updates every 10 seconds
              {syncedCount > 0 ? ` · ${syncedCount} student(s) synced Music / Teach-Back / Brain Dump / Tab-Lock / Pomodoro from their device` : ""}
            </p>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead>
                  <tr className="text-left text-ink-500 dark:text-ink-400">
                    <th className="pb-1">Student</th>
                    <th className="pb-1 text-right">coins</th>
                    <th className="pb-1 text-right">Quiz accuracy</th>
                    <th className="pb-1 text-right">Guides</th>
                    <th className="pb-1 text-right">Sections done</th>
                    <th className="pb-1 text-right">Music /100</th>
                    <th className="pb-1 text-right">Teach-Back /10</th>
                    <th className="pb-1 text-right">Brain Dump</th>
                    <th className="pb-1 text-right">Pomodoro min</th>
                    <th className="pb-1 text-right">Tab-Lock streak</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const acc =
                      r.questions_answered_7d > 0
                        ? Math.round((r.questions_correct_7d / r.questions_answered_7d) * 100)
                        : null;
                    const music = musicOf(r.user_id);
                    const teachBack = teachBackOf(r.user_id);
                    const brainDump = brainDumpOf(r.user_id);
                    const tabLock = tabLockOf(r.user_id);
                    return (
                      <tr key={r.user_id} className="border-t border-ink-100 dark:border-ink-700">
                        <td className="py-1.5 font-semibold">{displayName(r.user_id)}</td>
                        <td className="py-1.5 text-right">{r.xp_7d}</td>
                        <td className="py-1.5 text-right">
                          {acc === null ? "—" : `${acc}% (${r.questions_correct_7d}/${r.questions_answered_7d})`}
                        </td>
                        <td className="py-1.5 text-right">{r.guides_generated_7d}</td>
                        <td className="py-1.5 text-right">{r.sections_completed_7d}</td>
                        <td className="py-1.5 text-right">{music === null ? "not measured" : `${music} /100`}</td>
                        <td className="py-1.5 text-right">{teachBack === null ? "not measured" : `${teachBack} /10`}</td>
                        <td className="py-1.5 text-right">{brainDump === null ? "not measured" : `${brainDump} /100`}</td>
                        <td className="py-1.5 text-right">
                          {r.focus_minutes_7d === null ? "not measured" : `${r.focus_minutes_7d} min`}
                        </td>
                        <td className="py-1.5 text-right">{tabLock === null ? "not measured" : `${tabLock}-day streak`}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <button
              type="button"
              onClick={exportTrackerCsv}
              className="mt-3 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white"
            >
              Export gradebook CSV from tracker
            </button>
            {exportMsg && <p className="mt-2 text-sm font-semibold">{exportMsg}</p>}
          </>
        )}
      </section>

      <section className="rounded-2xl border border-amber-300 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/40">
        <h2 className="font-bold text-amber-900 dark:text-amber-100">
          Class-wide Struggling Concepts
        </h2>
        {!loaded ? (
          <p className="mt-1 text-sm text-amber-800 dark:text-amber-200">Loading…</p>
        ) : allStruggling.length === 0 ? (
          <p className="mt-1 text-sm text-amber-800 dark:text-amber-200">
            No concept has 2+ recorded misses with no correct streak right now. Alerts appear
            here from real wrong answers — never from guesses.
          </p>
        ) : (
          <ul className="mt-2 list-disc pl-5 text-sm text-amber-900 dark:text-amber-100">
            {allStruggling.map((s, i) => (
              <li key={i}>
                {s.concept} — {displayName(s.user)}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
        <h2 className="font-bold text-ink-900 dark:text-white">What the tracker shows</h2>
        <p className="mt-1 text-sm text-ink-600 dark:text-ink-300">
          Music, Teach-Back, Brain Dump, Tab-Lock and focus minutes appear once a student&apos;s device has shared them — a cell says &quot;not measured&quot; until it does. Brain Dump only shows a score after the student opts into an AI check; Tab-Lock only shows days with a real locked focus session.
        </p>
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// (g) Teaching Tools — fed from the live tracker, never empty props.
// Growth badges rank the students with measured activity; the
// accommodations panel gets a real roster student (pickable); the
// confessions poll votes on the class's real struggling concepts.
// When there is nothing to show, each panel says so honestly instead
// of rendering with empty data.
// ---------------------------------------------------------------------------

function TeachingToolsSection({
  school,
  userId,
}: {
  school: RegisteredSchool;
  userId: string | null;
}) {
  const [entries, setEntries] = useState<
    Array<{ name: string; startScore: number | null; endScore: number | null; pomodoroMinutes: number }>
  >([]);
  const [students, setStudents] = useState<Array<{ id: string; name: string }>>([]);
  const [topics, setTopics] = useState<string[]>([]);
  const [periodLabel, setPeriodLabel] = useState(`${school.id}-period-1`);
  const [loaded, setLoaded] = useState(false);
  const [selectedStudent, setSelectedStudent] = useState("");

  useEffect(() => {
    (async () => {
      const members = await listSchoolMembers(school.id);
      const approved = members.filter((m) => m.role === "student" && m.status === "approved");
      const ids = approved.map((s) => s.user_id);
      const [trackerRows, profiles, periods] = await Promise.all([
        getStudentTracker(ids, 7),
        getStudentDisplayNames(ids),
        listSchedulePeriods(school.id),
      ]);
      setStudents(
        approved.map((s) => ({ id: s.user_id, name: resolveStudentDisplayName(s.user_id, profiles) }))
      );
      const active = trackerRows.filter(
        (r) => r.questions_answered_7d > 0 || r.xp_7d > 0 || (r.focus_minutes_7d ?? 0) > 0
      );
      setEntries(
        active.map((r) => ({
          name: resolveStudentDisplayName(r.user_id, profiles),
          // No start-of-period score is stored anywhere, so growth is
          // not measured for this period — GrowthBadges says so and
          // ranks by Pomodoro minutes instead of inventing growth.
          startScore: null,
          endScore:
            r.questions_answered_7d > 0
              ? Math.round((r.questions_correct_7d / r.questions_answered_7d) * 100)
              : null,
          pomodoroMinutes: r.focus_minutes_7d ?? 0,
        }))
      );
      const seen = new Set<string>();
      const concepts: string[] = [];
      for (const r of trackerRows) {
        for (const c of r.struggling_concepts) {
          if (!seen.has(c)) {
            seen.add(c);
            concepts.push(c);
          }
        }
      }
      setTopics(concepts.slice(0, 5));
      if (periods.length > 0) {
        setPeriodLabel(periods[0].class_name || periods[0].period || `${school.id}-period-1`);
      }
      setLoaded(true);
    })();
  }, [school.id]);

  useEffect(() => {
    if (!selectedStudent && students.length > 0) setSelectedStudent(students[0].name);
  }, [students, selectedStudent]);

  return (
    <div className="space-y-4">
      <BellRingerTool />
      <GradebookExport />
      <GrowthBadges entries={entries} periodLabel="Last 7 days" />
      {loaded && students.length === 0 ? (
        <p className="rounded-2xl border border-ink-200 bg-white p-4 text-sm text-ink-500 dark:border-ink-700 dark:bg-ink-800 dark:text-ink-400">
          No approved students yet — accommodations and the confessions poll appear once students
          join the school.
        </p>
      ) : (
        <>
          {students.length > 0 && (
            <div className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
              <label className="block text-sm font-bold text-ink-900 dark:text-white" htmlFor="accommodation-student">
                Accommodations — pick a student
              </label>
              <select
                id="accommodation-student"
                value={selectedStudent}
                onChange={(e) => setSelectedStudent(e.target.value)}
                className="mt-1 w-full rounded-lg border border-ink-300 px-3 py-2 text-sm dark:border-ink-600 dark:bg-ink-900"
              >
                {students.map((s) => (
                  <option key={s.id} value={s.name}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          {selectedStudent && <AccommodationsPanel key={selectedStudent} studentName={selectedStudent} />}
          {topics.length === 0 ? (
            <p className="rounded-2xl border border-ink-200 bg-white p-4 text-sm text-ink-500 dark:border-ink-700 dark:bg-ink-800 dark:text-ink-400">
              Class Confessions poll — no struggling concepts recorded yet, so there is nothing to
              vote on. It appears here once the tracker has real topics from wrong answers.
            </p>
          ) : (
            <ConfessionsPoll period={periodLabel} topics={topics} userId={userId} />
          )}
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// (c) AI material generator.
// ---------------------------------------------------------------------------

function AiMaterialSection({
  school,
  userId,
  token,
  setNotice,
}: {
  school: RegisteredSchool;
  userId: string;
  token: string | null;
  setNotice: (s: string) => void;
}) {
  const [concepts, setConcepts] = useState("");
  const [className, setClassName] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [hintOnly, setHintOnly] = useState(false);
  /** Calculator permission (Batch 4, B7.4) for the generated task. */
  const [calculator, setCalculator] = useState<CalculatorPermission>("full");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const generate = async () => {
    const weakConcepts = concepts.split(",").map((c) => c.trim()).filter(Boolean);
    if (weakConcepts.length === 0) {
      setMsg("List at least one weak concept — use the struggling concepts from the tracker.");
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/school/ai-material", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          schoolId: school.id,
          userId,
          accessToken: token,
          weakConcepts,
          className,
          dueDate: dueDate || null,
          hintOnly,
          calculatorPermission: calculator,
        }),
      });
      const body = await res.json();
      if (body.ok) {
        setNotice(`AI task created: “${body.task.title}” — review it in Guides & Tasks.`);
        setConcepts("");
      } else {
        setMsg(body.error ?? "Generation failed.");
      }
    } catch {
      setMsg("Could not reach the generator — try again.");
    }
    setBusy(false);
  };

  return (
    <section className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
      <h2 className="font-bold text-ink-900 dark:text-white">AI material generator</h2>
      <p className="mt-1 text-sm text-ink-600 dark:text-ink-300">
        Generate a practice task targeting the concepts your class is actually struggling with
        (from the tracker). The provider chain writes it; you review it in Guides &amp; Tasks
        before students see it.
      </p>
      <label className="mt-3 block text-sm font-semibold">
        Weak concepts (comma-separated)
        <input
          value={concepts}
          onChange={(e) => setConcepts(e.target.value)}
          placeholder="e.g. Quadratic formula, Photosynthesis"
          className="mt-1 w-full rounded-lg border border-ink-300 px-3 py-2 text-sm dark:border-ink-600 dark:bg-ink-900"
        />
      </label>
      <div className="mt-2 flex gap-2">
        <input
          value={className}
          onChange={(e) => setClassName(e.target.value)}
          placeholder="Class (optional)"
          className="min-w-0 flex-1 rounded-lg border border-ink-300 px-3 py-2 text-sm dark:border-ink-600 dark:bg-ink-900"
        />
        <input
          type="date"
          value={dueDate}
          onChange={(e) => setDueDate(e.target.value)}
          className="rounded-lg border border-ink-300 px-3 py-2 text-sm dark:border-ink-600 dark:bg-ink-900"
        />
      </div>
      <label className="mt-2 flex items-center gap-2 text-sm">
        <input type="checkbox" checked={hintOnly} onChange={(e) => setHintOnly(e.target.checked)} />
        Hint-Only — the tutor gives hints, never the answer, on this task
      </label>
      <label className="mt-2 flex items-center gap-2 text-sm">
        Calculator on quizzes &amp; Final Tests
        <select
          value={calculator}
          onChange={(e) => setCalculator(e.target.value as CalculatorPermission)}
          className="rounded-lg border border-ink-300 px-2 py-1.5 text-sm dark:border-ink-600 dark:bg-ink-900"
        >
          {(Object.keys(CALCULATOR_PERMISSION_LABELS) as CalculatorPermission[]).map((perm) => (
            <option key={perm} value={perm}>{CALCULATOR_PERMISSION_LABELS[perm]}</option>
          ))}
        </select>
      </label>
      <button
        type="button"
        disabled={busy}
        onClick={generate}
        className="mt-3 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
      >
        {busy ? "Generating…" : "Generate task"}
      </button>
      {msg && <p className="mt-2 text-sm font-semibold text-red-600">{msg}</p>}
    </section>
  );
}

// ---------------------------------------------------------------------------
// (d) Create & share guides/tasks.
// ---------------------------------------------------------------------------

function TasksSection({
  school,
  userId,
  token,
  setNotice,
  classFilter,
  onClearClassFilter,
  onStartStudyMode,
}: {
  school: RegisteredSchool;
  userId: string;
  token: string | null;
  setNotice: (s: string) => void;
  /** Class picked in the top nav's period switcher (Wave 6) — the
   *  assigned-tasks list below filters to it; null = all classes. */
  classFilter: string | null;
  onClearClassFilter: () => void;
  /** Start a Study Mode session for this task (Batch 4, B6) — the
   *  parent scrolls to the control bar and preselects the task. */
  onStartStudyMode?: (task: SchoolTask) => void;
}) {
  const [tasks, setTasks] = useState<SchoolTask[]>([]);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [className, setClassName] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [hintOnly, setHintOnly] = useState(false);
  /** Calculator permission (Batch 4, B7.4): controls whether the
   *  calculator appears on this task's assigned quizzes / Final
   *  Tests. */
  const [calculator, setCalculator] = useState<CalculatorPermission>("full");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<Record<string, { done: number; total: number; flagged: number }>>({});
  const [questions, setQuestions] = useState<SchoolQuestion[]>([]);
  const [answerText, setAnswerText] = useState<Record<string, string>>({});
  // Study Kit push (Dec 5): the teacher's own saved guides, each
  // checked for a real guide + flashcards + practice quiz bundle.
  const [myGuides, setMyGuides] = useState<StudyGuideRow[]>([]);
  const [kitGuideId, setKitGuideId] = useState("");
  const [kitClassName, setKitClassName] = useState("");
  const [kitPeriods, setKitPeriods] = useState<SchedulePeriodRow[]>([]);
  const [kitBusy, setKitBusy] = useState(false);
  const [kitMsg, setKitMsg] = useState<string | null>(null);

  useEffect(() => {
    listMyGuides(userId).then(setMyGuides);
    listSchedulePeriods(school.id).then(setKitPeriods);
  }, [userId, school.id]);

  const refresh = useCallback(async () => {
    const list = await listSchoolTasks(school.id);
    setTasks(list);
    const p: Record<string, { done: number; total: number; flagged: number }> = {};
    for (const t of list) {
      const rows = await listTaskProgress(t.id);
      p[t.id] = {
        done: rows.filter((r) => r.status === "done").length,
        total: rows.length,
        flagged: rows.filter((r) => r.flagged_for_teacher).length,
      };
    }
    setProgress(p);
    setQuestions(await listSchoolQuestions(school.id));
  }, [school.id]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const create = async () => {
    if (!title.trim()) return;
    setBusy(true);
    const task = await createSchoolTask(
      {
        school_id: school.id,
        created_by: userId,
        title: title.trim(),
        description: description.trim(),
        class_name: className.trim(),
        due_date: dueDate || null,
        hint_only: hintOnly,
        guide_id: null,
        calculator_permission: calculator,
      },
      token
    );
    setBusy(false);
    if (task) {
      setNotice(`Task “${task.title}” shared with the school.`);
      setTitle("");
      setDescription("");
      setClassName("");
      setDueDate("");
      setHintOnly(false);
      setCalculator("full");
      refresh();
    } else {
      setNotice("Could not create the task — the school tables may not be set up yet (migration 0016).");
    }
  };

  const unanswered = unansweredSchoolQuestions(questions);
  const visibleTasks = classFilter
    ? tasks.filter((t) => t.class_name === classFilter)
    : tasks;

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
        <h2 className="font-bold text-ink-900 dark:text-white">Create &amp; share a task</h2>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Task title"
          className="mt-2 w-full rounded-lg border border-ink-300 px-3 py-2 text-sm dark:border-ink-600 dark:bg-ink-900"
        />
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="What should students do?"
          rows={3}
          className="mt-2 w-full rounded-lg border border-ink-300 px-3 py-2 text-sm dark:border-ink-600 dark:bg-ink-900"
        />
        <div className="mt-2 flex gap-2">
          <input
            value={className}
            onChange={(e) => setClassName(e.target.value)}
            placeholder="Class (optional)"
            className="min-w-0 flex-1 rounded-lg border border-ink-300 px-3 py-2 text-sm dark:border-ink-600 dark:bg-ink-900"
          />
          <input
            type="date"
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
            className="rounded-lg border border-ink-300 px-3 py-2 text-sm dark:border-ink-600 dark:bg-ink-900"
          />
        </div>
        <label className="mt-2 flex items-center gap-2 text-sm">
          <input type="checkbox" checked={hintOnly} onChange={(e) => setHintOnly(e.target.checked)} />
          Hint-Only — the tutor gives hints, never the answer, on this task
        </label>
        {/* Calculator permission (Batch 4, B7.4): whether the calculator
            appears on this task's assigned quizzes / Final Tests. */}
        <label className="mt-2 flex items-center gap-2 text-sm">
          Calculator on quizzes &amp; Final Tests
          <select
            value={calculator}
            onChange={(e) => setCalculator(e.target.value as CalculatorPermission)}
            className="rounded-lg border border-ink-300 px-2 py-1.5 text-sm dark:border-ink-600 dark:bg-ink-900"
          >
            {(Object.keys(CALCULATOR_PERMISSION_LABELS) as CalculatorPermission[]).map((perm) => (
              <option key={perm} value={perm}>{CALCULATOR_PERMISSION_LABELS[perm]}</option>
            ))}
          </select>
        </label>
        <button
          type="button"
          disabled={busy || !title.trim()}
          onClick={create}
          className="mt-3 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
        >
          {busy ? "Sharing…" : "Share task"}
        </button>
      </section>

      <section className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
        <h2 className="font-bold text-ink-900 dark:text-white">Push a Study Kit to a class</h2>
        <p className="mt-1 text-sm text-ink-600 dark:text-ink-300">
          One click sends a bundle — a saved guide, its flashcards and its practice quiz — to a
          class period as a Hint-Only task. Only guides that really have all three parts can be
          pushed.
        </p>
        {myGuides.length === 0 ? (
          <p className="mt-2 text-sm text-ink-500 dark:text-ink-400">
            No saved guides yet. Generate a guide first — it appears here once it is saved to
            your account.
          </p>
        ) : (
          <>
            <select
              value={kitGuideId}
              onChange={(e) => setKitGuideId(e.target.value)}
              className="mt-2 w-full rounded-lg border border-ink-300 px-3 py-2 text-sm dark:border-ink-600 dark:bg-ink-900"
              aria-label="Guide to push as a Study Kit"
            >
              <option value="">Pick a guide…</option>
              {myGuides.map((g) => {
                const { bundle, missingReason } = studyKitBundleForGuide(g);
                return (
                  <option key={g.id} value={g.id} disabled={!bundle}>
                    {g.topic}
                    {bundle
                      ? ` — ${bundle.flashcardCount} flashcards · ${bundle.quizQuestionCount}-question quiz`
                      : ` — not pushable: ${missingReason}`}
                  </option>
                );
              })}
            </select>
            <div className="mt-2 flex gap-2">
              <select
                value={kitClassName}
                onChange={(e) => setKitClassName(e.target.value)}
                className="min-w-0 flex-1 rounded-lg border border-ink-300 px-3 py-2 text-sm dark:border-ink-600 dark:bg-ink-900"
                aria-label="Class period"
              >
                <option value="">Whole school (no class)</option>
                {kitPeriods.map((p) => (
                  <option key={p.id} value={p.class_name}>
                    {p.class_name}
                    {p.period ? ` (Period ${p.period})` : ""}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={kitBusy || !kitGuideId}
                onClick={async () => {
                  const guide = myGuides.find((g) => g.id === kitGuideId);
                  if (!guide) return;
                  const { bundle } = studyKitBundleForGuide(guide);
                  if (!bundle) return;
                  setKitBusy(true);
                  setKitMsg(null);
                  const task = await createSchoolTask(
                    {
                      school_id: school.id,
                      created_by: userId,
                      title: bundle.taskTitle,
                      description: bundle.taskDescription,
                      class_name: kitClassName.trim(),
                      due_date: null,
                      hint_only: true,
                      guide_id: bundle.guideId,
                      calculator_permission: "full",
                    },
                    token
                  );
                  setKitBusy(false);
                  if (task) {
                    setNotice(
                      `Study Kit “${bundle.title}” pushed${kitClassName ? ` to ${kitClassName}` : ""} as a Hint-Only task (${bundle.flashcardCount} flashcards, ${bundle.quizQuestionCount}-question quiz).`
                    );
                    // Wave 38 Job B — a teacher's Study Kit push is
                    // a review milestone; the host asks once per
                    // account, ever, so only the first can prompt.
                    announceReviewMilestone("teacher-first");
                    setKitGuideId("");
                    refresh();
                  } else {
                    setKitMsg("Could not push the kit — the school tables may not be set up yet (migration 0016).");
                  }
                }}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
              >
                {kitBusy ? "Pushing…" : "Push Study Kit"}
              </button>
            </div>
            {kitMsg && <p className="mt-2 text-sm font-semibold text-red-600">{kitMsg}</p>}
          </>
        )}
      </section>

      <section className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
        <h2 className="font-bold text-ink-900 dark:text-white">Assigned tasks</h2>
        {classFilter && (
          <p className="mt-1 text-sm text-ink-600 dark:text-ink-300">
            Showing tasks for <span className="font-bold">{classFilter}</span> (from the period
            switcher) —{" "}
            <button
              type="button"
              onClick={onClearClassFilter}
              className="font-bold text-indigo-700 underline dark:text-indigo-300"
            >
              show all classes
            </button>
          </p>
        )}
        {visibleTasks.length === 0 ? (
          <p className="mt-2 text-sm text-ink-500 dark:text-ink-400">
            {classFilter ? `No tasks for ${classFilter} yet.` : "No tasks yet."}
          </p>
        ) : (
          <ul className="mt-2 space-y-2">
            {visibleTasks.map((t) => {
              const p = progress[t.id];
              return (
                <li key={t.id} className="rounded-xl border border-ink-100 p-3 text-sm dark:border-ink-700">
                  <p className="font-semibold text-ink-900 dark:text-white">
                    {t.title}
                    {t.hint_only && (
                      <span className="ml-2 rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-bold text-violet-800 dark:bg-violet-900/40 dark:text-violet-200">
                        Hint-Only
                      </span>
                    )}
                  </p>
                  <p className="text-ink-600 dark:text-ink-300">
                    {t.class_name}
                    {t.due_date ? ` · Due ${t.due_date}` : ""}
                    {p ? ` · ${p.done}/${p.total} done${p.flagged ? ` · ${p.flagged} flagged` : ""}` : ""}
                    {` · Calculator: ${CALCULATOR_PERMISSION_LABELS[(t.calculator_permission ?? "full") as CalculatorPermission]}`}
                  </p>
                  {onStartStudyMode && (
                    <button
                      type="button"
                      onClick={() => onStartStudyMode(t)}
                      className="mt-2 inline-flex items-center gap-1 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-bold text-white"
                    >
                      Start Study Mode for this task
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
        <h2 className="font-bold text-ink-900 dark:text-white">Ask My Teacher — unanswered questions</h2>
        {unanswered.length === 0 ? (
          <p className="mt-2 text-sm text-ink-500 dark:text-ink-400">
            No unanswered student questions. When a student asks from a task, it lands here for a
            1-on-1 reply.
          </p>
        ) : (
          <ul className="mt-2 space-y-3">
            {unanswered.map((q) => (
              <li key={q.id} className="rounded-xl border border-ink-100 p-3 text-sm dark:border-ink-700">
                <p className="text-ink-800 dark:text-ink-100">{q.question}</p>
                <div className="mt-2 flex gap-2">
                  <input
                    value={answerText[q.id] ?? ""}
                    onChange={(e) => setAnswerText((a) => ({ ...a, [q.id]: e.target.value }))}
                    placeholder="Your reply…"
                    className="min-w-0 flex-1 rounded-lg border border-ink-300 px-2 py-1.5 text-sm dark:border-ink-600 dark:bg-ink-900"
                  />
                  <button
                    type="button"
                    disabled={!(answerText[q.id] ?? "").trim()}
                    onClick={async () => {
                      await answerQuestion(q.id, userId, (answerText[q.id] ?? "").trim(), token);
                      refresh();
                    }}
                    className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"
                  >
                    Reply
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// (e) Staff Lounge.
// ---------------------------------------------------------------------------

function LoungeSection({
  school,
  user,
  userId,
  token,
  setNotice,
}: {
  school: RegisteredSchool;
  user: AppUser | null;
  userId: string;
  token: string | null;
  setNotice: (s: string) => void;
}) {
  const [threads, setThreads] = useState<StaffThread[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<StaffMessage[]>([]);
  const [newTitle, setNewTitle] = useState("");
  const [newDept, setNewDept] = useState("General");
  const [body, setBody] = useState("");
  const [tasks, setTasks] = useState<SchoolTask[]>([]);
  const [shareTaskId, setShareTaskId] = useState("");
  // Wave 30 Job D — Staff Lounge Friends parity: the school's staff
  // roster (teachers / admins / tech staff, never students) and the
  // staff-only scope handed to the shared Friends component below.
  // Loaded once per school; null until loaded so the Friends section
  // never renders with an unrestricted scope while the roster is
  // still loading (fail closed — an empty set scopes search to
  // nobody, it never opens it to everyone).
  const [roster, setRoster] = useState<StaffRosterEntry[] | null>(null);
  const [staffIds, setStaffIds] = useState<ReadonlySet<string> | null>(null);

  const refreshThreads = useCallback(async () => {
    setThreads(await listStaffThreads(school.id));
    setTasks(await listSchoolTasks(school.id));
  }, [school.id]);

  useEffect(() => {
    refreshThreads();
  }, [refreshThreads]);

  useEffect(() => {
    let alive = true;
    setRoster(null);
    setStaffIds(null);
    void (async () => {
      const members = await listSchoolMembers(school.id).catch(() => []);
      if (!alive) return;
      const ids = staffUserIds(members);
      const profiles = await getProfilesByIds([...ids]).catch(() => []);
      if (!alive) return;
      setRoster(buildStaffRoster(members, profiles));
      setStaffIds(ids);
    })();
    return () => {
      alive = false;
    };
  }, [school.id]);

  useEffect(() => {
    if (!activeId) {
      setMessages([]);
      return;
    }
    listStaffMessages(activeId).then(setMessages);
  }, [activeId]);

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
        <h2 className="font-bold text-ink-900 dark:text-white">Staff Lounge — teacher-to-teacher</h2>
        <p className="mt-1 text-sm text-ink-600 dark:text-ink-300">
          Department threads for coordinating test dates and sharing kits. Only your school&apos;s
          teachers and admin can read this.
        </p>
        <div className="mt-3 flex gap-2">
          <input
            value={newDept}
            onChange={(e) => setNewDept(e.target.value)}
            placeholder="Department"
            className="w-32 rounded-lg border border-ink-300 px-3 py-2 text-sm dark:border-ink-600 dark:bg-ink-900"
          />
          <input
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="New thread title, e.g. Finals week coordination"
            className="min-w-0 flex-1 rounded-lg border border-ink-300 px-3 py-2 text-sm dark:border-ink-600 dark:bg-ink-900"
          />
          <button
            type="button"
            disabled={!newTitle.trim()}
            onClick={async () => {
              const t = await createStaffThread(
                { school_id: school.id, department: newDept.trim() || "General", title: newTitle.trim(), created_by: userId },
                token
              );
              if (t) {
                setNewTitle("");
                setActiveId(t.id);
                refreshThreads();
              } else setNotice("Could not create the thread — the school tables may not be set up yet (migration 0016).");
            }}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
          >
            Start thread
          </button>
        </div>
        {threads.length === 0 ? (
          <p className="mt-3 text-sm text-ink-500 dark:text-ink-400">No threads yet.</p>
        ) : (
          <ul className="mt-3 space-y-1">
            {threads.map((t) => (
              <li key={t.id}>
                <button
                  type="button"
                  onClick={() => setActiveId(t.id)}
                  className={`w-full rounded-lg px-3 py-2 text-left text-sm font-semibold ${
                    activeId === t.id ? "bg-indigo-50 dark:bg-indigo-950" : "hover:bg-ink-50 dark:hover:bg-ink-900"
                  }`}
                >
                  [{t.department}] {t.title}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {activeId && (
        <section className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
          <h3 className="font-bold text-ink-900 dark:text-white">Thread</h3>
          {messages.length === 0 ? (
            <p className="mt-2 text-sm text-ink-500 dark:text-ink-400">No messages yet.</p>
          ) : (
            <ul className="mt-2 space-y-2 text-sm">
              {messages.map((m) => (
                <li key={m.id} className="rounded-xl bg-ink-50 p-2 dark:bg-ink-900">
                  <p>{m.body}</p>
                  {m.shared_task_id && (
                    <p className="mt-1 text-xs font-semibold text-indigo-700 dark:text-indigo-300">
                      Shared kit: {tasks.find((t) => t.id === m.shared_task_id)?.title ?? "a task"}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
          <div className="mt-3 flex gap-2">
            <input
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Write a message…"
              className="min-w-0 flex-1 rounded-lg border border-ink-300 px-3 py-2 text-sm dark:border-ink-600 dark:bg-ink-900"
            />
            <select
              value={shareTaskId}
              onChange={(e) => setShareTaskId(e.target.value)}
              className="rounded-lg border border-ink-300 px-2 py-2 text-sm dark:border-ink-600 dark:bg-ink-900"
              aria-label="Share a task kit (optional)"
            >
              <option value="">No kit</option>
              {tasks.map((t) => (
                <option key={t.id} value={t.id}>
                  Share: {t.title}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!body.trim()}
              onClick={async () => {
                const m = await postStaffMessage(
                  {
                    thread_id: activeId,
                    user_id: userId,
                    body: body.trim(),
                    shared_task_id: shareTaskId || null,
                    shared_guide_id: null,
                  },
                  token
                );
                if (m) {
                  setBody("");
                  setShareTaskId("");
                  setMessages(await listStaffMessages(activeId));
                }
              }}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
            >
              Send
            </button>
          </div>
        </section>
      )}

      {/* Wave 30 Job D — Friends parity for the Staff Lounge: the same
          Friends component the home page uses (staff list, friend
          requests send/accept/decline, group chats, DMs as 2-person
          groups, staff search, messages), scoped to this school's
          staff via staffOnlyIds + the roster above. The department
          threads above stay as they were — this is in addition, not
          instead. The lounge has no send-to-friend consumer, so
          onFriendsChanged is a no-op here. */}
      {user && staffIds !== null ? (
        <Friends
          user={user}
          onFriendsChanged={() => undefined}
          staffOnlyIds={staffIds}
          roster={roster}
        />
      ) : (
        <p className="text-sm text-ink-500 dark:text-ink-400">
          Loading staff…
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// (f) Plan / seat management (admins) + VIP codes + invoice split.
// ---------------------------------------------------------------------------

function PlanSection({
  school,
  userId,
  token,
  isAdmin,
  setNotice,
  onSchoolChange,
}: {
  school: RegisteredSchool;
  userId: string;
  token: string | null;
  isAdmin: boolean;
  setNotice: (s: string) => void;
  onSchoolChange: (s: RegisteredSchool) => void;
}) {
  const [members, setMembers] = useState<SchoolMembership[]>([]);
  // Wave 35 Job B — false until the first roster read lands, so
  // "Approve teacher accounts" shows Loading instead of the false
  // "No teacher requests waiting" first paint. Refreshes after
  // approve/decline keep it true (no loading flash over a list
  // the admin is already looking at).
  const [membersLoaded, setMembersLoaded] = useState(false);
  const [codes, setCodes] = useState<VipCodeRow[]>([]);
  const [foundingCount, setFoundingCount] = useState<number | undefined>(undefined);
  // Bulk VIP codes (Dec 5): generate N distinct codes at once.
  const [bulkCount, setBulkCount] = useState(5);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkMsg, setBulkMsg] = useState<string | null>(null);
  // Extra domains (Dec 5, migration 0022): null = table not applied yet.
  const [domains, setDomains] = useState<string[] | null>(null);
  const [newDomain, setNewDomain] = useState("");
  const [domainMsg, setDomainMsg] = useState<string | null>(null);
  // Teacher invite codes (Dec 5, migration 0028): null = table not
  // applied yet. Active = not expired and uses left.
  const [invites, setInvites] = useState<TeacherInviteRow[] | null>(null);
  const [inviteMsg, setInviteMsg] = useState<string | null>(null);
  const [inviteBusy, setInviteBusy] = useState(false);
  const { names, namesLoaded } = useDisplayNames(members.map((m) => m.user_id));

  // Wave 25 Job C — the roster, class codes, domains, invites
  // and school list load together (five sequential awaits used to
  // stack their latencies), each with its own empty fallback so
  // one failed read never blocks the other four.
  const refresh = useCallback(async () => {
    const [loadedMembers, loadedCodes, loadedDomains, loadedInvites, all] =
      await Promise.all([
        listSchoolMembers(school.id).catch(() => []),
        listVipCodes(school.id).catch(() => []),
        listSchoolDomains(school.id).catch(() => null),
        listTeacherInvites(school.id).catch(() => null),
        listSchools().catch(() => []),
      ]);
    setMembers(loadedMembers);
    setMembersLoaded(true);
    setCodes(loadedCodes);
    setDomains(loadedDomains);
    setInvites(loadedInvites);
    setFoundingCount(all.filter((s) => s.foundingLocked).length);
  }, [school.id]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const approvedTeachers = members.filter((m) => m.role === "teacher" && m.status === "approved");
  const pendingTeachers = members.filter((m) => m.role === "teacher" && m.status === "pending");
  const students = members.filter((m) => m.role === "student");
  const pilotLeft =
    school.pilotRedeemedAt && isPilotActive(school.pilotRedeemedAt)
      ? pilotDaysRemaining(school.pilotRedeemedAt)
      : null;
  const teacherCapReached =
    school.pilotActive && approvedTeachers.length >= PILOT_MAX_TEACHERS;

  const redeem = async (code: string) => {
    try {
      const res = await fetch("/api/school/pilot-redeem", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, userId, accessToken: token }),
      });
      const body = await res.json();
      if (body.ok && body.school) {
        onSchoolChange(body.school as RegisteredSchool);
        refresh();
      }
      return { ok: Boolean(body.ok), message: body.message ?? "Done." };
    } catch {
      return { ok: false, message: "Could not reach the redemption service — try again." };
    }
  };

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
        <h2 className="font-bold text-ink-900 dark:text-white">School Plan status</h2>
        <dl className="mt-2 space-y-1 text-sm text-ink-700 dark:text-ink-200">
          <div className="flex justify-between">
            <dt>School</dt>
            <dd className="font-semibold">{school.name}</dd>
          </div>
          <div className="flex justify-between">
            <dt>Registered domain</dt>
            <dd className="font-semibold">@{school.domain}</dd>
          </div>
          <div className="flex justify-between">
            <dt>Subscription</dt>
            <dd className="font-semibold">
              {school.subscriptionStatus === "active"
                ? `${formatUsd(SCHOOL_PRICE_MONTHLY_USD)}/mo (${formatUsd(SCHOOL_PRICE_YEARLY_USD)}/yr)`
                : school.subscriptionStatus === "pilot"
                  ? pilotLeft !== null
                    ? `VIP pilot — ${pilotLeft} days left`
                    : "VIP pilot — not redeemed yet"
                  : school.subscriptionStatus}
            </dd>
          </div>
          <div className="flex justify-between">
            <dt>Seats used</dt>
            <dd className="font-semibold">
              {students.length} students · {approvedTeachers.length} teachers
              {school.pilotActive ? ` (pilot cap: ${PILOT_MAX_TEACHERS} teachers)` : ""}
            </dd>
          </div>
          <div className="flex justify-between">
            <dt>Master schedule feed</dt>
            <dd className="font-semibold">
              {school.masterScheduleFeedUrl ?? "Not set — import a file or add a feed URL in Schedule."}
            </dd>
          </div>
        </dl>
        {teacherCapReached && (
          <p className="mt-2 text-sm font-semibold text-amber-700 dark:text-amber-300">
            The pilot&apos;s {PILOT_MAX_TEACHERS}-teacher cap is reached. Further teacher requests
            wait until the school moves to the paid plan.
          </p>
        )}
        <p className="mt-2 text-xs text-ink-500 dark:text-ink-400">
          Standard rate rises to {formatUsd(SCHOOL_STANDARD_NEXT_YEAR_MONTHLY_USD)}/mo next school
          year; Founding 10 schools keep {formatUsd(SCHOOL_PRICE_MONTHLY_USD)}/mo permanently.
        </p>
      </section>

      <FoundingSchoolsBanner foundingCount={foundingCount} />
      <SchoolInvoiceSplit schoolName={school.name} />

      {isAdmin && (
        <>
          <section className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
            <h2 className="font-bold text-ink-900 dark:text-white">Approve teacher accounts</h2>
            {teacherRequestsListState({
              membersLoaded,
              pendingCount: pendingTeachers.length,
            }) === "loading" ? (
              <p className="mt-2 text-sm text-ink-500 dark:text-ink-400">
                Loading teacher requests…
              </p>
            ) : pendingTeachers.length === 0 ? (
              <p className="mt-2 text-sm text-ink-500 dark:text-ink-400">
                No teacher requests waiting.
              </p>
            ) : (
              <ul className="mt-2 space-y-2">
                {pendingTeachers.map((m) => (
                  <li key={m.id} className="flex items-center justify-between text-sm">
                    <span>{displayNameWhileLoading(m.user_id, names, namesLoaded)} — teacher request</span>
                    <span className="flex gap-2">
                      <button
                        type="button"
                        disabled={teacherCapReached}
                        title={teacherCapReached ? "Pilot teacher cap reached" : undefined}
                        onClick={async () => {
                          await setMembershipStatus(m.id, "approved", token);
                          setNotice("Teacher approved.");
                          refresh();
                        }}
                        className="rounded-lg bg-emerald-600 px-3 py-1 text-xs font-bold text-white disabled:opacity-50"
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await setMembershipStatus(m.id, "rejected", token);
                          refresh();
                        }}
                        className="rounded-lg border border-ink-300 px-3 py-1 text-xs font-bold dark:border-ink-600"
                      >
                        Decline
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {approvedTeachers.length > 0 && (
              <div className="mt-3">
                <h3 className="text-sm font-bold">Approved teachers</h3>
                <ul className="text-sm text-ink-600 dark:text-ink-300">
                  {approvedTeachers.map((m) => (
                    <li key={m.id}>{displayNameWhileLoading(m.user_id, names, namesLoaded)}</li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          {/* Manage member roles (Dec 5): promote an existing member —
              student → teacher, teacher → school_admin — with the
              existing setMembershipRole helper. Pending teachers are
              approved above first; school_admins are not demoted here. */}
          <section className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
            <h2 className="font-bold text-ink-900 dark:text-white">Manage member roles</h2>
            {!membersLoaded ? (
              <p className="mt-2 text-sm text-ink-500 dark:text-ink-400">
                Loading members…
              </p>
            ) : members.filter((m) => m.status === "approved").length === 0 ? (
              <p className="mt-2 text-sm text-ink-500 dark:text-ink-400">
                No approved members yet.
              </p>
            ) : (
              <ul className="mt-2 space-y-2">
                {members
                  .filter((m) => m.status === "approved")
                  .map((m) => (
                    <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span>
                        {displayNameWhileLoading(m.user_id, names, namesLoaded)} · {m.role.replace("_", " ")}
                      </span>
                      <span className="flex gap-2">
                        {m.role === "student" && (
                          <button
                            type="button"
                            onClick={async () => {
                              if (await setMembershipRole(m.id, "teacher", token)) {
                                setNotice(`${displayNameWhileLoading(m.user_id, names, namesLoaded)} is now a teacher.`);
                                refresh();
                              } else {
                                setNotice("Could not change that role — try again.");
                              }
                            }}
                            className="rounded-lg bg-indigo-600 px-3 py-1 text-xs font-bold text-white"
                          >
                            Make teacher
                          </button>
                        )}
                        {m.role === "teacher" && (
                          <button
                            type="button"
                            onClick={async () => {
                              if (await setMembershipRole(m.id, "school_admin", token)) {
                                setNotice(`${displayNameWhileLoading(m.user_id, names, namesLoaded)} is now a School Admin.`);
                                refresh();
                              } else {
                                setNotice("Could not change that role — try again.");
                              }
                            }}
                            className="rounded-lg bg-indigo-600 px-3 py-1 text-xs font-bold text-white"
                          >
                            Make School Admin
                          </button>
                        )}
                      </span>
                    </li>
                  ))}
              </ul>
            )}
          </section>

          <section className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
            <h2 className="font-bold text-ink-900 dark:text-white">VIP Pilot Code Manager</h2>
            <p className="mt-1 text-sm text-ink-600 dark:text-ink-300">
              Pre-generate a code from your school&apos;s name — it only becomes a live pilot when
              someone redeems it, and the 30 days start that day.
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <code className="rounded-lg bg-ink-100 px-3 py-2 font-mono text-sm dark:bg-ink-900">
                {vipCodeForSchool(school.name, school.domain)}
              </code>
              <button
                type="button"
                onClick={async () => {
                  const code = await createVipCode(
                    school.id,
                    vipCodeForSchool(school.name, school.domain),
                    userId,
                    token
                  );
                  if (code) {
                    setNotice(`VIP code ${code.code} generated — share it with your school to start the 30-day pilot on redemption.`);
                    refresh();
                  } else {
                    setNotice("Could not generate the code — it may already exist, or the school tables are not set up yet (migration 0016).");
                  }
                }}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white"
              >
                Generate code
              </button>
            </div>
            {codes.length > 0 && (
              <ul className="mt-3 space-y-1 text-sm">
                {codes.map((c) => (
                  <li key={c.id} className="flex justify-between">
                    <code className="font-mono">{c.code}</code>
                    <span className="text-ink-500 dark:text-ink-400">
                      {c.redeemed_at ? `Redeemed ${c.redeemed_at.slice(0, 10)}` : "Not redeemed yet"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-4 border-t border-ink-100 pt-3 dark:border-ink-700">
              <h3 className="text-sm font-bold text-ink-900 dark:text-white">Generate codes in bulk</h3>
              <p className="mt-1 text-sm text-ink-600 dark:text-ink-300">
                One code per class or campus — each is a distinct redeemable VIP code for this
                school, generated by running the same single-code creation in a loop.
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-2 text-sm">
                  Codes
                  <input
                    type="number"
                    min={1}
                    max={99}
                    value={bulkCount}
                    onChange={(e) => setBulkCount(Math.max(1, Math.min(99, Number(e.target.value) || 1)))}
                    className="w-20 rounded-lg border border-ink-300 px-2 py-1.5 text-sm dark:border-ink-600 dark:bg-ink-900"
                  />
                </label>
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={async () => {
                    setBulkBusy(true);
                    setBulkMsg(null);
                    const wanted = bulkVipCodes(schoolCodePrefix(school.name, school.domain), bulkCount);
                    let made = 0;
                    for (const code of wanted) {
                      const row = await createVipCode(school.id, code, userId, token);
                      if (row) made += 1;
                    }
                    setBulkBusy(false);
                    setBulkMsg(
                      made === wanted.length
                        ? `Generated ${made} VIP code${made === 1 ? "" : "s"} — see the list above.`
                        : `Generated ${made} of ${wanted.length} codes — ${wanted.length - made} already existed or could not be saved.`
                    );
                    refresh();
                  }}
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
                >
                  {bulkBusy ? "Generating…" : `Generate ${bulkCount} code${bulkCount === 1 ? "" : "s"}`}
                </button>
              </div>
              {bulkMsg && <p className="mt-2 text-sm font-semibold">{bulkMsg}</p>}
            </div>
            <div className="mt-4">
              <SchoolPilotRedeem
                onRedeem={redeem}
                redeemedSchool={school}
                foundingCount={foundingCount}
              />
            </div>
          </section>

          {/* Teacher invite codes (Dec 5, migration 0028): a code is the
              admin's pre-approval — a teacher who redeems one becomes
              an approved teacher at once, no pending wait. Codes are
              single-use by default and never sequential. */}
          <section className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
            <h2 className="font-bold text-ink-900 dark:text-white">Teacher invite codes</h2>
            <p className="mt-1 text-sm text-ink-600 dark:text-ink-300">
              Share a code with a teacher — redeeming it makes them an approved teacher
              immediately. A used or revoked code cannot be redeemed again.
            </p>
            {invites === null ? (
              <p className="mt-2 text-sm text-amber-700 dark:text-amber-300">
                Teacher invite codes need the pending migration (0028, school_teacher_invites)
                applied first — until then teachers join by requesting access above.
              </p>
            ) : (
              <>
                <button
                  type="button"
                  disabled={inviteBusy}
                  onClick={async () => {
                    setInviteBusy(true);
                    setInviteMsg(null);
                    const row = await createTeacherInvite(
                      school.id,
                      userId,
                      { prefix: schoolCodePrefix(school.name, school.domain) },
                      token
                    );
                    setInviteBusy(false);
                    if (row) {
                      setInviteMsg(`Invite code ${row.code} generated — share it with the teacher.`);
                      refresh();
                    } else {
                      setInviteMsg("Could not generate the code — try again.");
                    }
                  }}
                  className="mt-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
                >
                  {inviteBusy ? "Generating…" : "Generate teacher invite code"}
                </button>
                {inviteMsg && <p className="mt-2 text-sm font-semibold">{inviteMsg}</p>}
                {invites.length > 0 && (
                  <ul className="mt-3 space-y-1 text-sm">
                    {invites.map((inv) => {
                      const expired =
                        inv.expires_at !== null && new Date(inv.expires_at).getTime() <= Date.now();
                      const usedUp = inv.uses >= inv.max_uses;
                      const active = !expired && !usedUp;
                      return (
                        <li key={inv.id} className="flex flex-wrap items-center justify-between gap-2">
                          <code className="font-mono">{inv.code}</code>
                          <span className="flex items-center gap-2 text-ink-500 dark:text-ink-400">
                            <span>
                              {active
                                ? `Active · ${inv.uses}/${inv.max_uses} used`
                                : expired
                                  ? "Expired / revoked"
                                  : `Used (${inv.uses}/${inv.max_uses})`}
                            </span>
                            {active && (
                              <button
                                type="button"
                                onClick={async () => {
                                  if (await revokeTeacherInvite(inv.id, token)) {
                                    setInviteMsg(`Invite code ${inv.code} revoked.`);
                                    refresh();
                                  } else {
                                    setInviteMsg("Could not revoke that code — try again.");
                                  }
                                }}
                                className="rounded-lg border border-ink-300 px-3 py-1 text-xs font-bold dark:border-ink-600"
                              >
                                Revoke
                              </button>
                            )}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </>
            )}
          </section>

          <section className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
            <h2 className="font-bold text-ink-900 dark:text-white">School domains</h2>
            <p className="mt-1 text-sm text-ink-600 dark:text-ink-300">
              Students and teachers sign in with a school email. Primary domain:{" "}
              <span className="font-semibold">@{school.domain}</span>
              {domains !== null && domains.length > 0 && (
                <>
                  {" · also: "}
                  {domains.map((d) => (
                    <span key={d} className="font-semibold">@{d} </span>
                  ))}
                </>
              )}
            </p>
            {domains === null ? (
              <p className="mt-2 text-sm text-amber-700 dark:text-amber-300">
                Extra domains need the pending migration (0022, schools_domains) applied first —
                until then only @{school.domain} works, and nothing else is listed or added here.
              </p>
            ) : (
              <>
                <div className="mt-2 flex gap-2">
                  <input
                    value={newDomain}
                    onChange={(e) => setNewDomain(e.target.value)}
                    placeholder="e.g. riversstudents.org"
                    className="min-w-0 flex-1 rounded-lg border border-ink-300 px-3 py-2 text-sm dark:border-ink-600 dark:bg-ink-900"
                  />
                  <button
                    type="button"
                    disabled={!newDomain.trim()}
                    onClick={async () => {
                      const ok = await addSchoolDomain(school.id, newDomain, token);
                      if (ok) {
                        setDomainMsg(`Added @${newDomain.trim().toLowerCase()} — sign-ins from that domain now match this school.`);
                        setNewDomain("");
                        refresh();
                      } else {
                        setDomainMsg("Could not add that domain — check the spelling, or it may already belong to another school.");
                      }
                    }}
                    className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
                  >
                    Add domain
                  </button>
                </div>
                {domainMsg && <p className="mt-2 text-sm font-semibold">{domainMsg}</p>}
              </>
            )}
          </section>
        </>
      )}

      {!isAdmin && (
        <p className="text-sm text-ink-500 dark:text-ink-400">
          Seat management, teacher approval and VIP codes are School Admin only — you are signed
          in as a teacher.
        </p>
      )}
    </div>
  );
}
