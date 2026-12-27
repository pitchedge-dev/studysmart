/**
 * One School Code (Wave 73, Dec 26 2026) — pure logic.
 *
 * Aarav: instead of emailing schools four role codes, email ONE
 * school code. The school enters it on /schools-partner and sees
 * its four designated codes (Administration / Tech Department /
 * Teacher / Student) with who each is for.
 *
 * WHY NOT REUSE THE VIP CODE: the VIP pilot code is deterministic
 * (vipCodeForSchool: PREFIX-VIP30, e.g. MENLO-VIP30) — anyone who
 * knows a school's name can guess it. That was fine when it only
 * identified the school to an already-signed-in admin, but it must
 * never be the key that reveals the four role codes (the Admin
 * code included). The school code therefore carries 8 random
 * characters from the unambiguous alphabet (31^8 ≈ 8.5e11
 * combinations), is stored server-side only (access_codes type
 * 'school', migration 0099, sharing the pilot set's set_id), and
 * the reveal endpoint is rate-limited + audit-logged.
 *
 * Format: SCHOOL-{SLUG}-{8 random}  e.g. SCHOOL-MENLO-K7QX2M9P
 * SLUG is schoolSlug() from lib/masterAccessCodes.ts (3–12 chars),
 * so the code reads as the school's own. "SCHOOL-" is deliberately
 * not "SCH-" (that prefix is Scholar) and not a role prefix
 * (STU/TCH/ADM/TECH), so no existing code parser can mistake it
 * for a redeemable role/scholar code: entering it at sign-up does
 * nothing — it only works on the schools-partner reveal form.
 *
 * Existing already-issued 4 codes keep working exactly as before;
 * this module adds the one-code front door, it replaces nothing.
 */
import { schoolSlug } from "./masterAccessCodes";

/** Unambiguous alphabet (no 0/O/1/I/L) — same as codeSuffix. */
const SUFFIX_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const SCHOOL_CODE_SUFFIX_LEN = 8;

const SCHOOL_CODE_RE =
  /^SCHOOL-([A-Z0-9]{3,12})-([ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8})$/;

/** Random suffix; crypto-backed where available. Unlike the 4-char
 *  role-code suffixes, this code IS a secret (it reveals the Admin
 *  code), so generation must not fall back to Math.random in
 *  production paths — callers on the server always have WebCrypto.
 *  rng is injectable for tests only. */
export function schoolCodeSuffix(rng?: () => number): string {
  if (rng) {
    let out = "";
    for (let i = 0; i < SCHOOL_CODE_SUFFIX_LEN; i++) {
      out += SUFFIX_CHARS[Math.floor(rng() * SUFFIX_CHARS.length)];
    }
    return out;
  }
  const bytes = new Uint8Array(SCHOOL_CODE_SUFFIX_LEN);
  const cryptoObj =
    typeof globalThis !== "undefined"
      ? (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto
      : undefined;
  if (!cryptoObj?.getRandomValues) {
    throw new Error("schoolCode: WebCrypto unavailable — refusing to mint a guessable school code.");
  }
  cryptoObj.getRandomValues(bytes);
  let out = "";
  for (const b of bytes) out += SUFFIX_CHARS[b % SUFFIX_CHARS.length];
  return out;
}

/** The one school code for a school, e.g.
 *  generateSchoolCode("Menlo School") → "SCHOOL-MENLO-K7QX2M9P". */
export function generateSchoolCode(
  schoolName: string,
  rng?: () => number,
): string {
  return `SCHOOL-${schoolSlug(schoolName)}-${schoolCodeSuffix(rng)}`;
}

/** Normalise user input to canonical form, or null when it cannot
 *  be a school code. Case-insensitive, trims, collapses spaces and
 *  underscores to hyphens (people copy codes imperfectly). */
export function normalizeSchoolCode(input: string): string | null {
  if (typeof input !== "string") return null;
  const code = input.trim().toUpperCase().replace(/[\s_]+/g, "-");
  return SCHOOL_CODE_RE.test(code) ? code : null;
}

export function isSchoolCode(input: string): boolean {
  return normalizeSchoolCode(input) !== null;
}

/** True when the input looks like the OLD deterministic VIP code
 *  (PREFIX-VIP30). The reveal endpoint answers these with a
 *  specific, honest message instead of a generic rejection: the
 *  VIP code never reveals role codes (it is guessable). */
export function looksLikeVipCode(input: string): boolean {
  if (typeof input !== "string") return false;
  return /^[A-Z0-9]{2,12}-VIP30$/.test(input.trim().toUpperCase());
}

// ---------------------------------------------------------------------------
// Reveal rate limiting (pure window logic; the route holds the map).
// The code space is huge, but defence in depth: at most
// REVEAL_MAX_ATTEMPTS attempts per key (IP) per REVEAL_WINDOW_MS,
// successes included, so the endpoint can never be used as an
// enumeration oracle at speed.
// ---------------------------------------------------------------------------

export const REVEAL_MAX_ATTEMPTS = 10;
export const REVEAL_WINDOW_MS = 10 * 60 * 1000;

/** Given past attempt timestamps for one key, decide whether a new
 *  attempt at `now` is allowed, and the pruned timestamp list to
 *  store. Pure — the route owns storage. */
export function revealRateLimit(
  attempts: number[],
  now: number,
): { allowed: boolean; attempts: number[]; retryAfterMs: number } {
  const fresh = attempts.filter((t) => now - t < REVEAL_WINDOW_MS);
  if (fresh.length >= REVEAL_MAX_ATTEMPTS) {
    const oldest = Math.min(...fresh);
    return {
      allowed: false,
      attempts: fresh,
      retryAfterMs: Math.max(0, REVEAL_WINDOW_MS - (now - oldest)),
    };
  }
  return { allowed: true, attempts: [...fresh, now], retryAfterMs: 0 };
}

/** Who each of the four codes is for — shown on the reveal cards
 *  and kept in one place so page + tests agree. Order matches the
 *  email block: Administration, Tech Department, Teacher, Student. */
export const REVEAL_ROLE_INFO = [
  {
    key: "admin",
    label: "Administration Code",
    who: "For the principal / school admin — the person who runs the school's StudySMART account and approves teachers.",
    role: "administration",
  },
  {
    key: "tech",
    label: "Tech Department Code",
    who: "For your IT / tech department — device, network and account setup.",
    role: "tech_department",
  },
  {
    key: "teacher",
    label: "Teacher Code",
    who: "For teachers — each teacher signs up with this code (up to 5 teachers on the free pilot).",
    role: "teacher",
  },
  {
    key: "musicTeacher",
    label: "Music Teacher Code",
    who: "For your music teacher / band, orchestra and choir directors — Music Studio assignments, ensembles and student practice progress.",
    role: "music_teacher",
  },
  {
    key: "student",
    label: "Student Code",
    who: "For students — share this one with classes so students join your school.",
    role: "student",
  },
] as const;

export type RevealRoleKey = (typeof REVEAL_ROLE_INFO)[number]["key"];
