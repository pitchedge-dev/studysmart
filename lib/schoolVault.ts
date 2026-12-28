/**
 * My School's Vault (Wave 43 Job Q) — pure model + client helpers.
 *
 * Sharing model (audited Dec 12 against b1ae67a):
 *   - study_guides rows are PRIVATE by default (is_public = false,
 *     migration 0001). Publishing to public Browse is a separate,
 *     explicit opt-in. The Vault never touches is_public.
 *   - Flashcard decks have no table of their own: a deck is derived
 *     from a saved guide's key terms + concepts (components/
 *     Flashcards.tsx). A shared "deck" therefore points at the guide
 *     it is built from.
 *   - Assignments live in school_tasks (teacher-created, already
 *     readable by approved members of that one school, migration
 *     0016); Assignment Builder payloads ride in the task
 *     description (lib/assignmentBuilder.ts). Local-only builder
 *     drafts are never shareable — there is no server row to scope.
 *   - A Vault share is its own opt-in row (school_vault_items,
 *     migration 0072): owner + school + source. No row = private.
 *     Deleting the row (unshare) revokes member access at once.
 *     Sharing to the Vault does NOT publish to public Browse, and
 *     publishing does NOT share to the Vault.
 *
 * "Top students": DROPPED as a label. Real coins lives in
 * study_activity, whose RLS lets only the owner (and same-school
 * staff, migration 0016) read it — a student viewer cannot verify
 * another student's coins, and ranking minors by coins in a school feed
 * is not a signal worth inventing a threshold for. Cards carry a
 * creator badge only (Teacher / Student / School admin / Tech
 * department), snapshotted server-side from the sharer's APPROVED
 * membership role at share time — never client-supplied.
 *
 * Item shape is the Job C Browse search/filter contract: title,
 * topic, subject, gradeLevel, contentType, questionCount,
 * studyMinutes, creatorName, creatorBadge, schoolVerified,
 * sharedAt, coverImage, searchText (question content included).
 * Fields with no real source stay null — studyMinutes is always
 * null today (nothing stores a duration), subject is the owner's
 * own course label or the assignment's subject, never guessed.
 * There is no rating/popularity field: none exists to report.
 */

import { decodeAssignmentDescription } from "./assignmentBuilder";
import { coverImageOf } from "./coverImage";
import { countGuideQuestions, type CountableGuide } from "./questionCount";
import { getSupabase } from "./supabase";

export const SCHOOL_VAULT_TABLE = "school_vault_items";

export type SchoolVaultSourceType = "guide" | "deck" | "assignment";

/** Membership roles as stored in school_memberships (migration 0037). */
export type SchoolVaultCreatorRole =
  | "student"
  | "teacher"
  | "school_admin"
  | "tech_department";

export const SCHOOL_VAULT_CREATOR_ROLES: SchoolVaultCreatorRole[] = [
  "student",
  "teacher",
  "school_admin",
  "tech_department",
];

export function isSchoolVaultCreatorRole(
  value: unknown
): value is SchoolVaultCreatorRole {
  return (
    typeof value === "string" &&
    (SCHOOL_VAULT_CREATOR_ROLES as string[]).includes(value)
  );
}

export function isSchoolVaultSourceType(
  value: unknown
): value is SchoolVaultSourceType {
  return value === "guide" || value === "deck" || value === "assignment";
}

/** Honest creator badge from the verified membership role. */
export function schoolVaultCreatorBadge(
  role: string | null | undefined
): string {
  switch (role) {
    case "teacher":
      return "Teacher";
    case "school_admin":
      return "School admin";
    case "tech_department":
      return "Tech department";
    case "student":
      return "Student";
    default:
      return "School member";
  }
}

/** Staff roles count as teacher/school-verified for the Job C filter. */
export function isSchoolVerifiedRole(
  role: string | null | undefined
): boolean {
  return role === "teacher" || role === "school_admin";
}

/**
 * One Vault card — the filter-compatible item shape Job C's Browse
 * search/filters mount against. `author_name` / `education_level` /
 * `published_at` mirror StudyGuideRow field names so filter code
 * written for public Browse rows reads Vault items unchanged.
 */
