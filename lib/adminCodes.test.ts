/**
 * Tests for lib/adminCodes.ts (Wave 38 Job D).
 * Run: npx tsx lib/adminCodes.test.ts (plain node:assert).
 */
import assert from "node:assert";
import {
  adminCodeQrFilename,
  adminCodeQrPayload,
  filterAdminCodes,
  isAdminCodeKind,
  revokeConfirmMessage,
  type AdminCodeRow,
} from "./adminCodes";

const rows: AdminCodeRow[] = [
  {
    id: "1",
    kind: "scholar",
    code: "SCHOLAR-ABCD-EFGH",
    label: "owner",
    status: "unused",
    schoolName: null,
    createdAt: null,
    revocable: true,
  },
  {
    id: "2",
    kind: "role",
    code: "MENLO-TEACHER-4821",
    label: "Teacher · shared",
    status: "active",
    schoolName: "Menlo School",
    createdAt: null,
    revocable: true,
  },
  {
    id: "3",
    kind: "classroom",
    code: "ALGEBRA-P2",
    label: "Algebra P2",
    status: "active",
    schoolName: "Menlo School",
    createdAt: null,
    revocable: true,
  },
];

assert.equal(isAdminCodeKind("scholar"), true);
assert.equal(isAdminCodeKind("bogus"), false);
assert.equal(isAdminCodeKind(null), false);

assert.equal(filterAdminCodes(rows, "", "all").length, 3);
assert.deepEqual(
  filterAdminCodes(rows, "menlo", "all").map((r) => r.id),
  ["2", "3"]
);
assert.deepEqual(
  filterAdminCodes(rows, "scholar-abcd", "all").map((r) => r.id),
  ["1"]
);
assert.equal(filterAdminCodes(rows, "menlo", "scholar").length, 0);
assert.equal(filterAdminCodes(rows, "  ", "role").length, 1);

// Classroom QR = real join deep link; other kinds = code text
// (no deep-link handler exists for them — never claim one).
assert.equal(
  adminCodeQrPayload("https://studysmart-tau.vercel.app", rows[2]),
  "https://studysmart-tau.vercel.app/?section=tasks&classCode=ALGEBRA-P2"
);
assert.equal(
  adminCodeQrPayload("https://studysmart-tau.vercel.app", rows[0]),
  "SCHOLAR-ABCD-EFGH"
);
assert.equal(adminCodeQrPayload("not a url", rows[2]), "ALGEBRA-P2");

assert.equal(
  adminCodeQrFilename(rows[2]),
  "studysmart-classroom-ALGEBRA-P2-qr.png"
);

// Revoke confirmations name the real effect per kind.
assert.match(revokeConfirmMessage(rows[2]), /enrolment list will be deleted/);
assert.match(revokeConfirmMessage(rows[1]), /already joined keep/);

console.log("adminCodes.test.ts: all assertions passed");
