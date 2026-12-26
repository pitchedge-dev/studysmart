/**
 * Outreach email validator — pure logic (Wave 48 Part B, Dec 12 2026).
 *
 * Last gate before any outreach email is sent: a rendered email must
 * have NO unreplaced {{...}} placeholders and must carry the
 * school's ONE school code (Wave 73, SCHOOL-[SLUG]-XXXXXXXX, see
 * lib/schoolCode.ts) verbatim in the body — and must NOT carry any
 * of the four role codes (those are revealed on /schools-partner
 * after entering the school code, never printed in the email).
 * If anything is missing or malformed the send is BLOCKED.
 *
 * Pure: no env, no network, no sending. The send path (parent wiring:
 * app/api/outreach/drip + any pilot-activation sender) calls
 * validateOutreachEmail on the rendered {subject, body, codes} and
 * refuses to send when ok is false.
 */
import { DRIP_TEMPLATES, renderDripTemplate, type RoleCodes } from "./outreach";
import { generatePilotSet, type PilotSet } from "./masterAccessCodes";
import { generateSchoolCode, isSchoolCode } from "./schoolCode";

/**
 * The 4 codes, in either naming the codebase uses: RoleCodes
 * (student/teacher/admin/tech, lib/outreach.ts) or PilotSet
 * (stu/tch/adm/tech, lib/masterAccessCodes.ts). Both are accepted so
 * every send path can pass what it already holds.
 */
export type OutreachValidatorCodes = {
  student?: string | null;
  teacher?: string | null;
  admin?: string | null;
  tech?: string | null;
  stu?: string | null;
  tch?: string | null;
  adm?: string | null;
};

export type PilotCodeRole = "student" | "teacher" | "admin" | "tech";

const ROLE_LABEL: Record<PilotCodeRole, string> = {
  student: "Student (STU)",
  teacher: "Teacher (TCH)",
  admin: "Administration (ADM)",
  tech: "Tech Department (TECH)",
};

/**
 * Wave 47 code format: PREFIX-[SCHOOL SLUG]-XXXX where the slug is
 * 3–12 upper-case letters/digits (lib/masterAccessCodes.ts
 * schoolSlug) and XXXX is 4 chars from the unambiguous suffix
 * alphabet (no 0/O/1/I/L — codeSuffix). Lower-case never matches:
 * generated codes are always upper-case, so a lower-case code in an
 * email is a rendering bug, not a valid code.
 */
const SUFFIX = "[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}";
const SLUG = "[A-Z0-9]{3,12}";
export const PILOT_CODE_REGEXES: Record<PilotCodeRole, RegExp> = {
  student: new RegExp(`^STU-${SLUG}-${SUFFIX}$`),
  teacher: new RegExp(`^TCH-${SLUG}-${SUFFIX}$`),
  admin: new RegExp(`^ADM-${SLUG}-${SUFFIX}$`),
  tech: new RegExp(`^TECH-${SLUG}-${SUFFIX}$`),
};

export function isValidPilotCode(
  role: PilotCodeRole,
  code: string | null | undefined,
): boolean {
  return typeof code === "string" && PILOT_CODE_REGEXES[role].test(code.trim());
}

/** Normalise either code naming to the four roles (trimmed, "" = absent). */
export function normalizeValidatorCodes(
  codes: OutreachValidatorCodes | null | undefined,
): Record<PilotCodeRole, string> {
  const pick = (...values: (string | null | undefined)[]) => {
    for (const v of values) {
      if (typeof v === "string" && v.trim()) return v.trim();
    }
    return "";
  };
  return {
    student: pick(codes?.student, codes?.stu),
    teacher: pick(codes?.teacher, codes?.tch),
    admin: pick(codes?.admin, codes?.adm),
    tech: pick(codes?.tech),
  };
}

/** Every distinct {{...}} placeholder left in a text, in order seen. */
export function unreplacedPlaceholders(text: string): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(/\{\{[^{}]*\}\}/g)) {
    if (!found.includes(match[0])) found.push(match[0]);
  }
  return found;
}

export type OutreachValidation = { ok: boolean; problems: string[] };

/**
 * Validate one rendered outreach email. Blocks (ok: false) on:
 *  - empty subject or body
 *  - any unreplaced {{...}} placeholder in subject or body
 *  - the one school code (Wave 73) missing, malformed, or not
 *    present verbatim in the body
 *  - any of the 4 role codes present in the body (leak of the old
 *    format), or any STU-/TCH-/ADM-/TECH-/SCHOOL- shaped token
 *    that is not this school's school code
 */
