"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  formatUsd,
  hasSchoolPermission,
  isPilotActive,
  PILOT_MAX_TEACHERS,
  pilotDaysRemaining,
  SCHOOL_PRICE_MONTHLY_USD,
  SCHOOL_PRICE_YEARLY_USD,
  SCHOOL_STANDARD_NEXT_YEAR_MONTHLY_USD,
  type RegisteredSchool,
  type SchoolRole,
} from "@/lib/school";
import {
  findSchoolByEmail,
  getMySchoolMembership,
  listMySchoolMemberships,
  getStudentTracker,
  listSchoolMembers,
  listSchoolTasks,
  listSchedulePeriods,
  type SchedulePeriodRow,
  type SchoolMembership,
  type StudentTrackerRow,
} from "@/lib/schoolSupabase";
import {
  getMyProfile,
  getSupabase,
  type AppUser,
  type Profile,
} from "@/lib/supabase";
import { applyStyle, getStyle, type StyleId } from "@/lib/style";
import { portalRedirectForAccount } from "@/lib/portalGuard";
import TeacherPortalNav from "@/components/TeacherPortalNav";
import AuthModal from "@/components/AuthModal";
import {
  DEFAULT_SCHOOL_SETTINGS,
  settingsEnforcementNote,
  type SchoolSettings,
} from "@/lib/schoolSettings";
import { roleCodeLabel, type OnboardingRole } from "@/lib/roleCodes";

/**
 * /school-admin/executive — the Administration portal (Wave 8, Dec 6 2026).
 *
 * Gate: membership role school_admin only (hasSchoolPermission,
 * "viewExecutivePortal"). Anyone else gets an honest "this portal
 * is for school administrators" page — never a redirect loop.
 *
 * Sections, all from REAL data with honest empty states:
 * (a) School-wide analytics — the tracker aggregation the teacher
 *     portal already computes (getStudentTracker, 7 days): total
 *     study hours, total guides, quiz accuracy, teacher adoption
 *     (teachers who created at least one school task), and student
 *     performance by AGE TIER (profiles.age_tier — the app stores
 *     an age tier per student, not a grade). There is NO per-grade
 *     or per-department breakdown: no per-student grade or
 *     department is stored anywhere (departments exist only on
 *     Staff Lounge threads), so those breakdowns are omitted and
 *     the page says so.
 * (b) Account search — the school's profiles/memberships by name
 *     or username, with per-account actions (change role, reset
 *     class enrollments, deactivate/reactivate) via
 *     /api/school-admin/accounts. There is no student-reassignment
 *     action: no membership-level reassignment field exists —
 *     class assignment lives in class_enrollments and changes when
 *     a student joins with a code (or an admin resets enrollments).
 * (c) Operations & policy — Hint-Only school-wide default (saved
 *     to school_settings; enforcement labelled honestly), the
 *     bell/block schedule read-only (the real imported periods),
 *     pilot/Stripe billing status from the schools row, and
 *     REGENERATE of the school's 4 role codes.
 */

type AccountRow = {
  userId: string;
  displayName: string;
  username: string | null;
  role: string;
  status: string;
};

