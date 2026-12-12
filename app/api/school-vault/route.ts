import { NextRequest, NextResponse } from "next/server";
import {
  SCHOOL_VAULT_TABLE,
  deckCardCount,
  guideTitleOf,
  isMissingSchoolVaultTable,
  scopeVaultItemsToSchool,
  vaultItemFromGuide,
  vaultItemFromTask,
  type SchoolVaultGuideSource,
  type SchoolVaultItem,
  type SchoolVaultRow,
  type SchoolVaultSchool,
  type SchoolVaultShareable,
  type SchoolVaultTaskSource,
} from "@/lib/schoolVault";
import { countGuideQuestions, type CountableGuide } from "@/lib/questionCount";
import { decodeAssignmentDescription } from "@/lib/assignmentBuilder";
import {
  NO_STORE,
  approvedMemberships,
  authenticateVaultCaller,
} from "./shared";

/**
 * POST /api/school-vault — My School's Vault list (Wave 43 Job Q).
 *
 * Body: { accessToken, schoolId? }
 *
 * Server-checked membership: the caller must hold an APPROVED
 * school_memberships row. A requested schoolId is honoured only
 * when it matches one of the caller's own approved memberships;
 * asking for another school returns a locked, empty Vault — never
 * that school's items, never even its name from this route.
 * Non-members get member:false and no items. All queries run with
 * the caller's token under RLS (migration 0072) and filter by the
 * one verified school_id.
 *
 * Response items use the Job C filter-compatible shape
 * (lib/schoolVault.ts SchoolVaultItem). `shareable` lists the
 * caller's own guides/decks/assignments with their current share
 * state so the opt-in/unshare controls need no other surface.
 */

export const dynamic = "force-dynamic";

