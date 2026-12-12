import { NextRequest, NextResponse } from "next/server";
import { requireFamilyAuth, loadFamilyForUser } from "@/lib/familyServer";
import {
  isParentOfChild,
  normalizeChildPermissions,
  childPermissionsToRow,
  isFamilyTableMissing,
} from "@/lib/familyPortal";

export const maxDuration = 30;

/**
 * POST /api/family/permissions { childUserId, permissions }
 * Parent-only, validated server-side: the caller must be a parent
 * seat (or owner) of the same family the child seat belongs to.
 * Update-then-insert (the 0076 primary key spelling is Worker A's;
 * this works whether the PK is child_user_id or family+child).
 */
export async function POST(req: NextRequest) {
  const auth = await requireFamilyAuth(req);
  if (!auth.ok) {
    return NextResponse.json({ ok: false, message: auth.message }, { status: auth.status });
  }
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, message: "Bad request." }, { status: 400 });
  }
  const childUserId = typeof body.childUserId === "string" ? body.childUserId : "";
  const permissions = normalizeChildPermissions(body.permissions);

  const { live, family } = await loadFamilyForUser(auth.db, auth.userId);
  if (!live) {
    return NextResponse.json({ ok: false, live: false, message: "Family tables are not live yet — permissions cannot be saved until the family database update is applied." });
  }
  if (!family || !isParentOfChild(family, auth.userId, childUserId)) {
    return NextResponse.json(
      { ok: false, message: "Only a parent on this child's family plan can change these settings." },
      { status: 403 }
    );
  }

  const row = childPermissionsToRow(permissions);
  const { data: updated, error: updateError } = await auth.db
    .from("child_permissions")
    .update(row)
    .eq("child_user_id", childUserId)
    .select("child_user_id");
  if (updateError) {
    if (isFamilyTableMissing(updateError)) {
      return NextResponse.json({ ok: false, live: false, message: "Family tables are not live yet — permissions cannot be saved until the family database update is applied." });
    }
    return NextResponse.json({ ok: false, message: "Could not save — try again in a moment." }, { status: 500 });
  }
  if (!updated?.length) {
    // No row yet — insert. Try with family_group_id, fall back
    // without it if 0076 did not include that column.
    let { error: insertError } = await auth.db.from("child_permissions").insert({
      family_group_id: family.id,
      child_user_id: childUserId,
      ...row,
    });
    if (insertError && /family_group_id/i.test(insertError.message ?? "")) {
      ({ error: insertError } = await auth.db.from("child_permissions").insert({
        child_user_id: childUserId,
        ...row,
      }));
    }
    if (insertError) {
      return NextResponse.json({ ok: false, message: "Could not save — try again in a moment." }, { status: 500 });
    }
  }
  return NextResponse.json({ ok: true, permissions });
}