export type SchoolVaultItem = {
  /** school_vault_items.id */
  id: string;
  schoolId: string;
  ownerId: string;
  contentType: SchoolVaultSourceType;
  /** Source row id: study_guides.id for guide/deck, school_tasks.id
   *  for assignment. Opening a guide/deck goes to /guide/[sourceId]
   *  (RLS admits approved members of the sharing school only). */
  sourceId: string;
  title: string;
  topic: string | null;
  subject: string | null;
  gradeLevel: string | null;
  education_level: string | null;
  questionCount: number | null;
  /** Deck card count (key terms + concepts); null for other types. */
  cardCount: number | null;
  /** No stored duration exists — always null, never estimated. */
  studyMinutes: number | null;
  creatorName: string;
  author_name: string;
  creatorRole: SchoolVaultCreatorRole;
  creatorBadge: string;
  /** Teacher / school-admin creator (verified membership role). */
  schoolVerified: boolean;
  sharedAt: string;
  published_at: string;
  coverImage: string | null;
  /** Lower-cased haystack: title, topic, subject, creator, and real
   *  question/card text from the source. */
  searchText: string;
  /** True when the viewer owns this share (unshare control). */
  mine: boolean;
};

/** A source the signed-in member can opt in / out of the Vault. */
export type SchoolVaultShareable = {
  sourceType: SchoolVaultSourceType;
  sourceId: string;
  title: string;
  subject: string | null;
  gradeLevel: string | null;
  questionCount: number | null;
  cardCount: number | null;
  /** Vault item id when already shared to this school, else null. */
  vaultItemId: string | null;
};

export type SchoolVaultSchool = {
  id: string;
  name: string;
  role: SchoolVaultCreatorRole;
};

export type SchoolVaultListResult = {
  signedIn: boolean;
  /** Approved member of at least one school (server-checked). */
  member: boolean;
  needsMigration: boolean;
  schools: SchoolVaultSchool[];
  schoolId: string | null;
  items: SchoolVaultItem[];
  shareable: SchoolVaultShareable[];
  error: string | null;
};

// ---------------------------------------------------------------------------
// Row shapes (as read server-side under the caller's own RLS)
// ---------------------------------------------------------------------------

export type SchoolVaultRow = {
  id: string;
  school_id: string;
  owner_id: string;
  source_type: string;
  guide_id: string | null;
  task_id: string | null;
  creator_role: string;
  shared_at: string;
};

export type SchoolVaultGuideSource = {
  id: string;
  user_id: string;
  topic: string;
  education_level?: string | null;
  course?: string | null;
  guide: Record<string, unknown> | null;
  kind?: string | null;
  author_name?: string | null;
};

export type SchoolVaultTaskSource = {
  id: string;
  school_id: string;
  created_by: string;
  title: string;
  description?: string | null;
  class_name?: string | null;
};

export type SchoolVaultMembership = {
  school_id: string;
  role: string;
  status: string;
};

/**
 * The membership gate, pure: only an APPROVED membership row for
 * exactly this school counts. Pending/rejected, another school, or
 * a profile/onboarding claim never does.
 */
export function approvedMembershipFor(
  memberships: readonly SchoolVaultMembership[] | null | undefined,
  schoolId: string | null | undefined
): SchoolVaultMembership | null {
  if (!schoolId) return null;
  return (
    (memberships ?? []).find(
      (m) => m.school_id === schoolId && m.status === "approved"
    ) ?? null
  );
}

/**
 * Cross-school scoping, pure: an item is visible only to an approved
 * member of the item's own school. This mirrors the RLS policy and
 * the API's school_id filter; all three must agree.
 */
export function vaultItemVisibleTo(
  item: { schoolId: string },
  memberships: readonly SchoolVaultMembership[] | null | undefined
): boolean {
  return approvedMembershipFor(memberships, item.schoolId) !== null;
}

export function scopeVaultItemsToSchool<T extends { schoolId: string }>(
  items: readonly T[],
  schoolId: string,
  memberships: readonly SchoolVaultMembership[] | null | undefined
): T[] {
  if (!approvedMembershipFor(memberships, schoolId)) return [];
  return items.filter((i) => i.schoolId === schoolId);
}

