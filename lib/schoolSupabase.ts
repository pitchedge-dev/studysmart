/**
 * School Plan — Supabase data layer.
 *
 * Every function degrades gracefully when the 0016 migration has not
 * been applied live yet (missing-table errors return null/[] instead of
 * throwing), so the app keeps working on the standard plan until the
 * parent applies the migration. No fake schools, no fake rows: every
 * value comes from a real row the user or a School Admin created.
 */
import { getSupabase, getSupabaseWithToken } from "./supabase";
import { latestTeachBackScore, loadTeachBackScores } from "./teachBack";
import { computeTabLockStreak } from "./activityDays";
import { latestBrainDumpGrade, loadBrainDumpGrades } from "./brainDump";
import {
  emailDomain,
  matchSchoolForDomain,
  type RegisteredSchool,
  type SchoolDomainOwner,
  type SchoolRole,
} from "./school";

/** One row of public.schools as Supabase returns it (snake_case). */
export type SchoolRow = {
  id: string;
  name: string;
  domain: string;
  founding_locked: boolean;
  subscription_status: "pilot" | "active" | "past_due" | "cancelled";
  pilot_redeemed_at: string | null;
  pilot_redeemed_by?: string | null;
  master_schedule_feed_url?: string | null;
  /** Grade range (Batch 4, B8; K = 0). Absent pre-migration 0020. */
  grade_range_min?: number | null;
  grade_range_max?: number | null;
  created_by?: string | null;
  created_at?: string;
};

export type SchoolMembership = {
  id: string;
  school_id: string;
  user_id: string;
  role: SchoolRole;
  status: "pending" | "approved" | "rejected";
  created_at?: string;
};

export type SchedulePeriodRow = {
  id: string;
  school_id: string;
  period: string;
  class_name: string;
  start_time: string;
  end_time: string;
  days: string;
  room: string;
  teacher: string;
  source_type: "csv" | "ics" | "feed" | "manual";
  source_ref: string;
  created_at?: string;
};

export type SchoolTask = {
  id: string;
  school_id: string;
  created_by: string;
  title: string;
  description: string;
  class_name: string;
  due_date: string | null;
  hint_only: boolean;
  guide_id: string | null;
  /** Calculator permission for assigned quizzes / Final Tests
   *  (Batch 4, B7.4): "full" | "scientific" | "none". Defaults to
   *  full; absent on pre-migration rows. */
  calculator_permission?: "full" | "scientific" | "none";
  created_at?: string;
};

/**
 * Wave 33 Job F — which state the "From Your Teachers" task list
 * is in. Mirrors lib/groupChats.ts groupChatsListState (same class,
 * same fix): the empty state ("No assigned tasks yet") may render
 * ONLY after a load has actually completed with zero tasks. While
 * `loading` is true the list is still unknown, so it renders
 * "loading" — never the empty state. The Dec 10 re-test saw the
 * list flicker between the Photosynthesis Quiz and "No assigned
 * tasks yet" across loads: schoolTasks starts as [] and the panel
 * rendered the empty state for [] before the first
 * listSchoolTasks read landed (the panel mounts as soon as the
 * school matches, before the tasks arrive). The home page
 * initialises the loading flag true and renders through this
 * helper, so the first paint is the loading line and the empty
 * state is earned, not assumed.
 */
export type SchoolTasksListState = "loading" | "empty" | "list";

export function schoolTasksListState(
  loading: boolean,
  taskCount: number,
): SchoolTasksListState {
  if (loading) return "loading";
  return taskCount === 0 ? "empty" : "list";
}

export type TaskProgress = {
  task_id: string;
  user_id: string;
  status: "not_started" | "in_progress" | "done";
  flagged_for_teacher: boolean;
};

export type SchoolFeedback = {
  id: string;
  task_id: string;
  student_id: string;
  teacher_id: string;
  comment: string;
  emoji: string | null;
  created_at?: string;
};

export type SchoolQuestion = {
  id: string;
  school_id: string;
  task_id: string | null;
  student_id: string;
  teacher_id: string | null;
  question: string;
  answer: string | null;
  answered_at: string | null;
  created_at?: string;
};

export type VipCodeRow = {
  id: string;
  school_id: string;
  code: string;
  generated_by: string | null;
  redeemed_at: string | null;
  redeemed_by: string | null;
  created_at?: string;
};

export type StaffThread = {
  id: string;
  school_id: string;
  department: string;
  title: string;
  created_by: string;
  created_at?: string;
};

export type StaffMessage = {
  id: string;
  thread_id: string;
  user_id: string;
  body: string;
  shared_task_id: string | null;
  shared_guide_id: string | null;
  created_at?: string;
};

export type StudySquad = {
  id: string;
  school_id: string;
  name: string;
  created_by: string;
  created_at?: string;
};

/** True when a Supabase error means "this table does not exist yet". */
function isMissingTable(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  return err.code === "42P01" || /relation .* does not exist/i.test(err.message ?? "");
}

export function schoolRowToRegistered(row: SchoolRow): RegisteredSchool {
  return {
    id: row.id,
    name: row.name,
    domain: row.domain,
    pilotActive: row.subscription_status === "pilot",
    pilotRedeemedAt: row.pilot_redeemed_at ?? null,
    foundingLocked: row.founding_locked,
    subscriptionStatus: row.subscription_status,
    masterScheduleFeedUrl: row.master_schedule_feed_url ?? null,
    gradeRangeMin: row.grade_range_min ?? null,
    gradeRangeMax: row.grade_range_max ?? null,
  };
}

