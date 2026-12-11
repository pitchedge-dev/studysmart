import { NextRequest, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  getSupabaseServiceRole,
  getSupabaseWithToken,
} from "@/lib/supabase";
import { classCodeFromName, normalizeClassCode } from "@/lib/classCodes";
import type { SchoolRole } from "@/lib/school";
import {
  lookupApprovedMembership,
  resolveClassesCaller,
  type ClassesCaller,
} from "@/lib/classCodesServer";

/**
 * POST /api/classes/create { name?: string; auto?: boolean }
 *
 * Creates a class code for the caller's own school. Caller auth is
 * a Bearer session token; the school comes from the caller's
 * membership, NEVER from the request body. Only approved teachers
 * and school_admins may create codes.
 *
 * - { auto: true } issues the initial code: name "CLASS-1".
 * - { name: "Algebra P2" } → code "ALGEBRA-P2" (classCodeFromName).
 * - On collision the server appends -2, -3, … (up to 20 tries) and
 *   reports the code actually issued — the client shows that code,
 *   never the requested one.
 * - Codes are join keys, not secrets (migration 0038).
 *
 * Wave 13 Fix 2: the caller is resolved through the signed-in
 * user's OWN client first (lib/classCodesServer.ts) — a lookup
 * error is a 500, never folded into "you don't belong". The INSERT
 * runs through the service role when it is available, and through
 * the signed-in user's own client otherwise (migration 0045: an
 * approved teacher/admin may insert a code for their own school,
 * with teacher_id = themselves) — so creating a code no longer
 * depends on the Preview service key either. A permission error
 * from the service insert falls back to the user's client before
 * anything is reported.
 */

export const dynamic = "force-dynamic";

type Caller = { userId: string; schoolId: string; role: SchoolRole };

function bearerToken(req: NextRequest): string | null {
  const header = req.headers.get("authorization") ?? "";
  if (!header.startsWith("Bearer ")) return null;
  const token = header.slice("Bearer ".length).trim();
  return token === "" ? null : token;
}

async function authenticateCaller(
  req: NextRequest,
  requestedSchoolId: string | null,
): Promise<
  | {
      ok: true;
      caller: Caller;
      userClient: SupabaseClient;
      service: SupabaseClient | null;
    }
  | { ok: false; status: number; error: string }
> {
  const token = bearerToken(req);
  const userClient = getSupabaseWithToken(token);
  if (!userClient) {
    return {
      ok: false,
      status: 503,
      error: "Class codes aren't set up yet — the server isn't configured.",
    };
  }
  const service = getSupabaseServiceRole();
  const resolved: ClassesCaller = await resolveClassesCaller({
    token,
    getUserId: async (t) => {
      const { data, error } = await userClient.auth.getUser(t);
      return error || !data?.user ? null : data.user.id;
    },
    lookupMembership: (userId) =>
      lookupApprovedMembership(userClient, userId, requestedSchoolId),
    lookupMembershipViaService: service
      ? (userId) => lookupApprovedMembership(service, userId, requestedSchoolId)
      : undefined,
  });
  if (!resolved.ok) {
    return { ok: false, status: resolved.status, error: resolved.error };
  }
  return {
    ok: true,
    caller: {
      userId: resolved.userId,
      schoolId: resolved.schoolId,
      role: resolved.role,
    },
    userClient,
    service,
  };
}

/** Insert one class-code row: service role first (full privilege),
 *  the signed-in user's own client on a permission error or when
 *  no service key is configured (migration 0045). A unique
 *  violation is reported as one (the collision loop retries with
 *  the next suffix); any other error is real and reported honestly. */