async function authedFetch(
  path: string,
  init?: RequestInit
): Promise<{ res: Response; body: Record<string, unknown> }> {
  const sb = getSupabase();
  const { data } = (await sb?.auth.getSession()) ?? { data: null };
  const token = data?.session?.access_token ?? "";
  const res = await fetch(path, {
    ...init,
    headers: {
      ...(init?.headers ?? {}),
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  let body: Record<string, unknown> = {};
  try {
    body = (await res.json()) as Record<string, unknown>;
  } catch {
    body = {};
  }
  return { res, body };
}

const ROLE_OPTIONS: SchoolRole[] = [
  "school_admin",
  "teacher",
  "student",
  "tech_department",
];

const REGENERATE_ROLES: OnboardingRole[] = [
  "student",
  "teacher",
  "administration",
  "tech_department",
];

export default function ExecutivePortalPage() {
  const router = useRouter();
  const [userId, setUserId] = useState<string | null>(null);
  const [email, setEmail] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [school, setSchool] = useState<RegisteredSchool | null>(null);
  const [membership, setMembership] = useState<SchoolMembership | null>(null);
  // Wave 39 Job B — ALL of this account's membership rows (any
  // school), for the shared portal classification below.
  // undefined = not read yet, null = read failed (unknown — never
  // treated as "no memberships").
  const [myMemberships, setMyMemberships] = useState<
    SchoolMembership[] | null | undefined
  >(undefined);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [user, setUser] = useState<AppUser | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [style, setStyle] = useState<StyleId>("indigo");
  const [authOpen, setAuthOpen] = useState(false);
  // Wave 39 Job B — student portal blocking: a settled student /
  // learner account (including the fresh account with no
  // membership or onboarding role, whom the Wave 38 membership-
  // only check missed) opening this URL directly is redirected
  // to the Study Hub. Guests keep the sign-in prompt, pending
  // staff keep the waiting state, approved staff keep the portal
  // (or its honest blocked page when their role is the wrong
  // staff role), and an unsettled/failed read redirects nobody.
  // Classification: lib/portalGuard.ts classifyPortalAccount.
  const portalRedirect = portalRedirectForAccount("/school-admin/executive", {
    signedIn: userId !== null,
    signalsSettled: myMemberships !== undefined,
    memberships: myMemberships ?? null,
    membershipRole: membership?.role ?? null,
    membershipStatus: membership?.status ?? null,
    onboardingRole: profile?.onboarding_school_role ?? null,
    storedSiteVersion: profile?.site_version ?? null,
    onboardingCompleted: profile?.onboarding_completed ?? null,
  });
  useEffect(() => {
    if (portalRedirect) router.replace(portalRedirect);
  }, [portalRedirect, router]);
  const [periods, setPeriods] = useState<SchedulePeriodRow[]>([]);

  const load = useCallback(async () => {
    const sb = getSupabase();
    if (!sb) {
      setError("Accounts are not set up yet — Supabase is not configured.");
      setLoading(false);
      return;
    }
    const { data } = await sb.auth.getSession();
    const session = data.session;
    if (!session?.user) {
      setError("Sign in to open the Executive portal.");
      setLoading(false);
      return;
    }
    setUserId(session.user.id);
    setEmail(session.user.email ?? null);
    setToken(session.access_token);
    setUser(session.user);
    setProfile(await getMyProfile(session.user.id));
    setMyMemberships(
      await listMySchoolMemberships(session.user.id, session.access_token).catch(
        () => null
      )
    );
    const found = await findSchoolByEmail(session.user.email, session.access_token);
    setSchool(found);
    if (found) {
      // Wave 31 Job A: pass the token — getMySchoolMembership's
      // own doc says the read silently returns nothing without
      // it, and the token-less call left the Executive portal
      // blocking with "You don't have a membership at this school
      // yet." for a user whose row exists (the Teacher portal
      // already passes it — see app/school-admin/page.tsx).
      setMembership(await getMySchoolMembership(found.id, session.user.id, session.access_token));
      setPeriods(await listSchedulePeriods(found.id));
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    setStyle(getStyle());
  }, []);

  async function handleSignOut() {
    const sb = getSupabase();
    if (!sb) return;
    setSigningOut(true);
    await sb.auth.signOut();
    router.push("/");
  }

  // Wave 39 Job B — a student account being redirected home never
  // sees the blocked/portal UI flash first.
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
        <p className="text-ink-600 dark:text-ink-300">Loading the Executive portal…</p>
      </main>
    );
  }
  if (error || !userId || !school || !membership) {
    return (
      <main className="mx-auto max-w-5xl space-y-4 p-4">
        <h1 className="text-2xl font-bold text-ink-900 dark:text-white">Executive portal</h1>
        <p className="text-ink-600 dark:text-ink-300">
          {error ??
            (!school
              ? "No school is registered for your email yet — register it in the Teacher Portal first."
              : "You don't have a membership at this school yet.")}
        </p>
        <a
          href="/school-admin"
          className="inline-block rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white"
        >
          ← Back to Teacher Portal
        </a>
      </main>
    );
  }

  // Wave 39 Job B — status before role: hasSchoolPermission reads
  // the role alone, so a PENDING (or declined) staff membership
  // with the right role would otherwise render the portal. Pending
  // staff see the waiting state; declined staff see the declined
  // state; only an approved membership reaches the role gate.
  if (membership.status !== "approved") {
    return (
      <main className="mx-auto max-w-5xl space-y-4 p-4">
        <h1 className="text-2xl font-bold text-ink-900 dark:text-white">Executive portal</h1>
        <p className="text-ink-600 dark:text-ink-300">
          {membership.status === "pending"
            ? `Your staff request at ${school.name} is waiting for a School Admin to approve it. This portal opens once you're approved.`
            : `Your staff request at ${school.name} was declined by a School Admin, so this portal isn't open to your account.`}
        </p>
        <a
          href="/"
          className="inline-block rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white"
        >
          ← Back to the Study Hub
        </a>
      </main>
    );
  }

  if (!hasSchoolPermission(membership.role, "viewExecutivePortal")) {
    return (
      <main className="mx-auto max-w-5xl space-y-4 p-4">
        <h1 className="text-2xl font-bold text-ink-900 dark:text-white">Executive portal</h1>
        <p className="text-ink-600 dark:text-ink-300">
          This portal is for school administrators — ask your school admin for access.
          You&apos;re signed in as {membership.role.replace("_", " ")} at {school.name}.
        </p>
        <a
          href="/school-admin"
          className="inline-block rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white"
        >
          ← Back to Teacher Portal
        </a>
      </main>
    );
  }

  return (
    <div>
      <TeacherPortalNav
        school={school}
        userId={userId}
        token={token}
        email={email}
        displayName={profile?.display_name ?? null}
        avatarChoice={profile?.avatar_choice ?? null}
        isAdmin
        isTech={false}
        roleLabel="School Admin"
        activeSection="schedule"
        activeHref="/school-admin/executive"
        onNavigate={(s) => router.push(`/school-admin?tab=${s}`)}
        periods={periods}
        selectedPeriodId={null}
        onSelectPeriod={() => router.push("/school-admin?tab=schedule")}
        previewingStudentView={false}
        onToggleStudentPreview={() => router.push("/school-admin")}
        onOpenAccount={() => setAuthOpen(true)}
        onSignOut={() => void handleSignOut()}
        signingOut={signingOut}
        onNotice={setNotice}
      />
      <main className="mx-auto max-w-5xl space-y-4 p-4">
        <div>
          <h1 className="text-2xl font-bold text-ink-900 dark:text-white">
            Executive portal — {school.name}
          </h1>
          <p className="mt-1 text-sm text-ink-600 dark:text-ink-300">
            Whole-school oversight for School Admins.{" "}
            <a href="/school-admin" className="font-semibold text-indigo-700 dark:text-indigo-300">
              ← Back to Teacher Portal
            </a>
          </p>
        </div>
        {notice && (
          <p className="rounded-xl bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
            {notice}
          </p>
        )}
        <AnalyticsSection school={school} />
        <AccountsSection school={school} userId={userId} />
        <OperationsSection school={school} periods={periods} />
      </main>
      <AuthModal
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        initialAccountSection="account"
        user={user}
        profile={profile}
        profileLoaded={profile !== null && membership !== null}
        membershipRole={membership.role}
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
// (a) School-wide analytics — the tracker aggregation, school-wide.
// ---------------------------------------------------------------------------

function AnalyticsSection({ school }: { school: RegisteredSchool }) {
  const [rows, setRows] = useState<StudentTrackerRow[]>([]);
  const [members, setMembers] = useState<SchoolMembership[]>([]);
  const [taskCreators, setTaskCreators] = useState<Set<string>>(new Set());
  const [ageTiers, setAgeTiers] = useState<Map<string, string | null>>(new Map());
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    (async () => {
      const all = await listSchoolMembers(school.id);
      setMembers(all);
      const students = all.filter((m) => m.role === "student" && m.status === "approved");
      const ids = students.map((s) => s.user_id);
      const [trackerRows, tasks] = await Promise.all([
        getStudentTracker(ids, 7),
        listSchoolTasks(school.id),
      ]);
      setRows(trackerRows);
      setTaskCreators(new Set(tasks.map((t) => t.created_by)));
      // Age tiers for the by-tier breakdown (profiles.age_tier —
      // the app stores a tier per student, not a grade). A missing
      // column (pre-migration 0020) leaves the map empty and the
      // breakdown says so instead of guessing.
      try {
        const sb = getSupabase();
        const { data, error } = (await sb
          ?.from("profiles")
          .select("user_id, age_tier")
          .in("user_id", ids)) ?? { data: null, error: null };
        if (!error && data) {
          const map = new Map<string, string | null>();
          for (const p of data as Array<{ user_id: string; age_tier: string | null }>) {
            map.set(p.user_id, p.age_tier ?? null);
          }
          setAgeTiers(map);
        }
      } catch {
        // No tier data — the breakdown below says so.
      }
      setLoaded(true);
    })();
  }, [school.id]);

  if (!loaded) {
    return (
      <section className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
        <h2 className="font-bold text-ink-900 dark:text-white">School-wide analytics</h2>
        <p className="mt-2 text-sm">Loading…</p>
      </section>
    );
  }

  const students = members.filter((m) => m.role === "student" && m.status === "approved");
  const teachers = members.filter((m) => m.role === "teacher" && m.status === "approved");
  const totalXp = rows.reduce((a, r) => a + r.xp_7d, 0);
  const totalGuides = rows.reduce((a, r) => a + r.guides_generated_7d, 0);
  const answered = rows.reduce((a, r) => a + r.questions_answered_7d, 0);
  const correct = rows.reduce((a, r) => a + r.questions_correct_7d, 0);
  const accuracy = answered > 0 ? Math.round((correct / answered) * 100) : null;
  const focusMinutes = rows.reduce((a, r) => a + (r.focus_minutes_7d ?? 0), 0);
  const focusHours = (focusMinutes / 60).toFixed(1);
  const activeStudents = rows.filter(
    (r) => r.xp_7d > 0 || r.questions_answered_7d > 0 || r.guides_generated_7d > 0
  ).length;
  const adoptingTeachers = teachers.filter((t) => taskCreators.has(t.user_id)).length;
  const adoptionPct =
    teachers.length > 0 ? Math.round((adoptingTeachers / teachers.length) * 100) : null;

  // Performance by age tier (real tiers only — "Not set" when a
  // student has no tier stored).
  const byTier = new Map<string, { students: number; answered: number; correct: number; guides: number }>();
  for (const r of rows) {
    const tier = ageTiers.get(r.user_id) ?? "Not set";
    const cur = byTier.get(tier) ?? { students: 0, answered: 0, correct: 0, guides: 0 };
    cur.students += 1;
    cur.answered += r.questions_answered_7d;
    cur.correct += r.questions_correct_7d;
    cur.guides += r.guides_generated_7d;
    byTier.set(tier, cur);
  }

  return (
    <section className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
      <h2 className="font-bold text-ink-900 dark:text-white">School-wide analytics — last 7 days</h2>
      {rows.length === 0 && students.length === 0 ? (
        <p className="mt-2 text-sm text-ink-500 dark:text-ink-400">
          No approved students yet — analytics appear once students join and study.
        </p>
      ) : (
        <>
          <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
            <div className="rounded-xl bg-ink-50 p-3 dark:bg-ink-900">
              <dt className="text-ink-500 dark:text-ink-400">Total study hours</dt>
              <dd className="text-lg font-extrabold">{focusHours} hrs</dd>
              <dd className="text-xs text-ink-500 dark:text-ink-400">
                Synced Pomodoro minutes; students who haven&apos;t synced count as not measured, not 0.
              </dd>
            </div>
            <div className="rounded-xl bg-ink-50 p-3 dark:bg-ink-900">
              <dt className="text-ink-500 dark:text-ink-400">Guides generated</dt>
              <dd className="text-lg font-extrabold">{totalGuides}</dd>
            </div>
            <div className="rounded-xl bg-ink-50 p-3 dark:bg-ink-900">
              <dt className="text-ink-500 dark:text-ink-400">Quiz accuracy</dt>
              <dd className="text-lg font-extrabold">
                {accuracy === null ? "—" : `${accuracy}% (${correct}/${answered})`}
              </dd>
            </div>
            <div className="rounded-xl bg-ink-50 p-3 dark:bg-ink-900">
              <dt className="text-ink-500 dark:text-ink-400">Active students</dt>
              <dd className="text-lg font-extrabold">
                {activeStudents} of {students.length}
              </dd>
            </div>
            <div className="rounded-xl bg-ink-50 p-3 dark:bg-ink-900">
              <dt className="text-ink-500 dark:text-ink-400">Teacher adoption</dt>
              <dd className="text-lg font-extrabold">
                {adoptionPct === null ? "—" : `${adoptionPct}% (${adoptingTeachers}/${teachers.length})`}
              </dd>
              <dd className="text-xs text-ink-500 dark:text-ink-400">
                Teachers who created at least one assigned task.
              </dd>
            </div>
            <div className="rounded-xl bg-ink-50 p-3 dark:bg-ink-900">
              <dt className="text-ink-500 dark:text-ink-400">Total coins (7 days)</dt>
              <dd className="text-lg font-extrabold">{totalXp}</dd>
            </div>
          </dl>
          <h3 className="mt-4 font-bold text-ink-900 dark:text-white">
            Student performance by age tier
          </h3>
          {byTier.size === 0 ? (
            <p className="mt-1 text-sm text-ink-500 dark:text-ink-400">
              No student activity in the last 7 days to break down by tier.
            </p>
          ) : (
            <table className="mt-2 w-full text-sm">
              <thead>
                <tr className="text-left text-ink-500 dark:text-ink-400">
                  <th className="pb-1">Age tier</th>
                  <th className="pb-1 text-right">Students</th>
                  <th className="pb-1 text-right">Quiz accuracy</th>
                  <th className="pb-1 text-right">Guides</th>
                </tr>
              </thead>
              <tbody>
                {[...byTier.entries()].map(([tier, v]) => (
                  <tr key={tier} className="border-t border-ink-100 dark:border-ink-700">
                    <td className="py-1.5 font-semibold">{tier}</td>
                    <td className="py-1.5 text-right">{v.students}</td>
                    <td className="py-1.5 text-right">
                      {v.answered > 0
                        ? `${Math.round((v.correct / v.answered) * 100)}% (${v.correct}/${v.answered})`
                        : "—"}
                    </td>
                    <td className="py-1.5 text-right">{v.guides}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="mt-3 text-xs text-ink-500 dark:text-ink-400">
            No per-grade or per-department breakdown is shown: the app stores an age tier per
            student (not a grade), and departments exist only on Staff Lounge threads — there is
            no per-student department to break down by.
          </p>
        </>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// (b) Account search + per-account actions.
// ---------------------------------------------------------------------------

function AccountsSection({ school, userId }: { school: RegisteredSchool; userId: string }) {
  const [query, setQuery] = useState("");
  const [accounts, setAccounts] = useState<AccountRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [rowMsg, setRowMsg] = useState<Record<string, string>>({});
  const [roleDraft, setRoleDraft] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const search = useCallback(
    async (q: string) => {
      setLoading(true);
      setError(null);
      const { res, body } = await authedFetch(
        `/api/school-admin/accounts?q=${encodeURIComponent(q)}`
      );
      setLoading(false);
      if (!res.ok || body.ok !== true) {
        setError(typeof body.error === "string" ? body.error : "Couldn't search accounts.");
        setAccounts([]);
        return;
      }
      setAccounts((body.accounts ?? []) as AccountRow[]);
    },
    []
  );

  useEffect(() => {
    void search("");
  }, [search]);

  async function doAction(
    targetUserId: string,
    action: string,
    extra: Record<string, string> = {}
  ) {
    setBusy(true);
    const { res, body } = await authedFetch("/api/school-admin/accounts", {
      method: "POST",
      body: JSON.stringify({ action, userId: targetUserId, ...extra }),
    });
    setBusy(false);
    if (!res.ok || body.ok !== true) {
      setRowMsg((m) => ({
        ...m,
        [targetUserId]:
          typeof body.error === "string" ? body.error : "That didn't work — try again.",
      }));
      return;
    }
    const label =
      action === "set-role"
        ? `Role changed to ${extra.role}.`
        : action === "reset-enrollments"
          ? `Removed ${String(body.removed ?? 0)} class enrollment(s).`
          : action === "set-status"
            ? `Status changed to ${extra.status}.`
            : "Done.";
    setRowMsg((m) => ({ ...m, [targetUserId]: label }));
    await search(query);
  }

  return (
    <section className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
      <h2 className="font-bold text-ink-900 dark:text-white">Accounts</h2>
      <p className="mt-1 text-sm text-ink-600 dark:text-ink-300">
        Search any student or teacher account at {school.name} by name or username, then edit
        their role, reset their class enrollments, or deactivate / reactivate them.
      </p>
      <form
        className="mt-3 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void search(query);
        }}
      >
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search by name or username…"
          aria-label="Search accounts"
          className="min-w-0 flex-1 rounded-lg border border-ink-300 px-3 py-2 text-sm dark:border-ink-600 dark:bg-ink-900"
        />
        <button
          type="submit"
          disabled={loading}
          className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
        >
          {loading ? "Searching…" : "Search"}
        </button>
      </form>
      {error && (
        <p
          role="alert"
          className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-700 dark:bg-red-950 dark:text-red-200"
        >
          {error}
        </p>
      )}
      {!loading && accounts.length === 0 && !error && (
        <p className="mt-2 text-sm text-ink-500 dark:text-ink-400">
          No accounts match that search.
        </p>
      )}
      <ul className="mt-3 space-y-2">
        {accounts.map((a) => (
          <li
            key={a.userId}
            className="rounded-xl bg-ink-50 p-3 text-sm dark:bg-ink-900"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold text-ink-900 dark:text-white">{a.displayName}</span>
              {a.username && (
                <span className="text-ink-500 dark:text-ink-400">@{a.username}</span>
              )}
              <span className="rounded-full bg-white px-2 py-0.5 text-xs font-bold dark:bg-ink-800">
                {a.role.replace("_", " ")}
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-xs font-bold ${
                  a.status === "approved"
                    ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
                    : a.status === "pending"
                      ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200"
                      : "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-200"
                }`}
              >
                {a.status}
              </span>
              {a.userId === userId && (
                <span className="text-xs font-bold text-ink-500 dark:text-ink-400">(you)</span>
              )}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <select
                value={roleDraft[a.userId] ?? a.role}
                onChange={(e) =>
                  setRoleDraft((d) => ({ ...d, [a.userId]: e.target.value }))
                }
                aria-label={`Role for ${a.displayName}`}
                className="rounded-lg border border-ink-300 px-2 py-1.5 text-sm dark:border-ink-600 dark:bg-ink-800"
              >
                {ROLE_OPTIONS.map((r) => (
                  <option key={r} value={r}>
                    {r.replace("_", " ")}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={busy || (roleDraft[a.userId] ?? a.role) === a.role}
                onClick={() =>
                  void doAction(a.userId, "set-role", {
                    role: roleDraft[a.userId] ?? a.role,
                  })
                }
                className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"
              >
                Change role
              </button>
              {a.role === "student" && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void doAction(a.userId, "reset-enrollments")}
                  className="rounded-lg border border-ink-300 px-3 py-1.5 text-xs font-bold dark:border-ink-600"
                >
                  Reset class enrollments
                </button>
              )}
              {a.status === "approved" ? (
                <button
                  type="button"
                  disabled={busy || a.userId === userId}
                  onClick={() => void doAction(a.userId, "set-status", { status: "rejected" })}
                  className="rounded-lg border border-rose-300 px-3 py-1.5 text-xs font-bold text-rose-700 dark:border-rose-800 dark:text-rose-300"
                >
                  Deactivate
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void doAction(a.userId, "set-status", { status: "approved" })}
                  className="rounded-lg border border-emerald-300 px-3 py-1.5 text-xs font-bold text-emerald-700 dark:border-emerald-800 dark:text-emerald-300"
                >
                  Reactivate
                </button>
              )}
            </div>
            {rowMsg[a.userId] && (
              <p className="mt-2 text-xs font-semibold">{rowMsg[a.userId]}</p>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-ink-500 dark:text-ink-400">
        Reassigning a student to a different class isn&apos;t an account action: class assignment
        lives in their class enrollments — they join a new class with that teacher&apos;s code, or
        you reset their enrollments above and they re-join. Deactivate sets the account status
        to rejected; reactivate sets it back to approved.
      </p>
    </section>
  );
}

// ---------------------------------------------------------------------------
// (c) Operations & policy — Hint-Only default, schedule, billing,
//     role-code regeneration.
// ---------------------------------------------------------------------------

function OperationsSection({
  school,
  periods,
}: {
  school: RegisteredSchool;
  periods: SchedulePeriodRow[];
}) {
  const [settings, setSettings] = useState<SchoolSettings | null>(null);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [savingHintOnly, setSavingHintOnly] = useState(false);
  const [hintOnlyMsg, setHintOnlyMsg] = useState<string | null>(null);
  const [codes, setCodes] = useState<Record<OnboardingRole, string> | null>(null);
  const [regenBusy, setRegenBusy] = useState(false);
  const [regenError, setRegenError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const { res, body } = await authedFetch("/api/school-admin/settings");
      setSettingsLoaded(true);
      if (!res.ok || body.ok !== true) {
        setSettingsError(
          typeof body.error === "string" ? body.error : "Couldn't load school settings."
        );
        setSettings({ ...DEFAULT_SCHOOL_SETTINGS });
        return;
      }
      setSettings((body.settings as SchoolSettings) ?? { ...DEFAULT_SCHOOL_SETTINGS });
    })();
  }, []);

  async function toggleHintOnly() {
    if (!settings) return;
    const next: SchoolSettings = {
      ...settings,
      hintOnlyEnforced: !settings.hintOnlyEnforced,
    };
    setSavingHintOnly(true);
    setHintOnlyMsg(null);
    const { res, body } = await authedFetch("/api/school-admin/settings", {
      method: "POST",
      body: JSON.stringify(next),
    });
    setSavingHintOnly(false);
    if (!res.ok || body.ok !== true) {
      setHintOnlyMsg(
        typeof body.error === "string" ? body.error : "Couldn't save that setting."
      );
      return;
    }
    setSettings(next);
    setHintOnlyMsg(
      next.hintOnlyEnforced
        ? "Hint-Only default saved as ON."
        : "Hint-Only default saved as OFF."
    );
  }

  async function regenerate() {
    setRegenBusy(true);
    setRegenError(null);
    const { res, body } = await authedFetch("/api/school-admin/regenerate-role-codes", {
      method: "POST",
      body: JSON.stringify({}),
    });
    setRegenBusy(false);
    if (!res.ok || body.ok !== true) {
      setRegenError(
        typeof body.error === "string" ? body.error : "Couldn't regenerate the role codes."
      );
      return;
    }
    setCodes(body.codes as Record<OnboardingRole, string>);
  }

  async function copyCode(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(code);
      window.setTimeout(() => setCopied((cur) => (cur === code ? null : cur)), 2000);
    } catch {
      // Clipboard unavailable — the code is visible on screen to copy by hand.
    }
  }

  const pilotLeft =
    school.pilotRedeemedAt && isPilotActive(school.pilotRedeemedAt)
      ? pilotDaysRemaining(school.pilotRedeemedAt)
      : null;

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
        <h2 className="font-bold text-ink-900 dark:text-white">Academic integrity — Hint-Only default</h2>
        {!settingsLoaded ? (
          <p className="mt-2 text-sm">Loading…</p>
        ) : (
          <>
            <label className="mt-2 flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={settings?.hintOnlyEnforced ?? false}
                disabled={savingHintOnly}
                onChange={() => void toggleHintOnly()}
              />
              <span className="font-semibold">Enforce Hint-Only mode school-wide</span>
            </label>
            <p className="mt-1 text-xs text-ink-500 dark:text-ink-400">
              {settingsEnforcementNote("hintOnlyEnforced")}
            </p>
            {settingsError && (
              <p className="mt-2 text-sm font-semibold text-red-600">{settingsError}</p>
            )}
            {hintOnlyMsg && <p className="mt-2 text-sm font-semibold">{hintOnlyMsg}</p>}
          </>
        )}
      </section>

      <section className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
        <h2 className="font-bold text-ink-900 dark:text-white">Bell / block schedule</h2>
        {periods.length === 0 ? (
          <p className="mt-2 text-sm text-ink-500 dark:text-ink-400">
            No schedule imported yet — import one in the Teacher Portal (Schedule &amp; Rosters).
            This is a read-only view; there is no live sync to an SIS here.
          </p>
        ) : (
          <table className="mt-2 w-full text-sm">
            <thead>
              <tr className="text-left text-ink-500 dark:text-ink-400">
                <th className="pb-1">Period</th>
                <th className="pb-1">Class</th>
                <th className="pb-1">Time</th>
                <th className="pb-1">Room</th>
              </tr>
            </thead>
            <tbody>
              {periods.map((p) => (
                <tr key={p.id} className="border-t border-ink-100 dark:border-ink-700">
                  <td className="py-1.5">{p.period || "—"}</td>
                  <td className="py-1.5 font-semibold">{p.class_name}</td>
                  <td className="py-1.5">
                    {p.start_time}–{p.end_time}
                    {p.days ? ` · ${p.days}` : ""}
                  </td>
                  <td className="py-1.5">{p.room || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
        <h2 className="font-bold text-ink-900 dark:text-white">Pilot / billing status</h2>
        <dl className="mt-2 space-y-1 text-sm text-ink-700 dark:text-ink-200">
          <div className="flex justify-between">
            <dt>Subscription</dt>
            <dd className="font-semibold">
              {school.subscriptionStatus === "active"
                ? `${formatUsd(SCHOOL_PRICE_MONTHLY_USD)}/mo (${formatUsd(SCHOOL_PRICE_YEARLY_USD)}/yr)`
                : school.subscriptionStatus === "pilot"
                  ? pilotLeft !== null
                    ? `VIP pilot — ${pilotLeft} days left`
                    : "VIP pilot — not redeemed yet"
                  : (school.subscriptionStatus ?? "pilot")}
            </dd>
          </div>
          <div className="flex justify-between">
            <dt>Founding 10 rate lock</dt>
            <dd className="font-semibold">
              {school.foundingLocked
                ? `Yes — ${formatUsd(SCHOOL_PRICE_MONTHLY_USD)}/mo permanently`
                : "No"}
            </dd>
          </div>
          <div className="flex justify-between">
            <dt>Registered domain</dt>
            <dd className="font-semibold">@{school.domain}</dd>
          </div>
        </dl>
        {school.pilotActive && (
          <p className="mt-2 text-xs text-ink-500 dark:text-ink-400">
            Pilot cap: {PILOT_MAX_TEACHERS} teachers. Standard rate rises to{" "}
            {formatUsd(SCHOOL_STANDARD_NEXT_YEAR_MONTHLY_USD)}/mo next school year.
          </p>
        )}
      </section>

      <section className="rounded-2xl border border-rose-300 bg-rose-50 p-4 dark:border-rose-800 dark:bg-rose-950/40">
        <h2 className="font-bold text-rose-900 dark:text-rose-100">Regenerate the school&apos;s role codes</h2>
        <p className="mt-1 text-sm text-rose-800/80 dark:text-rose-200/70">
          This issues 4 brand-new shared codes (Student, Teacher, Administration, Tech
          Department). The old codes stop working immediately — everyone signing up after this
          needs the new ones.
        </p>
        <button
          type="button"
          disabled={regenBusy}
          onClick={() => void regenerate()}
          className="mt-3 rounded-lg bg-rose-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
        >
          {regenBusy ? "Regenerating…" : "Regenerate all 4 role codes"}
        </button>
        {regenError && (
          <p
            role="alert"
            className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-700 dark:bg-red-950 dark:text-red-200"
          >
            {regenError}
          </p>
        )}
        {codes && (
          <div className="mt-3 rounded-xl bg-white p-3 dark:bg-ink-900">
            <p className="text-sm font-extrabold text-ink-900 dark:text-white">
              New codes — shown once. Copy them now and send them to your staff; they are not
              emailed from here.
            </p>
            <ul className="mt-2 space-y-2">
              {REGENERATE_ROLES.map((r) => (
                <li key={r} className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="w-44 font-semibold">{roleCodeLabel(r)}</span>
                  <span className="rounded-md bg-ink-50 px-2 py-0.5 font-mono font-bold text-indigo-700 dark:bg-ink-800 dark:text-indigo-300">
                    {codes[r]}
                  </span>
                  <button
                    type="button"
                    onClick={() => void copyCode(codes[r])}
                    className="rounded-lg border border-ink-300 px-2 py-0.5 text-xs font-bold dark:border-ink-600"
                  >
                    {copied === codes[r] ? "Copied!" : "Copy"}
                  </button>
                </li>
              ))}
            </ul>
            <button
              type="button"
              onClick={() =>
                void copyCode(
                  REGENERATE_ROLES.map((r) => `${roleCodeLabel(r)}: ${codes[r]}`).join("\n")
                )
              }
              className="mt-2 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white"
            >
              {copied ===
              REGENERATE_ROLES.map((r) => `${roleCodeLabel(r)}: ${codes[r]}`).join("\n")
                ? "Copied all!"
                : "Copy all four"}
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
