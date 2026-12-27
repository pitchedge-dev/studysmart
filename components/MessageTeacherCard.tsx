"use client";

import { useEffect, useState } from "react";
import { MessageSquareText, Send } from "lucide-react";
import { listMyTeacherQuestions, type SchoolQuestion } from "@/lib/schoolSupabase";
import {
  listStudentTeachers,
  sendMessageToTeacher,
  type TeacherContact,
} from "@/lib/teacherMessages";

/**
 * "Message your teacher" — the prominent, always-visible student →
 * teacher entry (Wave 30 Job C). It sits at the top of the Custom
 * School Student Version and in the guide view, with the composer
 * open — no buried per-task button, no navigation first. It resolves
 * the student's approved teacher(s), and one Send reaches them:
 * through the Friends DM when possible (a 2-person group chat the
 * teacher sees in Friends and can reply to), or as a question in
 * the Teacher Portal plus a friend request when they are not friends
 * yet (see lib/teacherMessages.ts). Renders nothing for non-school
 * accounts — no school, no teachers to message.
 */
export default function MessageTeacherCard({
  schoolId,
  studentId,
  about,
}: {
  schoolId: string | null;
  studentId: string | null;
  /** Optional context, e.g. the guide title — shown, never sent. */
  about?: string | null;
}) {
  const [teachers, setTeachers] = useState<TeacherContact[] | null>(null);
  const [selectedId, setSelectedId] = useState<string>("");
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<{
    teacherName: string;
    via: "chat" | "question";
    friendRequested: boolean;
    groupId?: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [myQuestions, setMyQuestions] = useState<SchoolQuestion[]>([]);
  useEffect(() => {
    if (!studentId) return;
    let cancelled = false;
    const load = () => void listMyTeacherQuestions(studentId).then((q) => { if (!cancelled) setMyQuestions(q); });
    load();
    const t = setInterval(load, 20000);
    return () => { cancelled = true; clearInterval(t); };
  }, [studentId, sent]);

  useEffect(() => {
    if (!schoolId || !studentId) return;
    let cancelled = false;
    listStudentTeachers(schoolId).then((list) => {
      if (cancelled) return;
      setTeachers(list);
      if (list.length > 0) setSelectedId(list[0]?.id ?? "");
    });
    return () => {
      cancelled = true;
    };
  }, [schoolId, studentId]);

  if (!schoolId || !studentId) return null;

  const selected = teachers?.find((t) => t.id === selectedId) ?? null;

  async function doSend() {
    // Re-guarded here (not just at the early return above) so the
    // ids narrow to strings inside this closure too.
    if (!selected || sending || !studentId || !schoolId) return;
    setSending(true);
    setError(null);
    setSent(null);
    const res = await sendMessageToTeacher({
      studentId,
      teacherId: selected.id,
      teacherName: selected.displayName,
      schoolId,
      content: draft,
    });
    setSending(false);
    if (!res.ok) {
      setError(res.message);
      return;
    }
    setDraft("");
    if (res.via === "chat") {
      setSent({
        teacherName: selected.displayName,
        via: "chat",
        friendRequested: false,
        groupId: res.groupId,
      });
    } else {
      setSent({
        teacherName: selected.displayName,
        via: "question",
        friendRequested: res.friendRequested,
      });
    }
  }

  return (
    <div className="rounded-2xl border border-indigo-200 bg-indigo-50/60 p-4 shadow-sm dark:border-indigo-800 dark:bg-indigo-950/40">
      <h3 className="flex items-center gap-2 font-bold text-ink-900 dark:text-white">
        <MessageSquareText className="h-4 w-4 text-indigo-600 dark:text-indigo-300" aria-hidden />
        Message your teacher
      </h3>
      {about && (
        <p className="mt-1 text-sm text-ink-600 dark:text-ink-300">
          Ask about &ldquo;{about}&rdquo;
        </p>
      )}
      {teachers === null ? (
        <p className="mt-2 text-sm text-ink-500 dark:text-ink-400">
          Finding your teachers…
        </p>
      ) : teachers.length === 0 ? (
        <p className="mt-2 text-sm text-ink-500 dark:text-ink-400">
          No teachers at your school yet — ask your school admin to add one.
        </p>
      ) : (
        <>
          {teachers.length > 1 && (
            <label className="mt-2 block text-sm font-semibold text-ink-700 dark:text-ink-200">
              Teacher
              <select
                value={selectedId}
                onChange={(e) => setSelectedId(e.target.value)}
                className="mt-1 block w-full rounded-lg border border-ink-300 bg-white px-2 py-1.5 text-sm dark:border-ink-600 dark:bg-ink-900"
              >
                {teachers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.displayName}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="mt-2 flex gap-2">
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && draft.trim()) void doSend();
              }}
              placeholder={
                selected
                  ? `Message ${selected.displayName}…`
                  : "Message your teacher…"
              }
              aria-label="Message your teacher"
              className="min-w-0 flex-1 rounded-lg border border-ink-300 bg-white px-3 py-2 text-sm dark:border-ink-600 dark:bg-ink-900"
            />
            <button
              type="button"
              disabled={!draft.trim() || sending || !selected}
              onClick={() => void doSend()}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
            >
              <Send className="h-4 w-4" aria-hidden />
              {sending ? "Sending…" : "Send"}
            </button>
          </div>
          {sent && (
            <p className="mt-2 text-sm font-semibold text-emerald-700 dark:text-emerald-400">
              {sent.via === "chat"
                ? `Sent to ${sent.teacherName} — they\u2019ll see it in Friends and can reply there.`
                : sent.friendRequested
                  ? `Sent to ${sent.teacherName} — they\u2019ll see it in the Teacher Portal, and your friend request means you can chat in Friends once they accept.`
                  : `Sent to ${sent.teacherName} — they\u2019ll see it in the Teacher Portal.`}{" "}
              {sent.via === "chat" && (
                <a href="/?section=friends" className="underline">
                  Open Friends
                </a>
              )}
            </p>
          )}
          {error && (
            <p role="alert" className="mt-2 text-sm font-semibold text-red-600">
              {error}
            </p>
          )}
          {myQuestions.length > 0 && (
            <div className="mt-3 space-y-2" aria-label="Your teacher messages">
              <p className="text-xs font-extrabold uppercase tracking-wide text-indigo-700 dark:text-indigo-300">Your messages &amp; replies</p>
              {myQuestions.slice(0, 5).map((q) => (
                <div key={q.id} className="rounded-lg bg-white/70 p-2.5 text-sm dark:bg-ink-900/60">
                  <p className="font-semibold text-ink-900 dark:text-white">You: {q.question}</p>
                  {q.answer ? (
                    <p className="mt-1 text-ink-700 dark:text-ink-200">Teacher: {q.answer}</p>
                  ) : (
                    <p className="mt-1 text-xs text-ink-400">Waiting for a reply…</p>
                  )}
                </div>
              ))}
            </div>
          )}
          {teachers.length === 1 && selected && (
            <p className="mt-2 text-xs text-ink-500 dark:text-ink-400">
              Your teacher: {selected.displayName}
            </p>
          )}
        </>
      )}
    </div>
  );
}
