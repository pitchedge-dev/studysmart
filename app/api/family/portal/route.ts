import { NextRequest, NextResponse } from "next/server";
import {
  requireFamilyAuth,
  loadFamilyForUser,
  loadChildPermissions,
  loadProfileNames,
  loadChildActivity,
} from "@/lib/familyServer";
import {
  familyRoleOf,
  linkedChildren,
  parseShareCodeRequest,
  computeFamilyQuests,
  questStarsForChild,
  sortLeaderboard,
} from "@/lib/familyPortal";

export const maxDuration = 30;

/**
 * GET /api/family/portal — everything the Parent Portal renders, in
 * one parent-validated payload: seats/codes, linked children with
 * real activity + permissions, share-code requests, quests and the
 * leaderboard (all computed from real rows — see lib/familyServer).
 * A child account gets role:"child" and no other member's data.
 */
export async function GET(req: NextRequest) {
  const auth = await requireFamilyAuth(req);
  if (!auth.ok) {
    return NextResponse.json({ ok: false, message: auth.message }, { status: auth.status });
  }
  const { live, family } = await loadFamilyForUser(auth.db, auth.userId);
  if (!live) {
    return NextResponse.json({
      ok: true,
      live: false,
      message: "Family tables are not live yet — the Parent Portal switches on once the family database update is applied.",
    });
  }
  if (!family) {
    return NextResponse.json({
      ok: true,
      live: true,
      role: null,
      message: "This account is not linked to a family yet. Enter a parent code (FAM-PAR-…) when you sign up, or ask the family owner to share one with you.",
    });
  }
  const role = familyRoleOf(family, auth.userId);
  if (role !== "parent") {
    return NextResponse.json({
      ok: true,
      live: true,
      role,
      message: "This is a child account — the Parent Portal is for the parent seats on your family plan.",
    });
  }

  const children = linkedChildren(family);
  const seatUserIds = family.seats.map((s) => s.userId).filter(Boolean) as string[];
  const names = await loadProfileNames(auth.db, seatUserIds);
  const now = new Date();

  const childPayloads = await Promise.all(
    children.map(async (seat) => {
      const userId = seat.userId as string;
      const name = names.get(userId) ?? seat.label;
      const [activity, permissions] = await Promise.all([
        loadChildActivity(auth.db, userId, name, now),
        loadChildPermissions(auth.db, userId),
      ]);
      return { seatId: seat.id, seatLabel: seat.label, activity, permissions };
    })
  );

  const { data: requestRows } = await auth.db
    .from("share_code_requests")
    .select("*")
    .eq("family_group_id", family.id)
    .order("created_at", { ascending: false })
    .limit(20);

  const questInputs = childPayloads.map((c) => ({
    focusMinutes: c.activity.focusMinutesWeek,
    week: c.activity.week,
  }));
  const quests = computeFamilyQuests(questInputs);
  const leaderboard = sortLeaderboard(
    childPayloads.map((c, i) => ({
      userId: c.activity.userId,
      name: c.activity.name,
      streak: c.activity.streak,
      questionsAnswered: c.activity.week.questionsAnswered,
      questStars: questStarsForChild(questInputs[i]),
    }))
  );

  return NextResponse.json({
    ok: true,
    live: true,
    role,
    family: {
      id: family.id,
      referralCode: family.referralCode,
      seats: family.seats.map((s) => ({
        id: s.id,
        kind: s.kind,
        label: s.label,
        code: s.code,
        userId: s.userId,
        name: s.userId ? names.get(s.userId) ?? null : null,
        linked: Boolean(s.userId),
      })),
    },
    children: childPayloads,
    shareRequests: (requestRows ?? []).map((r) =>
      parseShareCodeRequest(r as Record<string, unknown>)
    ),
    quests,
    leaderboard,
    // Honest data caveat: without the service key, RLS scopes child
    // rows to the child, so stats may read empty here.
    statsNote: auth.serviceRole
      ? null
      : "Child activity may look empty until the server key is configured — numbers are never guessed.",
    emailConfigured: Boolean(
      process.env.RESEND_API_KEY &&
        (process.env.RESEND_FROM_EMAIL || process.env.OUTREACH_FROM_EMAIL)
    ),
  });
}
