import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServiceRole } from "@/lib/supabase";
import { classCodeFromName, normalizeClassCode } from "@/lib/classCodes";
import type { SchoolRole } from "@/lib/school";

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
 * If SUPABASE_SERVICE_ROLE_KEY is unset, every call fails honestly
 * with 503 — never a fake success.
 */

export const dynamic = "force-dynamic";

type Caller = { userId: string; schoolId: string; role: SchoolRole };

async function authenticateCaller(
  req: NextRequest
): Promise<
  | { ok: true; caller: Caller }
  | { ok: false; status: number; error: string }
> {
  const sb = getSupabaseServiceRole();
  if (!sb) {
    return {
      ok: false,
      status: 503,
      error:
        "Class codes aren't wired up yet — SUPABASE_SERVICE_ROLE_KEY isn't set in the environment.",
    };
  }
  const header = req.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ")
    ? header.slice("Bearer ".length).trim()
    : "";
  if (!token) {
    return {
      ok: false,
      status: 401,
      error: "Sign in again — no session token was sent.",
    };
  }
  const { data, error } = await sb.auth.getUser(token);
  if (error || !data?.user) {
    return {
      ok: false,
      status: 401,
      error: "That session isn't valid any more — sign in again.",
    };
  }
  const userId = data.user.id;
  // A user can in theory belong to more than one school; the most
  // recent approved membership is the school they act for here.
  const { data: membership, error: mErr } = await sb
    .from("school_memberships")
    .select("school_id, role")
    .eq("user_id", userId)
    .eq("status", "approved")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (mErr || !membership) {
    return {
      ok: false,
      status: 403,
      error: "You don't belong to a school yet — join your school first.",
    };
  }
  return {
    ok: true,
    caller: {
      userId,
      schoolId: (membership as { school_id: string }).school_id,
      role: (membership as { role: string }).role as SchoolRole,
    },
  };
}

export async function POST(req: NextRequest) {
  const auth = await authenticateCaller(req);
  if (!auth.ok) {
    return NextResponse.json(
      { ok: false, error: auth.error },
      { status: auth.status }
    );
  }
  const { caller } = auth;
  if (caller.role !== "teacher" && caller.role !== "school_admin") {
    return NextResponse.json(
      { ok: false, error: "Only your school's teachers or admin can create class codes." },
      { status: 403 }
    );
  }
  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Request body must be JSON." },
      { status: 400 }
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
        { status: 400 }
      );
    }
    baseCode = code;
    displayName = rawName;
  } else {
    return NextResponse.json(
      { ok: false, error: "Give the class code a name, or ask for an automatic one." },
      { status: 400 }
    );
  }

  const sb = getSupabaseServiceRole();
  if (!sb) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Class codes aren't wired up yet — SUPABASE_SERVICE_ROLE_KEY isn't set in the environment.",
      },
      { status: 503 }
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
        { status: 400 }
      );
    }
    const { data, error } = await sb
      .from("class_codes")
      .insert({
        school_id: caller.schoolId,
        teacher_id: caller.userId,
        code: candidate,
        name: auto ? candidate : displayName,
      })
      .select("id, code, name")
      .single();
    if (!error && data) {
      return NextResponse.json({
        ok: true,
        id: (data as { id: string }).id,
        code: (data as { code: string }).code,
        name: (data as { name: string }).name,
      });
    }
    // Unique violation → the code is taken at this school; try the
    // next suffix. Any other error is real and reported honestly.
    // A missing table (migration 0038 not applied yet) surfaces
    // here too — the message says so instead of failing silently.
    if (error && /duplicate key|unique constraint/i.test(error.message)) {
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
      { status: 500 }
    );
  }
  return NextResponse.json(
    {
      ok: false,
      error:
        "Could not find a free code after 20 tries — try a different name.",
    },
    { status: 409 }
  );
}