async function insertClassCode(
  service: SupabaseClient | null,
  userClient: SupabaseClient,
  row: { school_id: string; teacher_id: string; code: string; name: string },
): Promise<{
  data: { id: string; code: string; name: string } | null;
  error: { message?: string } | null;
}> {
  const attempt = async (client: SupabaseClient) =>
    client
      .from("class_codes")
      .insert(row)
      .select("id, code, name")
      .single();
  if (service) {
    const viaService = await attempt(service);
    if (!viaService.error && viaService.data) {
      return {
        data: viaService.data as { id: string; code: string; name: string },
        error: null,
      };
    }
    // A plain local: the builder's correlated data/error union
    // narrows to never in the fall-through below if read directly.
    const serviceError: { message?: string } | null =
      viaService.error ?? null;
    // A unique violation is a collision, not a client problem —
    // report it so the loop retries. Anything else (e.g. a bad
    // service key failing with 42501) falls through to the user's
    // own client before anything is reported.
    if (
      serviceError &&
      /duplicate key|unique constraint/i.test(serviceError.message ?? "")
    ) {
      return { data: null, error: serviceError };
    }
    if (serviceError) {
      const viaUser = await attempt(userClient);
      if (!viaUser.error && viaUser.data) {
        return {
          data: viaUser.data as { id: string; code: string; name: string },
          error: null,
        };
      }
      return { data: null, error: viaUser.error ?? serviceError };
    }
    // No error and no row — "No row returned" upstream.
    return { data: null, error: null };
  }
  const viaUser = await attempt(userClient);
  if (!viaUser.error && viaUser.data) {
    return {
      data: viaUser.data as { id: string; code: string; name: string },
      error: null,
    };
  }
  return { data: null, error: viaUser.error };
}

export async function POST(req: NextRequest) {
  // Wave 35 Job D: the body is read first so the panel's schoolId
  // can scope the membership check (see /api/classes/list — a code
  // must be created in the school whose panel created it, not the
  // caller's most-recent-membership school).
  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Request body must be JSON." },
      { status: 400 },
    );
  }
  const requestedSchoolId =
    typeof body.schoolId === "string" && body.schoolId.trim()
      ? body.schoolId.trim()
      : null;
  const auth = await authenticateCaller(req, requestedSchoolId);
  if (!auth.ok) {
    return NextResponse.json(
      { ok: false, error: auth.error },
      { status: auth.status },
    );
  }
  const { caller, userClient, service } = auth;
  if (caller.role !== "teacher" && caller.role !== "school_admin") {
    return NextResponse.json(
      { ok: false, error: "Only your school's teachers or admin can create class codes." },
      { status: 403 },
    );
  }
  const auto = body.auto === true;
  const rawName = typeof body.name === "string" ? body.name.trim() : "";
  let baseCode: string;
  let displayName: string;
  if (auto) {
    baseCode = "CLASS-1";
    displayName = "CLASS-1";
  } else if (rawName) {
    const code = classCodeFromName(rawName);
    if (!code) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "That name can't become a class code — use letters and numbers, e.g. ALGEBRA-P2. Codes are 3–24 characters of A–Z, 0–9 and hyphens.",
        },
        { status: 400 },
      );
    }
    baseCode = code;
    displayName = rawName;
  } else {
    return NextResponse.json(
      { ok: false, error: "Give the class code a name, or ask for an automatic one." },
      { status: 400 },
    );
  }

  // Collision handling: try the base code, then base-2, base-3, …
  // (the unique index is (school_id, code) — collisions are
  // per-school). The name shown for an auto code follows the code
  // actually issued; a teacher-named code keeps the typed name.
  for (let attempt = 0; attempt < 20; attempt++) {
    const candidate = attempt === 0 ? baseCode : `${baseCode}-${attempt + 1}`;
    if (!normalizeClassCode(candidate)) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "That name is too long to disambiguate — shorten it and try again.",
        },
        { status: 400 },
      );
    }
    const { data, error } = await insertClassCode(service, userClient, {
      school_id: caller.schoolId,
      teacher_id: caller.userId,
      code: candidate,
      name: auto ? candidate : displayName,
    });
    if (!error && data) {
      return NextResponse.json({
        ok: true,
        id: data.id,
        code: data.code,
        name: data.name,
      });
    }
    // Unique violation → the code is taken at this school; try the
    // next suffix. Any other error is real and reported honestly.
    // A missing table (migration 0038 not applied yet) surfaces
    // here too — the message says so instead of failing silently.
    if (error && /duplicate key|unique constraint/i.test(error.message ?? "")) {
      continue;
    }
    return NextResponse.json(
      {
        ok: false,
        error:
          /relation .* does not exist/i.test(error?.message ?? "")
            ? "Class codes aren't set up yet — migration 0038 must be applied in Supabase."
            : "Couldn't create that class code.",
        detail: error?.message ?? "No row returned.",
      },
      { status: 500 },
    );
  }
  return NextResponse.json(
    {
      ok: false,
      error:
        "Could not find a free code after 20 tries — try a different name.",
    },
    { status: 409 },
  );
}
