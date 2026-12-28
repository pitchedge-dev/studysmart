"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  hasSchoolPermission,
  type RegisteredSchool,
} from "@/lib/school";
import {
  findSchoolByEmail,
  getMySchoolMembership,
  listMySchoolMemberships,
  getStudentTracker,
  listSchoolMembers,
  listSchedulePeriods,
  listStudentMetrics,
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
import SsoControls from "@/components/SsoControls";
import {
  CALCULATOR_MODES,
  CONTENT_FILTER_STRICTNESSES,
  DEFAULT_SCHOOL_SETTINGS,
  diffSchoolSettings,
  settingsEnforcementNote,
  validateSchoolSettings,
  type SchoolSettings,
} from "@/lib/schoolSettings";

/**
 * /school-admin/tech — the Tech Department portal (Wave 8, Dec 6 2026).
 *
 * Gate: membership role tech_department OR school_admin
 * (hasSchoolPermission, "viewTechPortal"). Anyone else gets an
 * honest "this portal is for the tech department" page — never a
 * redirect loop.
 *
 * Sections:
 * (a) Feature toggles + controls bound to school_settings via
 *     /api/school-admin/settings (GET loads, POST saves with
 *     validateSchoolSettings; every save writes an audit row).
 *     Every control shows its enforcement note: where the app has
 *     no enforcement point yet, the control is a real SAVED
 *     setting labelled "Setting saved — enforcement coming with
 *     the next release" — never a fake switch that does nothing.
 * (b) Audit log — GET /api/school-admin/audit-log.
 * (c) Usage telemetry — real aggregates only, from the tracker
 *     helpers the portal already reads (student_metrics +
 *     study_activity). usage_events rows are private to each user
 *     (their RLS lets a user read only their own rows), so no
 *     school-wide usage_events count is available to this portal —
 *     the page says so instead of inventing one.
 * (d) Privacy / compliance — a factual panel: what the app stores
 *     (from the real schema), that Music Studio camera/mic runs
 *     locally in the browser without storing video, and the
 *     COPPA/FERPA line reused verbatim from /schools-partner
 *     ("designed to be", never a certification).
 */

type AuditRow = {
  id: string;
  action: string;
  detail: string | null;
  actorName: string;
  actorId: string | null;
  createdAt: string;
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

export default function TechPortalPage() {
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
  const portalRedirect = portalRedirectForAccount("/school-admin/tech", {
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
      setError("Sign in to open the Tech portal.");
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
      // it, and the token-less call left the Tech portal blocking
      // with "You don't have a membership at this school yet."
      // for a user whose row exists (the Teacher portal already
      // passes it — see app/school-admin/page.tsx).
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
        <p className="text-ink-600 dark:text-ink-300">Loading the Tech portal…</p>
      </main>
    );
  }
  if (error || !userId || !school || !membership) {
    return (
      <main className="mx-auto max-w-5xl space-y-4 p-4">
        <h1 className="text-2xl font-bold text-ink-900 dark:text-white">Tech portal</h1>
        <p className="text-ink-600 dark:text-ink-300">
          {error ??
            (!school
              ? "No school is registered for your email yet — register it in the Teacher Portal first."
              : "You don't have a membership at this school yet.")}
        </p>
        <div className="flex flex-wrap gap-3">
          <a
            href="/"
            className="inline-block rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white"
          >
            Go to the Study Hub to sign in
          </a>
          <a
            href="/school-admin"
            className="inline-block rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white"
          >
            ← Back to Teacher Portal
          </a>
        </div>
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
        <h1 className="text-2xl font-bold text-ink-900 dark:text-white">Tech portal</h1>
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

  if (!hasSchoolPermission(membership.role, "viewTechPortal")) {
    return (
      <main className="mx-auto max-w-5xl space-y-4 p-4">
        <h1 className="text-2xl font-bold text-ink-900 dark:text-white">Tech portal</h1>
        <p className="text-ink-600 dark:text-ink-300">
          This portal is for your school&apos;s tech department — ask your school admin or tech
          department for access. You&apos;re signed in as {membership.role.replace("_", " ")} at{" "}
          {school.name}.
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

  const isAdmin = membership.role === "school_admin";

  return (
    <div>
      <TeacherPortalNav
        school={school}
        userId={userId}
        token={token}
        email={email}
        displayName={profile?.display_name ?? null}
        avatarChoice={profile?.avatar_choice ?? null}
        isAdmin={isAdmin}
        isTech={!isAdmin}
        roleLabel={isAdmin ? "School Admin" : "Tech Department"}
        activeSection="schedule"
        activeHref="/school-admin/tech"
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
            Tech portal — {school.name}
          </h1>
          <p className="mt-1 text-sm text-ink-600 dark:text-ink-300">
            Content safety, feature toggles, audit logs and usage for your school&apos;s tech
            department.{" "}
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
        <SettingsSection school={school} />
        <SsoControls />
        <AuditLogSection />
        <TelemetrySection school={school} />
        <PrivacySection />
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
// (a) Feature toggles + controls, bound to school_settings.
// ---------------------------------------------------------------------------

function SettingsSection({ school }: { school: RegisteredSchool }) {
  const [settings, setSettings] = useState<SchoolSettings | null>(null);
  const [saved, setSaved] = useState<SchoolSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [ssoText, setSsoText] = useState("");

  useEffect(() => {
    (async () => {
      const { res, body } = await authedFetch("/api/school-admin/settings");
      setLoading(false);
      if (!res.ok || body.ok !== true) {
        setError(typeof body.error === "string" ? body.error : "Couldn't load school settings.");
        setSettings({ ...DEFAULT_SCHOOL_SETTINGS });
        setSaved({ ...DEFAULT_SCHOOL_SETTINGS });
        return;
      }
      const loaded = (body.settings as SchoolSettings) ?? { ...DEFAULT_SCHOOL_SETTINGS };
      setSettings(loaded);
      setSaved(loaded);
      setSsoText(loaded.ssoDomains.join("\n"));
    })();
  }, []);

  const dirty =
    settings !== null &&
    saved !== null &&
    (diffSchoolSettings(saved, settings).length > 0 ||
      settings.ssoDomains.join("\n") !== ssoText);

  async function save() {
    if (!settings) return;
    const domains = ssoText
      .split("\n")
      .map((d) => d.trim())
      .filter((d) => d.length > 0);
    const next: SchoolSettings = { ...settings, ssoDomains: domains };
    const validated = validateSchoolSettings(next);
    if (!validated.ok) {
      setSaveMsg(validated.reason);
      return;
    }
    setSaving(true);
    setSaveMsg(null);
    const { res, body } = await authedFetch("/api/school-admin/settings", {
      method: "POST",
      body: JSON.stringify(validated.settings),
    });
    setSaving(false);
    if (!res.ok || body.ok !== true) {
      setSaveMsg(typeof body.error === "string" ? body.error : "Couldn't save those settings.");
      return;
    }
    setSettings(validated.settings);
    setSaved(validated.settings);
    setSsoText(validated.settings.ssoDomains.join("\n"));
    const changed = (body.changed as string[] | undefined) ?? [];
    setSaveMsg(
      changed.length > 0
        ? `Saved — changed: ${changed.join(", ")}.`
        : "Saved — nothing had changed."
    );
  }

  function toggle(key: keyof SchoolSettings) {
    setSettings((cur) =>
      cur ? { ...cur, [key]: !cur[key] } : cur
    );
  }

  if (loading) {
    return (
      <section className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
        <h2 className="font-bold text-ink-900 dark:text-white">Feature toggles &amp; controls</h2>
        <p className="mt-2 text-sm">Loading…</p>
      </section>
    );
  }

  const s: SchoolSettings = settings ?? { ...DEFAULT_SCHOOL_SETTINGS };

  const boolControl = (
    key: "battleArenaEnabled" | "externalLinksEnabled" | "musicCameraEnabled" | "musicMicEnabled" | "tabLockEnforced" | "chromebookMode",
    label: string
  ) => (
    <div className="rounded-xl bg-ink-50 p-3 dark:bg-ink-900">
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={Boolean(s[key])}
          onChange={() => toggle(key)}
        />
        <span className="font-semibold">{label}</span>
      </label>
      <p className="mt-1 text-xs text-ink-500 dark:text-ink-400">
        {settingsEnforcementNote(key)}
      </p>
    </div>
  );

  return (
    <section className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
      <h2 className="font-bold text-ink-900 dark:text-white">
        Feature toggles &amp; controls — {school.name}
      </h2>
      <p className="mt-1 text-sm text-ink-600 dark:text-ink-300">
        Change a control, then save. Every save is written to the audit log below. A control
        labeled &quot;Setting saved&quot; stores a real value the app reads — it is not a fake
        switch — but its enforcement lands with the next release.
      </p>
      {error && (
        <p
          role="alert"
          className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-700 dark:bg-red-950 dark:text-red-200"
        >
          {error}
        </p>
      )}
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {boolControl("battleArenaEnabled", "Battle Arena")}
        {boolControl("externalLinksEnabled", "External links")}
        {boolControl("musicCameraEnabled", "Music Studio camera")}
        {boolControl("musicMicEnabled", "Music Studio microphone")}
        {boolControl("tabLockEnforced", "Tab-lock enforcement")}
        {boolControl("chromebookMode", "Chromebook optimization mode")}
        <div className="rounded-xl bg-ink-50 p-3 dark:bg-ink-900">
          <label className="text-sm font-semibold" htmlFor="tech-calculator-mode">
            Calculator mode
          </label>
          <select
            id="tech-calculator-mode"
            value={s.calculatorMode}
            onChange={(e) =>
              setSettings((cur) =>
                cur
                  ? { ...cur, calculatorMode: e.target.value as SchoolSettings["calculatorMode"] }
                  : cur
              )
            }
            className="mt-1 w-full rounded-lg border border-ink-300 px-2 py-1.5 text-sm dark:border-ink-600 dark:bg-ink-800"
          >
            {CALCULATOR_MODES.map((m) => (
              <option key={m} value={m}>
                {m === "full"
                  ? "Full calculator"
                  : m === "scientific"
                    ? "Scientific only"
                    : m === "basic"
                      ? "Basic only"
                      : "No calculator"}
              </option>
            ))}
          </select>
          <p className="mt-1 text-xs text-ink-500 dark:text-ink-400">
            {settingsEnforcementNote("calculatorMode")}
          </p>
        </div>
        <div className="rounded-xl bg-ink-50 p-3 dark:bg-ink-900">
          <label className="text-sm font-semibold" htmlFor="tech-filter-strictness">
            Content filter strictness
          </label>
          <select
            id="tech-filter-strictness"
            value={s.contentFilterStrictness}
            onChange={(e) =>
              setSettings((cur) =>
                cur
                  ? {
                      ...cur,
                      contentFilterStrictness: e.target
                        .value as SchoolSettings["contentFilterStrictness"],
                    }
                  : cur
              )
            }
            className="mt-1 w-full rounded-lg border border-ink-300 px-2 py-1.5 text-sm dark:border-ink-600 dark:bg-ink-800"
          >
            {CONTENT_FILTER_STRICTNESSES.map((f) => (
              <option key={f} value={f}>
                {f === "standard"
                  ? "Standard"
                  : f === "strict"
                    ? "Strict"
                    : "Extra-strict"}
              </option>
            ))}
          </select>
          <p className="mt-1 text-xs text-ink-500 dark:text-ink-400">
            {settingsEnforcementNote("contentFilterStrictness")}
          </p>
        </div>
        <div className="rounded-xl bg-ink-50 p-3 dark:bg-ink-900 sm:col-span-2">
          <label className="text-sm font-semibold" htmlFor="tech-sso-domains">
            SSO / allowed email domains (one per line)
          </label>
          <textarea
            id="tech-sso-domains"
            value={ssoText}
            onChange={(e) => setSsoText(e.target.value)}
            placeholder={"rivers.org\nwestonma.gov"}
            rows={3}
            className="mt-1 w-full rounded-lg border border-ink-300 px-2 py-1.5 font-mono text-sm dark:border-ink-600 dark:bg-ink-800"
          />
          <p className="mt-1 text-xs text-ink-500 dark:text-ink-400">
            {settingsEnforcementNote("ssoDomains")}
          </p>
        </div>
      </div>
      <button
        type="button"
        disabled={saving || !dirty}
        onClick={() => void save()}
        className="mt-3 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
      >
        {saving ? "Saving…" : dirty ? "Save settings" : "No changes to save"}
      </button>
      {saveMsg && <p className="mt-2 text-sm font-semibold">{saveMsg}</p>}
    </section>
  );
}

// ---------------------------------------------------------------------------
// (b) Audit log.
// ---------------------------------------------------------------------------

function AuditLogSection() {
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const { res, body } = await authedFetch("/api/school-admin/audit-log");
      setLoading(false);
      if (!res.ok || body.ok !== true) {
        setError(typeof body.error === "string" ? body.error : "Couldn't load the audit log.");
        return;
      }
      setRows((body.rows ?? []) as AuditRow[]);
    })();
  }, []);

  return (
    <section className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
      <h2 className="font-bold text-ink-900 dark:text-white">Audit log</h2>
      {loading ? (
        <p className="mt-2 text-sm">Loading…</p>
      ) : error ? (
        <p
          role="alert"
          className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-700 dark:bg-red-950 dark:text-red-200"
        >
          {error}
        </p>
      ) : rows.length === 0 ? (
        <p className="mt-2 text-sm text-ink-500 dark:text-ink-400">
          No admin or tech actions have been recorded for this school yet. Setting saves, role
          changes, enrollment resets and role-code regenerations appear here.
        </p>
      ) : (
        <ul className="mt-2 space-y-2">
          {rows.map((r) => (
            <li key={r.id} className="rounded-xl bg-ink-50 px-3 py-2 text-sm dark:bg-ink-900">
              <p className="font-semibold text-ink-900 dark:text-white">{r.action}</p>
              {r.detail && <p className="text-ink-600 dark:text-ink-300">{r.detail}</p>}
              <p className="text-xs text-ink-500 dark:text-ink-400">
                {r.actorName} · {new Date(r.createdAt).toLocaleString()}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// (c) Usage telemetry — real aggregates only.
// ---------------------------------------------------------------------------

function TelemetrySection({ school }: { school: RegisteredSchool }) {
  const [rows, setRows] = useState<StudentTrackerRow[]>([]);
  const [studentCount, setStudentCount] = useState(0);
  const [syncedCount, setSyncedCount] = useState(0);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    (async () => {
      const members = await listSchoolMembers(school.id);
      const students = members.filter((m) => m.role === "student" && m.status === "approved");
      setStudentCount(students.length);
      const ids = students.map((s) => s.user_id);
      const [trackerRows, metrics] = await Promise.all([
        getStudentTracker(ids, 7),
        listStudentMetrics(ids, 7),
      ]);
      setRows(trackerRows);
      setSyncedCount([...metrics.keys()].length);
      setLoaded(true);
    })();
  }, [school.id]);

  if (!loaded) {
    return (
      <section className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
        <h2 className="font-bold text-ink-900 dark:text-white">Usage telemetry</h2>
        <p className="mt-2 text-sm">Loading…</p>
      </section>
    );
  }

  const totalXp = rows.reduce((a, r) => a + r.xp_7d, 0);
  const totalGuides = rows.reduce((a, r) => a + r.guides_generated_7d, 0);
  const answered = rows.reduce((a, r) => a + r.questions_answered_7d, 0);
  const focusMinutes = rows.reduce((a, r) => a + (r.focus_minutes_7d ?? 0), 0);
  const activeStudents = rows.filter(
    (r) => r.xp_7d > 0 || r.questions_answered_7d > 0 || r.guides_generated_7d > 0
  ).length;

  return (
    <section className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
      <h2 className="font-bold text-ink-900 dark:text-white">Usage telemetry — last 7 days</h2>
      <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
        <div className="rounded-xl bg-ink-50 p-3 dark:bg-ink-900">
          <dt className="text-ink-500 dark:text-ink-400">Approved students</dt>
          <dd className="text-lg font-extrabold">{studentCount}</dd>
        </div>
        <div className="rounded-xl bg-ink-50 p-3 dark:bg-ink-900">
          <dt className="text-ink-500 dark:text-ink-400">Active students</dt>
          <dd className="text-lg font-extrabold">{activeStudents}</dd>
        </div>
        <div className="rounded-xl bg-ink-50 p-3 dark:bg-ink-900">
          <dt className="text-ink-500 dark:text-ink-400">Students with synced device metrics</dt>
          <dd className="text-lg font-extrabold">{syncedCount}</dd>
          <dd className="text-xs text-ink-500 dark:text-ink-400">
            Music / Teach-Back / Brain Dump / Tab-Lock / Pomodoro rows in student_metrics.
          </dd>
        </div>
        <div className="rounded-xl bg-ink-50 p-3 dark:bg-ink-900">
          <dt className="text-ink-500 dark:text-ink-400">Focus minutes</dt>
          <dd className="text-lg font-extrabold">{focusMinutes}</dd>
        </div>
        <div className="rounded-xl bg-ink-50 p-3 dark:bg-ink-900">
          <dt className="text-ink-500 dark:text-ink-400">Guides generated</dt>
          <dd className="text-lg font-extrabold">{totalGuides}</dd>
        </div>
        <div className="rounded-xl bg-ink-50 p-3 dark:bg-ink-900">
          <dt className="text-ink-500 dark:text-ink-400">Questions answered / coins</dt>
          <dd className="text-lg font-extrabold">
            {answered} / {totalXp} coins
          </dd>
        </div>
      </dl>
      <p className="mt-3 text-xs text-ink-500 dark:text-ink-400">
        No school-wide usage_events counts are shown: those rows are private to each user (a
        user can only read their own), so the portal cannot aggregate them. The numbers above
        come from study_activity and student_metrics, which school staff can read.
      </p>
    </section>
  );
}

// ---------------------------------------------------------------------------
// (d) Privacy / compliance — factual, from the real schema.
// ---------------------------------------------------------------------------

function PrivacySection() {
  return (
    <section className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
      <h2 className="font-bold text-ink-900 dark:text-white">Privacy &amp; compliance</h2>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-ink-700 dark:text-ink-200">
        <li>
          What the app stores for your school: profiles (display name, username, age tier),
          school memberships and roles, study activity (coins, questions, guides, focus minutes),
          guide errors (struggling concepts), synced student metrics (Music, Teach-Back, Brain
          Dump, Pomodoro, Tab-Lock), assigned tasks and progress, Staff Lounge threads, and the
          audit log on this page.
        </li>
        <li>
          Music Studio camera and microphone open a live preview in the student&apos;s own
          browser; the stream is stopped when the tool closes, and nothing in the Music Studio
          code records or uploads video or audio.
        </li>
        <li>
          Strict content filters protect every grade level, with stricter rules for younger
          students (age-tier moderation runs on AI outputs).
        </li>
        <li>StudySMART is designed to be COPPA/FERPA-friendly for school use.</li>
      </ul>
      <p className="mt-2 text-xs text-ink-500 dark:text-ink-400">
        &quot;Designed to be&quot; is the app&apos;s own wording — it is not a certification, and
        this panel does not claim one.
      </p>
    </section>
  );
}
