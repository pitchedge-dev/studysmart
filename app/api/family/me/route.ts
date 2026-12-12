import { NextRequest, NextResponse } from "next/server";
import { requireFamilyAuth, loadFamilyForUser, loadChildPermissions } from "@/lib/familyServer";
import { familyRoleOf } from "@/lib/familyPortal";

export const maxDuration = 30;

/**
 * GET /api/family/me — light family status for the home page:
 * am I a linked family child/parent, and (for a child) what did my
 * parent allow? Drives Call Parent visibility + nav hiding.
 * Pre-migration: { live:false, role:null } — the UI hides family UI.
 */
export async function GET(req: NextRequest) {
  const auth = await requireFamilyAuth(req);
  if (!auth.ok) {
    return NextResponse.json({ ok: false, live: false, role: null, message: auth.message }, { status: auth.status });
  }
  const { live, family } = await loadFamilyForUser(auth.db, auth.userId);
  if (!live) {
    return NextResponse.json({ ok: true, live: false, role: null, message: "Family tables are not live yet." });
  }
  if (!family) {
    return NextResponse.json({ ok: true, live: true, role: null });
  }
  const role = familyRoleOf(family, auth.userId);
  const permissions =
    role === "child" ? await loadChildPermissions(auth.db, auth.userId) : null;
  return NextResponse.json({
    ok: true,
    live: true,
    role,
    familyGroupId: family.id,
    permissions,
  });
}
