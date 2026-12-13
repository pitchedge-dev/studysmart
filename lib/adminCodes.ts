/**
 * Founder Code & QR Manager (/admin/codes, Wave 38 Job D) — pure
 * helpers shared by the page and its tests.
 *
 * One row shape for the four real code tables:
 *   scholar    scholar_access_codes (migration 0046)
 *   vip        school_vip_codes     (migration 0016)
 *   role       school_role_codes    (migrations 0037/0053)
 *   classroom  class_codes          (migration 0038)
 *
 * QR payload honesty: a classroom QR encodes the real join deep
 * link (lib/classCodeQr.ts — scanning opens My Tasks with the Join
 * Class dialog pre-filled). There is no equivalent deep-link
 * handler for Scholar / VIP / role codes yet, so those QRs encode
 * the code text itself — a phone camera reads the exact code to
 * type into the matching entry box. The UI says so; it never
 * claims a scan auto-links those codes.
 */

import { buildClassJoinUrl } from "./classCodeQr";

export type AdminCodeKind = "scholar" | "vip" | "role" | "classroom";

export const ADMIN_CODE_KINDS: AdminCodeKind[] = [
  "scholar",
  "vip",
  "role",
  "classroom",
];

export const ADMIN_CODE_KIND_LABELS: Record<AdminCodeKind, string> = {
  scholar: "Scholar",
  vip: "VIP Pilot",
  role: "School Role",
  classroom: "Classroom",
};

export type AdminCodeRow = {
  id: string;
  kind: AdminCodeKind;
  code: string;
  /** e.g. "Teacher · shared", class name, "checkout". */
  label: string;
  /** unused / redeemed / active — as the source table reports it. */
  status: string;
  schoolName: string | null;
  createdAt: string | null;
  /** Only rows that can still be revoked (unused / unredeemed /
   *  live join key). A redeemed code is history, never deletable
   *  from here — deleting it would rewrite who got access. */
  revocable: boolean;
};

export function isAdminCodeKind(value: unknown): value is AdminCodeKind {
  return (
    typeof value === "string" &&
    (ADMIN_CODE_KINDS as string[]).includes(value)
  );
}

/** Search + kind filter for the manager table. Case-insensitive,
 *  matches code, label, status, and school name. */
export function filterAdminCodes(
  rows: AdminCodeRow[],
  query: string,
  kind: AdminCodeKind | "all"
): AdminCodeRow[] {
  const q = query.trim().toLowerCase();
  return rows.filter((row) => {
    if (kind !== "all" && row.kind !== kind) return false;
    if (!q) return true;
    return [row.code, row.label, row.status, row.schoolName ?? ""]
      .join(" ")
      .toLowerCase()
      .includes(q);
  });
}

/**
 * What a row's QR code encodes (see header for the honesty rule).
 * Classroom rows get the join deep link when the origin is usable;
 * everything else (and a bad origin) falls back to the code text.
 */
export function adminCodeQrPayload(
  origin: string,
  row: Pick<AdminCodeRow, "kind" | "code">
): string {
  if (row.kind === "classroom") {
    const url = buildClassJoinUrl(origin, row.code);
    if (url) return url;
  }
  try { return `${new URL(origin).origin}/?code=${encodeURIComponent(row.code)}`; } catch { return row.code; }
}

/** Download filename for a row's QR PNG. */
export function adminCodeQrFilename(
  row: Pick<AdminCodeRow, "kind" | "code">
): string {
  const safe = row.code.replace(/[^A-Za-z0-9-]+/g, "-");
  return `studysmart-${row.kind}-${safe}-qr.png`;
}

/** The confirm sentence before revoking — names the real effect
 *  per kind, including the classroom enrolment cascade. */
export function revokeConfirmMessage(
  row: Pick<AdminCodeRow, "kind" | "code">
): string {
  switch (row.kind) {
    case "scholar":
      return `Revoke Scholar code ${row.code}? It will stop working immediately and be deleted. This cannot be undone.`;
    case "vip":
      return `Revoke VIP pilot code ${row.code}? The school will no longer be able to redeem it. This cannot be undone.`;
    case "role":
      return `Revoke role code ${row.code}? Anyone who has not joined with it yet will no longer be able to. People who already joined keep their membership. This cannot be undone.`;
    case "classroom":
      return `Revoke classroom code ${row.code}? The class and its enrolment list will be deleted. This cannot be undone.`;
  }
}