/**
 * Find the registered school for an email's domain, or null.
 *
 * Multi-domain aware (Dec 5): the primary domain (schools.domain)
 * is checked first, then the extras in schools_domains (migration
 * 0022 — one school can own several domains). Precedence lives in
 * matchSchoolForDomain (lib/school.ts): a primary owner always wins
 * over an extra listing of the same domain.
 *
 * The schools_domains select policy needs a signed-in user, so the
 * caller's access token is used where one exists (getSupabaseWithToken);
 * signed out, the extra-domain read is denied and this honestly
 * returns null instead of an error. The token parameter is optional
 * so existing callers (e.g. BattleArena) keep working unchanged.
 */
export async function findSchoolByEmail(
  email: string | null | undefined,
  accessToken?: string | null
): Promise<RegisteredSchool | null> {
  const domain = emailDomain(email);
  const sb = getSupabaseWithToken(accessToken);
  if (!domain || !sb) return null;
  const { data, error } = await sb
    .from("schools")
    .select("*")
    .eq("domain", domain)
    .maybeSingle();
  const primary =
    !error && data ? schoolRowToRegistered(data as SchoolRow) : null;
  // Extra domains (migration 0022). A missing table (migration not
  // applied yet) or an RLS denial (signed out) errors here — that
  // only means "no extra-domain match", never a crash.
  const { data: extra, error: extraError } = await sb
    .from("schools_domains")
    .select("school_id, schools(*)")
    .eq("domain", domain)
    .maybeSingle();
  const extraRow = !extraError && extra
    ? (extra as unknown as { schools: SchoolRow | null }).schools
    : null;
  const owners: SchoolDomainOwner[] = [];
  if (primary) owners.push({ school: primary, domains: [primary.domain] });
  if (extraRow) {
    owners.push({
      school: schoolRowToRegistered(extraRow),
      domains: [extraRow.domain, domain],
    });
  }
  return matchSchoolForDomain(domain, owners);
}

/** Find a registered school by its id, or null. Used by the
 *  explicit-school detection path (Wave 11): an onboarded user's
 *  school is the one they joined with, not the one their email
 *  domain happens to match. Same token rules as
 *  findSchoolByEmail — the caller's token is used where one
 *  exists, and a denied read honestly returns null. */
export async function findSchoolById(
  schoolId: string | null | undefined,
  accessToken?: string | null
): Promise<RegisteredSchool | null> {
  const sb = getSupabaseWithToken(accessToken);
  if (!schoolId || !sb) return null;
  const { data, error } = await sb
    .from("schools")
    .select("*")
    .eq("id", schoolId)
    .maybeSingle();
  if (error || !data) return null;
  return schoolRowToRegistered(data as SchoolRow);
}

/** All registered schools (for the For Schools page count + admin lists). */
export async function listSchools(): Promise<RegisteredSchool[]> {
  const sb = getSupabase();
  if (!sb) return [];
  const { data, error } = await sb.from("schools").select("*").order("name");
  if (error || !data) return [];
  return (data as SchoolRow[]).map(schoolRowToRegistered);
}

/** The caller's membership in one school, or null.
 *  The membership select policy needs the caller's identity, so the
 *  access token is used where one exists (server-side callers such as
 *  /api/school/detect have no session of their own — without the
 *  token the read would silently return nothing). */
export async function getMySchoolMembership(
  schoolId: string,
  userId: string,
  accessToken?: string | null
): Promise<SchoolMembership | null> {
  const sb = getSupabaseWithToken(accessToken);
  if (!sb) return null;
  const { data, error } = await sb
    .from("school_memberships")
    .select("*")
    .eq("school_id", schoolId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error || !data) return null;
  return data as SchoolMembership;
}

/** Every membership row this user holds, at any school (Wave 39
 *  Job B). The portal pages classify the account from ALL of its
 *  memberships, not only the email-domain school's row: an approved
 *  teacher at another school, a pending request elsewhere, and a
 *  student member elsewhere must all classify correctly on a
 *  direct portal URL. RLS lets a user read their own membership
 *  rows; the access token is passed for the same reason as
 *  getMySchoolMembership. Returns null when the read fails — the
 *  caller must treat that as UNKNOWN (never as "no memberships"),
 *  so a slow/failed read cannot bounce a pending teacher home. */
export async function listMySchoolMemberships(
  userId: string,
  accessToken?: string | null
): Promise<SchoolMembership[] | null> {
  const sb = getSupabaseWithToken(accessToken);
  if (!sb) return null;
  const { data, error } = await sb
    .from("school_memberships")
    .select("*")
    .eq("user_id", userId);
  if (error || !data) return null;
  return data as SchoolMembership[];
}

/** Register a new school (School Admin sign-up). The creator becomes
 *  its school_admin (see the membership insert policy in 0016).
 *  Returns null on failure. */
export async function registerSchool(
  name: string,
  domain: string,
  createdBy: string,
  accessToken?: string | null,
  /** Grade range (Batch 4, B8; K = 0). Omitted when the admin did not
   *  set one — the column stays null and no tier is auto-detected. */
  gradeRange?: { min: number; max: number } | null
): Promise<RegisteredSchool | null> {
  const sb = getSupabaseWithToken(accessToken);
  if (!sb) return null;
  const { data, error } = await sb
    .from("schools")
    .insert({
      name: name.trim(),
      domain: domain.trim().toLowerCase(),
      created_by: createdBy,
      ...(gradeRange ? { grade_range_min: gradeRange.min, grade_range_max: gradeRange.max } : {}),
    })
    .select()
    .single();
  if (error) {
    // Graceful degradation: grade_range_* is migration 0020. Until
    // it is applied live, retry the registration without it.
    if (gradeRange && /grade_range/i.test(error.message ?? "")) {
      const retry = await sb
        .from("schools")
        .insert({ name: name.trim(), domain: domain.trim().toLowerCase(), created_by: createdBy })
        .select()
        .single();
      if (retry.error || !retry.data) return null;
      const created = retry.data as SchoolRow;
      await sb.from("school_memberships").insert({
        school_id: created.id,
        user_id: createdBy,
        role: "school_admin",
        status: "approved",
      });
      return schoolRowToRegistered(created);
    }
    return null;
  }
  if (!data) return null;
  // The creator's admin membership (RLS allows it: schools.created_by = caller).
  await sb.from("school_memberships").insert({
    school_id: (data as SchoolRow).id,
    user_id: createdBy,
    role: "school_admin",
    status: "approved",
  });
  return schoolRowToRegistered(data as SchoolRow);
}

