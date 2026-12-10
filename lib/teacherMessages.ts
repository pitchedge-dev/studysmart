// Student → teacher messaging (Wave 30 Job C).
//
// The student home's "Message your teacher" entry resolves the
// student's approved teacher(s) and sends through the existing
// systems — nothing new is invented here:
//
// - Group chats (lib/groupChats.ts): a DM is a 2-person group. When
//   one already exists with the teacher, the message goes there, and
//   the teacher sees it in Friends — with Wave 28's email forward
//   firing on top (sendGroupMessage already triggers it). When the
//   teacher is an accepted friend but no DM exists yet, a 2-person
//   group is created first.
// - School questions (lib/schoolSupabase.ts askTeacher): the
//   fallback when student and teacher are NOT friends yet. A DM
//   group cannot be created then — migration 0010's RLS only lets a
//   creator add accepted friends as members, so the insert would be
//   refused. The message still reaches the teacher NOW, as a question
//   in the Teacher Portal (which lists school_questions), and a
//   friend request goes with it so the two can chat directly in
//   Friends once the teacher accepts. No migration is needed for any
//   of this; changing the RLS rule would be a migration (Job B's).
//
// No names are ever invented: a teacher with no profile display name
// is shown as "Your teacher" (a role label, not a name).

import {
  createGroup,
  isAcceptedFriend,
  listMyGroups,
  sendGroupMessage,
  validateMessageContent,
  type GroupChatSummary,
  type GroupWriteResult,
} from "./groupChats";
import { sendFriendRequestChecked } from "./friends";
import {
  getProfilesByIds,
  listFriendships,
  type Profile,
} from "./supabase";
import {
  askTeacher,
  listSchoolMembers,
  type SchoolMembership,
} from "./schoolSupabase";

/** One of the student's teachers, as shown in the picker. */
export type TeacherContact = {
  id: string;
  displayName: string;
};

/**
 * Pure mapping: approved teachers of a school → contacts, with
 * display names from profiles. Students, admins, tech staff and
 * pending teachers are never contacts. A teacher with no profile
 * name is "Your teacher" — never a fabricated name.
 */
export function teacherContactsFromMembers(
  members: SchoolMembership[],
  profiles: Profile[]
): TeacherContact[] {
  const names = new Map<string, string>();
  for (const p of profiles) {
    const name = (p.display_name ?? "").trim();
    if (name) names.set(p.user_id, name);
  }
  return members
    .filter((m) => m.role === "teacher" && m.status === "approved")
    .map((m) => ({
      id: m.user_id,
      displayName: names.get(m.user_id) ?? "Your teacher",
    }));
}

/** The student's approved teachers at one school (empty = none yet). */
export async function listStudentTeachers(
  schoolId: string
): Promise<TeacherContact[]> {
  const members = await listSchoolMembers(schoolId);
  const teacherIds = members
    .filter((m) => m.role === "teacher" && m.status === "approved")
    .map((m) => m.user_id);
  const profiles = await getProfilesByIds(teacherIds);
  return teacherContactsFromMembers(members, profiles);
}

/**
 * Pure: the 2-person group holding exactly a and b (either order) —
 * the DM equivalent. A 3+ person group is never a DM, even when it
 * contains both; a group holding only one of them is not it either.
 */
export function findDirectGroup(
  summaries: GroupChatSummary[],
  a: string,
  b: string
): GroupChatSummary | null {
  for (const s of summaries) {
    if (s.memberIds.length !== 2) continue;
    if (s.memberIds.includes(a) && s.memberIds.includes(b)) return s;
  }
  return null;
}

/** Does a DM with this teacher already exist, and are they friends? */
export async function resolveTeacherChat(
  studentId: string,
  teacherId: string
): Promise<{ groupId: string | null; isFriend: boolean }> {
  const [summaries, friendships] = await Promise.all([
    listMyGroups(studentId),
    listFriendships(studentId),
  ]);
  return {
    groupId: findDirectGroup(summaries, studentId, teacherId)?.group.id ?? null,
    isFriend: isAcceptedFriend(friendships, studentId, teacherId),
  };
}