// ---------------------------------------------------------------------------
// Metadata derivation — real fields only, null when unknown
// ---------------------------------------------------------------------------

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function guideTitleOf(source: SchoolVaultGuideSource): string {
  const guide = source.guide ?? {};
  return (
    text(guide.guideTitle) ||
    text(guide.title) ||
    text(source.topic) ||
    "Study guide"
  );
}

/** Deck size exactly as Flashcards.tsx builds it: deduped key terms
 *  plus concept cards with a real front and back. */
export function deckCardCount(
  guide: Record<string, unknown> | null | undefined
): number {
  if (!guide) return 0;
  const seen = new Set<string>();
  const push = (front: unknown, back: unknown) => {
    const f = text(front);
    const b = text(back);
    if (!f || !b) return;
    seen.add(f.toLowerCase());
  };
  const keyTerms = Array.isArray(guide.keyTerms) ? guide.keyTerms : [];
  for (const t of keyTerms as Array<Record<string, unknown>>) {
    push(t?.term, t?.definition);
  }
  const modules = Array.isArray(guide.modules) ? guide.modules : [];
  for (const mod of modules as Array<Record<string, unknown>>) {
    const concepts = Array.isArray(mod?.concepts) ? mod.concepts : [];
    for (const c of concepts as Array<Record<string, unknown>>) {
      push(c?.title, text(c?.formulaOrDefinition) || text(c?.explanation));
    }
  }
  return seen.size;
}

function guideSearchText(source: SchoolVaultGuideSource): string {
  const guide = source.guide ?? {};
  const parts: string[] = [guideTitleOf(source), source.topic ?? ""];
  const pushQuestions = (list: unknown) => {
    if (!Array.isArray(list)) return;
    for (const q of list as Array<Record<string, unknown>>) {
      const t = text(q?.question);
      if (t) parts.push(t);
    }
  };
  pushQuestions(guide.quiz);
  pushQuestions(
    (guide.finalReview as Record<string, unknown> | undefined)?.questions
  );
  pushQuestions(guide.curveballQuestions);
  const keyTerms = Array.isArray(guide.keyTerms) ? guide.keyTerms : [];
  for (const t of keyTerms as Array<Record<string, unknown>>) {
    const term = text(t?.term);
    if (term) parts.push(term);
  }
  const modules = Array.isArray(guide.modules) ? guide.modules : [];
  for (const mod of modules as Array<Record<string, unknown>>) {
    const title = text(mod?.title);
    if (title) parts.push(title);
    const practice = Array.isArray(mod?.practice) ? mod.practice : [];
    for (const group of practice as Array<Record<string, unknown>>) {
      pushQuestions(group?.problems);
    }
    pushQuestions(
      (mod?.checkpoint as Record<string, unknown> | undefined)?.questions
    );
    pushQuestions(
      (mod?.quiz as Record<string, unknown> | undefined)?.questions
    );
  }
  return parts.join(" \n ").toLowerCase();
}

export function vaultItemFromGuide(args: {
  row: SchoolVaultRow;
  source: SchoolVaultGuideSource;
  creatorName: string;
  viewerId: string;
}): SchoolVaultItem {
  const { row, source } = args;
  const contentType: SchoolVaultSourceType =
    row.source_type === "deck" ? "deck" : "guide";
  const gradeLevel = text(source.education_level);
  const creatorRole = isSchoolVaultCreatorRole(row.creator_role)
    ? row.creator_role
    : "student";
  return {
    id: row.id,
    schoolId: row.school_id,
    ownerId: row.owner_id,
    contentType,
    sourceId: source.id,
    title: guideTitleOf(source),
    topic: text(source.topic),
    subject: text(source.course),
    gradeLevel,
    education_level: gradeLevel,
    questionCount: countGuideQuestions(
      (source.guide ?? {}) as CountableGuide
    ).total,
    cardCount: contentType === "deck" ? deckCardCount(source.guide) : null,
    studyMinutes: null,
    creatorName: args.creatorName,
    author_name: args.creatorName,
    creatorRole,
    creatorBadge: schoolVaultCreatorBadge(creatorRole),
    schoolVerified: isSchoolVerifiedRole(creatorRole),
    sharedAt: row.shared_at,
    published_at: row.shared_at,
    coverImage: coverImageOf(source.guide),
    searchText: `${guideSearchText(source)} ${args.creatorName.toLowerCase()}`,
    mine: row.owner_id === args.viewerId,
  };
}