/**
 * Join a school (student: approved at once; teacher: pending approval).
 * school_admin can never be self-granted here — it comes from creating
 * the school or from an existing admin promoting a member.
 */
export async function joinSchool(
  schoolId: string,
  userId: string,
  role: Exclude<SchoolRole, "school_admin">,
  accessToken?: string | null
): Promise<SchoolMembership | null> {
  const sb = getSupabaseWithToken(accessToken);
  if (!sb) return null;
  const { data, error } = await sb
    .from("school_memberships")
    .upsert(
      {
        school_id: schoolId,
        user_id: userId,
        role,
        status: role === "teacher" ? "pending" : "approved",
      },
      { onConflict: "school_id,user_id" }
    )
    .select()
    .single();
  if (error || !data) return null;
  return data as SchoolMembership;
}

/** Roster of one school (members only — RLS enforces it). */
export async function listSchoolMembers(schoolId: string): Promise<SchoolMembership[]> {
  const sb = getSupabase();
  if (!sb) return [];
  const { data, error } = await sb
    .from("school_memberships")
    .select("*")
    .eq("school_id", schoolId)
    .order("created_at");
  if (error || !data) return [];
  return data as SchoolMembership[];
}

/**
 * Display names for a list of user ids, from the profiles table
 * (public read policy, migration 0001). Returns only the ids that
 * actually have a profile with a name — callers fall back to the
 * truncated id for the rest (see resolveStudentDisplayName in
 * lib/school.ts). Never invents a name.
 */
export async function getStudentDisplayNames(
  userIds: string[]
): Promise<Map<string, { displayName: string | null; username: string | null }>> {
  const out = new Map<string, { displayName: string | null; username: string | null }>();
  const sb = getSupabase();
  if (!sb || userIds.length === 0) return out;
  const { data, error } = await sb
    .from("profiles")
    .select("user_id, username, display_name")
    .in("user_id", userIds);
  if (error || !data) return out;
  for (const row of data as Array<{ user_id: string; username: string | null; display_name: string | null }>) {
    out.set(row.user_id, { displayName: row.display_name, username: row.username });
  }
  return out;
}

/** Approve / reject a pending teacher account (School Admin only). */
export async function setMembershipStatus(
  membershipId: string,
  status: "approved" | "rejected",
  accessToken?: string | null
): Promise<boolean> {
  const sb = getSupabaseWithToken(accessToken);
  if (!sb) return false;
  const { error } = await sb
    .from("school_memberships")
    .update({ status })
    .eq("id", membershipId);
  return !error;
}

/** Promote a member to teacher / school_admin (existing admin only). */
export async function setMembershipRole(
  membershipId: string,
  role: SchoolRole,
  accessToken?: string | null
): Promise<boolean> {
  const sb = getSupabaseWithToken(accessToken);
  if (!sb) return false;
  const { error } = await sb
    .from("school_memberships")
    .update({ role })
    .eq("id", membershipId);
  return !error;
}

// ---------------------------------------------------------------------------
// Schedule
// ---------------------------------------------------------------------------

export async function listSchedulePeriods(schoolId: string): Promise<SchedulePeriodRow[]> {
  const sb = getSupabase();
  if (!sb) return [];
  const { data, error } = await sb
    .from("school_schedule_periods")
    .select("*")
    .eq("school_id", schoolId)
    .order("start_time");
  if (error || !data) return [];
  return data as SchedulePeriodRow[];
}

export async function insertSchedulePeriods(
  schoolId: string,
  periods: Array<{
    period: string;
    className: string;
    startTime: string;
    endTime: string;
    days: string;
    room: string;
    teacher: string;
    sourceType: "csv" | "ics" | "feed" | "manual";
    sourceRef: string;
  }>,
  accessToken?: string | null
): Promise<{ inserted: number; error: string | null }> {
  const sb = getSupabaseWithToken(accessToken);
  if (!sb) return { inserted: 0, error: "Supabase is not configured." };
  const { error } = await sb.from("school_schedule_periods").insert(
    periods.map((p) => ({
      school_id: schoolId,
      period: p.period,
      class_name: p.className,
      start_time: p.startTime,
      end_time: p.endTime,
      days: p.days,
      room: p.room,
      teacher: p.teacher,
      source_type: p.sourceType,
      source_ref: p.sourceRef,
    }))
  );
  return { inserted: error ? 0 : periods.length, error: error?.message ?? null };
}

// ---------------------------------------------------------------------------
// Tasks, progress, feedback, questions
// ---------------------------------------------------------------------------

export async function listSchoolTasks(schoolId: string): Promise<SchoolTask[]> {
  const sb = getSupabase();
  if (!sb) return [];
  const { data, error } = await sb
    .from("school_tasks")
    .select("*")
    .eq("school_id", schoolId)
    .order("due_date", { ascending: true, nullsFirst: false });
  if (error || !data) return [];
  return data as SchoolTask[];
}

