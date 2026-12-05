import { NextRequest, NextResponse } from "next/server";
import { detectSchoolAccess, type SchoolDetectResult } from "@/lib/school";
import { findSchoolByEmail, getMySchoolMembership } from "@/lib/schoolSupabase";

/**
 * POST /api/school/detect { email, userId?, accessToken? }
 *
 * Automatic school email domain detection — the sign-in flow's source
 * of truth. Matches the email's domain against the registered schools
 * table AND the extra domains in schools_domains (multi-domain aware
 * via findSchoolByEmail) and returns where the user lands — the
 * Custom School Student Version, /school-admin (teacher / staff), or
 * the standard Free/Scholar app. Unregistered domains get route
 * "standard" with the manual School Access / Pilot Code backup.
 * No school is ever invented here: a null match is an honest null.
 *
 * The caller's access token is required for a real lookup: this route
 * runs server-side with no session of its own, and the schools /
 * memberships select policies need auth.uid() — without the token
 * every read would silently return nothing. Callers that omit it get
 * the honest "standard" answer, not an error.
 *
 * Pending teachers route to /school-admin too (that page shows the
 * "waiting for approval" state); a rejected teacher/admin request
 * stays on "standard" (the /school-admin page itself tells them the
 * request was declined if they visit it).
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const email = typeof body?.email === "string" ? body.email : "";
    const userId = typeof body?.userId === "string" ? body.userId : null;
    const accessToken =
      typeof body?.accessToken === "string" ? body.accessToken : null;
    const school = await findSchoolByEmail(email, accessToken);
    if (!school) {
      const out: SchoolDetectResult = {
        matched: false,
        school: null,
        role: null,
        membershipStatus: null,
        hasMembership: false,
        route: "standard",
      };
      return NextResponse.json(out);
    }
    const membership = userId
      ? await getMySchoolMembership(school.id, userId, accessToken)
      : null;
    if (membership && membership.role !== "student" && membership.status === "rejected") {
      const out: SchoolDetectResult = {
        matched: true,
        school,
        role: membership.role,
        membershipStatus: "rejected",
        hasMembership: true,
        route: "standard",
      };
      return NextResponse.json(out);
    }
    const access = detectSchoolAccess(email, [school], membership?.role ?? "student");
    const out: SchoolDetectResult = {
      matched: true,
      school,
      role: access.role,
      membershipStatus: membership?.status ?? null,
      hasMembership: membership !== null,
      route: access.route,
    };
    return NextResponse.json(out);
  } catch {
    return NextResponse.json({ error: "Could not check the school domain." }, { status: 500 });
  }
}
