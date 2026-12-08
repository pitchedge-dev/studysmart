import { NextRequest, NextResponse } from "next/server";
import { detectSchoolAccess, isSchoolPlanActive, type SchoolDetectResult } from "@/lib/school";
import {
  findSchoolByEmail,
  findSchoolById,
  getMySchoolMembership,
} from "@/lib/schoolSupabase";
import { isOnboardingRole } from "@/lib/roleCodes";
import {
  effectiveSchoolRole,
  routeForOnboardedSchool,
} from "@/lib/onboarding";

/**
 * POST /api/school/detect { email, userId?, accessToken?, schoolId?, onboardingRole? }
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
 * Wave 11 (Dec 6 2026): the caller may pass an explicit schoolId —
 * the school the user joined with at onboarding — plus the
 * onboarding role they verified with. That path loads THAT school,
 * never the domain match, so a user whose email domain does not
 * match their school's domain still lands in the right place, and
 * an individual learner (no schoolId) never reaches this route at
 * all — the home page does not call it for them. The route comes
 * from the membership role when one exists, else the onboarding
 * role: student → school-student, teacher → /school-admin,
 * administration → /school-admin/executive, tech_department →
 * /school-admin/tech. An unknown schoolId is an honest
 * "standard", never a guessed school.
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
 *
 * Wave 15 Job 1 (access security rule): a matched school whose plan
 * is NOT active — expired 30-day pilot, past_due / cancelled
 * subscription — returns matched: false / route "standard", exactly
 * like an unregistered domain. A school-style email alone never
 * grants school access; see lib/googleSchoolAccess.ts.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const email = typeof body?.email === "string" ? body.email : "";
    const userId = typeof body?.userId === "string" ? body.userId : null;
    const accessToken =
      typeof body?.accessToken === "string" ? body.accessToken : null;
    // Wave 11: explicit school from onboarding (see header).
    const schoolId =
      typeof body?.schoolId === "string" && body.schoolId.trim() !== ""
        ? body.schoolId.trim()
        : null;
    const onboardingRole = isOnboardingRole(body?.onboardingRole)
      ? body.onboardingRole
      : null;

    if (schoolId) {
      const school = await findSchoolById(schoolId, accessToken);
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
      // Wave 15 Job 1 — ACCESS SECURITY RULE: an onboarded school
      // whose plan is not active any more (expired 30-day pilot,
      // lapsed subscription) grants nothing. The user keeps their
      // membership row, but routes to the standard Free/Scholar app
      // until the school renews — a domain/code match from before
      // the expiry must never keep the portals open.
      if (!isSchoolPlanActive(school)) {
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
      if (
        membership &&
        membership.role !== "student" &&
        membership.status === "rejected"
      ) {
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
      // The role is the membership role when one exists, else the
      // onboarding role mapped to membership level — never a guess.
      const role = effectiveSchoolRole(
        membership?.role ?? null,
        onboardingRole
      );
      const out: SchoolDetectResult = {
        matched: true,
        school,
        role,
        membershipStatus: membership?.status ?? null,
        hasMembership: membership !== null,
        route: routeForOnboardedSchool(
          membership?.role ?? null,
          onboardingRole
        ),
      };
      return NextResponse.json(out);
    }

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
    // Wave 15 Job 1 — ACCESS SECURITY RULE: a domain match on a
    // school whose plan is not active (expired pilot, lapsed
    // subscription) is not a match at all. The email domain alone
    // never grants school access — see lib/googleSchoolAccess.ts.
    if (!isSchoolPlanActive(school)) {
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