export function vaultItemFromTask(args: {
  row: SchoolVaultRow;
  source: SchoolVaultTaskSource;
  creatorName: string;
  viewerId: string;
}): SchoolVaultItem {
  const { row, source } = args;
  const doc = decodeAssignmentDescription(source.description);
  const creatorRole = isSchoolVaultCreatorRole(row.creator_role)
    ? row.creator_role
    : "teacher";
  const prompts = doc
    ? doc.questions.map((q) => q.prompt).filter(Boolean)
    : [];
  return {
    id: row.id,
    schoolId: row.school_id,
    ownerId: row.owner_id,
    contentType: "assignment",
    sourceId: source.id,
    title: text(doc?.title) || text(source.title) || "Assignment",
    topic: text(source.class_name),
    subject: text(doc?.subject),
    gradeLevel: null,
    education_level: null,
    questionCount: doc ? doc.questions.length : null,
    cardCount: null,
    studyMinutes: null,
    creatorName: args.creatorName,
    author_name: args.creatorName,
    creatorRole,
    creatorBadge: schoolVaultCreatorBadge(creatorRole),
    schoolVerified: isSchoolVerifiedRole(creatorRole),
    sharedAt: row.shared_at,
    published_at: row.shared_at,
    coverImage: null,
    searchText: [
      source.title,
      source.class_name ?? "",
      doc?.subject ?? "",
      ...prompts,
      args.creatorName,
    ]
      .join(" \n ")
      .toLowerCase(),
    mine: row.owner_id === args.viewerId,
  };
}

// ---------------------------------------------------------------------------
// Search / filter contract (Job C compatible)
// ---------------------------------------------------------------------------

export type SchoolVaultFilter = {
  query?: string;
  subject?: string | null;
  gradeLevel?: string | null;
  contentType?: SchoolVaultSourceType | "all" | null;
  /** Minutes cap. Items with unknown duration are excluded when set:
   *  an unverifiable duration never passes a duration filter. */
  maxStudyMinutes?: number | null;
  minQuestions?: number | null;
  schoolVerifiedOnly?: boolean;
  /** No popularity/rating sort: no such signal exists. */
  sort?: "recent" | "most-questions" | "title";
};

export function filterSchoolVaultItems(
  items: readonly SchoolVaultItem[],
  filter: SchoolVaultFilter = {}
): SchoolVaultItem[] {
  const q = (filter.query ?? "").trim().toLowerCase();
  const out = items.filter((item) => {
    if (q && !item.searchText.includes(q)) return false;
    if (
      filter.subject &&
      (item.subject ?? "").toLowerCase() !== filter.subject.toLowerCase()
    )
      return false;
    if (
      filter.gradeLevel &&
      (item.gradeLevel ?? "").toLowerCase() !==
        filter.gradeLevel.toLowerCase()
    )
      return false;
    if (
      filter.contentType &&
      filter.contentType !== "all" &&
      item.contentType !== filter.contentType
    )
      return false;
    if (filter.maxStudyMinutes != null) {
      if (
        item.studyMinutes == null ||
        item.studyMinutes > filter.maxStudyMinutes
      )
        return false;
    }
    if (filter.minQuestions != null) {
      const count =
        item.contentType === "deck"
          ? item.cardCount
          : item.questionCount;
      if (count == null || count < filter.minQuestions) return false;
    }
    if (filter.schoolVerifiedOnly && !item.schoolVerified) return false;
    return true;
  });
  const sort = filter.sort ?? "recent";
  out.sort((a, b) => {
    if (sort === "most-questions") {
      const countOf = (i: SchoolVaultItem) =>
        (i.contentType === "deck" ? i.cardCount : i.questionCount) ?? -1;
      const ca = countOf(a);
      const cb = countOf(b);
      if (cb !== ca) return cb - ca;
    } else if (sort === "title") {
      const byTitle = a.title.localeCompare(b.title);
      if (byTitle !== 0) return byTitle;
    }
    return b.sharedAt.localeCompare(a.sharedAt);
  });
  return out;
}

