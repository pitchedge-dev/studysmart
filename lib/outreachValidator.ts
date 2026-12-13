/**
 * Outreach email validator — pure logic (Wave 48 Part B, Dec 12 2026).
 *
 * Last gate before any outreach email is sent: a rendered email must
 * have NO unreplaced {{...}} placeholders and must carry all four
 * Wave 47 pilot codes (STU/TCH/ADM/TECH-[SCHOOL]-XXXX, see
 * lib/masterAccessCodes.ts generatePilotSet) verbatim in the body.
 * If anything is missing or malformed the send is BLOCKED with the
 * exact problems listed — a school must never receive a template tag
 * or a partial/wrong code block.
 *
 * Pure: no env, no network, no sending. The send path (parent wiring:
 * app/api/outreach/drip + any pilot-activation sender) calls
 * validateOutreachEmail on the rendered {subject, body, codes} and
 * refuses to send when ok is false.
 */
import { DRIP_TEMPLATES, renderDripTemplate, type RoleCodes } from "./outreach";
import { generatePilotSet, type PilotSet } from "./masterAccessCodes";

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
 *  - any of the 4 codes missing, malformed for its role, duplicated
 *    across roles, or not present verbatim in the body (the renderer
 *    strips the whole code block when a code is missing — that email
 *    must not go out either)
 *  - any STU-/TCH-/ADM-/TECH- shaped token in the body that is not
 *    one of the four valid codes (a typo'd or stale code)
 */
export function validateOutreachEmail(input: {
  subject: string;
  body: string;
  codes: OutreachValidatorCodes;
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
  for (const role of roles) {
    const code = codes[role];
    if (!code) {
      problems.push(`${ROLE_LABEL[role]} code is missing.`);
      continue;
    }
    if (!isValidPilotCode(role, code)) {
      problems.push(
        `${ROLE_LABEL[role]} code "${code}" is not in the ` +
          `${role === "tech" ? "TECH" : role === "student" ? "STU" : role === "teacher" ? "TCH" : "ADM"}-[SCHOOL]-XXXX format.`,
      );
      continue;
    }
    if (!body.includes(code)) {
      problems.push(
        `${ROLE_LABEL[role]} code ${code} does not appear in the email body.`,
      );
    }
  }

  const present = roles.map((r) => codes[r]).filter(Boolean);
  if (new Set(present).size !== present.length) {
    problems.push("The same code is used for more than one role — each role needs its own code.");
  }

  // Any code-shaped token in the body that is not one of the four
  // valid codes is a stale/typo'd code a school would try and fail.
  const valid = new Set(present.filter((c) =>
    roles.some((r) => isValidPilotCode(r, c)),
  ));
  for (const match of body.matchAll(/\b(?:STU|TCH|ADM|TECH)-[A-Z0-9]+(?:-[A-Z0-9]+)?\b/g)) {
    if (!valid.has(match[0])) {
      problems.push(`Body contains an unrecognised code "${match[0]}" that is not one of this school's 4 codes.`);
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
  const rendered = renderDripTemplate(template, {
    name: "Sample School",
    contact_email: "sample@example.invalid",
    first_name: "Sample",
    vip_code: "SAMPLE-VIP30",
    roleCodes: codes,
  });
  const subject = `[SAMPLE — do not forward to a school] ${rendered.subject}`;
  const body =
    "SAMPLE EMAIL — rendered by the StudySMART health panel so the founder " +
    "can see exactly what Email 1 looks like. The school and the 4 codes " +
    "below are samples in the real format; they belong to no school.\n\n" +
    rendered.body;
  const validation = validateOutreachEmail({ subject, body, codes });
  return { subject, body, codes, validation, sample: true };
}