const LOCKED = {
  signedIn: true,
  member: false,
  needsMigration: false,
  schools: [] as SchoolVaultSchool[],
  schoolId: null,
  items: [] as SchoolVaultItem[],
  shareable: [] as SchoolVaultShareable[],
  error: null,
};

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: "Bad request." },
      { status: 400, headers: NO_STORE }
    );
  }

  const caller = await authenticateVaultCaller(body.accessToken);
  if (!caller) {
    return NextResponse.json(
      { ...LOCKED, signedIn: false },
      { headers: NO_STORE }
    );
  }
  const { userId, sb } = caller;

  const memberships = await approvedMemberships(caller);
  if (memberships === null) {
    return NextResponse.json(
      {
        ...LOCKED,
        error: "Could not check your school membership — try again.",
      },
      { status: 500, headers: NO_STORE }
    );
  }
  if (memberships.length === 0) {
    // Honest lock: no approved school membership, no Vault.
    return NextResponse.json(LOCKED, { headers: NO_STORE });
  }

  const requested =
    typeof body.schoolId === "string" && body.schoolId ? body.schoolId : null;
  const chosen = requested
    ? memberships.find((m) => m.schoolId === requested) ?? null
    : memberships[0];
  if (!chosen) {
    // Asked for a school they are not an approved member of.
    return NextResponse.json(
      {
        ...LOCKED,
        error:
          "That school's Vault is only open to its verified members.",
      },
      { status: 403, headers: NO_STORE }
    );
  }
  const schoolId = chosen.schoolId;

  // School names for the switcher — only the caller's own schools.
  const { data: schoolRows } = await sb
    .from("schools")
    .select("id, name")
    .in(
      "id",
      memberships.map((m) => m.schoolId)
    );
  const nameById = new Map<string, string>();
  for (const row of (schoolRows ?? []) as Array<Record<string, unknown>>) {
    if (typeof row.id === "string" && typeof row.name === "string") {
      nameById.set(row.id, row.name);
    }
  }
  const schools: SchoolVaultSchool[] = memberships.map((m) => ({
    id: m.schoolId,
    name: nameById.get(m.schoolId) ?? "Your school",
    role: m.role,
  }));

  const { data: vaultData, error: vaultError } = await sb
    .from(SCHOOL_VAULT_TABLE)
    .select(
      "id, school_id, owner_id, source_type, guide_id, task_id, creator_role, shared_at"
    )
    .eq("school_id", schoolId)
    .order("shared_at", { ascending: false })
    .limit(200);
  if (vaultError) {
    if (isMissingSchoolVaultTable(vaultError)) {
      return NextResponse.json(
        {
          signedIn: true,
          member: true,
          needsMigration: true,
          schools,
          schoolId,
          items: [],
          shareable: [],
          error: null,
        },
        { headers: NO_STORE }
      );
    }
    console.error("[school-vault] list failed:", vaultError.message);
    return NextResponse.json(
      {
        signedIn: true,
        member: true,
        needsMigration: false,
        schools,
        schoolId,
        items: [],
        shareable: [],
        error: "Could not load your school's Vault — try again.",
      },
      { status: 500, headers: NO_STORE }
    );
  }
  const rows = (vaultData ?? []) as SchoolVaultRow[];

  // Sources, read under the caller's RLS (the 0072 member policy
  // admits exactly the shared guides; tasks are member-readable).
  const guideIds = [
    ...new Set(rows.map((r) => r.guide_id).filter(Boolean) as string[]),
  ];
  const taskIds = [
    ...new Set(rows.map((r) => r.task_id).filter(Boolean) as string[]),
  ];
  const guideById = new Map<string, SchoolVaultGuideSource>();
  if (guideIds.length > 0) {
    const { data } = await sb
      .from("study_guides")
      .select(
        "id, user_id, topic, education_level, course, guide, kind, author_name"
      )
      .in("id", guideIds);
    for (const row of (data ?? []) as SchoolVaultGuideSource[]) {
      guideById.set(row.id, row);
    }
  }
  const taskById = new Map<string, SchoolVaultTaskSource>();
  if (taskIds.length > 0) {
    const { data } = await sb
      .from("school_tasks")
      .select("id, school_id, created_by, title, description, class_name")
      .in("id", taskIds)
      .eq("school_id", schoolId);
    for (const row of (data ?? []) as SchoolVaultTaskSource[]) {
      taskById.set(row.id, row);
    }
  }

  // Creator display names from profiles (never emails).
  const ownerIds = [...new Set(rows.map((r) => r.owner_id))];
  const nameByOwner = new Map<string, string>();
  if (ownerIds.length > 0) {
    const { data } = await sb
      .from("profiles")
      .select("user_id, display_name, username")
      .in("user_id", ownerIds);
    for (const row of (data ?? []) as Array<Record<string, unknown>>) {
      const name =
        (typeof row.display_name === "string" && row.display_name.trim()) ||
        (typeof row.username === "string" && row.username.trim()) ||
        null;
      if (typeof row.user_id === "string" && name) {
        nameByOwner.set(row.user_id, name);
      }
    }
  }

  const items: SchoolVaultItem[] = [];
  for (const row of rows) {
    // Belt over RLS + the school_id filter: a row for any other
    // school never reaches the response.
    if (row.school_id !== schoolId) continue;
    if (row.guide_id) {
      const source = guideById.get(row.guide_id);
      if (!source) continue; // source gone/unreadable — no phantom card
      items.push(
        vaultItemFromGuide({
          row,
          source,
          creatorName:
            nameByOwner.get(row.owner_id) ||
            source.author_name ||
            "School member",
          viewerId: userId,
        })
      );
    } else if (row.task_id) {
      const source = taskById.get(row.task_id);
      if (!source || source.school_id !== schoolId) continue;
      items.push(
        vaultItemFromTask({
          row,
          source,
          creatorName: nameByOwner.get(row.owner_id) || "School member",
          viewerId: userId,
        })
      );
    }
  }

  // The caller's own shareable sources + current share state.
  const myShareId = new Map<string, string>();
  for (const row of rows) {
    if (row.owner_id !== userId) continue;
    const sourceId = row.guide_id ?? row.task_id;
    if (sourceId) myShareId.set(`${row.source_type}:${sourceId}`, row.id);
  }
  const shareable: SchoolVaultShareable[] = [];
  const { data: myGuides } = await sb
    .from("study_guides")
    .select("id, user_id, topic, education_level, course, guide, kind, author_name")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(100);
  for (const source of (myGuides ?? []) as SchoolVaultGuideSource[]) {
    if (source.kind === "game") continue; // games are not Vault types
    const base = {
      sourceId: source.id,
      title: guideTitleOf(source),
      subject:
        typeof source.course === "string" && source.course.trim()
          ? source.course.trim()
          : null,
      gradeLevel:
        typeof source.education_level === "string" &&
        source.education_level.trim()
          ? source.education_level.trim()
          : null,
    };
    shareable.push({
      ...base,
      sourceType: "guide",
      questionCount: countGuideQuestions(
        (source.guide ?? {}) as CountableGuide
      ).total,
      cardCount: null,
      vaultItemId: myShareId.get(`guide:${source.id}`) ?? null,
    });
    shareable.push({
      ...base,
      sourceType: "deck",
      questionCount: null,
      cardCount: deckCardCount(source.guide),
      vaultItemId: myShareId.get(`deck:${source.id}`) ?? null,
    });
  }
  const { data: myTasks } = await sb
    .from("school_tasks")
    .select("id, school_id, created_by, title, description, class_name")
    .eq("created_by", userId)
    .eq("school_id", schoolId)
    .order("created_at", { ascending: false })
    .limit(100);
  for (const source of (myTasks ?? []) as SchoolVaultTaskSource[]) {
    const doc = decodeAssignmentDescription(source.description);
    shareable.push({
      sourceType: "assignment",
      sourceId: source.id,
      title: doc?.title?.trim() || source.title,
      subject: doc?.subject?.trim() ? doc.subject.trim() : null,
      gradeLevel: null,
      questionCount: doc ? doc.questions.length : null,
      cardCount: null,
      vaultItemId: myShareId.get(`assignment:${source.id}`) ?? null,
    });
  }

  return NextResponse.json(
    {
      signedIn: true,
      member: true,
      needsMigration: false,
      schools,
      schoolId,
      items: scopeVaultItemsToSchool(
        items,
        schoolId,
        memberships.map((m) => ({
          school_id: m.schoolId,
          role: m.role,
          status: "approved",
        }))
      ),
      shareable,
      error: null,
    },
    { headers: NO_STORE }
  );
}
