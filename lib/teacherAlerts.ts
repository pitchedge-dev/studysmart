/**
 * Missing Work & Low-Score Nudge Alerts (Batch 4, B5) — pure logic.
 *
 * Missing work: an assigned task the student has not started and whose
 * due date is within 24 hours. Low score: 7-day accuracy below the
 * teacher's threshold (default 70%) on at least 5 answered questions —
 * fewer than 5 is not enough evidence to flag anyone.
 */

export type NudgeTask = {
  id: string;
  title: string;
  due_date: string | null;
  class_name: string;
};

export type NudgeProgress = {
  task_id: string;
  user_id: string;
  status: "not_started" | "in_progress" | "done";
};

export type MissingWorkFlag<T extends NudgeTask = NudgeTask> = {
  task: T;
  studentId: string;
  studentName: string;
  /** Hours until the due date (negative = overdue). */
  hoursUntilDue: number;
};

export function findMissingWork<T extends NudgeTask>(
  tasks: T[],
  progress: NudgeProgress[],
  memberIds: string[],
  memberNames: Map<string, string>,
  now = new Date()
): MissingWorkFlag<T>[] {
  const out: MissingWorkFlag<T>[] = [];
  const statusByTaskStudent = new Map<string, NudgeProgress["status"]>();
  for (const p of progress) {
    statusByTaskStudent.set(`${p.task_id}:${p.user_id}`, p.status);
  }
  for (const task of tasks) {
    if (!task.due_date) continue;
    const due = new Date(`${task.due_date}T23:59:59`);
    const hoursUntilDue = (due.getTime() - now.getTime()) / (60 * 60 * 1000);
    if (hoursUntilDue > 24) continue; // due more than a day away
    for (const studentId of memberIds) {
      // No progress row at all means the student never opened the
      // task — that is also "not started".
      const status = statusByTaskStudent.get(`${task.id}:${studentId}`);
      if (status === undefined || status === "not_started") {
        out.push({
          task,
          studentId,
          studentName: memberNames.get(studentId) ?? studentId.slice(0, 8),
          hoursUntilDue,
        });
      }
    }
  }
  return out.sort((a, b) => a.hoursUntilDue - b.hoursUntilDue);
}

export type LowScoreStudent = {
  studentId: string;
  studentName: string;
  answered: number;
  correct: number;
  accuracy: number;
};

export function findLowScores(
  rows: Array<{ user_id: string; questions_answered_7d: number; questions_correct_7d: number }>,
  memberNames: Map<string, string>,
  threshold = 0.7
): LowScoreStudent[] {
  const out: LowScoreStudent[] = [];
  for (const r of rows) {
    const answered = r.questions_answered_7d;
    if (answered < 5) continue; // not enough evidence to flag
    const accuracy = r.questions_correct_7d / answered;
    if (accuracy < threshold) {
      out.push({
        studentId: r.user_id,
        studentName: memberNames.get(r.user_id) ?? r.user_id.slice(0, 8),
        answered,
        correct: r.questions_correct_7d,
        accuracy,
      });
    }
  }
  return out.sort((a, b) => a.accuracy - b.accuracy);
}

/** Friendly reminder text for a missing-work nudge. The teacher's
 *  name is filled in by the caller when known. */
export function nudgeMessage(taskTitle: string, dueDate: string | null, teacherName = "your teacher"): string {
  return `Friendly reminder from ${teacherName}: “${taskTitle}” is due ${dueDate ?? "soon"} and you haven't started it yet. Open it from your Study Hub — a few minutes now saves a rush later.`;
}
