import { NextRequest, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  getSupabaseServiceRole,
  getSupabaseWithToken,
  isRlsDenied,
  isRpcFunctionMissing,
} from "@/lib/supabase";
import type { OnboardingRole } from "@/lib/roleCodes";
import {
  createMembershipForVerifiedCode,
  membershipFailureMessage,
  type MembershipDirectStore,
  type MembershipFailureReason,
  type MembershipRpcCaller,
} from "@/lib/membershipForVerifiedCode";
import {
  restoreOnboardingAfterRefusedJoin,
  saveOnboardingWithProfileRepair,
  type OnboardingCompleteStore,
  type OnboardingProfileValues,
  type PreviousOnboardingColumns,
} from "@/lib/onboarding";

/**
 * POST /api/onboarding/complete { individual?, schoolId?, role?, ownerBypass? }
 *
 * Records that the signed-in user finished onboarding, on their own
 * profiles row: onboarding_completed=true plus the school + role
 * they joined with (migration 0037). One of two paths:
 *   - individual: { individual: true } → no school, no role.
 *   - school:    { schoolId, role } → the school must exist in the
 *     schools table and the role must be one of the four onboarding
 *     roles. The owner path is { schoolId: null, role,
 *     ownerBypass: true } — the owner bypass verified by
 *     /api/onboarding/verify-role-code has no school, so the role
 *     is recorded with no school.
 *
 * The caller is authenticated the established way (see
 * app/api/checkout/route.ts): the Supabase access token rides as
 * `Authorization: Bearer <token>` (the wizard sends it via
 * lib/authedFetch.ts) and the user is resolved with
 * getSupabaseWithToken(token).auth.getUser(token). The write itself
 * goes through that same signed-in user's client FIRST — RLS lets
 * a user create/update their own profiles row (migrations
 * 0001/0013) — so onboarding saves with NO service key at all.
 * The service-role client is only a fallback when the user's own
 * client is denied by RLS (detected specifically via isRlsDenied
 * in lib/supabase.ts), never the primary: the Dec 7 preview
 * re-test showed the old service-key-only write 503ing when the
 * hand-typed key was missing, and this route no longer depends
 * on it.
 *
 * The school check is the same idea (Wave 12): the SECURITY
 * DEFINER function school_exists(p_school_id) (migration 0042)
 * first; a direct schools select through the signed-in client
 * second (RLS "Signed-in users can read schools", migration
 * 0016); the service role last. A schoolId that is not a UUID at
 * all is "not recognised" — an invented id is refused here, never
 * trusted — while a lookup that genuinely cannot run is a 503
 * that names the failure ("the school couldn't be confirmed").
 *
 * This route does NOT create school membership rows on its own
 * initiative. It DOES create exactly one, best-effort, when the
 * wizard sends the code it just verified (Wave 12): the code is
 * re-verified here via verify_school_role_code() (migration 0042)
 * and only then is create_school_membership_for_onboarding()
 * called. That is the only way administration / tech_department
 * users get a roster row — RLS 0016 forbids them self-inserting,
 * so the wizard's client-side join cannot do it for those roles
 * (student/teacher join client-side, and this call is then a
 * harmless idempotent backstop). Membership approval still stays
 * with the school-admin flow for anything this route does not
 * cover. A membership failure never fails onboarding — the code
 * verified, which is the real gate — it is reported as
 * membershipCreated: false plus membershipError, the exact reason
 * (Wave 13 Fix 1: the helper retries with the service-role client
 * first — migration 0044 — so a grant problem on the
 * authenticated-client call no longer strands an admin/tech user
 * with a bare false and no diagnosis).
 *
 * Wave 32 Job B — the ONE exception to "a membership failure
 * never fails onboarding" is the pilot teacher seat cap, and it
 * is an exception about the PROFILE, not the response: the route
 * still returns { ok: true, membershipCreated: false,
 * membershipError } (the wizard depends on that shape — its
 * success screen shows the exact cap message), but a cap refusal
 * must not leave the profile claiming a role the user never
 * joined. The profile save runs before the membership attempt,
 * so on a cap the pre-call onboarding columns are restored
 * (lib/onboarding.ts restoreOnboardingAfterRefusedJoin): a
 * finished onboarding goes back to its exact pre-call columns,
 * so the version badge stays Free, the welcome popup's gate
 * stays open, and the user can retry the join from the popup
 * once a seat frees. Wave 33 Job B extends the same restore to
 * a FRESH wizard onboarding — its pre-call columns are
 * incomplete with no school and no role, so restoring them keeps
 * the badge Free and the popup gate open there too; the wizard
 * itself stays on its code step with the cap message (it never
 * reaches its success screen on a cap), so restoring to
 * incomplete does not loop it. The response also carries
 * membershipReason — the machine-readable failure reason — so
 * the popup / Account modal (lib/roleCodeEntry.ts) and the
 * wizard can tell a cap refusal (failed join: show the message,
 * stay put, do not route) from a soft roster failure (code
 * verified, portal open).
 *
 * Response: { ok: true } or { ok: false, reason }. Malformed JSON
 * is a 400; a missing/invalid token is a 401; a school that cannot
 * be confirmed or a save that cannot run is a 503 with a reason
 * that names why. Every other honest failure is HTTP 200 with
 * { ok: false, reason } so the wizard can show it inline.
 */

