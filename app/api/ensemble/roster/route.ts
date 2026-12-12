import { NextRequest, NextResponse } from "next/server";
import {
  getSupabaseServiceRole,
  getSupabaseWithToken,
} from "@/lib/supabase";
import {
  mergeRosterCandidates,
  type RosterCandidate,
} from "@/lib/virtualEnsemble";

/**
 * GET /api/ensemble/roster — who the signed-in teacher may assign
 * ensemble parts to, from REAL data only (Wave 43 Job L):
 *
 * - "class":  students enrolled (class_enrollments) in a class code
 *             the caller owns (class_codes.teacher_id = caller).
 * - "school": approved school_memberships with role 'student' in a
 *             school the caller is an approved member of.
 * - "friend": accepted friendships involving the caller.
 *
 * Why a server route: class_enrollments RLS (migration 0038) lets a
 * student read only their own enrolments, so the teacher's browser
 * client cannot read their class roster — the service-role client
 * can, after the caller's token is verified. Without the service
 * key the class/school sources degrade to an honest note (friends,
 * readable under the caller's own RLS, still load) — never an
 * invented roster. Profiles expose username + display name only.
 *
 * → { ok, candidates: RosterCandidate[], unavailableSources: string[] }
 */

export const dynamic = "force-dynamic";

function bearerToken(req: NextRequest): string | null {
  const header = req.headers.get("authorization") ?? "";
  if (!header.startsWith("Bearer ")) return null;
  const token = header.slice("Bearer ".length).trim();
  return token === "" ? null : token;
}

type Person = { userId: string; displayName: string; username: string };

export async function GET(req: NextRequest) {
  const token = bearerToken(req);
  const userClient = getSupabaseWithToken(token);
  if (!userClient || !token) {
    return NextResponse.json(
      { ok: false, error: "Sign in to load your roster." },
      { status: 401 }
    );
  }
  const { data: userData, error: userError } =
    await userClient.auth.getUser(token);
  const callerId = userData?.user?.id;
  if (userError || !callerId) {
    return NextResponse.json(
      { ok: false, error: "Sign in to load your roster." },
      { status: 401 }
    );
  }

  const service = getSupabaseServiceRole();
  const unavailableSources: string[] = [];
  const idsBySource: Record<RosterCandidate["sources"][number], string[]> = {
    class: [],
    school: [],
    friend: [],
  };

  // Friends — readable under the caller's own RLS (migration 0002).
  {
    const { data, error } = await userClient
      .from("friendships")
      .select("requester_id, addressee_id")
      .eq("status", "accepted")
      .or(`requester_id.eq.${callerId},addressee_id.eq.${callerId}`);
    if (error) {
      unavailableSources.push("friends");
    } else {
      idsBySource.friend = (data ?? []).map((r) =>
        r.requester_id === callerId ? r.addressee_id : r.requester_id
      ) as string[];
    }
  }

  if (!service) {
    unavailableSources.push("class roster", "school roster");
  } else {
    // Class roster: enrolments in class codes the caller owns.
    const { data: codes, error: codesError } = await service
      .from("class_codes")
      .select("id")
      .eq("teacher_id", callerId);
    if (codesError) {
      unavailableSources.push("class roster");
    } else if ((codes ?? []).length > 0) {
      const { data: enrollments, error } = await service
        .from("class_enrollments")
        .select("student_id")
        .in(
          "class_code_id",
          (codes ?? []).map((c) => c.id as string)
        );
      if (error) unavailableSources.push("class roster");
      else
        idsBySource.class = (enrollments ?? []).map(
          (r) => r.student_id as string
        );
    }

    // School roster: approved students in the caller's schools.
    const { data: mine, error: mineError } = await service
      .from("school_memberships")
      .select("school_id")
      .eq("user_id", callerId)
      .eq("status", "approved");
    if (mineError) {
      unavailableSources.push("school roster");
    } else if ((mine ?? []).length > 0) {
      const { data: members, error } = await service
        .from("school_memberships")
        .select("user_id")
        .in(
          "school_id",
          (mine ?? []).map((m) => m.school_id as string)
        )
        .eq("status", "approved")
        .eq("role", "student");
      if (error) unavailableSources.push("school roster");
      else
        idsBySource.school = (members ?? []).map(
          (r) => r.user_id as string
        );
    }
  }

  const allIds = [
    ...new Set([
      ...idsBySource.class,
      ...idsBySource.school,
      ...idsBySource.friend,
    ]),
  ].filter((id) => id !== callerId);

  const peopleById = new Map<string, Person>();
  if (allIds.length > 0) {
    const client = service ?? userClient;
    const { data: profiles, error } = await client
      .from("profiles")
      .select("user_id, username, display_name")
      .in("user_id", allIds);
    if (!error) {
      for (const p of profiles ?? []) {
        peopleById.set(p.user_id as string, {
          userId: p.user_id as string,
          displayName: (p.display_name as string) || (p.username as string),
          username: p.username as string,
        });
      }
    }
  }
  // A roster id with no profile row is dropped, never given an
  // invented name.
  const people = (ids: string[]): Person[] =>
    [...new Set(ids)]
      .map((id) => peopleById.get(id))
      .filter((p): p is Person => !!p);

  const candidates = mergeRosterCandidates(
    [
      { source: "class", people: people(idsBySource.class) },
      { source: "school", people: people(idsBySource.school) },
      { source: "friend", people: people(idsBySource.friend) },
    ],
    callerId
  );

  return NextResponse.json({ ok: true, candidates, unavailableSources });
}