export function validateOutreachEmail(input: {
  subject: string;
  body: string;
  codes: OutreachValidatorCodes;
  /** Wave 73: the one school code the email must carry. */
  schoolCode?: string | null;
}): OutreachValidation {
  const problems: string[] = [];
  const subject = input.subject ?? "";
  const body = input.body ?? "";
  if (!subject.trim()) problems.push("Subject is empty.");
  if (!body.trim()) problems.push("Body is empty.");

  for (const tag of unreplacedPlaceholders(subject)) {
    problems.push(`Unreplaced placeholder ${tag} in the subject.`);
  }
  for (const tag of unreplacedPlaceholders(body)) {
    problems.push(`Unreplaced placeholder ${tag} in the body.`);
  }

  const codes = normalizeValidatorCodes(input.codes);
  const roles = Object.keys(ROLE_LABEL) as PilotCodeRole[];
  // Wave 73: the email carries ONE school code, never the four
  // role codes. A role code in the body is a leak of the old
  // format — block it so no school gets a mix of both systems.
  for (const role of roles) {
    const code = codes[role];
    if (code && body.includes(code)) {
      problems.push(
        `${ROLE_LABEL[role]} code ${code} appears in the email body — ` +
          `outreach emails carry only the one school code (Wave 73).`,
      );
    }
  }
  const schoolCode = (input.schoolCode ?? "").trim();
  if (!schoolCode) {
    problems.push("School code is missing — the email must carry the one school code.");
  } else if (!isSchoolCode(schoolCode)) {
    problems.push(
      `School code "${schoolCode}" is not in the SCHOOL-[SCHOOL]-XXXXXXXX format.`,
    );
  } else if (!body.includes(schoolCode)) {
    problems.push(`School code ${schoolCode} does not appear in the email body.`);
  }
  // Any code-shaped token that is not this school's school code is
  // a stale/typo'd code a school would try and fail.
  for (const match of body.matchAll(/\b(?:STU|TCH|ADM|TECH)-[A-Z0-9]+(?:-[A-Z0-9]+)?\b/g)) {
    problems.push(`Body contains a role code "${match[0]}" — outreach emails carry only the one school code.`);
  }
  for (const match of body.matchAll(/\bSCHOOL-[A-Z0-9]+-[A-Z0-9]+\b/g)) {
    if (match[0] !== schoolCode) {
      problems.push(`Body contains an unrecognised school code "${match[0]}" that is not this school's code.`);
    }
  }

  return { ok: problems.length === 0, problems };
}

// ---------------------------------------------------------------------------
// Sample Email 1 (health panel "send sample" action)
// ---------------------------------------------------------------------------

export type SampleOutreachEmail = {
  subject: string;
  body: string;
  codes: RoleCodes & PilotSet;
  schoolCode: string;
  validation: OutreachValidation;
  /** Always true — this render is a sample, never a real school email. */
  sample: true;
};

/**
 * Render Email 1 (DRIP_TEMPLATES step 1) for a clearly-labelled
 * sample school with generated-format codes (STU-SAMPLE-XXXX etc.).
 * The subject and the top of the body say SAMPLE in plain words, the
 * codes are freshly generated in the real format but belong to no
 * school and are stored nowhere, and the result is run through
 * validateOutreachEmail so the health action can prove the exact
 * email that would go out passes the same gate as a real send.
 */
export function buildSampleOutreachEmail(
  rng: () => number = Math.random,
): SampleOutreachEmail {
  const pilot = generatePilotSet("Sample School", rng);
  const codes: RoleCodes & PilotSet = {
    ...pilot,
    student: pilot.stu,
    teacher: pilot.tch,
    admin: pilot.adm,
    tech: pilot.tech,
  };
  const template = DRIP_TEMPLATES.find((t) => t.step === 1) ?? DRIP_TEMPLATES[0];
  const schoolCode = generateSchoolCode("Sample School", rng);
  const rendered = renderDripTemplate(template, {
    name: "Sample School",
    contact_email: "sample@example.invalid",
    first_name: "Sample",
    vip_code: "SAMPLE-VIP30",
    schoolCode,
    roleCodes: codes,
  });
  const subject = `[SAMPLE — do not forward to a school] ${rendered.subject}`;
  const body =
    "SAMPLE EMAIL — rendered by the StudySMART health panel so the founder " +
    "can see exactly what Email 1 looks like. The school and the school code " +
    "below are samples in the real format; they belong to no school.\n\n" +
    rendered.body;
  const validation = validateOutreachEmail({ subject, body, codes, schoolCode });
  return { subject, body, codes, schoolCode, validation, sample: true };
}