export async function createSchoolTask(
  task: Omit<SchoolTask, "id" | "created_at">,
  accessToken?: string | null
): Promise<SchoolTask | null> {
  const sb = getSupabaseWithToken(accessToken);
  if (!sb) return null;
  const { data, error } = await sb.from("school_tasks").insert(task).select().single();
  if (!error && data) return data as SchoolTask;
  // Graceful degradation (same pattern as arenaScores.school_id):
  // calculator_permission is migration 0019. Until it is applied live
  // the column does not exist — retry without it instead of failing
  // the whole task creation.
  if (error && /calculator_permission/i.test(error.message ?? "")) {
    const { calculator_permission: _dropped, ...withoutPermission } = task;
    const retry = await sb.from("school_tasks").insert(withoutPermission).select().single();
    if (!retry.error && retry.data) return retry.data as SchoolTask;
  }
  return null;
}

export async function setTaskProgress(
  taskId: string,
  userId: string,
  status: TaskProgress["status"],
  flaggedForTeacher: boolean,
  accessToken?: string | null
): Promise<boolean> {
  const sb = getSupabaseWithToken(accessToken);
  if (!sb) return false;
  const { error } = await sb.from("school_task_progress").upsert(
    { task_id: taskId, user_id: userId, status, flagged_for_teacher: flaggedForTeacher },
    { onConflict: "task_id,user_id" }
  );
  return !error;
}

export async function listTaskProgress(taskId: string): Promise<TaskProgress[]> {
  const sb = getSupabase();
  if (!sb) return [];
  const { data, error } = await sb
    .from("school_task_progress")
    .select("*")
    .eq("task_id", taskId);
  if (error || !data) return [];
  return data as TaskProgress[];
}

export async function listTaskFeedback(taskId: string): Promise<SchoolFeedback[]> {
  const sb = getSupabase();
  if (!sb) return [];
  const { data, error } = await sb
    .from("school_feedback")
    .select("*")
    .eq("task_id", taskId)
    .order("created_at");
  if (error || !data) return [];
  return data as SchoolFeedback[];
}

export async function addTaskFeedback(
  feedback: Omit<SchoolFeedback, "id" | "created_at">,
  accessToken?: string | null
): Promise<SchoolFeedback | null> {
  const sb = getSupabaseWithToken(accessToken);
  if (!sb) return null;
  const { data, error } = await sb.from("school_feedback").insert(feedback).select().single();
  if (error || !data) return null;
  return data as SchoolFeedback;
}

export async function askTeacher(
  q: Omit<SchoolQuestion, "id" | "created_at" | "answered_at">,
  accessToken?: string | null
): Promise<SchoolQuestion | null> {
  const sb = getSupabaseWithToken(accessToken);
  if (!sb) return null;
  const { data, error } = await sb.from("school_questions").insert(q).select().single();
  if (error || !data) return null;
  return data as SchoolQuestion;
}

export async function listSchoolQuestions(schoolId: string): Promise<SchoolQuestion[]> {
  const sb = getSupabase();
  if (!sb) return [];
  const { data, error } = await sb
    .from("school_questions")
    .select("*")
    .eq("school_id", schoolId)
    .order("created_at", { ascending: false });
  if (error || !data) return [];
  return data as SchoolQuestion[];
}

/**
 * Wave 31 Job F — the questions still waiting for a teacher's
 * reply: a question with no answer yet. One definition, used by
 * the Teacher Portal's Tasks section and by the portal banner
 * that surfaces new questions on every tab — a question answered
 * with an empty string still counts as unanswered (it has no
 * reply), exactly like the inline filter it replaces.
 */
export function unansweredSchoolQuestions(
  questions: SchoolQuestion[],
): SchoolQuestion[] {
  return questions.filter((q) => !q.answer);
}

/** Wave 94: the student's own questions + teacher answers.
 *  Before this, answers were written in the Teacher Portal but no
 *  student surface ever read them back — replies vanished. */
export async function listMyTeacherQuestions(
  studentId: string
): Promise<SchoolQuestion[]> {
  const sb = getSupabase();
  if (!sb) return [];
  const { data, error } = await sb
    .from("school_questions")
    .select("*")
    .eq("student_id", studentId)
    .order("created_at", { ascending: false })
    .limit(20);
  if (error || !data) return [];
  return data as SchoolQuestion[];
}

export async function answerQuestion(
  questionId: string,
  teacherId: string,
  answer: string,
  accessToken?: string | null
): Promise<boolean> {
  const sb = getSupabaseWithToken(accessToken);
  if (!sb) return false;
  const { error } = await sb
    .from("school_questions")
    .update({ answer, teacher_id: teacherId, answered_at: new Date().toISOString() })
    .eq("id", questionId);
  return !error;
}

// ---------------------------------------------------------------------------
// VIP codes
// ---------------------------------------------------------------------------

export async function listVipCodes(schoolId: string): Promise<VipCodeRow[]> {
  const sb = getSupabase();
  if (!sb) return [];
  const { data, error } = await sb
    .from("school_vip_codes")
    .select("*")
    .eq("school_id", schoolId)
    .order("created_at", { ascending: false });
  if (error || !data) return [];
  return data as VipCodeRow[];
}

export async function createVipCode(
  schoolId: string,
  code: string,
  generatedBy: string,
  accessToken?: string | null
): Promise<VipCodeRow | null> {
  const sb = getSupabaseWithToken(accessToken);
  if (!sb) return null;
  const { data, error } = await sb
    .from("school_vip_codes")
    .insert({ school_id: schoolId, code, generated_by: generatedBy })
    .select()
    .single();
  if (error || !data) return null;
  return data as VipCodeRow;
}

