/**
 * Portal route/link guards (Wave 38 Job C, Dec 11 2026).
 *
 * One pure place that answers, for every staff-portal surface:
 *  - which portal a path belongs to (including the /teacher, /tech
 *    and /admin aliases the Dec 11 spec names — the real routes are
 *    /school-admin, /school-admin/executive, /school-admin/tech and
 *    the founder /admin/* pages),
 *  - whether a role may open it,
 *  - where a student who lands on it is sent (the Study Hub, "/"),
 *  - whether nav / Account-modal links to it may be shown at all.
 *
 * Rules (Dec 11 critical fix 1): a student account sees NO links,
 * buttons or switchers to the Teacher/Admin/Tech portals, and a
 * student who opens a portal URL directly is blocked and redirected
 * to the Study Hub. Unknown / still-loading roles fail closed for
 * LINK visibility (never advertise a door that may not open), while
 * the portal pages themselves keep their existing honest
 * "sign in / no membership / waiting for approval" states for
 * non-students. Backend/API routes keep their own role checks
 * (lib/schoolAdminServer.ts + per-route hasSchoolPermission) — this
 * module is the shared predicate those checks mirror, tested in
 * lib/w38-job-c.test.ts and lib/w39-job-b.test.ts.
 *
 * Wave 39 Job B — the Dec 11 preview re-test proved the Wave 38
 * wiring insufficient: it only recognised a student whose APPROVED
 * membership role or onboarding role literally said "student". A
 * fresh student account often has neither (no membership row yet,
 * onboarding skipped or completed as an individual learner, no
 * stored site version — the app's own default version is Student),
 * so the profile modal still showed the Teacher/Classroom section
 * and a Teacher version switch, and direct portal URLs landed on
 * the join / no-membership / founder-index pages instead of
 * redirecting home. classifyPortalAccount below is the one shared
 * decision every surface now uses; its header documents how the
 * ambiguous no-signal account is treated and why.
 */

export type PortalKind = "teacher" | "executive" | "tech" | "founder-admin";

/** Normalise every role spelling the app uses to one word. */
export function normalizePortalRole(
  role: string | null | undefined,
): "student" | "teacher" | "music_teacher" | "school_admin" | "tech_department" | null {
  if (!role) return null;
  const r = role.trim().toLowerCase();
  if (r === "student") return "student";
  if (r === "teacher") return "teacher";
  if (r === "music_teacher") return "music_teacher";
  if (r === "school_admin" || r === "administration" || r === "admin" || r === "principal")
    return "school_admin";
  if (r === "tech_department" || r === "tech") return "tech_department";
  return null;
}

export function isStudentRole(role: string | null | undefined): boolean {
  return normalizePortalRole(role) === "student";
}

export function isStaffRole(role: string | null | undefined): boolean {
  const r = normalizePortalRole(role);
  return r === "teacher" || r === "music_teacher" || r === "school_admin" || r === "tech_department";
}

