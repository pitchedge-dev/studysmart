// Staff Lounge roster (Wave 30 Job D) — the Staff Lounge is the
// teacher/staff chat area inside the Teacher Portal, and it must have
// everything the Friends page has (staff list, friend requests,
// group chats, DMs, search, messages), scoped to STAFF in the same
// school. Students are never staff: the roster below is teachers,
// school admins, and tech-department staff only — an approved
// student membership never appears, and a pending / rejected staff
// membership does not count either (same "approved counts" rule as
// the school-only friending in lib/friends.ts).
//
// Everything here is pure (inputs unmutated) so it is unit-testable
// without a network or a database. The live wiring — the roster
// load in app/school-admin/page.tsx (LoungeSection) and the
// staff-scoped Friends props in components/Friends.tsx — is pinned
// by source assertions in lib/w30-job-d.test.ts and verified by the
// preview re-test.

import type { SchoolRole } from "@/lib/school";
import type { SchoolMembership } from "@/lib/schoolSupabase";
import type { Profile } from "@/lib/supabase";

/** Membership roles that count as staff. "student" is deliberately
 *  absent — the Staff Lounge is for staff, never students. */
export const STAFF_ROLES: readonly SchoolRole[] = [
  "school_admin",
  "teacher",
  "tech_department",
];

/** True when the membership role is a staff role (never "student"). */
export function isStaffRole(role: SchoolRole): boolean {
  return role !== "student";
}

/** Display label for a staff role in the roster. */
export function staffRoleLabel(role: SchoolRole): string {
  switch (role) {
    case "school_admin":
      return "School admin";
    case "teacher":
      return "Teacher";
    case "tech_department":
      return "Tech staff";
    default:
      return "Staff";
  }
}

/**
 * The school's staff: approved memberships in a staff role only.
 * Students are dropped even when approved, and pending / rejected
 * staff memberships do not count — until a membership is approved
 * the person is not yet staff of the school.
 */
export function staffMembers(
  members: SchoolMembership[]
): SchoolMembership[] {
  return members.filter((m) => m.status === "approved" && isStaffRole(m.role));
}

/** User ids of the school's approved staff (the lounge's scope). */
export function staffUserIds(members: SchoolMembership[]): Set<string> {
  return new Set(staffMembers(members).map((m) => m.user_id));
}

export type StaffRosterEntry = {
  userId: string;
  role: SchoolRole;
  roleLabel: string;
  /**
   * The member's profile, or null when they have no profile row yet
   * (signed up before profiles existed, or the row failed to load).
   * A null-profile entry still shows in the roster — with its role
   * and an honest "no profile yet" note, never an invented name —
   * but it cannot be friended until the profile exists, because
   * friending runs on usernames.
   */
  profile: Profile | null;
};

/**
 * The roster the Staff Lounge shows: every approved staff member of
 * the school, each with their profile when one exists, sorted by
 * display name (members without a profile sort last, by user id).
 * Students never appear — see staffMembers above.
 */
export function buildStaffRoster(
  members: SchoolMembership[],
  profiles: Profile[]
): StaffRosterEntry[] {
  const byId = new Map<string, Profile>();
  for (const p of profiles) byId.set(p.user_id, p);
  const sortKey = (e: StaffRosterEntry): string =>
    (e.profile?.display_name ?? e.profile?.username ?? e.userId).toLowerCase();
  return staffMembers(members)
    .map((m) => ({
      userId: m.user_id,
      role: m.role,
      roleLabel: staffRoleLabel(m.role),
      profile: byId.get(m.user_id) ?? null,
    }))
    .sort((a, b) => {
      // Members with a profile sort by name; members without one
      // sort after them (their key is a bare user id, which sorts
      // after any real name only by luck — so compare explicitly).
      if (a.profile && !b.profile) return -1;
      if (!a.profile && b.profile) return 1;
      const cmp = sortKey(a).localeCompare(sortKey(b));
      return cmp !== 0 ? cmp : a.userId.localeCompare(b.userId);
    });
}
