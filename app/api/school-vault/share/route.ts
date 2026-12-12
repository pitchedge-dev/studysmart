import { NextRequest, NextResponse } from "next/server";
import {
  SCHOOL_VAULT_TABLE,
  isMissingSchoolVaultTable,
  parseSchoolVaultShareRequest,
} from "@/lib/schoolVault";
import {
  NO_STORE,
  approvedMemberships,
  authenticateVaultCaller,
} from "../shared";

/**
 * POST /api/school-vault/share — opt a source in/out of My School's
 * Vault (Wave 43 Job Q).
 *
 * Body: { accessToken, action: "share" | "unshare", schoolId,
 *         sourceType: "guide" | "deck" | "assignment", sourceId }
 *
 * Default is private: nothing is shared until this route inserts a
 * school_vault_items row, and unshare deletes it (access ends at
 * once). Server checks, in order, all under the caller's own token
 * and RLS (migration 0072 re-checks every one in the insert
 * policy): signed in → APPROVED membership of exactly this school →
 * the source is the caller's own (guide owner / task creator, task
 * in the same school). creator_role is taken from the membership
 * row, never from the client, so badges cannot be spoofed.
 * Sharing never touches study_guides.is_public.
 */

export const dynamic = "force-dynamic";

function fail(status: number, error: string, extra?: Record<string, unknown>) {
  return NextResponse.json(
    { ok: false, error, ...extra },
    { status, headers: NO_STORE }
  );
}

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return fail(400, "Bad request.");
  }
  const request = parseSchoolVaultShareRequest(body);
  if (!request) return fail(400, "Bad request.");

  const caller = await authenticateVaultCaller(body.accessToken);
  if (!caller) return fail(401, "Sign in to share to your school's Vault.");
  const { userId, sb } = caller;

  const memberships = await approvedMemberships(caller);
  if (memberships === null) {
    return fail(500, "Could not check your school membership — try again.");
  }
  const membership = memberships.find((m) => m.schoolId === request.schoolId);
  if (!membership) {
    return fail(
      403,
      "That school's Vault is only open to its verified members."
    );
  }

  const sourceColumn =
    request.sourceType === "assignment" ? "task_id" : "guide_id";

  if (request.action === "unshare") {
    const { data, error } = await sb
      .from(SCHOOL_VAULT_TABLE)
      .delete()
      .eq("school_id", request.schoolId)
      .eq("owner_id", userId)
      .eq("source_type", request.sourceType)
      .eq(sourceColumn, request.sourceId)
      .select("id");
    if (error) {
      if (isMissingSchoolVaultTable(error)) {
        return fail(503, "The Vault is not set up yet — nothing changed.", {
          needsMigration: true,
        });
      }
      console.error("[school-vault] unshare failed:", error.message);
      return fail(500, "Could not unshare — try again.");
    }
    if (!data || data.length === 0) {
      return fail(
        404,
        "That share is not in your school's Vault, or it is not yours to remove."
      );
    }
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  }

  // action: "share" — verify the source is the caller's own first.
  if (request.sourceType === "assignment") {
    const { data: task } = await sb
      .from("school_tasks")
      .select("id, school_id, created_by")
      .eq("id", request.sourceId)
      .maybeSingle();
    const row = task as {
      school_id: string;
      created_by: string;
    } | null;
    if (!row || row.created_by !== userId || row.school_id !== request.schoolId) {
      return fail(
        403,
        "You can only share your own assignments to your school's Vault."
      );
    }
  } else {
    const { data: guide } = await sb
      .from("study_guides")
      .select("id, user_id, kind")
      .eq("id", request.sourceId)
      .maybeSingle();
    const row = guide as { user_id: string; kind: string | null } | null;
    if (!row || row.user_id !== userId || row.kind === "game") {
      return fail(
        403,
        "You can only share your own guides and decks to your school's Vault."
      );
    }
  }

  const { error } = await sb.from(SCHOOL_VAULT_TABLE).insert({
    school_id: request.schoolId,
    owner_id: userId,
    source_type: request.sourceType,
    guide_id: request.sourceType === "assignment" ? null : request.sourceId,
    task_id: request.sourceType === "assignment" ? request.sourceId : null,
    creator_role: membership.role,
  });
  if (error) {
    if (isMissingSchoolVaultTable(error)) {
      return fail(503, "The Vault is not set up yet — nothing was shared.", {
        needsMigration: true,
      });
    }
    if (error.code === "23505") {
      // Already shared to this school — sharing again is a no-op.
      return NextResponse.json(
        { ok: true, alreadyShared: true },
        { headers: NO_STORE }
      );
    }
    console.error("[school-vault] share failed:", error.message);
    return fail(500, "Could not share to the Vault — try again.");
  }
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