// ---------------------------------------------------------------------------
// Share / unshare request validation (pure; server re-checks ownership
// and membership against the DB regardless of what passes here)
// ---------------------------------------------------------------------------

export type SchoolVaultShareRequest = {
  action: "share" | "unshare";
  schoolId: string;
  sourceType: SchoolVaultSourceType;
  sourceId: string;
};

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseSchoolVaultShareRequest(
  body: Record<string, unknown> | null | undefined
): SchoolVaultShareRequest | null {
  if (!body) return null;
  const action = body.action;
  if (action !== "share" && action !== "unshare") return null;
  if (!isSchoolVaultSourceType(body.sourceType)) return null;
  const schoolId = typeof body.schoolId === "string" ? body.schoolId : "";
  const sourceId = typeof body.sourceId === "string" ? body.sourceId : "";
  if (!UUID_RE.test(schoolId) || !UUID_RE.test(sourceId)) return null;
  return { action, schoolId, sourceType: body.sourceType, sourceId };
}

/** Migration 0072 not applied yet — honest not-set-up, narrowly. */
export function isMissingSchoolVaultTable(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  if (!error) return false;
  const message = error.message ?? "";
  return (
    (error.code === "PGRST205" || error.code === "42P01") &&
    /school_vault_items/i.test(message)
  );
}

// ---------------------------------------------------------------------------
// Client helpers (session token in body, like the review routes)
// ---------------------------------------------------------------------------

async function sessionToken(): Promise<string | null> {
  const sb = getSupabase();
  if (!sb) return null;
  const { data } = await sb.auth.getSession();
  return data.session?.access_token ?? null;
}

const EMPTY_LIST: SchoolVaultListResult = {
  signedIn: false,
  member: false,
  needsMigration: false,
  schools: [],
  schoolId: null,
  items: [],
  shareable: [],
  error: null,
};

export async function fetchSchoolVault(
  schoolId?: string | null
): Promise<SchoolVaultListResult> {
  const accessToken = await sessionToken();
  if (!accessToken) return { ...EMPTY_LIST };
  try {
    const res = await fetch("/api/school-vault", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accessToken, schoolId: schoolId ?? null }),
    });
    const data = (await res.json()) as Partial<SchoolVaultListResult>;
    return {
      signedIn: data.signedIn === true,
      member: data.member === true,
      needsMigration: data.needsMigration === true,
      schools: Array.isArray(data.schools) ? data.schools : [],
      schoolId: typeof data.schoolId === "string" ? data.schoolId : null,
      items: Array.isArray(data.items) ? data.items : [],
      shareable: Array.isArray(data.shareable) ? data.shareable : [],
      error: typeof data.error === "string" ? data.error : null,
    };
  } catch {
    return {
      ...EMPTY_LIST,
      signedIn: true,
      error: "Could not load your school's Vault — check your connection.",
    };
  }
}

export async function setSchoolVaultShare(
  request: SchoolVaultShareRequest
): Promise<{ ok: boolean; error: string | null; needsMigration?: boolean }> {
  const accessToken = await sessionToken();
  if (!accessToken)
    return { ok: false, error: "Sign in to share to your school's Vault." };
  try {
    const res = await fetch("/api/school-vault/share", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accessToken, ...request }),
    });
    const data = (await res.json()) as {
      ok?: boolean;
      error?: string;
      needsMigration?: boolean;
    };
    if (data.ok === true) return { ok: true, error: null };
    return {
      ok: false,
      error:
        typeof data.error === "string"
          ? data.error
          : "Could not update the Vault share.",
      needsMigration: data.needsMigration === true,
    };
  } catch {
    return { ok: false, error: "Could not update the Vault share — check your connection." };
  }
}
