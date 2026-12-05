import { NextRequest, NextResponse } from "next/server";
import { detectSchoolAccess } from "@/lib/school";
import { findSchoolByEmail, getMySchoolMembership } from "@/lib/schoolSupabase";

/**
 * POST /api/school/detect { email, userId? }
 *
 * Automatic school email domain detection: matches the email's domain
 * against the registered schools table and returns where the user
 * lands — the Custom School Student Version, /school-admin (teacher /
 * staff), or the standard Free/Scholar app. Unregistered domains get
 * route "standard" with the manual School Access / Pilot Code backup.
 * No school is ever invented here: a null match is an honest null.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const email = typeof body?.email === "string" ? body.email : "";
    const userId = typeof body?.userId === "string" ? body.userId : null;
    const school = await findSchoolByEmail(email);
    if (!school) {
      return NextResponse.json({
        matched: false,
        school: null,
        role: null,
        route: "standard",
      });
    }
    let role = null;
    if (userId) {
      const membership = await getMySchoolMembership(school.id, userId);
      role = membership?.status === "approved" ? membership.role : null;
    }
    const access = detectSchoolAccess(email, [school], role ?? undefined);
    return NextResponse.json(access);
  } catch {
    return NextResponse.json({ error: "Could not check the school domain." }, { status: 500 });
  }
}
