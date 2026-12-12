import { NextRequest, NextResponse } from "next/server";
import { requireFamilyAuth, loadFamilyForUser, loadProfileNames } from "@/lib/familyServer";
import { familyRoleOf, familyCallChannel } from "@/lib/familyPortal";

export const maxDuration = 30;

/**
 * POST /api/family/call-token — Call Parent gate.
 * Validates server-side that the caller is a linked member of a
 * family group, and only then reveals the Supabase Realtime
 * broadcast channel name for that family. Child safety: a child can
 * only ever ring their own family's channel, and only linked family
 * members are handed the channel name. (The channel itself is a
 * broadcast channel keyed by the unguessable family-group UUID;
 * locking it further needs Realtime RLS policies in migration-land,
 * which is Worker A's surface — noted in the Wave 45 report.)
 */
export async function POST(req: NextRequest) {
  const auth = await requireFamilyAuth(req);
  if (!auth.ok) {
    return NextResponse.json({ ok: false, message: auth.message }, { status: auth.status });
  }
  const { live, family } = await loadFamilyForUser(auth.db, auth.userId);
  if (!live) {
    return NextResponse.json({ ok: false, live: false, message: "Family tables are not live yet — calling switches on once the family database update is applied." });
  }
  if (!family) {
    return NextResponse.json(
      { ok: false, message: "This account is not linked to a family plan, so there is no parent to call." },
      { status: 403 }
    );
  }
  const role = familyRoleOf(family, auth.userId);
  if (!role) {
    return NextResponse.json(
      { ok: false, message: "Only linked family members can use family calling." },
      { status: 403 }
    );
  }
  const names = await loadProfileNames(auth.db, [auth.userId]);
  return NextResponse.json({
    ok: true,
    live: true,
    role,
    userId: auth.userId,
    displayName: names.get(auth.userId) ?? (role === "parent" ? "Parent" : "Your child"),
    familyGroupId: family.id,
    channel: familyCallChannel(family.id),
  });
}