export const dynamic = "force-dynamic";

const ONBOARDING_ROLES: OnboardingRole[] = [
  "student",
  "teacher",
  "administration",
  "tech_department",
];

function isOnboardingRole(value: unknown): value is OnboardingRole {
  return (
    typeof value === "string" &&
    (ONBOARDING_ROLES as string[]).includes(value)
  );
}

function bearerToken(req: NextRequest): string | null {
  const auth = req.headers.get("authorization") ?? "";
  return /^Bearer\s+(.+)$/i.exec(auth)?.[1]?.trim() ?? null;
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Confirm a school id really exists — RPC first (migration 0042),
 * direct select through the signed-in client second, service role
 * last. "found" / "not-found" are definitive answers; only
 * "lookup-failed" means the check genuinely could not run (every
 * path errored, or there is no service key to fall back to).
 */
async function confirmSchoolExists(
  authed: SupabaseClient,
  schoolId: string
): Promise<"found" | "not-found" | "lookup-failed"> {
  // An invented id is not a school — refuse it here, before any
  // query has to fail casting it to uuid.
  if (!UUID_RE.test(schoolId)) return "not-found";

  // 1. The school_exists() RPC — no service key needed.
  const rpc = await authed.rpc("school_exists", { p_school_id: schoolId });
  if (!rpc.error) return rpc.data === true ? "found" : "not-found";
  if (!isRpcFunctionMissing(rpc.error)) {
    // The function exists but the call failed — the direct select
    // below may still work, so fall through instead of failing.
    console.error(
      "[onboarding/complete] school_exists rpc failed:",
      rpc.error.message
    );
  }

  // 2. Direct select — RLS "Signed-in users can read schools"
  // (migration 0016) allows the signed-in user's own client.
  const { data, error } = await authed
    .from("schools")
    .select("id")
    .eq("id", schoolId)
    .maybeSingle();
  if (!error) return data ? "found" : "not-found";
  console.error("[onboarding/complete] school select failed:", error.message);

  // 3. Service-role lookup, last resort.
  const service = getSupabaseServiceRole();
  if (!service) return "lookup-failed";
  const viaService = await service
    .from("schools")
    .select("id")
    .eq("id", schoolId)
    .maybeSingle();
  if (viaService.error) {
    console.error(
      "[onboarding/complete] service-role school lookup failed:",
      viaService.error.message
    );
    return "lookup-failed";
  }
  return viaService.data ? "found" : "not-found";
}

/**
 * Adapt a real SupabaseClient to the minimal { rpc } surface the
 * membership helper takes (its rpc() returns a builder, not a
 * plain promise — the await here normalises it). The helper itself
 * lives in lib/membershipForVerifiedCode.ts so its branches are
 * unit-testable with fakes.
 */
function rpcCallerFor(client: SupabaseClient): MembershipRpcCaller {
  return {
    rpc: async (fn, args) => {
      const { data, error } = await client.rpc(fn, args);
      return { data, error };
    },
  };
}

/**
 * Wave 31 Job A — adapt the service-role client to the direct
 * membership-write surface (lib/membershipForVerifiedCode.ts
 * MembershipDirectStore): the third rung of the membership
 * ladder, used only when both RPC attempts failed. Plain table
 * reads/writes through the service role (which bypasses RLS),
 * so this rung does not depend on the
 * create_school_membership_for_onboarding function existing,
 * being granted, or succeeding — the Dec 10 re-test showed the
 * RPC returning membershipCreated: false for admin/principal/
 * tech joins while the profile save succeeded, and no row was
 * ever written for those roles. The helper calls this only
 * after re-verifying the code in-request, so it can only write
 * the row the verified code entitles the user to.
 */
function directStoreFor(client: SupabaseClient): MembershipDirectStore {
  return {
    insertMembership: async (row) => {
      const { error } = await client.from("school_memberships").insert({
        school_id: row.schoolId,
        user_id: row.userId,
        role: row.role,
        status: row.status,
      });
      if (!error) return { ok: true };
      return { ok: false, code: error.code, message: error.message };
    },
    readMembership: async (userId, schoolId) => {
      const { data, error } = await client
        .from("school_memberships")
        .select("role,status")
        .eq("school_id", schoolId)
        .eq("user_id", userId)
        .maybeSingle();
      if (error || !data) return null;
      const row = data as { role?: unknown; status?: unknown };
      if (typeof row.role !== "string" || typeof row.status !== "string") {
        return null;
      }
      return { role: row.role, status: row.status };
    },
    updateMembership: async (userId, schoolId, patch) => {
      const { error } = await client
        .from("school_memberships")
        .update({ role: patch.role, status: patch.status })
        .eq("school_id", schoolId)
        .eq("user_id", userId);
      if (!error) return { ok: true };
      return { ok: false, message: error.message };
    },
  };
}

/**
 * An OnboardingCompleteStore (lib/onboarding.ts) backed by one
 * Supabase client, plus a flag that reports whether any write was
 * denied by row-level security — the route retries with the
 * service role only in that case. The flag is set inside the
 * store closures, so it survives the repair helper's generic
 * failure reasons.
 */
function profileStoreFor(client: SupabaseClient): {
  store: OnboardingCompleteStore;
  rlsBlocked: () => boolean;
} {
  let blocked = false;
  const noteDenied = (error: { code?: string; message?: string } | null) => {
    if (isRlsDenied(error)) blocked = true;
  };
  const store: OnboardingCompleteStore = {
    updateOnboarding: async (userId, values) => {
      const { data, error } = await client
        .from("profiles")
        .update({
          onboarding_completed: values.onboarding_completed,
          onboarding_school_id: values.onboarding_school_id,
          onboarding_school_role: values.onboarding_school_role,
        })
        .eq("user_id", userId)
        .select("user_id")
        .maybeSingle();
      if (error) {
        noteDenied(error);
        if (
          error.code === "42703" ||
          /onboarding_/i.test(error.message ?? "")
        ) {
          return { status: "missing-columns" };
        }
        return { status: "error", message: error.message ?? "" };
      }
      return data ? { status: "updated" } : { status: "no-row" };
    },
    insertProfile: async (row) => {
      const { error } = await client
        .from("profiles")
        .insert(row)
        .select("user_id")
        .maybeSingle();
      if (!error) return { ok: true };
      noteDenied(error);
      return { ok: false, code: error.code, message: error.message };
    },
  };
  return { store, rlsBlocked: () => blocked };
}

/**
 * Wave 32 Job B — the onboarding columns as they stood BEFORE
 * this /complete call, so a teacher-seat-cap refusal can put
 * them back (restoreOnboardingAfterRefusedJoin). Null when there
 * is no profile row yet (a fresh wizard user) — the restore then
 * writes the fresh pre-call columns (incomplete, no school, no
 * role; Wave 33 Job B). "unknown" when the read itself failed:
 * the pre-call columns cannot be established, so the caller
 * skips the restore rather than risk clobbering a finished
 * onboarding it cannot see — the read and the save below run
 * seconds apart on the same client, so a read that fails while
 * the save succeeds is vanishingly unlikely, and the wizard
 * still shows the cap message and stays on the code step. A
 * narrow select (missing 0037 columns) reads as "unknown" the
 * same way; the save below reports that as missing-columns,
 * before any membership is attempted.
 */
async function readPreviousOnboarding(
  client: SupabaseClient,
  userId: string,
): Promise<PreviousOnboardingColumns | "unknown" | null> {
  const { data, error } = await client
    .from("profiles")
    .select(
      "onboarding_completed, onboarding_school_id, onboarding_school_role",
    )
    .eq("user_id", userId)
    .maybeSingle();
  if (error) return "unknown";
  if (!data) return null;
  const row = data as {
    onboarding_completed?: unknown;
    onboarding_school_id?: unknown;
    onboarding_school_role?: unknown;
  };
  return {
    completed: row.onboarding_completed === true,
    schoolId:
      typeof row.onboarding_school_id === "string"
        ? row.onboarding_school_id
        : null,
    role: isOnboardingRole(row.onboarding_school_role)
      ? row.onboarding_school_role
      : null,
  };
}

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { ok: false, reason: "Request body must be JSON." },
      { status: 400 }
    );
  }
  const individual = body?.individual === true;
  const schoolId =
    typeof body?.schoolId === "string" && body.schoolId.trim() !== ""
      ? body.schoolId.trim()
      : null;
  const role = body?.role ?? null;
  const ownerBypass = body?.ownerBypass === true;
  // The code the wizard just verified (optional): /complete
  // re-verifies it in-request and creates the membership row.
  // Never trusted on its own — a body without it simply creates
  // no row, and a code for another school/role is refused.
  const code =
    typeof body?.code === "string" && body.code.trim() !== ""
      ? body.code.trim()
      : null;

  // Authenticate the caller first: no token, or a token that does
  // not resolve to a user, completes nobody's onboarding.
  const token = bearerToken(req);
  if (!token) {
    return NextResponse.json(
      {
        ok: false,
        reason: "Sign in first — onboarding needs a signed-in account.",
      },
      { status: 401 }
    );
  }
  const authed = getSupabaseWithToken(token);
  if (!authed) {
    return NextResponse.json(
      {
        ok: false,
        reason: "Accounts aren't set up yet — onboarding can't be saved.",
      },
      { status: 503 }
    );
  }
  const { data: userData, error: userError } =
    await authed.auth.getUser(token);
  const user = userData?.user;
  if (userError || !user) {
    return NextResponse.json(
      {
        ok: false,
        reason:
          "That sign-in isn't valid any more — sign in again and try once more.",
      },
      { status: 401 }
    );
  }

  // Validate the path: individual takes no school and no role; the
  // school path takes a school that exists plus a valid role; the
  // owner path takes a valid role with no school.
  if (individual) {
    if (schoolId || role !== null) {
      return NextResponse.json({
        ok: false,
        reason: "Pick either individual learning or a school — not both.",
      });
    }
  } else if (ownerBypass) {
    if (schoolId) {
      return NextResponse.json({
        ok: false,
        reason: "Pick either individual learning or a school — not both.",
      });
    }
    if (!isOnboardingRole(role)) {
      return NextResponse.json({
        ok: false,
        reason:
          "Pick a role first — Student, Teacher, Administration, or Tech Department.",
      });
    }
  } else {
    if (!schoolId) {
      return NextResponse.json({
        ok: false,
        reason: "Choose individual learning or enter a school code first.",
      });
    }
    if (!isOnboardingRole(role)) {
      return NextResponse.json({
        ok: false,
        reason:
          "Pick a role first — Student, Teacher, Administration, or Tech Department.",
      });
    }
  }

  // School path only: the school must really exist — a schoolId the
  // client invented is refused here, never trusted.
  if (!individual && !ownerBypass && schoolId) {
    const confirmed = await confirmSchoolExists(authed, schoolId);
    if (confirmed === "not-found") {
      return NextResponse.json({
        ok: false,
        reason:
          "That school isn't recognised — go back and check the code with your school.",
      });
    }
    if (confirmed === "lookup-failed") {
      return NextResponse.json(
        {
          ok: false,
          reason:
            "Onboarding can't be saved right now — the school couldn't be confirmed (the database lookup failed).",
        },
        { status: 503 }
      );
    }
  }

  // Wave 11: the update matches no row when the profile does not
  // exist yet — repair the profile first (insert id + user_id the
  // way lib/profileRepair.ts does) and retry the update; only fail
  // if both fail. A missing-column failure (migration 0037 not
  // applied live yet) is still the honest migration reason.
  //
  // Wave 12: the store runs on the signed-in user's own client
  // first (RLS permits their own profile row), so the save works
  // with no service key. Only an RLS denial retries with the
  // service role — and when there is no service key either, that
  // is a specific 503, not a generic retry message.
  const values: OnboardingProfileValues = {
    onboarding_completed: true,
    onboarding_school_id: individual || ownerBypass ? null : schoolId,
    onboarding_school_role: individual ? null : (role as OnboardingRole),
  };
  // Wave 32 Job B — the onboarding columns before this call, so
  // a teacher-seat-cap refusal below can put a finished
  // onboarding back the way it was (a failed re-join must not
  // rewrite it to a role the user never joined).
  const previousOnboarding = await readPreviousOnboarding(authed, user.id);
  const authedStore = profileStoreFor(authed);
  let result = await saveOnboardingWithProfileRepair(
    authedStore.store,
    user,
    values
  );
  // The store the save actually landed through — the cap restore
  // below writes through the same one (an RLS-denied authed
  // save retried through the service role must restore through
  // it too, or the restore is denied the same way).
  let savingStore = authedStore;
  if (!result.ok && authedStore.rlsBlocked()) {
    const service = getSupabaseServiceRole();
    if (!service) {
      return NextResponse.json(
        {
          ok: false,
          reason:
            "Onboarding can't be saved right now — the server isn't set up to save it yet.",
        },
        { status: 503 }
      );
    }
    const serviceStore = profileStoreFor(service);
    result = await saveOnboardingWithProfileRepair(
      serviceStore.store,
      user,
      values
    );
    savingStore = serviceStore;
  }
  if (!result.ok) {
    return NextResponse.json({
      ok: false,
      reason: result.reason,
    });
  }
  // School path with a just-verified code: create the membership
  // row (best-effort — a failure is reported, never fatal). This
  // is the only path that writes rows for administration /
  // tech_department, who cannot self-insert under RLS; for
  // student/teacher it is an idempotent backstop to the wizard's
  // client-side join. No code, no school, or the owner path:
  // nothing to create.
  //
  // Wave 13 Fix 1: the helper (lib/membershipForVerifiedCode.ts)
  // tries the signed-in user's own client first and retries with
  // the service-role client (migration 0044), and names the exact
  // failure reason when both fail — a bare false is what stranded
  // the Dec 7 admin with no diagnosis. The reason rides back as
  // membershipError so the wizard can show it verbatim; the
  // underlying detail is logged server-side only.
  //
  // Wave 31 Job A: the helper now has a third rung — when both
  // RPC attempts fail, the service-role client inserts the
  // membership row directly (directStoreFor above), so a broken
  // RPC function can no longer strand an administration /
  // tech_department user with no row. The Dec 10 re-test showed
  // the popup/modal joins for those roles returning
  // membershipCreated: false while the profile save succeeded;
  // student/teacher were saved only by their client-side
  // joinSchool fallback. The direct write uses the same per-role
  // status rule (teacher 'pending', every other role 'approved')
  // and the same 0050 in-place upgrade rule, and the code is
  // still re-verified in-request before any write.
  let membershipCreated: boolean | undefined;
  let membershipError: string | undefined;
  let membershipReason: MembershipFailureReason | undefined;
  if (!individual && !ownerBypass && schoolId && code) {
    const service = getSupabaseServiceRole();
    const outcome = await createMembershipForVerifiedCode(
      rpcCallerFor(authed),
      service ? rpcCallerFor(service) : null,
      user.id,
      schoolId,
      role as OnboardingRole,
      code,
      // Wave 31 Job A — the direct service-role write (third
      // rung): when both RPC attempts fail, the helper inserts
      // the row directly instead of stranding an admin/tech user
      // with no membership row. Null when no service key is
      // configured — the RPC reason then stands, honestly.
      service ? directStoreFor(service) : null,
    );
    membershipCreated = outcome.created;
    if (!outcome.created) {
      membershipError = membershipFailureMessage(outcome.reason);
      membershipReason = outcome.reason;
      console.error(
        "[onboarding/complete] membership not created:",
        outcome.reason,
        outcome.detail ?? ""
      );
      // Wave 32 Job B — the cap is a policy refusal, not a
      // technical failure: the profile save above already wrote
      // the teacher role, and leaving it there would present a
      // user who never joined as joined (badge flips to Teacher,
      // the welcome popup's gate closes, no retry path). Put the
      // pre-call columns back — a finished onboarding to its
      // exact pre-call columns, a fresh wizard onboarding to
      // incomplete with no school and no role (Wave 33 Job B:
      // the fresh case is the same restore now, not a
      // special-cased skip — the Dec 10 re-test's signup71 kept
      // the teacher role and closed the wizard silently because
      // it was skipped). The wizard stays on its code step
      // in-session and shows the cap message, so restoring to
      // incomplete does not loop it — nothing re-submits, the
      // device mirror was already cleared by the ok:true save,
      // and on a later load the wizard simply opens again as
      // any incomplete onboarding does. Skipped only when the
      // pre-call read failed ("unknown"): the columns cannot be
      // established, so no restore is safer than a blind one.
      // The response stays { ok: true, membershipCreated: false,
      // membershipError } — the wizard depends on that shape.
      if (outcome.reason === "teacher-seat-cap") {
        if (previousOnboarding !== "unknown") {
          const restore = await restoreOnboardingAfterRefusedJoin(
            savingStore.store,
            user.id,
            previousOnboarding,
          );
          if (restore === "failed") {
            console.error(
              "[onboarding/complete] could not restore onboarding after teacher-seat-cap for user:",
              user.id,
            );
          }
        } else {
          console.error(
            "[onboarding/complete] could not read previous onboarding before teacher-seat-cap restore for user:",
            user.id,
          );
        }
      }
    }
  }
  return NextResponse.json({
    ok: true,
    ...(membershipCreated !== undefined ? { membershipCreated } : {}),
    ...(membershipError ? { membershipError } : {}),
    ...(membershipReason ? { membershipReason } : {}),
  });
}
