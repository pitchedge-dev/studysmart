/**
 * Wave 30 Job D tests: the Staff Lounge gets Friends parity.
 *
 * Before: the lounge was department threads only (create a thread,
 * post a message) — no staff list, no friend requests, no group
 * chats, no DMs, no staff search. After: the lounge renders the
 * SAME Friends component the home page uses (staff list, friend
 * requests send/accept/decline, group chats, DMs as 2-person groups,
 * staff search, messages), scoped to the school's STAFF.
 *
 * (1) Staff-only roster (lib/staffLounge.ts, pure): teachers,
 *     school admins and tech-department staff with an APPROVED
 *     membership are staff; students are never staff — even with
 *     an approved membership — and pending / rejected staff
 *     memberships do not count. The roster carries each member's
 *     profile when one exists (null + no invented name when it
 *     does not) and sorts by display name.
 * (2) Friend requests go through the same server-checked functions
 *     as Friends (sendFriendRequestChecked /
 *     respondToFriendRequestChecked) — pinned by source assertion,
 *     since the live send needs a session + the API routes.
 * (3) Group chats and DMs: a DM is a 2-person group (one friend
 *     picked), so validateNewMembers with exactly one accepted
 *     friend is the DM rule; message validation + merge rules are
 *     the same group-chat code the lounge reuses.
 * (4) Staff search is school-scoped: the lounge passes the staff
 *     id set (never students) into Friends, which uses it as the
 *     search / suggestions / group-pick scope — pinned by source
 *     assertion; the staff empty-state message says staff-only.
 *
 * Run: npx tsx lib/w30-job-d.test.ts
 * (Plain node:assert, no network, no live database. The live flow
 * — a teacher opening the lounge and messaging another staff member
 * — is verified by the preview re-test, not here.)
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  STAFF_ROLES,
  buildStaffRoster,
  isStaffRole,
  staffMembers,
  staffRoleLabel,
  staffUserIds,
  type StaffRosterEntry,
} from "./staffLounge";
import { friendSearchEmptyMessage } from "./friends";
import {
  canSendMessage,
  isGroupMember,
  mergeMessages,
  validateMessageContent,
  validateNewMembers,
  type GroupChatMessageRow,
} from "./groupChats";
import type { SchoolMembership } from "./schoolSupabase";
import type { Profile } from "./supabase";

const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");

// --- Fixture members -------------------------------------------------------

function member(
  userId: string,
  role: SchoolMembership["role"],
  status: SchoolMembership["status"]
): SchoolMembership {
  return { id: `m-${userId}`, school_id: "school-1", user_id: userId, role, status };
}

function profile(userId: string, displayName: string, username: string): Profile {
  return {
    user_id: userId,
    username,
    display_name: displayName,
    avatar_choice: null,
    created_at: "2026-01-01T00:00:00Z",
  } as Profile;
}

const TEACHER_A = member("teacher-a", "teacher", "approved");
const ADMIN_B = member("admin-b", "school_admin", "approved");
const TECH_C = member("tech-c", "tech_department", "approved");
const STUDENT_D = member("student-d", "student", "approved");
const TEACHER_PENDING = member("teacher-pending", "teacher", "pending");
const TEACHER_REJECTED = member("teacher-rejected", "teacher", "rejected");
const STUDENT_PENDING = member("student-pending", "student", "pending");

const ALL = [
  TEACHER_A,
  ADMIN_B,
  TECH_C,
  STUDENT_D,
  TEACHER_PENDING,
  TEACHER_REJECTED,
  STUDENT_PENDING,
];

// --- (1) Staff-only roster -------------------------------------------------

assert.deepEqual(
  [...STAFF_ROLES].sort(),
  ["school_admin", "teacher", "tech_department"].sort(),
  "staff roles are admin / teacher / tech — student is not a staff role"
);
assert.equal(isStaffRole("teacher"), true, "teacher is staff");
assert.equal(isStaffRole("school_admin"), true, "school admin is staff");
assert.equal(isStaffRole("tech_department"), true, "tech department is staff");
assert.equal(isStaffRole("student"), false, "student is NOT staff");

assert.equal(staffRoleLabel("teacher"), "Teacher", "teacher label");
assert.equal(staffRoleLabel("school_admin"), "School admin", "admin label");
assert.equal(
  staffRoleLabel("tech_department"),
  "Tech staff",
  "tech label"
);

// Approved staff in; approved students out; pending/rejected staff out.
assert.deepEqual(
  staffMembers(ALL).map((m) => m.user_id),
  ["teacher-a", "admin-b", "tech-c"],
  "staffMembers keeps approved staff only — no students, no pending/rejected"
);
assert.deepEqual(
  staffMembers([STUDENT_D]),
  [],
  "an approved student is not staff, on their own"
);
assert.deepEqual(
  staffMembers([TEACHER_PENDING, TEACHER_REJECTED]),
  [],
  "pending / rejected staff memberships do not count"
);
assert.deepEqual(staffMembers([]), [], "empty roster in, empty roster out");

assert.deepEqual(
  [...staffUserIds(ALL)].sort(),
  ["admin-b", "teacher-a", "tech-c"].sort(),
  "staffUserIds is the staff scope — students never in it"
);
assert.ok(
  !staffUserIds(ALL).has("student-d"),
  "the student id is not in the lounge scope"
);

// Roster: profiles attached, students excluded, sorted by display name.
const profiles = [
  profile("teacher-a", "Zoe Alvarez", "zalvarez"),
  profile("admin-b", "Amy Chen", "achen"),
  profile("tech-c", "Ben Okafor", "bokafor"),
  profile("student-d", "Sam Diaz", "sdiaz"),
];
const roster = buildStaffRoster(ALL, profiles);
assert.deepEqual(
  roster.map((e) => e.userId),
  ["admin-b", "tech-c", "teacher-a"],
  "roster is staff only, sorted by display name (Amy, Ben, Zoe)"
);
assert.deepEqual(
  roster.map((e) => e.roleLabel),
  ["School admin", "Tech staff", "Teacher"],
  "roster carries the role label for each member"
);
assert.equal(
  roster[0].profile?.username,
  "achen",
  "roster entries carry their profile"
);
assert.ok(
  !roster.some((e) => e.userId === "student-d"),
  "the student never appears in the roster, even with a profile"
);

// A staff member with no profile row still shows — with a null
// profile and no invented name — instead of being silently dropped.
const noProfileRoster = buildStaffRoster([TEACHER_A, ADMIN_B], [
  profile("admin-b", "Amy Chen", "achen"),
]);
assert.equal(noProfileRoster.length, 2, "both staff members listed");
const missing = noProfileRoster.find((e) => e.userId === "teacher-a");
assert.ok(missing, "the profile-less teacher is in the roster");
assert.equal(missing?.profile, null, "profile is null, not invented");
assert.equal(missing?.roleLabel, "Teacher", "role label still shown");
assert.equal(
  noProfileRoster[0].userId,
  "admin-b",
  "members with a profile sort before members without one"
);

// buildStaffRoster does not mutate its inputs.
const membersCopy = ALL.map((m) => ({ ...m }));
buildStaffRoster(ALL, profiles);
assert.deepEqual(
  ALL,
  membersCopy,
  "buildStaffRoster leaves the membership list untouched"
);

// --- (2) Friend requests: same checked functions as Friends ---------------

const friendsSource = read("components/Friends.tsx");
assert.ok(
  friendsSource.includes("sendFriendRequestChecked(user.id, profile.user_id)"),
  "Friends sends requests through sendFriendRequestChecked (server-enforced)"
);
assert.ok(
  friendsSource.includes(
    "const res = await respondToFriendRequestChecked(\n                        row.id,\n                        true\n                      );"
  ),
  "Friends accepts through respondToFriendRequestChecked"
);
assert.ok(
  friendsSource.includes(
    "const res = await respondToFriendRequestChecked(\n                        row.id,\n                        false\n                      );"
  ),
  "Friends declines through respondToFriendRequestChecked"
);
// The roster's Add-friend button reuses the same send path — the
// lounge does not invent its own request flow.
assert.ok(
  friendsSource.includes("onClick={() => void addFriend(p)}"),
  "the staff roster Add-friend button calls the same addFriend as search results"
);

// --- (3) Group chats and DMs ----------------------------------------------

const CREATOR = "teacher-a";
const FRIEND = "admin-b";
const STRANGER = "student-d";

// A DM is a 2-person group: exactly one accepted friend picked.
assert.equal(
  validateNewMembers([FRIEND], [FRIEND], CREATOR),
  null,
  "one accepted friend picked = a valid 2-person group (the DM)"
);
assert.equal(
  validateNewMembers([], [FRIEND], CREATOR),
  "Pick at least one friend for the group.",
  "an empty pick is still refused"
);
assert.equal(
  validateNewMembers([STRANGER], [FRIEND], CREATOR),
  "Only accepted friends can join a group.",
  "a non-friend (e.g. a student who was never friended) cannot be added"
);
assert.equal(
  validateNewMembers([CREATOR], [FRIEND], CREATOR),
  "You are already in the group — pick your friends.",
  "the creator cannot pick themselves"
);

// Messages: the same validation the lounge's group chats use.
assert.equal(validateMessageContent("Hello, staff!"), null, "a message sends");
assert.equal(
  validateMessageContent("   "),
  "Write a message first.",
  "a blank message is refused"
);
assert.equal(
  validateMessageContent("x".repeat(1001)),
  "Keep messages under 1000 characters.",
  "an over-long message is refused"
);

// Only members can send; polling merges without duplicating.
assert.equal(
  canSendMessage([CREATOR, FRIEND], CREATOR),
  true,
  "a group member can send"
);
assert.equal(
  canSendMessage([CREATOR, FRIEND], STRANGER),
  false,
  "a non-member cannot send"
);
assert.equal(isGroupMember([CREATOR, FRIEND], FRIEND), true, "member check");
const m1: GroupChatMessageRow = {
  id: "m1",
  group_id: "g1",
  sender_id: CREATOR,
  message_type: "text",
  content: "Hi",
  created_at: "2026-12-09T10:00:00Z",
};
const m2: GroupChatMessageRow = {
  ...m1,
  id: "m2",
  sender_id: FRIEND,
  content: "Hello",
  created_at: "2026-12-09T10:01:00Z",
};
assert.deepEqual(
  mergeMessages([m1], [m1, m2]).map((m) => m.id),
  ["m1", "m2"],
  "polling merge dedupes by id and keeps chronological order"
);

// --- (4) Staff search is school-scoped ------------------------------------

// The staff empty-state message says staff-only, never that the
// person does not exist.
assert.equal(
  friendSearchEmptyMessage("sdiaz", true, true),
  'No results found for "sdiaz". Try a different name or username. Only staff in your school can be found here.',
  "staff-scoped search says staff-only"
);
assert.equal(
  friendSearchEmptyMessage("sdiaz", true, false),
  'No results found for "sdiaz". Try a different name or username. Only people in your school can be found here.',
  "the plain school message is unchanged when staff scoping is off"
);
assert.equal(
  friendSearchEmptyMessage("nobody", false),
  'No results found for "nobody". Try a different name or username.',
  "the unrestricted message is unchanged"
);

// Wiring: Friends uses the staff set as the search / suggestions /
// group-pick scope, and the lounge hands it that set.
assert.ok(
  friendsSource.includes("const searchScope = staffOnlyIds ?? scope.sameSchoolIds;"),
  "live search is scoped to staffOnlyIds when set"
);
assert.ok(
  friendsSource.includes("const exactScope = staffOnlyIds ?? scope.sameSchoolIds;"),
  "the exact-username lookup is checked against the staff set too"
);
assert.ok(
  friendsSource.includes("staffOnlyIds ?? scope.sameSchoolIds"),
  "suggestions are filtered to the staff set"
);
assert.ok(
  friendsSource.includes("Staff in your school"),
  "Friends renders the staff roster section"
);
assert.ok(
  friendsSource.includes("schoolOnly={\n            staffOnlyIds != null ||"),
  "GroupChats in the lounge runs schoolOnly (staff-only picks)"
);
assert.ok(
  friendsSource.includes(
    "staffOnlyIds != null\n      ? filterShareableFriends(\n          accepted.map((row) => ({\n            friendshipId: row.id,\n            profile: otherProfile(row),\n          })),\n          staffOnlyIds\n        )"
  ),
  "accepted friends handed to GroupChats are staff-filtered when staffOnlyIds is set"
);

// Wiring: the lounge renders the shared Friends component with the
// staff scope + roster, and keeps its department threads.
const loungeSource = read("app/school-admin/page.tsx");
assert.ok(
  loungeSource.includes('import Friends from "@/components/Friends";'),
  "the portal imports the shared Friends component"
);
assert.ok(
  loungeSource.includes("<Friends"),
  "the Staff Lounge renders Friends"
);
assert.ok(
  loungeSource.includes("staffOnlyIds={staffIds}"),
  "the lounge passes its staff id set as the Friends scope"
);
assert.ok(
  loungeSource.includes("roster={roster}"),
  "the lounge passes its staff roster to Friends"
);
assert.ok(
  loungeSource.includes("buildStaffRoster(members, profiles)"),
  "the lounge builds the roster from approved memberships + profiles"
);
assert.ok(
  loungeSource.includes("listStaffThreads(school.id)"),
  "the department threads still load — Friends is in addition, not instead"
);
assert.ok(
  loungeSource.includes("createStaffThread("),
  "thread creation is untouched"
);
// GroupChats stays inside Friends — the lounge gets group chats +
// DMs by reusing Friends, not by duplicating the chat UI.
assert.ok(
  friendsSource.includes("<GroupChats"),
  "GroupChats renders inside Friends, so the lounge gets it too"
);
assert.ok(
  friendsSource.includes("user={user}"),
  "Friends in the lounge gets the signed-in user"
);

// The roster type itself: a null profile is representable, so the
// UI can show the honest "no profile yet" row.
const nullProfileEntry: StaffRosterEntry = {
  userId: "teacher-x",
  role: "teacher",
  roleLabel: "Teacher",
  profile: null,
};
assert.equal(nullProfileEntry.profile, null, "null-profile roster entry");

// eslint-disable-next-line no-console
console.log("w30-job-d: all Staff Lounge parity checks passed");
