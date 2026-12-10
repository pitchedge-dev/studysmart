/**
 * Tests for lib/teacherMessages.ts (Wave 30 Job C).
 * Run: npx tsx lib/teacherMessages.test.ts
 * (Plain node:assert, no network — sendMessageToTeacher takes stub
 * deps, so the group-chat / friend-request / question paths are
 * exercised without Supabase.)
 */
import assert from "node:assert";
import {
  findDirectGroup,
  sendMessageToTeacher,
  teacherContactsFromMembers,
  type TeacherMessageDeps,
} from "./teacherMessages";
import type { GroupChatSummary } from "./groupChats";
import type { SchoolMembership } from "./schoolSupabase";
import type { Profile } from "./supabase";

let passed = 0;
function check(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed++;
      console.log(`ok - ${name}`);
    })
    .catch((e) => {
      console.error(`FAIL - ${name}\n  ${(e as Error).message}`);
      process.exitCode = 1;
    });
}

const STUDENT = "student-1";
const TEACHER = "teacher-1";
const OTHER = "other-1";

function summary(id: string, memberIds: string[]): GroupChatSummary {
  return {
    group: { id, name: id, created_by: STUDENT, created_at: "2026-12-09T00:00:00.000Z" },
    memberCount: memberIds.length,
    memberIds,
    lastMessage: null,
  };
}

function member(userId: string, role: string, status: string): SchoolMembership {
  return {
    id: `m-${userId}`,
    school_id: "school-1",
    user_id: userId,
    role: role as SchoolMembership["role"],
    status: status as SchoolMembership["status"],
    created_at: "2026-12-09T00:00:00.000Z",
  };
}

function profile(userId: string, displayName: string | null): Profile {
  return {
    user_id: userId,
    username: "",
    display_name: displayName ?? "",
    avatar_choice: null,
    created_at: "2026-12-09T00:00:00.000Z",
  };
}

function stubDeps(overrides: Partial<TeacherMessageDeps>): {
  deps: TeacherMessageDeps;
  calls: string[];
} {
  const calls: string[] = [];
  const defaults: TeacherMessageDeps = {
    resolveChat: async () => ({ groupId: null, isFriend: false }),
    createDirectGroup: async () => ({ ok: true, groupId: "group-new" }),
    sendChatMessage: async () => ({ ok: true, messageId: "msg-1" }),
    sendFriendRequest: async () => ({ ok: true }),
    askTeacherQuestion: async () => true,
  };
  // Overrides are wrapped, not swapped in, so the call log still
  // records them. Built as a plain record first: assigning a wrapped
  // fn through a union key would demand the intersection of every
  // dep signature.
  const wrapped = {} as Record<string, (...a: never[]) => unknown>;
  (Object.keys(defaults) as (keyof TeacherMessageDeps)[]).forEach((key) => {
    const fn = overrides[key] ?? defaults[key];
    wrapped[key] = (...a: never[]) => {
      calls.push(key);
      return (fn as (...a: never[]) => unknown)(...a);
    };
  });
  return { deps: wrapped as unknown as TeacherMessageDeps, calls };
}