/** Which staff portal a pathname belongs to, aliases included. */
export function portalForPath(pathname: string | null | undefined): PortalKind | null {
  if (!pathname) return null;
  const path = pathname.split(/[?#]/)[0].replace(/\/+$/, "") || "/";
  if (path === "/teacher" || path.startsWith("/teacher/")) return "teacher";
  if (path === "/tech" || path.startsWith("/tech/")) return "tech";
  if (path === "/admin" || path.startsWith("/admin/")) return "founder-admin";
  if (path === "/school-admin/executive" || path.startsWith("/school-admin/executive/"))
    return "executive";
  if (path === "/school-admin/tech" || path.startsWith("/school-admin/tech/"))
    return "tech";
  if (path === "/school-admin" || path.startsWith("/school-admin/")) return "teacher";
  return null;
}

/**
 * May this role open this portal path? Mirrors the page/API gates:
 * teacher portal = teacher + school_admin + tech_department
 * (canAccessTeacherPortal, lib/school.ts); executive =
 * school_admin only; tech = school_admin + tech_department;
 * founder-admin = the founder passcode only (never a school role —
 * the passcode cookie is checked by lib/outreachAuth.ts, so callers
 * pass founderAuthed from there; a student is never founder-authed
 * through any UI link). Non-portal paths are open to everyone.
 */
export function canAccessPortalPath(
  pathname: string | null | undefined,
  role: string | null | undefined,
  opts?: { founderAuthed?: boolean },
): boolean {
  const portal = portalForPath(pathname);
  if (!portal) return true;
  const r = normalizePortalRole(role);
  switch (portal) {
    case "teacher":
      return r === "teacher" || r === "school_admin" || r === "tech_department";
    case "executive":
      return r === "school_admin";
    case "tech":
      return r === "school_admin" || r === "tech_department";
    case "founder-admin":
      return opts?.founderAuthed === true && r !== "student";
  }
}

/**
 * Where a student who lands on a staff-portal URL goes: the Study
 * Hub. Null for everyone else (staff keep the portal; non-students
 * without access keep the portal page's honest blocked state, e.g.
 * a teacher opening the executive portal, or a signed-out visitor
 * who still needs the sign-in prompt).
 *
 * Legacy single-role form (Wave 38). Portal pages must use
 * portalRedirectForAccount instead: a lone membership role cannot
 * see the fresh student account with no membership row at all,
 * which is exactly the account the Dec 11 preview check caught.
 */
export function studentRedirectForPath(
  pathname: string | null | undefined,
  role: string | null | undefined,
): "/" | null {
  if (!portalForPath(pathname)) return null;
  return isStudentRole(role) ? "/" : null;
}

// ---------------------------------------------------------------------------
// Account classification (Wave 39 Job B)
// ---------------------------------------------------------------------------

/**
 * What kind of account is looking at a staff-portal surface:
 *  - "guest": signed out. Portal pages keep their sign-in prompt;
 *    /admin keeps its passcode-gated index. Never redirected.
 *  - "approved-staff": an approved teacher / school_admin / tech
 *    membership exists (at ANY school, not only the email-domain
 *    school the portal page loaded). Portal access is then the
 *    page's own role gate, exactly as before.
 *  - "pending-staff": a staff membership is waiting for approval.
 *    The waiting state shows; never redirected home, never offered
 *    the Teacher version switch or portal links yet.
 *  - "staff-intent": no approved/pending staff membership, but a
 *    per-account source says this account is staff-bound — a staff
 *    onboarding role, an explicit stored Teacher site version, or
 *    a declined staff request (whose declined/invite page must
 *    stay reachable). The join / request-teacher-access flow stays
 *    reachable for this account on a direct portal URL.
 *  - "settled-student": a student/learner account — student
 *    membership, student onboarding, a stored Student/Free version,
 *    OR (the Wave 39 decision) a signed-in account whose signals
 *    have settled with NO staff source at all. The app's own
 *    default site version is Student and a fresh/skipped/individual
 *    account carries no role anywhere, so "no staff source" IS the
 *    student account the spec blocks; there is no signal that
 *    could tell it apart from a hypothetical new teacher who has
 *    not chosen anything yet, and that teacher's proper entry
 *    points (the onboarding wizard's role choice, the Account
 *    modal's school role-code entry, and the explicit
 *    /school-admin?join=1 link from the For Schools page) all stay
 *    reachable. A bare direct portal URL is not one of them.
 *  - "unsettled": signals are still loading or a read failed, so
 *    no decision is safe yet. Never redirected (a pending teacher
 *    must not bounce home because a read was slow); link/switcher
 *    visibility fails closed instead.
 */
export type PortalAccountKind =
  | "guest"
  | "approved-staff"
  | "pending-staff"
  | "staff-intent"
  | "settled-student"
  | "unsettled";

/** One school_memberships row, as far as classification needs it. */
export type PortalMembershipSignal = {
  role?: string | null;
  status?: string | null;
};

export type PortalAccountSignals = {
  /** Explicit false = signed out. Omitted = caller only ever asks
   *  about a signed-in account (the Account modal's signed-in view). */
  signedIn?: boolean;
  /** False while any per-account source is still in flight. */
  signalsSettled?: boolean;
  /**
   * ALL of the account's own membership rows when the caller read
   * them (lib/schoolSupabase.ts listMySchoolMemberships). `null`
   * means the read was attempted and failed/timed out — unknown,
   * never "no memberships". Omitted means the caller does not
   * track the list and the single-role signals below speak instead
   * (the Account modal: approved membershipRole + pendingTeacher).
   */
  memberships?: readonly PortalMembershipSignal[] | null;
  /** Single membership role (approved, unless membershipStatus
   *  says otherwise) — the portal page's domain-school row, or the
   *  modal's approved-role prop. */
  membershipRole?: string | null;
  membershipStatus?: string | null;
  /** A pending teacher request is known (home-page detection). */
  pendingTeacher?: boolean;
  onboardingRole?: string | null;
  /** profile.site_version — the account's own stored choice, never
   *  the shared device mirror or the resolved display version. */
  storedSiteVersion?: string | null;
  onboardingCompleted?: boolean | null;
};

export function classifyPortalAccount(
  input: PortalAccountSignals,
): PortalAccountKind {
  if (input.signedIn === false) return "guest";

  const memberships: PortalMembershipSignal[] = [
    ...(input.memberships ?? []),
  ];
  if (input.membershipRole) {
    memberships.push({
      role: input.membershipRole,
      status: input.membershipStatus ?? "approved",
    });
  }
  if (input.pendingTeacher) {
    memberships.push({ role: "teacher", status: "pending" });
  }
  const has = (status: string, staff: boolean) =>
    memberships.some(
      (m) =>
        (m.status ?? "approved") === status &&
        (staff ? isStaffRole(m.role) : isStudentRole(m.role)),
    );

  // Approved staff anywhere outranks everything, including a
  // stored Student version (a teacher previewing the student
  // version keeps their portal) and a student membership at
  // another school.
  if (has("approved", true)) return "approved-staff";
  // A waiting staff request outranks student signals: the account
  // may still carry student onboarding from before it requested
  // teacher access, and it must see the waiting state, not a
  // bounce home.
  if (has("pending", true)) return "pending-staff";

  // From here the decision depends on ABSENCE of staff sources, so
  // it is only safe once every source has actually reported. A
  // failed membership read (null) or a still-loading signal is
  // "unsettled", never a guessed student.
  if (input.memberships === null || input.signalsSettled === false) {
    return "unsettled";
  }

  if (has("approved", false) || has("pending", false)) {
    return "settled-student";
  }
  // A declined staff request keeps its declined / invite-redeem
  // page reachable (checked after an approved student membership,
  // which is the stronger settled identity).
  if (has("rejected", true)) return "staff-intent";

  if (isStaffRole(input.onboardingRole)) return "staff-intent";
  if (isStudentRole(input.onboardingRole)) return "settled-student";

  if (input.storedSiteVersion === "teacher") return "staff-intent";
  if (
    input.storedSiteVersion === "student" ||
    input.storedSiteVersion === "free"
  ) {
    return "settled-student";
  }

  // Settled, signed in, and no staff source anywhere (see the
  // kind's documentation): the fresh / skipped / individual
  // learner account. onboardingCompleted changes nothing here —
  // completed-as-individual and skipped-setup are both learners,
  // and a completed staff onboarding would have left a staff
  // onboarding role or membership above.
  return "settled-student";
}

/**
 * Where this account goes when it opens a staff-portal URL
 * directly: "/" (the Study Hub) for a settled student, null for
 * everyone else (guests keep the sign-in prompt, pending staff
 * keep the waiting state, approved staff keep the portal, staff-
 * intent keeps the join/request flow, unsettled keeps the page's
 * honest loading/blocked state until its signals land).
 *
 * `explicitJoinIntent` is the one deliberate exception: the
 * Teacher Portal's join page reached from a proper entry point
 * that names the intent (/school-admin?join=1, linked from the
 * For Schools page) stays reachable even for a learner account
 * that explicitly chose it. It applies to the teacher portal
 * only — there is no join flow on the tech/executive/founder
 * portals to reach.
 *
 * `founderAuthed` (the /admin passcode cookie, checked via
 * GET /api/outreach/auth) exempts the founder portal: the
 * founder's own account may be a learner-version account, and the
 * passcode — not a school role — is that portal's gate.
 */
export function portalRedirectForAccount(
  pathname: string | null | undefined,
  input: PortalAccountSignals,
  opts?: { explicitJoinIntent?: boolean; founderAuthed?: boolean },
): "/" | null {
  const portal = portalForPath(pathname);
  if (!portal) return null;
  if (portal === "founder-admin" && opts?.founderAuthed) return null;
  if (portal === "teacher" && opts?.explicitJoinIntent) return null;
  return classifyPortalAccount(input) === "settled-student" ? "/" : null;
}

/**
 * May the Teacher nav group / Teacher Portal link be shown?
 * Fail-closed: only a settled account with a staff source — an
 * approved staff membership, a staff onboarding role, or an
 * explicit Teacher site-version choice stored on THIS account —
 * and never when an approved student membership vetoes it, and
 * never for a pending teacher (the portal is not open yet).
 * Signed-out and still-loading accounts see nothing.
 */
export function canSeeTeacherPortalLinks(input: {
  membershipRole?: string | null;
  onboardingRole?: string | null;
  storedSiteVersion?: string | null;
  versionSettled: boolean;
  pendingTeacher?: boolean;
}): boolean {
  if (!input.versionSettled || input.pendingTeacher) return false;
  const kind = classifyPortalAccount({
    membershipRole: input.membershipRole,
    onboardingRole: input.onboardingRole,
    storedSiteVersion: input.storedSiteVersion,
    signalsSettled: input.versionSettled,
  });
  // Approved staff and staff-intent (staff onboarding / stored
  // Teacher version) may be offered the door; a settled student
  // never is — including the no-signal learner account and a
  // student-onboarding account whose stored version says Teacher.
  return kind === "approved-staff" || kind === "staff-intent";
}

/**
 * Founder Outreach (/admin/outreach) link visibility: same
 * fail-closed rule as the teacher links — a student (or an unknown
 * / signed-out account) is never offered an Admin link. The
 * passcode gate on the page itself is unchanged.
 */
export function canSeeFounderAdminLink(input: {
  membershipRole?: string | null;
  onboardingRole?: string | null;
  storedSiteVersion?: string | null;
  versionSettled: boolean;
  pendingTeacher?: boolean;
}): boolean {
  return canSeeTeacherPortalLinks(input);
}

/**
 * Site-version switcher options for an account: the Teacher switch
 * (a switcher into the Teacher Portal) is offered only to an
 * account with a staff source — approved staff or staff-intent.
 * A settled student (including the fresh no-signal learner the
 * Dec 11 preview check caught, whom the Wave 38 membership/
 * onboarding-only check missed), a pending teacher still waiting
 * for approval, and a still-unsettled account are never offered
 * it. Callers pass every signal they hold; omitted signals are
 * treated as settled absence, so a caller that is still loading
 * must pass signalsSettled: false.
 */
export function visibleVersionSwitchOptions<T extends string>(
  versions: readonly T[],
  input: PortalAccountSignals,
): T[] {
  const kind = classifyPortalAccount(input);
  if (kind === "approved-staff" || kind === "staff-intent") {
    return [...versions];
  }
  return versions.filter((v) => v !== "teacher");
}
