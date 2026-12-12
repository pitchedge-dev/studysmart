import { NextRequest, NextResponse } from "next/server";
import { requireFamilyAuth, loadFamilyForUser } from "@/lib/familyServer";
import {
  familyRoleOf,
  seatForCode,
  parseShareCodeRequest,
  connectLink,
  isFamilyTableMissing,
} from "@/lib/familyPortal";

export const maxDuration = 30;

/**
 * POST /api/family/share-approve { requestId, action: "approve"|"decline" }
 * Parent-only. Approve: if an account with the recipient email
 * already exists (looked up via the service-role auth admin API),
 * the seat code binds to that account immediately; otherwise the
 * request is marked approved and the parent gets an invite link to
 * copy. An invite email is sent ONLY when Resend is configured
 * (RESEND_API_KEY + a from address) — otherwise the response says
 * so honestly and the copy-link path is the delivery method.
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
  const requestId = typeof body.requestId === "string" ? body.requestId : "";
  const action = body.action === "decline" ? "decline" : "approve";
  if (!requestId) {
    return NextResponse.json({ ok: false, message: "Bad request." }, { status: 400 });
  }

  const { live, family } = await loadFamilyForUser(auth.db, auth.userId);
  if (!live) {
    return NextResponse.json({ ok: false, live: false, message: "Family tables are not live yet." });
  }
  if (!family || familyRoleOf(family, auth.userId) !== "parent") {
    return NextResponse.json(
      { ok: false, message: "Only a parent on this family plan can approve code sharing." },
      { status: 403 }
    );
  }

  const { data: rows, error: readError } = await auth.db
    .from("share_code_requests")
    .select("*")
    .eq("id", requestId)
    .eq("family_group_id", family.id)
    .limit(1);
  if (readError && isFamilyTableMissing(readError)) {
    return NextResponse.json({ ok: false, live: false, message: "Family tables are not live yet." });
  }
  const request = rows?.length
    ? parseShareCodeRequest(rows[0] as Record<string, unknown>)
    : null;
  if (!request) {
    return NextResponse.json({ ok: false, message: "That request was not found." }, { status: 404 });
  }
  if (request.status !== "pending") {
    return NextResponse.json({ ok: false, message: `That request was already ${request.status}.` });
  }

  if (action === "decline") {
    await auth.db
      .from("share_code_requests")
      .update({ status: "declined" })
      .eq("id", request.id);
    return NextResponse.json({ ok: true, status: "declined", message: "Request declined — the code was not shared." });
  }

  const seat = seatForCode(family, request.code);
  if (!seat) {
    return NextResponse.json({ ok: false, message: "That code is no longer on your family plan." });
  }
  if (seat.userId) {
    return NextResponse.json({ ok: false, message: "That seat is already taken — the code cannot be shared again." });
  }

  const origin = new URL(req.url).origin;
  const inviteLink = connectLink(origin, request.code);

  // Bind immediately if the recipient already has an account.
  let boundUserId: string | null = null;
  if (auth.serviceRole) {
    try {
      // Paginated admin lookup by email (family scale is small).
      for (let page = 1; page <= 10 && !boundUserId; page++) {
        const { data } = await auth.db.auth.admin.listUsers({ page, perPage: 200 });
        const users = data?.users ?? [];
        const hit = users.find(
          (u) => (u.email ?? "").toLowerCase() === request.recipientEmail.toLowerCase()
        );
        if (hit) boundUserId = hit.id;
        if (users.length < 200) break;
      }
    } catch {
      boundUserId = null; // fall through to the invite-link path
    }
  }

  let bound = false;
  if (boundUserId) {
    let { error } = await auth.db
      .from("family_groups")
      .update({ [seat.userColumn]: boundUserId })
      .eq("id", family.id);
    if (error && /column/i.test(error.message ?? "")) {
      ({ error } = await auth.db
        .from("family_groups")
        .update({ [seat.userColumnAlt]: boundUserId })
        .eq("id", family.id));
    }
    bound = !error;
  }

  await auth.db
    .from("share_code_requests")
    .update({ status: "approved" })
    .eq("id", request.id);

  // Invite email only when a sender is really configured.
  let emailSent = false;
  const resendKey = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM_EMAIL || process.env.OUTREACH_FROM_EMAIL;
  if (resendKey && from && !bound) {
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from,
          to: [request.recipientEmail],
          subject: "You've been invited to a StudySMART family plan",
          text: `Hi ${request.recipientName},\n\nA parent approved sharing a StudySMART family code with you.\n\nYour code: ${request.code}\nJoin here: ${inviteLink}\n\nCreate your account (or sign in) and enter the code to join the family plan.`,
        }),
      });
      emailSent = res.ok;
    } catch {
      emailSent = false;
    }
  }

  return NextResponse.json({
    ok: true,
    status: "approved",
    bound,
    emailSent,
    inviteLink,
    message: bound
      ? `Approved — ${request.recipientName}'s existing account is now linked to the ${seat.label} seat.`
      : emailSent
        ? `Approved — an invite email with the code was sent to ${request.recipientEmail}.`
        : `Approved — email sending is not set up yet, so copy the invite link below and send it to ${request.recipientName} yourself.`,
  });
}