async function main() {
  await check("findDirectGroup finds the 2-person DM either way round", () => {
    const dm = summary("dm-1", [STUDENT, TEACHER]);
    assert.strictEqual(findDirectGroup([dm], STUDENT, TEACHER), dm);
    assert.strictEqual(findDirectGroup([dm], TEACHER, STUDENT), dm);
  });

  await check("findDirectGroup ignores 3-person groups and strangers", () => {
    const trio = summary("trio-1", [STUDENT, TEACHER, OTHER]);
    const solo = summary("solo-1", [STUDENT, OTHER]);
    const otherDm = summary("dm-2", [STUDENT, OTHER]);
    assert.strictEqual(findDirectGroup([trio], STUDENT, TEACHER), null);
    assert.strictEqual(findDirectGroup([solo], STUDENT, TEACHER), null);
    assert.strictEqual(findDirectGroup([otherDm], STUDENT, TEACHER), null);
    assert.strictEqual(findDirectGroup([], STUDENT, TEACHER), null);
  });

  await check("teacherContactsFromMembers keeps approved teachers only", () => {
    const contacts = teacherContactsFromMembers(
      [
        member(TEACHER, "teacher", "approved"),
        member("teacher-pending", "teacher", "pending"),
        member("admin-1", "school_admin", "approved"),
        member("student-2", "student", "approved"),
        member("tech-1", "tech_department", "approved"),
      ],
      [profile(TEACHER, "Ms. Rivera")]
    );
    assert.deepStrictEqual(contacts, [{ id: TEACHER, displayName: "Ms. Rivera" }]);
  });

  await check("teacherContactsFromMembers never invents a name", () => {
    const contacts = teacherContactsFromMembers(
      [member(TEACHER, "teacher", "approved")],
      [profile(TEACHER, null)]
    );
    assert.deepStrictEqual(contacts, [{ id: TEACHER, displayName: "Your teacher" }]);
    const blank = teacherContactsFromMembers(
      [member(TEACHER, "teacher", "approved")],
      [profile(TEACHER, "   ")]
    );
    assert.deepStrictEqual(blank, [{ id: TEACHER, displayName: "Your teacher" }]);
  });

  await check("send: existing DM sends via chat, creates nothing", async () => {
    const { deps, calls } = stubDeps({
      resolveChat: async () => ({ groupId: "group-dm", isFriend: true }),
    });
    const res = await sendMessageToTeacher(
      {
        studentId: STUDENT,
        teacherId: TEACHER,
        teacherName: "Ms. Rivera",
        schoolId: "school-1",
        content: "Hi, I need help with fractions.",
      },
      deps
    );
    assert.deepStrictEqual(res, {
      ok: true,
      via: "chat",
      groupId: "group-dm",
      createdGroup: false,
    });
    assert.deepStrictEqual(calls, ["resolveChat", "sendChatMessage"]);
  });

  await check("send: friend without a DM creates the 2-person group, then sends", async () => {
    const { deps, calls } = stubDeps({
      resolveChat: async () => ({ groupId: null, isFriend: true }),
    });
    const res = await sendMessageToTeacher(
      {
        studentId: STUDENT,
        teacherId: TEACHER,
        teacherName: "Ms. Rivera",
        schoolId: "school-1",
        content: "Hi!",
      },
      deps
    );
    assert.deepStrictEqual(res, {
      ok: true,
      via: "chat",
      groupId: "group-new",
      createdGroup: true,
    });
    assert.deepStrictEqual(calls, [
      "resolveChat",
      "createDirectGroup",
      "sendChatMessage",
    ]);
  });

  await check("send: not friends yet → friend request + portal question, no group", async () => {
    const { deps, calls } = stubDeps({
      resolveChat: async () => ({ groupId: null, isFriend: false }),
    });
    const res = await sendMessageToTeacher(
      {
        studentId: STUDENT,
        teacherId: TEACHER,
        teacherName: "Ms. Rivera",
        schoolId: "school-1",
        content: "Hi, I need help.",
      },
      deps
    );
    assert.deepStrictEqual(res, {
      ok: true,
      via: "question",
      friendRequested: true,
    });
    assert.deepStrictEqual(calls, [
      "resolveChat",
      "sendFriendRequest",
      "askTeacherQuestion",
    ]);
  });

  await check("send: blank message is rejected before any call", async () => {
    const { deps, calls } = stubDeps({});
    const res = await sendMessageToTeacher(
      {
        studentId: STUDENT,
        teacherId: TEACHER,
        teacherName: "Ms. Rivera",
        schoolId: "school-1",
        content: "   ",
      },
      deps
    );
    assert.strictEqual(res.ok, false);
    assert.deepStrictEqual(calls, []);
  });

  await check("send: a failed group create is an honest failure, no send", async () => {
    const { deps, calls } = stubDeps({
      resolveChat: async () => ({ groupId: null, isFriend: true }),
      createDirectGroup: async () => ({
        ok: false,
        message: "Only accepted friends can join a group.",
      }),
    });
    const res = await sendMessageToTeacher(
      {
        studentId: STUDENT,
        teacherId: TEACHER,
        teacherName: "Ms. Rivera",
        schoolId: "school-1",
        content: "Hi!",
      },
      deps
    );
    assert.strictEqual(res.ok, false);
    assert.deepStrictEqual(calls, ["resolveChat", "createDirectGroup"]);
  });

  await check("send: a question that cannot be stored is an honest failure", async () => {
    const { deps } = stubDeps({
      resolveChat: async () => ({ groupId: null, isFriend: false }),
      askTeacherQuestion: async () => false,
    });
    const res = await sendMessageToTeacher(
      {
        studentId: STUDENT,
        teacherId: TEACHER,
        teacherName: "Ms. Rivera",
        schoolId: "school-1",
        content: "Hi!",
      },
      deps
    );
    assert.strictEqual(res.ok, false);
  });

  console.log(`\n${passed} checks passed`);
}

void main();
