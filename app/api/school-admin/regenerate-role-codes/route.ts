import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServiceRole } from "@/lib/supabase";
import {
  generateRoleCodesForSchool,
  type OnboardingRole,
} from "@/lib/roleCodes";
import {
  buildRoleCodesEmailDraft,
  demoVideoUrl,
  roleCodesEmailStepForSubscription,
  roleCodesEmailTemplateForStep,
} from "@/lib/outreach";
import { missingMailConfig } from "@/lib/outreachMail";
import { hasSchoolPermission, schoolCodePrefix, type SchoolRole } from "@/lib/school";

/**
 * POST /api/school-admin/regenerate-role-codes
 *
 * School_admin only. Generates 4 fresh shared role codes
 * (student / teacher / administration / tech_department) for the
 * caller's school, deletes the school's existing kind='shared'
 * rows, inserts the 4 new ones, and writes an audit-log row.
 *
 * → { ok: true, codes: { student, teacher, administration,
 *      tech_department } } — the full code strings, shown ONCE on
 * screen so the admin can copy them to staff. The old codes stop
 * working immediately. Codes are never written to the audit log
 * or anywhere else.
 *
 * Re-issue email (Wave 9 Item 3, Dec 6 2026): the response also
 * carries `email` — a DRAFT of the email that sends the new codes
 * to the school, rendered from the STORED role-code template
 * (outreach_templates step 4 pilot activation, or step 5 Stripe
 * welcome when the school has a paid license; the code defaults
 * in lib/outreach.ts are the fallback when the stored row is
 * missing). The draft is stored in outreach_email_drafts
 * (migration 0041) and returned in the response — it is NEVER
 * sent here: sending still needs RESEND_API_KEY +
 * OUTREACH_FROM_EMAIL (and the demo video URL for the video line),
 * so until those exist the re-issue produces a stored draft and
 * the response says so plainly, listing what is missing. The
 * recipient is the admin who asked for the new codes (their
 * account email); the draft is addressed to them by first name
 * when their email yields one, otherwise "there".
 *
 * Caller auth is a Bearer session token; the school comes from the
 * caller's membership, NEVER from the request body.
 */

export const dynamic = "force-dynamic";

const ONBOARDING_ROLES: OnboardingRole[] = [
  "student",
  "teacher",
  "administration",
  "tech_department",
];

