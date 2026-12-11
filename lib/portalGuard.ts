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
 * lib/w38-job-c.test.ts.
 */

export type PortalKind = "teacher" | "executive" | "tech" | "founder-admin";

/** Normalise every role spelling the app uses to one word. */
export function normalizePortalRole(
  role: string | null | undefined,
): "student" | "teacher" | "school_admin" | "tech_department" | null {
  if (!role) return null;
  const r = role.trim().toLowerCase();
  if (r === "student") return "student";
  if (r === "teacher") return "teacher";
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
  return r === "teacher" || r === "school_admin" || r === "tech_department";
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
 */
export function studentRedirectForPath(
  pathname: string | null | undefined,
  role: string | null | undefined,
): "/" | null {
  if (!portalForPath(pathname)) return null;
  return isStudentRole(role) ? "/" : null;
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
  if (!input.versionSettled) return false;
  if (input.pendingTeacher) return false;
  if (isStudentRole(input.membershipRole)) return false;
  if (isStaffRole(input.membershipRole)) return true;
  if (isStaffRole(input.onboardingRole)) return true;
  return input.storedSiteVersion === "teacher";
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
 * Site-version switcher options for an account: a student account
 * is never offered the Teacher switch (it is a switcher into the
 * Teacher Portal). Staff / non-school accounts keep every option
 * the unlock code already revealed.
 */
export function visibleVersionSwitchOptions<T extends string>(
  versions: readonly T[],
  input: { membershipRole?: string | null; onboardingRole?: string | null },
): T[] {
  const student =
    isStudentRole(input.membershipRole) ||
    (normalizePortalRole(input.membershipRole) === null &&
      isStudentRole(input.onboardingRole));
  if (!student) return [...versions];
  return versions.filter((v) => v !== "teacher");
}