/** Look a code up for redemption. Returns the row + its school, or null. */
export async function findVipCode(
  code: string
): Promise<{ row: VipCodeRow; school: RegisteredSchool } | null> {
  const sb = getSupabase();
  if (!sb) return null;
  const { data, error } = await sb
    .from("school_vip_codes")
    .select("*, schools(*)")
    .eq("code", code.trim().toUpperCase())
    .maybeSingle();
  if (error || !data) return null;
  const row = data as VipCodeRow & { schools: SchoolRow };
  return { row, school: schoolRowToRegistered(row.schools) };
}

// ---------------------------------------------------------------------------
// Staff Lounge + Squads
// ---------------------------------------------------------------------------

export async function listStaffThreads(schoolId: string): Promise<StaffThread[]> {
  const sb = getSupabase();
  if (!sb) return [];
  const { data, error } = await sb
    .from("school_staff_threads")
    .select("*")
    .eq("school_id", schoolId)
    .order("created_at", { ascending: false });
  if (error || !data) return [];
  return data as StaffThread[];
}

export async function listStaffMessages(threadId: string): Promise<StaffMessage[]> {
  const sb = getSupabase();
  if (!sb) return [];
  const { data, error } = await sb
    .from("school_staff_messages")
    .select("*")
    .eq("thread_id", threadId)
    .order("created_at");
  if (error || !data) return [];
  return data as StaffMessage[];
}

export async function postStaffMessage(
  msg: Omit<StaffMessage, "id" | "created_at">,
  accessToken?: string | null
): Promise<StaffMessage | null> {
  const sb = getSupabaseWithToken(accessToken);
  if (!sb) return null;
  const { data, error } = await sb.from("school_staff_messages").insert(msg).select().single();
  if (error || !data) return null;
  return data as StaffMessage;
}

export async function createStaffThread(
  thread: Omit<StaffThread, "id" | "created_at">,
  accessToken?: string | null
): Promise<StaffThread | null> {
  const sb = getSupabaseWithToken(accessToken);
  if (!sb) return null;
  const { data, error } = await sb.from("school_staff_threads").insert(thread).select().single();
  if (error || !data) return null;
  return data as StaffThread;
}

export async function listStudySquads(schoolId: string): Promise<StudySquad[]> {
  const sb = getSupabase();
  if (!sb) return [];
  const { data, error } = await sb
    .from("school_study_squads")
    .select("*")
    .eq("school_id", schoolId)
    .order("created_at");
  if (error || !data) return [];
  return data as StudySquad[];
}

export async function createStudySquad(
  schoolId: string,
  name: string,
  createdBy: string,
  accessToken?: string | null
): Promise<StudySquad | null> {
  const sb = getSupabaseWithToken(accessToken);
  if (!sb) return null;
  const { data, error } = await sb
    .from("school_study_squads")
    .insert({ school_id: schoolId, name: name.trim(), created_by: createdBy })
    .select()
    .single();
  if (error || !data) return null;
  return data as StudySquad;
}

// ---------------------------------------------------------------------------
// Student tracker — aggregates REAL rows only (study_activity +
// guide_errors). Returns null when the 0016 tables / data are absent.
// "Struggling concepts" = concepts with at least 2 recorded wrong
// answers and no later correct answer in guide_errors.
// ---------------------------------------------------------------------------

export type StudentTrackerRow = {
  user_id: string;
  xp_7d: number;
  questions_answered_7d: number;
  questions_correct_7d: number;
  guides_generated_7d: number;
  sections_completed_7d: number;
  /** Pomodoro/focus minutes in the last 7 days, from the student's
   *  synced student_metrics row (migration 0024) — null, not 0,
   *  when the student has no fresh synced row. */
  focus_minutes_7d: number | null;
  struggling_concepts: string[];
};

