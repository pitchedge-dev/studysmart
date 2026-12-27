/**
 * Master Access Code Database — pure logic (Wave 47, Dec 12 2026).
 *
 * One registry (access_codes, migration 0078) for every code:
 * school pilot sets STU/TCH/MUS/ADM/TECH-[SCHOOL]-XXXX, Scholar
 * SCH-XXXX-XXXX, family FAM-PAR/FAM-KID mirrors. Legacy tables keep
 * working as redeem fallback (TEST-* seeded codes included).
 *
 * 30-day rule: first activation of ANY of a school's 5 pilot codes
 * starts the exact 720-hour countdown, synced across all 5
 * (enforced transactionally in redeem_access_code; mirrored here
 * for display/tests). Paid schools never expire.
 */

export type AccessCodeType =
  | "stu" | "tch" | "mus" | "adm" | "tech" | "sch" | "fam-par" | "fam-kid"
  // Wave 73: the ONE school code emailed to a school; entering it
  // on /schools-partner reveals the 4 pilot codes. Never redeemable
  // as a role (migration 0099 rejects it in redeem_access_code).
  | "school";

export const PILOT_TYPES: AccessCodeType[] = ["stu", "tch", "mus", "adm", "tech"];
export const PILOT_DAYS = 30;
export const PILOT_TEACHER_CAP = 5;

export type AccessCodeRow = {
  id: string;
  code: string;
  type: AccessCodeType;
  set_id: string | null;
  school_id: string | null;
  school_name: string | null;
  outreach_school_id: string | null;
  status: "active" | "expired" | "revoked" | "paid";
  activated_at: string | null;
  expires_at: string | null;
  max_redemptions: number | null;
  metadata: Record<string, unknown>;
  created_at: string;
  /** Joined count from code_redemptions (admin monitor). */
  linked_count?: number;
};

export const TYPE_ROLE: Record<AccessCodeType, string> = {
  stu: "student", tch: "teacher", mus: "music_teacher", adm: "administration",
  tech: "tech_department", sch: "student",
  "fam-par": "parent", "fam-kid": "child", school: "school",
};

export const TYPE_PREFIX: Record<string, string> = {
  stu: "STU", tch: "TCH", mus: "MUS", adm: "ADM", tech: "TECH",
};

/** Max linked accounts per type during pilot (null = unlimited). */
export function maxRedemptionsFor(type: AccessCodeType): number | null {
  if (type === "tch") return PILOT_TEACHER_CAP;
  if (type === "sch" || type === "fam-par" || type === "fam-kid") return 1;
  return null;
}

/** School slug for STU-[SCHOOL]-XXXX: letters/digits, max 12 chars.
 *  "The Meadowbrook School" -> MEADOWBROOK; "Dana Hall School" -> DANAHALL. */
export function schoolSlug(name: string): string {
  const words = name.toUpperCase().replace(/[^A-Z0-9 ]/g, " ").split(/\s+/)
    .filter((w) => w && !["THE", "SCHOOL", "ACADEMY", "OF"].includes(w));
  const slug = (words.join("") || "SCHOOL").slice(0, 12);
  return slug.length >= 3 ? slug : (slug + "SCH").slice(0, 12);
}

const SUFFIX_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O/1/I/L
export function codeSuffix(rng: () => number = Math.random): string {
  let out = "";
  for (let i = 0; i < 4; i++)
    out += SUFFIX_CHARS[Math.floor(rng() * SUFFIX_CHARS.length)];
  return out;
}

export type PilotSet = Record<"stu" | "tch" | "mus" | "adm" | "tech", string>;

/** Generate the 5 distinct pilot codes for one school. */
export function generatePilotSet(
  schoolName: string,
  rng: () => number = Math.random,
  taken: Set<string> = new Set(),
): PilotSet {
  const slug = schoolSlug(schoolName);
  const mk = (type: string) => {
    let code = "";
    do { code = `${TYPE_PREFIX[type]}-${slug}-${codeSuffix(rng)}`; }
    while (taken.has(code));
    taken.add(code);
    return code;
  };
  return { stu: mk("stu"), tch: mk("tch"), mus: mk("mus"), adm: mk("adm"), tech: mk("tech") };
}