export type TeacherMessageResult =
  | { ok: true; via: "chat"; groupId: string; createdGroup: boolean }
  | { ok: true; via: "question"; friendRequested: boolean }
  | { ok: false; message: string; groupId?: string };

/** Test seam (same idea as notifyMessageSent's fetchImpl): the real
 *  implementations call the libs above; tests inject stubs so no
 *  network or database is needed. */
export type TeacherMessageDeps = {
  resolveChat: (
    studentId: string,
    teacherId: string
  ) => Promise<{ groupId: string | null; isFriend: boolean }>;
  createDirectGroup: (
    studentId: string,
    teacherId: string,
    teacherName: string
  ) => Promise<GroupWriteResult>;
  sendChatMessage: (
    groupId: string,
    senderId: string,
    content: string
  ) => Promise<GroupWriteResult>;
  sendFriendRequest: (
    studentId: string,
    teacherId: string
  ) => Promise<{ ok: boolean; message?: string }>;
  askTeacherQuestion: (args: {
    schoolId: string;
    studentId: string;
    teacherId: string;
    question: string;
  }) => Promise<boolean>;
};

const defaultDeps: TeacherMessageDeps = {
  resolveChat: (studentId, teacherId) =>
    resolveTeacherChat(studentId, teacherId),
  createDirectGroup: (studentId, teacherId, teacherName) =>
    createGroup({ creatorId: studentId, name: teacherName, memberIds: [teacherId] }),
  sendChatMessage: (groupId, senderId, content) =>
    sendGroupMessage({ groupId, senderId, content }),
  sendFriendRequest: (studentId, teacherId) =>
    sendFriendRequestChecked(studentId, teacherId),
  askTeacherQuestion: async ({ schoolId, studentId, teacherId, question }) =>
    (await askTeacher({
      school_id: schoolId,
      task_id: null,
      student_id: studentId,
      teacher_id: teacherId,
      question,
      answer: null,
    })) !== null,
};

/**
 * Send a student's message to their teacher. Chat path first (an
 * existing DM, or a new 2-person group when they are accepted
 * friends); the school-question path when they are not friends yet
 * — the message still reaches the teacher in the Teacher Portal,
 * plus a friend request so direct chat opens once accepted. Never
 * throws for a failed send: the result carries the honest message.
 */
export async function sendMessageToTeacher(
  args: {
    studentId: string;
    teacherId: string;
    teacherName: string;
    schoolId: string;
    content: string;
  },
  deps: TeacherMessageDeps = defaultDeps
): Promise<TeacherMessageResult> {
  const contentError = validateMessageContent(args.content);
  if (contentError) return { ok: false, message: contentError };
  const content = args.content.trim();
  const { groupId, isFriend } = await deps.resolveChat(
    args.studentId,
    args.teacherId
  );
  if (groupId) {
    const sent = await deps.sendChatMessage(groupId, args.studentId, content);
    if (sent.ok)
      return { ok: true, via: "chat", groupId, createdGroup: false };
    return {
      ok: false,
      message: sent.message ?? "Could not send that message. Try again.",
      groupId,
    };
  }
  if (isFriend) {
    const created = await deps.createDirectGroup(
      args.studentId,
      args.teacherId,
      args.teacherName
    );
    if (!created.ok || !created.groupId) {
      return {
        ok: false,
        message:
          created.message ??
          "Could not open a chat with your teacher. Try again.",
      };
    }
    const sent = await deps.sendChatMessage(
      created.groupId,
      args.studentId,
      content
    );
    if (sent.ok)
      return { ok: true, via: "chat", groupId: created.groupId, createdGroup: true };
    return {
      ok: false,
      message: sent.message ?? "Could not send that message. Try again.",
      groupId: created.groupId,
    };
  }
  const friend = await deps.sendFriendRequest(args.studentId, args.teacherId);
  const stored = await deps.askTeacherQuestion({
    schoolId: args.schoolId,
    studentId: args.studentId,
    teacherId: args.teacherId,
    question: content,
  });
  if (!stored)
    return { ok: false, message: "Could not send that message. Try again." };
  return { ok: true, via: "question", friendRequested: friend.ok };
}