export async function getStudentTracker(
  userIds: string[],
  daysBack = 7
): Promise<StudentTrackerRow[]> {
  const sb = getSupabase();
  if (!sb || userIds.length === 0) return [];
  const since = new Date(Date.now() - daysBack * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
  const { data, error } = await sb
    .from("study_activity")
    .select("user_id, activity_date, xp, questions_answered, questions_correct, guides_generated, sections_completed")
    .in("user_id", userIds)
    .gte("activity_date", since);
  if (error) return [];
  const rows = (data ?? []) as Array<Record<string, number | string>>;
  const byUser = new Map<string, StudentTrackerRow>();
  for (const id of userIds) {
    byUser.set(id, {
      user_id: id, xp_7d: 0, questions_answered_7d: 0, questions_correct_7d: 0,
      guides_generated_7d: 0, sections_completed_7d: 0, focus_minutes_7d: null,
      struggling_concepts: [],
    });
  }
  for (const r of rows) {
    const row = byUser.get(String(r.user_id));
    if (!row) continue;
    row.xp_7d += Number(r.xp ?? 0);
    row.questions_answered_7d += Number(r.questions_answered ?? 0);
    row.questions_correct_7d += Number(r.questions_correct ?? 0);
    row.guides_generated_7d += Number(r.guides_generated ?? 0);
    row.sections_completed_7d += Number(r.sections_completed ?? 0);
  }
  // Focus minutes (Dec 5, gap-closure job 3): computed from the
  // synced student_metrics rows (metric 'pomodoro_minutes', one row
  // per student holding their last-7-days total as of their last
  // device sync — see syncMyMetricsToSupabase). A student with no
  // fresh row keeps null: "not measured", never a guessed number.
  // progress_snapshots are NOT used here: a snapshot holds a lifetime
  // focus-session total, not a 7-day one, so it cannot answer this.
  try {
    const cutoff = new Date(Date.now() - daysBack * 24 * 60 * 60 * 1000).toISOString();
    const { data: metricRows, error: metricErr } = await sb
      .from("student_metrics")
      .select("student_id, value, recorded_at")
      .in("student_id", userIds)
      .eq("metric", "pomodoro_minutes")
      .gte("recorded_at", cutoff);
    if (!metricErr && metricRows) {
      for (const m of metricRows as Array<{ student_id: string; value: number }>) {
        const row = byUser.get(m.student_id);
        if (row) row.focus_minutes_7d = Math.max(0, Math.round(Number(m.value) || 0));
      }
    }
  } catch {
    // student_metrics (migration 0024) not applied yet — null stands.
  }
  // Struggling concepts from real wrong-answer rows: a concept counts
  // as struggling when it has 2+ recorded misses and no current
  // correct streak (guide_errors.concept_title / misses / correct_streak).
  const { data: errRows, error: errErr } = await sb
    .from("guide_errors")
    .select("user_id, concept_title, misses, correct_streak")
    .in("user_id", userIds);
  if (!errErr && errRows) {
    for (const e of errRows as Array<{ user_id: string; concept_title: string; misses: number; correct_streak: number }>) {
      if (Number(e.misses ?? 0) >= 2 && Number(e.correct_streak ?? 0) === 0) {
        const row = byUser.get(e.user_id);
        if (row && !row.struggling_concepts.includes(e.concept_title)) {
          row.struggling_concepts.push(e.concept_title);
        }
      }
    }
  }
  return [...byUser.values()];
}

export { isMissingTable };

// ---------------------------------------------------------------------------
// Live Classroom Pulse — exit tickets (Batch 4, B5).
// A teacher posts one 60-second question for the final minutes of
// class; students answer from their Study Hub. `correct` is an exact
// (case-insensitive, trimmed) text match against the teacher's
// expected answer — labelled as such in the UI, never presented as a
// judgement of understanding. All functions degrade to [] / null
// when migration 0019 has not been applied yet.
// ---------------------------------------------------------------------------

export type ExitTicket = {
  id: string;
  school_id: string;
  teacher_id: string | null;
  question: string;
  correct_answer: string;
  status: "open" | "closed";
  created_at?: string;
  closed_at?: string | null;
};

export type ExitTicketResponse = {
  id: string;
  ticket_id: string;
  student_id: string | null;
  student_name: string;
  answer: string;
  correct: boolean;
  seconds_taken: number;
  answered_at?: string;
};

export async function createExitTicket(
  ticket: Omit<ExitTicket, "id" | "created_at" | "closed_at" | "status">,
  accessToken?: string | null
): Promise<ExitTicket | null> {
  const sb = getSupabaseWithToken(accessToken);
  if (!sb) return null;
  const { data, error } = await sb
    .from("exit_tickets")
    .insert({ ...ticket, status: "open" })
    .select()
    .single();
  if (error || !data) return null;
  return data as ExitTicket;
}

export async function listOpenExitTickets(schoolId: string): Promise<ExitTicket[]> {
  const sb = getSupabase();
  if (!sb) return [];
  const { data, error } = await sb
    .from("exit_tickets")
    .select("*")
    .eq("school_id", schoolId)
    .eq("status", "open")
    .order("created_at", { ascending: false });
  if (error || !data) return [];
  return data as ExitTicket[];
}

export async function listExitTickets(schoolId: string): Promise<ExitTicket[]> {
  const sb = getSupabase();
  if (!sb) return [];
  const { data, error } = await sb
    .from("exit_tickets")
    .select("*")
    .eq("school_id", schoolId)
    .order("created_at", { ascending: false })
    .limit(10);
  if (error || !data) return [];
  return data as ExitTicket[];
}

export async function closeExitTicket(
  ticketId: string,
  accessToken?: string | null
): Promise<boolean> {
  const sb = getSupabaseWithToken(accessToken);
  if (!sb) return false;
  const { error } = await sb
    .from("exit_tickets")
    .update({ status: "closed", closed_at: new Date().toISOString() })
    .eq("id", ticketId);
  return !error;
}

export async function submitExitTicketResponse(
  response: Omit<ExitTicketResponse, "id" | "answered_at">,
  accessToken?: string | null
): Promise<ExitTicketResponse | null> {
  const sb = getSupabaseWithToken(accessToken);
  if (!sb) return null;
  const { data, error } = await sb
    .from("exit_ticket_responses")
    .upsert(response, { onConflict: "ticket_id,student_id" })
    .select()
    .single();
  if (error || !data) return null;
  return data as ExitTicketResponse;
}

export async function listExitTicketResponses(ticketId: string): Promise<ExitTicketResponse[]> {
  const sb = getSupabase();
  if (!sb) return [];
  const { data, error } = await sb
    .from("exit_ticket_responses")
    .select("*")
    .eq("ticket_id", ticketId)
    .order("answered_at");
  if (error || !data) return [];
  return data as ExitTicketResponse[];
}

// ---------------------------------------------------------------------------
// Activate Study Mode (Batch 4, B6).
// Sessions live in study_mode_sessions (migration 0018, NOT applied
// live yet — every function degrades to null / [] until it is).
// Students read active sessions for their school and insert their own
// tab-exit / return / fullscreen-exit events (see 0018 RLS).
// ---------------------------------------------------------------------------

export type StudyModeSession = {
  id: string;
  school_id: string;
  teacher_id: string | null;
  assignment_id: string | null;
  status: "active" | "ended";
  settings: Record<string, boolean>;
  started_at?: string;
  ends_at?: string | null;
  ended_at?: string | null;
};

export type StudyModeEvent = {
  id: string;
  session_id: string;
  student_id: string | null;
  student_name: string;
  kind: "tab-exit" | "tab-return" | "fullscreen-exit" | "unlock";
  created_at?: string;
};

export async function createStudyModeSession(
  session: Omit<StudyModeSession, "id" | "started_at" | "ended_at" | "status">,
  accessToken?: string | null
): Promise<StudyModeSession | null> {
  const sb = getSupabaseWithToken(accessToken);
  if (!sb) return null;
  const { data, error } = await sb
    .from("study_mode_sessions")
    .insert({ ...session, status: "active" })
    .select()
    .single();
  if (error || !data) return null;
  return data as StudyModeSession;
}

export async function listActiveStudyModeSessions(schoolId: string): Promise<StudyModeSession[]> {
  const sb = getSupabase();
  if (!sb) return [];
  const { data, error } = await sb
    .from("study_mode_sessions")
    .select("*")
    .eq("school_id", schoolId)
    .eq("status", "active")
    .order("started_at", { ascending: false });
  if (error || !data) return [];
  return data as StudyModeSession[];
}

export async function endStudyModeSession(
  sessionId: string,
  accessToken?: string | null
): Promise<boolean> {
  const sb = getSupabaseWithToken(accessToken);
  if (!sb) return false;
  const { error } = await sb
    .from("study_mode_sessions")
    .update({ status: "ended", ended_at: new Date().toISOString() })
    .eq("id", sessionId);
  return !error;
}

export async function logStudyModeEvent(
  event: Omit<StudyModeEvent, "id" | "created_at">
): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return false;
  const { error } = await sb.from("study_mode_events").insert(event);
  return !error;
}