export async function POST(req: NextRequest) {
  const sb = getSupabaseServiceRole();
  if (!sb) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Role codes aren't wired up yet — SUPABASE_SERVICE_ROLE_KEY isn't set in the environment.",
      },
      { status: 503 }
    );
  }
  const header = req.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ")
    ? header.slice("Bearer ".length).trim()
    : "";
  if (!token) {
    return NextResponse.json(
      { ok: false, error: "Sign in again — no session token was sent." },
      { status: 401 }
    );
  }
  const { data, error } = await sb.auth.getUser(token);
  if (error || !data?.user) {
    return NextResponse.json(
      { ok: false, error: "That session isn't valid any more — sign in again." },
      { status: 401 }
    );
  }
  const userId = data.user.id;
  const { data: membership, error: mErr } = await sb
    .from("school_memberships")
    .select("school_id, role")
    .eq("user_id", userId)
    .eq("status", "approved")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (mErr || !membership) {
    return NextResponse.json(
      { ok: false, error: "You don't belong to a school yet — join your school first." },
      { status: 403 }
    );
  }
  const schoolId = (membership as { school_id: string }).school_id;
  const role = (membership as { role: string }).role as SchoolRole;
  if (!hasSchoolPermission(role, "manageRoleCodes")) {
    return NextResponse.json(
      { ok: false, error: "Only your school's admin can regenerate the role codes." },
      { status: 403 }
    );
  }
  const { data: school, error: sErr } = await sb
    .from("schools")
    .select("id, name, domain, subscription_status")
    .eq("id", schoolId)
    .maybeSingle();
  if (sErr || !school) {
    return NextResponse.json(
      { ok: false, error: "Couldn't load your school.", detail: sErr?.message },
      { status: 500 }
    );
  }
  const schoolRow = school as {
    id: string;
    name: string;
    domain: string;
    subscription_status: string | null;
  };

  // Read the current shared codes first: if the insert of the new
  // set ever fails AFTER the delete below, the old rows are
  // restored, so a failed regeneration never leaves the school
  // with no codes at all. (Insert-before-delete is impossible —
  // the partial unique index on (school_id, role) for kind='shared'
  // forbids two shared rows per role.)
  const { data: oldRows } = await sb
    .from("school_role_codes")
    .select("school_id, role, code, kind, teacher_number, expires_at, created_by")
    .eq("school_id", schoolId)
    .eq("kind", "shared");
  const oldShared = (oldRows ?? []) as Array<Record<string, unknown>>;

  // Generate + replace, with one retry on a (near-impossible)
  // globally-unique code collision.
  let codes: Record<OnboardingRole, string> | null = null;
  let failure: { message: string } | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    codes = generateRoleCodesForSchool(
      schoolCodePrefix(schoolRow.name, schoolRow.domain)
    );
    const rows = ONBOARDING_ROLES.map((r) => ({
      school_id: schoolId,
      role: r,
      code: (codes as Record<OnboardingRole, string>)[r],
      kind: "shared",
      created_by: userId,
    }));
    const { error: delErr } = await sb
      .from("school_role_codes")
      .delete()
      .eq("school_id", schoolId)
      .eq("kind", "shared");
    if (delErr) {
      failure = delErr;
      break;
    }
    const { error: insErr } = await sb.from("school_role_codes").insert(rows);
    if (!insErr) {
      failure = null;
      break;
    }
    failure = insErr;
    if (!/duplicate key|unique constraint/i.test(insErr.message)) break;
    // Collision: restore the old rows, then loop once more with a
    // freshly generated set.
    if (oldShared.length > 0) {
      await sb.from("school_role_codes").insert(oldShared);
    }
  }
  if (failure || !codes) {
    // The old codes were restored above when a retry followed; on a
    // non-collision failure the restore happens here.
    if (oldShared.length > 0) {
      const { data: current } = await sb
        .from("school_role_codes")
        .select("id")
        .eq("school_id", schoolId)
        .eq("kind", "shared")
        .limit(1);
      if (!current || current.length === 0) {
        await sb.from("school_role_codes").insert(oldShared);
      }
    }
    return NextResponse.json(
      {
        ok: false,
        error:
          /relation .* does not exist/i.test(failure?.message ?? "")
            ? "Role codes aren't set up yet — migration 0037 must be applied in Supabase."
            : "Couldn't save the new role codes — the previous codes are still in place. Try again.",
        detail: failure?.message,
      },
      { status: 500 }
    );
  }
  // Audit: the fact of the regeneration only — NEVER the codes.
  const { error: auditErr } = await sb.from("school_audit_logs").insert({
    school_id: schoolId,
    actor_id: userId,
    action: "role codes regenerated",
    detail:
      "The 4 shared role codes were regenerated. The previous codes stop working immediately.",
  });
  if (auditErr) {
    console.warn(
      "[school-admin/regenerate-role-codes] audit log write failed:",
      auditErr.message
    );
  }

  // --- Re-issue email draft (Wave 9 Item 3) -------------------------
  // Rendered from the STORED role-code template (step 4 pilot
  // activation, or step 5 Stripe welcome for a paid license),
  // falling back to the code defaults when the stored row is
  // missing — never invented wording. The draft is STORED, never
  // sent: this route never calls a mail sender. Storing is
  // best-effort (migration 0041 may not be applied yet) — a
  // failed store still returns the draft in the response and says
  // so, so the codes are never lost.
  const templateStep = roleCodesEmailStepForSubscription(
    schoolRow.subscription_status,
  );
  let template = roleCodesEmailTemplateForStep(templateStep);
  let templateSource: "stored" | "default" = "default";
  const { data: storedTemplate } = await sb
    .from("outreach_templates")
    .select("subject, body")
    .eq("step", templateStep)
    .maybeSingle();
  const stored = storedTemplate as {
    subject?: unknown;
    body?: unknown;
  } | null;
  if (
    stored &&
    typeof stored.subject === "string" &&
    stored.subject.trim() !== "" &&
    typeof stored.body === "string" &&
    stored.body.trim() !== ""
  ) {
    template = { subject: stored.subject, body: stored.body };
    templateSource = "stored";
  }
  // Recipient: the admin who asked for the new codes. Their first
  // name comes from the local part of their account email when it
  // yields a name-like token, otherwise the draft says "Hi there".
  let adminEmail = "";
  try {
    const { data: adminUser } = await sb.auth.admin.getUserById(userId);
    if (typeof adminUser?.user?.email === "string") {
      adminEmail = adminUser.user.email;
    }
  } catch {
    // Recipient stays blank — the draft still builds, addressed
    // to "there", and the response reports the missing address.
  }
  const nameToken = adminEmail
    .split("@")[0]
    .split(/[^a-zA-Z]+/)
    .filter((t) => t.length >= 2)[0];
  const draft = buildRoleCodesEmailDraft(template, {
    schoolName: schoolRow.name,
    contactEmail: adminEmail,
    firstName: nameToken ?? "there",
    roleCodes: {
      admin: codes.administration,
      tech: codes.tech_department,
      teacher: codes.teacher,
      student: codes.student,
    },
  });
  let draftStored = false;
  let draftId: string | null = null;
  let draftStoreError: string | null = null;
  const { data: draftRow, error: draftErr } = await sb
    .from("outreach_email_drafts")
    .insert({
      school_id: schoolId,
      template_step: templateStep,
      recipient_email: adminEmail,
      subject: draft.subject,
      body: draft.body,
      status: "draft",
      created_by: userId,
    })
    .select("id")
    .maybeSingle();
  if (!draftErr && draftRow) {
    draftStored = true;
    draftId =
      typeof (draftRow as { id?: unknown }).id === "string"
        ? (draftRow as { id: string }).id
        : null;
  } else {
    draftStoreError =
      draftErr?.message ??
      "The draft could not be stored — migration 0041 may not be applied yet.";
    console.warn(
      "[school-admin/regenerate-role-codes] draft store failed:",
      draftStoreError,
    );
  }
  // Why this is a draft and not a sent email: the mail sender is
  // not configured until RESEND_API_KEY + OUTREACH_FROM_EMAIL are
  // set, and the video line stays out until the demo video exists.
  const missingConfig = missingMailConfig();
  if (!demoVideoUrl()) missingConfig.push("OUTREACH_DEMO_VIDEO_URL");
  return NextResponse.json({
    ok: true,
    codes,
    email: {
      sent: false,
      templateStep,
      templateSource,
      to: adminEmail,
      subject: draft.subject,
      body: draft.body,
      draftStored,
      draftId,
      draftStoreError,
      missingConfig,
      note:
        "Nothing was sent — this is a stored draft of the email with the new codes. " +
        "It can only be sent once the mail sender is configured " +
        "(RESEND_API_KEY + OUTREACH_FROM_EMAIL) and the demo video exists.",
    },
  });
}