/** Rows to insert for a pilot set (idempotent service checks first). */
export function pilotSetRows(input: {
  schoolName: string; setId: string; codes: PilotSet;
  schoolId?: string | null; outreachSchoolId?: string | null;
  domain?: string | null; paid?: boolean;
}) {
  return PILOT_TYPES.map((type) => ({
    code: input.codes[type as keyof PilotSet],
    type,
    set_id: input.setId,
    school_id: input.schoolId ?? null,
    school_name: input.schoolName,
    outreach_school_id: input.outreachSchoolId ?? null,
    status: input.paid ? "paid" : "active",
    max_redemptions: maxRedemptionsFor(type),
    metadata: { domain: input.domain ?? null, source: "wave47-pilot-set" },
  }));
}

/** Exact expiry: activated + 30 days (720h). */
export function pilotExpiresAt(activatedAt: Date): Date {
  return new Date(activatedAt.getTime() + PILOT_DAYS * 24 * 3600 * 1000);
}

/** Check-on-read expiry verdict for one code/set. */
export function isPilotExpired(
  row: Pick<AccessCodeRow, "status" | "expires_at">,
  now: Date = new Date(),
): boolean {
  if (row.status === "paid" || row.status === "revoked") return false;
  if (row.status === "expired") return true;
  return !!row.expires_at && now.getTime() >= new Date(row.expires_at).getTime();
}

/** Whole days remaining (30 -> 0); null before activation / paid. */
export function daysRemaining(
  row: Pick<AccessCodeRow, "status" | "activated_at" | "expires_at">,
  now: Date = new Date(),
): number | null {
  if (row.status === "paid" || !row.expires_at) return null;
  const ms = new Date(row.expires_at).getTime() - now.getTime();
  return Math.max(0, Math.ceil(ms / (24 * 3600 * 1000)));
}

/** Seat-cap verdict (TCH 5 pilot / unlimited paid; SCH single lock). */
export function redemptionAllowed(input: {
  type: AccessCodeType; status: string;
  maxRedemptions: number | null; linkedCount: number;
  alreadyLinked: boolean;
}): { ok: boolean; reason?: string } {
  if (input.alreadyLinked) return { ok: true };
  if (input.type === "tch" && input.status === "paid") return { ok: true };
  if (input.maxRedemptions !== null &&
      input.linkedCount >= input.maxRedemptions) {
    return { ok: false, reason: input.type === "sch"
      ? "code-already-used" : "seat-cap-reached" };
  }
  return { ok: true };
}

export type PilotSetView = {
  setId: string; schoolName: string; schoolId: string | null;
  /** Wave 73 one school code for this set ("" until backfilled). */
  schoolCode: string;
  status: string; activatedAt: string | null; expiresAt: string | null;
  daysRemaining: number | null;
  codes: { type: AccessCodeType; code: string; linked: number;
           max: number | null; status: string }[];
};

/** Group access_codes rows into per-school pilot sets (admin monitor). */
export function groupPilotSets(
  rows: AccessCodeRow[], now: Date = new Date(),
): PilotSetView[] {
  const bySet = new Map<string, AccessCodeRow[]>();
  for (const r of rows) {
    if (!PILOT_TYPES.includes(r.type) && r.type !== "school") continue;
    const key = r.set_id ?? r.id;
    bySet.set(key, [...(bySet.get(key) ?? []), r]);
  }
  return [...bySet.entries()].map(([setId, set]) => {
    const first = set.find((r) => PILOT_TYPES.includes(r.type)) ?? set[0];
    const expired = set.some((r) => isPilotExpired(r, now));
    return {
      setId,
      schoolName: first.school_name ?? "(unnamed school)",
      schoolId: first.school_id,
      schoolCode: set.find((r) => r.type === "school")?.code ?? "",
      status: expired ? "expired" : first.status,
      activatedAt: first.activated_at,
      expiresAt: first.expires_at,
      daysRemaining: daysRemaining(first, now),
      codes: PILOT_TYPES.flatMap((type) => {
        const r = set.find((x) => x.type === type);
        return r ? [{ type, code: r.code, linked: r.linked_count ?? 0,
                      max: r.max_redemptions, status: r.status }] : [];
      }),
    };
  }).sort((a, b) => a.schoolName.localeCompare(b.schoolName));
}

export const PILOT_ENDED_HEADLINE =
  "Your 30-Day School Pilot Has Ended — Upgrade to the $299/mo ($2,999/yr) Founding School Plan to Continue";

/** Gate: does this school's pilot state block access? Paid never. */
export function pilotGate(row: Pick<AccessCodeRow,
  "status" | "expires_at"> | null, now: Date = new Date()):
  { blocked: boolean; headline: string | null } {
  if (!row || !isPilotExpired(row, now))
    return { blocked: false, headline: null };
  return { blocked: true, headline: PILOT_ENDED_HEADLINE };
}
