/**
 * Wave 45 — Family plan codes (pure logic, no Supabase/React).
 *
 * One paid Family subscription creates one family_groups row
 * (migration 0076, Worker A) with 2 parent codes, 2 child codes and
 * one referral code:
 *   FAM-PAR-XXXX   parent seat
 *   FAM-KID-XXXX   child/student seat
 *   FRIEND10-XXXX  10%-off referral promo for another family
 * XXXX uses the same unambiguous alphabet as Scholar codes (no
 * 0/O, no 1/I). Codes are case-insensitive on input, stored upper.
 * The database unique constraints are the collision backstop; the
 * server ensure-path retries with a fresh set on collision and is
 * idempotent by stripe_subscription_id (see lib/familyGroupServer.ts).
 */
import { SCHOLAR_CODE_ALPHABET } from "./scholarCodes";

export type FamilyRole = "parent" | "student";

export const FAMILY_PARENT_CODE_RE = /^FAM-PAR-([A-Z0-9]{4})$/;
export const FAMILY_CHILD_CODE_RE = /^FAM-KID-([A-Z0-9]{4})$/;
export const FAMILY_REFERRAL_CODE_RE = /^FRIEND10-([A-Z0-9]{4})$/;

export function normalizeFamilyCode(input: string): string {
  return input.trim().toUpperCase();
}
export function isFamilyParentCode(input: string): boolean {
  return FAMILY_PARENT_CODE_RE.test(normalizeFamilyCode(input));
}
export function isFamilyChildCode(input: string): boolean {
  return FAMILY_CHILD_CODE_RE.test(normalizeFamilyCode(input));
}
export function isFamilyReferralCode(input: string): boolean {
  return FAMILY_REFERRAL_CODE_RE.test(normalizeFamilyCode(input));
}
/** Classify any family code by prefix/format, or null. */
export function classifyFamilyCode(
  input: string
): "parent" | "child" | "referral" | null {
  if (isFamilyParentCode(input)) return "parent";
  if (isFamilyChildCode(input)) return "child";
  if (isFamilyReferralCode(input)) return "referral";
  return null;
}

function randomSuffix(len = 4): string {
  const bytes = new Uint8Array(len);
  const cryptoObj =
    typeof globalThis !== "undefined"
      ? (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto
      : undefined;
  if (cryptoObj?.getRandomValues) cryptoObj.getRandomValues(bytes);
  else for (let i = 0; i < len; i++) bytes[i] = Math.floor(Math.random() * 256);
  let out = "";
  for (const b of bytes) out += SCHOLAR_CODE_ALPHABET[b % SCHOLAR_CODE_ALPHABET.length];
  return out;
}

export function generateFamilyParentCode(): string {
  return `FAM-PAR-${randomSuffix()}`;
}
export function generateFamilyChildCode(): string {
  return `FAM-KID-${randomSuffix()}`;
}
export function generateFamilyReferralCode(): string {
  return `FRIEND10-${randomSuffix()}`;
}

export type FamilyCodeSet = {
  parent_code_1: string;
  parent_code_2: string;
  child_code_1: string;
  child_code_2: string;
  referral_code: string;
};

/** A fresh set of 5 codes, all distinct within the set. */
export function generateFamilyCodeSet(): FamilyCodeSet {
  const seen = new Set<string>();
  const fresh = (gen: () => string): string => {
    let code = gen();
    while (seen.has(code)) code = gen();
    seen.add(code);
    return code;
  };
  return {
    parent_code_1: fresh(generateFamilyParentCode),
    parent_code_2: fresh(generateFamilyParentCode),
    child_code_1: fresh(generateFamilyChildCode),
    child_code_2: fresh(generateFamilyChildCode),
    referral_code: fresh(generateFamilyReferralCode),
  };
}

/** family_groups row shape this worker codes against (0076 spec
 *  columns; seat user columns optional until A confirms them —
 *  seat binding degrades honestly if they are absent). */
export type FamilyGroupRow = {
  id?: string;
  stripe_subscription_id: string;
  owner_user_id: string;
  parent_code_1: string;
  parent_code_2: string;
  child_code_1: string;
  child_code_2: string;
  referral_code: string;
  parent_user_id_1?: string | null;
  parent_user_id_2?: string | null;
  child_user_id_1?: string | null;
  child_user_id_2?: string | null;
};

/**
 * Idempotent grant decision: an existing group for the subscription
 * is returned unchanged (duplicate webhook / success-page backstop
 * never mints a second set of codes); otherwise a new row is built
 * from the supplied fresh code set.
 */
export function planFamilyGrant(
  existing: FamilyGroupRow | null,
  args: { subscriptionId: string; ownerUserId: string; codes: FamilyCodeSet }
):
  | { action: "existing"; group: FamilyGroupRow }
  | { action: "create"; row: FamilyGroupRow } {
  if (existing) return { action: "existing", group: existing };
  return {
    action: "create",
    row: {
      stripe_subscription_id: args.subscriptionId,
      owner_user_id: args.ownerUserId,
      ...args.codes,
    },
  };
}

export type SeatClaimDecision =
  | { ok: true; alreadyClaimed: boolean; seatColumn: "parent_user_id_1" | "child_user_id_1"; code: string }
  | { ok: false; reason: "seat_taken" | "no_user" };

/**
 * Post-payment role selector seat logic: "I am a Parent" consumes
 * parent_code_1, "I am a Student" consumes child_code_1. Same user
 * re-claiming is idempotent; a seat held by someone else is never
 * stolen. Seat 2 codes stay free for sharing via /connect?code=.
 */
export function decideSeatClaim(
  group: FamilyGroupRow,
  role: FamilyRole,
  userId: string
): SeatClaimDecision {
  if (!userId) return { ok: false, reason: "no_user" };
  const seatColumn = role === "parent" ? "parent_user_id_1" : "child_user_id_1";
  const code = role === "parent" ? group.parent_code_1 : group.child_code_1;
  const holder = group[seatColumn] ?? null;
  if (holder === userId) return { ok: true, alreadyClaimed: true, seatColumn, code };
  if (holder) return { ok: false, reason: "seat_taken" };
  return { ok: true, alreadyClaimed: false, seatColumn, code };
}

/** QR / share deep link for a family code. */
export function familyConnectUrl(origin: string, code: string): string {
  return `${origin.replace(/\/$/, "")}/connect?code=${encodeURIComponent(normalizeFamilyCode(code))}`;
}

/** The 4 shareable seat codes with labels, in display order. */
export function familySeatCodes(
  group: FamilyGroupRow
): { label: string; role: FamilyRole; code: string; claimedBy: string | null }[] {
  return [
    { label: "Parent 1", role: "parent", code: group.parent_code_1, claimedBy: group.parent_user_id_1 ?? null },
    { label: "Parent 2", role: "parent", code: group.parent_code_2, claimedBy: group.parent_user_id_2 ?? null },
    { label: "Student 1", role: "student", code: group.child_code_1, claimedBy: group.child_user_id_1 ?? null },
    { label: "Student 2", role: "student", code: group.child_code_2, claimedBy: group.child_user_id_2 ?? null },
  ];
}