export async function listStudyModeEvents(sessionId: string): Promise<StudyModeEvent[]> {
  const sb = getSupabase();
  if (!sb) return [];
  const { data, error } = await sb
    .from("study_mode_events")
    .select("*")
    .eq("session_id", sessionId)
    .order("created_at");
  if (error || !data) return [];
  return data as StudyModeEvent[];
}

// ---------------------------------------------------------------------------
// Teacher-readable student metrics (Dec 5, gap-closure job 3;
// migration 0024: student_metrics, one row per (student, metric)
// holding the latest synced value). Every function degrades to
// null / [] / false when the migration has not been applied live yet.
// ---------------------------------------------------------------------------

export type StudentMetricId =
  | "music_overall"
  | "teach_back"
  | "brain_dump_accuracy"
  | "pomodoro_minutes"
  | "tab_lock_streak";

export const STUDENT_METRIC_IDS: StudentMetricId[] = [
  "music_overall",
  "teach_back",
  "brain_dump_accuracy",
  "pomodoro_minutes",
  "tab_lock_streak",
];

export type StudentMetricValue = {
  value: number;
  recordedAt: string;
};

export type StudentMetricsByUser = Map<
  string,
  Partial<Record<StudentMetricId, StudentMetricValue>>
>;

/** Latest synced value per (student, metric) inside the window. */
export async function listStudentMetrics(
  userIds: string[],
  daysBack = 7
): Promise<StudentMetricsByUser> {
  const out: StudentMetricsByUser = new Map();
  const sb = getSupabase();
  if (!sb || userIds.length === 0) return out;
  const cutoff = new Date(Date.now() - daysBack * 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await sb
    .from("student_metrics")
    .select("student_id, metric, value, recorded_at")
    .in("student_id", userIds)
    .gte("recorded_at", cutoff);
  if (error || !data) return out;
  for (const r of data as Array<{ student_id: string; metric: string; value: number; recorded_at: string }>) {
    if (!STUDENT_METRIC_IDS.includes(r.metric as StudentMetricId)) continue;
    const per = out.get(r.student_id) ?? {};
    const prev = per[r.metric as StudentMetricId];
    if (!prev || r.recorded_at > prev.recordedAt) {
      per[r.metric as StudentMetricId] = { value: Number(r.value), recordedAt: r.recorded_at };
    }
    out.set(r.student_id, per);
  }
  return out;
}

/** Write one metric for the signed-in student (owner writes; RLS). */
export async function recordStudentMetric(
  studentId: string,
  metric: StudentMetricId,
  value: number,
  accessToken?: string | null
): Promise<boolean> {
  const sb = getSupabaseWithToken(accessToken);
  if (!sb) return false;
  const { error } = await sb.from("student_metrics").upsert(
    { student_id: studentId, metric, value, recorded_at: new Date().toISOString() },
    { onConflict: "student_id,metric" }
  );
  return !error;
}

// Local-storage keys, mirrored from their owners — keep in sync:
//   lib/activity.ts storageKeyFor (focus sessions per day)
//   lib/musicStudio.ts musicStorageKeyFor (saved scorecards)
const ACTIVITY_KEY_PREFIX = "studysmart-activity:v1";
const MUSIC_KEY_PREFIX = "studysmart-music-studio:v1";

function safeUserKey(userId: string): string {
  return userId.replace(/[^a-zA-Z0-9_-]/g, "");
}

function localDateKey(daysAgo: number): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * Best-effort sync of THIS device's measured scores to Supabase, so
 * the teacher tracker can read them. Runs on the student's device
 * only (a teacher's browser cannot see a student's localStorage).
 *
 * What can be synced today — only stores that actually exist:
 *  - Music Studio /100: latest saved scorecard overall (localStorage,
 *    lib/musicStudio.ts). One scorecard per performance; the latest
 *    measured overall is what the teacher sees.
 *  - Pomodoro minutes: focusSessions per day × 25 min, summed over
 *    the last 7 days (localStorage, lib/activity.ts).
 *  - Teach-Back /10: latest graded explanation score (localStorage,
 *    lib/teachBack.ts). Gradings also record directly at grade time;
 *    this sync is the retry path when that direct write failed
 *    (offline at grade time, or the migration not applied yet).
 *  - Brain Dump accuracy /100: latest AI-graded dump score
 *    (localStorage, lib/brainDump.ts). Gradings also record directly
 *    at grade time; this sync is the retry path when that direct
 *    write failed. Ungraded dumps sync nothing — "not measured"
 *    until the student opts into an AI check.
 *  - Tab-Lock streak: consecutive days with a finished Tab-Lock
 *    focus session, computed from the real local activity days
 *    (lib/activity.ts). A 0 streak syncs nothing — a 0 must never
 *    overwrite a real streak from another device.
 *
 * Nothing is ever invented: a metric with no stored value simply
 * is not recorded, and its tracker cell stays "not measured".
 *
 * Never throws; returns what actually synced. Callers (student-side
 * widgets) ignore failures silently — the local stores remain the
 * source of truth on the device.
 */
export async function syncMyMetricsToSupabase(
  userId: string,
  accessToken?: string | null
): Promise<{ musicSynced: boolean; pomodoroMinutes: number | null; teachBackSynced: boolean; brainDumpSynced: boolean; tabLockSynced: boolean }> {
  const result = { musicSynced: false, pomodoroMinutes: null as number | null, teachBackSynced: false, brainDumpSynced: false, tabLockSynced: false };
  if (typeof window === "undefined" || !userId) return result;
  const safe = safeUserKey(userId);
  try {
    const rawMusic = window.localStorage.getItem(`${MUSIC_KEY_PREFIX}:${safe}`);
    if (rawMusic) {
      const cards = JSON.parse(rawMusic) as Array<{ overall?: number | null; recordedAt?: string }>;
      const measured = (Array.isArray(cards) ? cards : [])
        .filter((c) => typeof c?.overall === "number" && Number.isFinite(c.overall))
        .sort((a, b) => String(b.recordedAt ?? "").localeCompare(String(a.recordedAt ?? "")));
      if (measured.length > 0) {
        result.musicSynced = await recordStudentMetric(
          userId,
          "music_overall",
          measured[0].overall as number,
          accessToken
        );
      }
    }
  } catch {
    // Local store unreadable — nothing to sync.
  }
  try {
    const rawActivity = window.localStorage.getItem(`${ACTIVITY_KEY_PREFIX}:${safe}`);
    if (rawActivity) {
      const state = JSON.parse(rawActivity) as {
        days?: Record<string, { focusSessions?: number; tabLockedSessions?: number }>;
      };
      const days = state.days ?? {};
      let minutes = 0;
      for (let i = 0; i < 7; i++) {
        minutes += (days[localDateKey(i)]?.focusSessions ?? 0) * 25;
      }
      if (minutes > 0) {
        const ok = await recordStudentMetric(userId, "pomodoro_minutes", minutes, accessToken);
        if (ok) result.pomodoroMinutes = minutes;
      }
      // Tab-Lock streak (Dec 5, Wave 2): consecutive days with a
      // finished Tab-Lock focus session, from the real local days —
      // never invented. A 0 streak records nothing: it must never
      // overwrite a real streak synced from another device.
      const tabLockStreak = computeTabLockStreak(days);
      if (tabLockStreak > 0) {
        result.tabLockSynced = await recordStudentMetric(
          userId,
          "tab_lock_streak",
          tabLockStreak,
          accessToken
        );
      }
    }
  } catch {
    // Local store unreadable — nothing to sync.
  }
  try {
    const latest = latestTeachBackScore(loadTeachBackScores(userId));
    if (latest) {
      result.teachBackSynced = await recordStudentMetric(
        userId,
        "teach_back",
        latest.score,
        accessToken
      );
    }
  } catch {
    // Local store unreadable — nothing to sync.
  }
  // Brain Dump accuracy (Dec 5, Wave 2): the latest AI-graded dump
  // score, as the retry path for the direct write at grade time.
  // Ungraded dumps sync nothing — "not measured" until the student
  // opts into a check.
  try {
    const latest = latestBrainDumpGrade(loadBrainDumpGrades(userId));
    if (latest) {
      result.brainDumpSynced = await recordStudentMetric(
        userId,
        "brain_dump_accuracy",
        latest.score,
        accessToken
      );
    }
  } catch {
    // Local store unreadable — nothing to sync.
  }
  return result;
}

// ---------------------------------------------------------------------------
// Extra school domains (Dec 5; migration 0022: schools_domains).
// The schools table keeps its single primary `domain`; this table
// holds the extras. Degrades honestly: listSchoolDomains returns null
// when the table is not applied yet, so the UI can say so instead of
// pretending multi-domain works.
// ---------------------------------------------------------------------------

export async function listSchoolDomains(schoolId: string): Promise<string[] | null> {
  const sb = getSupabase();
  if (!sb) return null;
  const { data, error } = await sb
    .from("schools_domains")
    .select("domain")
    .eq("school_id", schoolId)
    .order("created_at");
  if (error) return null;
  return (data as Array<{ domain: string }>).map((r) => r.domain);
}

export async function addSchoolDomain(
  schoolId: string,
  domain: string,
  accessToken?: string | null
): Promise<boolean> {
  const clean = domain.trim().toLowerCase();
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(clean)) return false;
  const sb = getSupabaseWithToken(accessToken);
  if (!sb) return false;
  const { error } = await sb
    .from("schools_domains")
    .insert({ school_id: schoolId, domain: clean });
  return !error;
}
