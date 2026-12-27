/**
 * Wave 100 Music Teacher tests. Run: npx tsx lib/musicTeacher.test.ts
 * Covers: role boundary (music teacher in, student/tech out, music
 * teacher is not school admin), code formats (MUS alias + MUSIC
 * shared word + pilot set), redeem mapping inputs, assignment
 * validation, honest completion math.
 */
import assert from "node:assert";
import {
  assignmentCompletion,
  assignmentDueState,
  canAccessMusicTeacherDashboard,
  isMusicToolKey,
  isSchoolAdminRole,
  validateMusicAssignment,
} from "./musicTeacher";
import {
  generateRoleCodesForSchool,
  isOnboardingRole,
  onboardingRoleToMembershipRole,
  parseRoleCode,
  roleForAliasCode,
  roleFromQueryParam,
  roleRoute,
  TRIAL_ROLE_BUTTONS,
} from "./roleCodes";
import {
  generatePilotSet,
  PILOT_TYPES,
  TYPE_PREFIX,
  TYPE_ROLE,
} from "./masterAccessCodes";
import { REVEAL_ROLE_INFO } from "./schoolCode";
import { canAccessPortalPath } from "./portalGuard";

// Boundary
assert.equal(canAccessMusicTeacherDashboard("music_teacher"), true);
assert.equal(canAccessMusicTeacherDashboard("teacher"), true);
assert.equal(canAccessMusicTeacherDashboard("school_admin"), true);
assert.equal(canAccessMusicTeacherDashboard("student"), false);
assert.equal(canAccessMusicTeacherDashboard("tech_department"), false);
assert.equal(canAccessMusicTeacherDashboard(null), false);
assert.equal(isSchoolAdminRole("music_teacher"), false);
assert.equal(isSchoolAdminRole("school_admin"), true);
// Boundary: music teacher cannot open school-admin portals.
assert.equal(canAccessPortalPath("/school-admin", "music_teacher"), false);
assert.equal(canAccessPortalPath("/school-admin/executive", "music_teacher"), false);
assert.equal(canAccessPortalPath("/music-teacher", "music_teacher"), true);

// Role plumbing
assert.equal(isOnboardingRole("music_teacher"), true);
assert.equal(roleRoute("music_teacher"), "/music-teacher");
assert.equal(onboardingRoleToMembershipRole("music_teacher"), "music_teacher");
assert.equal(roleFromQueryParam("music_teacher"), "music_teacher");
assert.ok(TRIAL_ROLE_BUTTONS.some((b) => b.role === "music_teacher"));
assert.equal(parseRoleCode("MENLO-MUSIC-4821")?.role, "music_teacher");
assert.equal(parseRoleCode("menlo-music-4821")?.kind, "shared");
assert.equal(roleForAliasCode("MUS-MENLO-4821"), "music_teacher");
const codes = generateRoleCodesForSchool("MENLO");
assert.match(codes.music_teacher, /^MENLO-MUSIC-\d{4}$/);
assert.equal(new Set(Object.values(codes)).size, 5);

// Pilot set: 5 codes, MUS prefix, role mapping for redeem
assert.deepEqual(PILOT_TYPES, ["stu", "tch", "mus", "adm", "tech"]);
assert.equal(TYPE_PREFIX.mus, "MUS");
assert.equal(TYPE_ROLE.mus, "music_teacher");
const set = generatePilotSet("Menlo School", () => 0.5);
assert.match(set.mus, /^MUS-MENLO-[A-Z2-9]{4}$/);
assert.equal(new Set(Object.values(set)).size, 5);
assert.ok(REVEAL_ROLE_INFO.some((r) => r.key === "musicTeacher"));

// Assignment validation
const today = new Date("2026-12-27T12:00:00");
const good = {
  title: "Scales",
  toolKey: "music-warmup",
  ensembleId: null,
  piece: "",
  instructions: "",
  minutes: 20,
  dueDate: "2026-12-30",
};
assert.equal(validateMusicAssignment(good, today), null);
assert.ok(validateMusicAssignment({ ...good, title: " " }, today));
assert.ok(validateMusicAssignment({ ...good, toolKey: "nope" }, today));
assert.ok(validateMusicAssignment({ ...good, minutes: 0 }, today));
assert.ok(validateMusicAssignment({ ...good, dueDate: "2026-12-20" }, today));
assert.equal(isMusicToolKey("music-duet"), true);
assert.equal(isMusicToolKey("arena"), false);

// Honest completion
assert.deepEqual(
  assignmentCompletion({ assigned: 0, completedStudentIds: [] }),
  { completed: 0, assigned: 0, percent: null },
);
assert.deepEqual(
  assignmentCompletion({ assigned: 4, completedStudentIds: ["a", "a", "b"] }),
  { completed: 2, assigned: 4, percent: 50 },
);
assert.equal(assignmentDueState("2026-12-20", 50, today), "overdue");
assert.equal(assignmentDueState("2026-12-20", 100, today), "done");
assert.equal(assignmentDueState("2026-12-27", 0, today), "due-today");
assert.equal(assignmentDueState("2027-01-05", 0, today), "upcoming");

console.log("musicTeacher.test.ts: all assertions passed");
