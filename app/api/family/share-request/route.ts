import { NextRequest, NextResponse } from "next/server";
import { requireFamilyAuth, loadFamilyForUser } from "@/lib/familyServer";
import {
  familyRoleOf,
  pickShareableCode,
  isFamilyTableMissing,
} from "@/lib/familyPortal";

export const maxDuration = 30;

/**
 * POST /api/family/share-request { recipientName, recipientEmail }
 * Student "Share a Code": a linked family CHILD asks to share the
 * family's spare (unused) seat code. Nothing is shared yet — a
 * parent must approve in the Parent Portal (share-approve route).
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
  const recipientName = typeof body.recipientName === "string" ? body.recipientName.trim().slice(0, 80) : "";
  const recipientEmail = typeof body.recipientEmail === "string" ? body.recipientEmail.trim().toLowerCase().slice(0, 200) : "";
  if (!recipientName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail)) {
    return NextResponse.json({ ok: false, message: "Add their name and a real email address." }, { status: 400 });
  }

  const { live, family } = await loadFamilyForUser(auth.db, auth.userId);
  if (!live) {
    return NextResponse.json({ ok: false, live: false, message: "Family tables are not live yet — code sharing switches on once the family database update is applied." });
  }
  if (!family || familyRoleOf(family, auth.userId) !== "child") {
    return NextResponse.json(
      { ok: false, message: "Only a child on a family plan can ask to share a code." },
      { status: 403 }
    );
  }
  const spare = pickShareableCode(family, auth.userId);
  if (!spare?.code) {
    return NextResponse.json({
      ok: false,
      message: "Every seat on your family plan is taken — there is no spare code to share right now.",
    });
  }

  const { error } = await auth.db.from("share_code_requests").insert({
    family_group_id: family.id,
    child_user_id: auth.userId,
    code: spare.code,
    recipient_name: recipientName,
    recipient_email: recipientEmail,
    status: "pending",
  });
  if (error) {
    if (isFamilyTableMissing(error)) {
      return NextResponse.json({ ok: false, live: false, message: "Family tables are not live yet — code sharing switches on once the family database update is applied." });
    }
    return NextResponse.json({ ok: false, message: "Could not send the request — try again in a moment." }, { status: 500 });
  }
  return NextResponse.json({
    ok: true,
    message: `Request sent — a parent needs to approve it in the Parent Portal before ${recipientName} gets the code.`,
  });
}
