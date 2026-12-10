/**
 * Pet-death email client trigger (Wave 34 Job A, Dec 10 2026).
 *
 * Fire-and-forget POST to /api/mascot/pet-death-email, mirroring
 * `notifyMessageSent` in lib/groupChats.ts. Called by app/page.tsx
 * the moment the daily check records a pet death — exactly once per
 * death (the caller only fires on the death transition, and the
 * route's (recipient_id, died_at) upsert is the second layer, so a
 * double fire still sends once). Never throws; a failed trigger is
 * console.warned with the route's diagnostic flags so a re-test can
 * see WHICH failure happened from the browser console alone. The
 * local egg state already holds deathEmailStatus "pending", so a
 * failed trigger loses nothing — the row stays queued for a retry.
 */

import { getAccessToken } from "./authedFetch";

export type NotifyPetDeathResult = {
  ok: boolean;
  status?: number;
  skipped?: boolean;
  needsServiceRole?: boolean;
  serviceRoleInvalid?: boolean;
  needsGrant?: boolean;
  needsMigration?: boolean;
};

export async function notifyPetDeath(
  args: { petName: string; eggName: string; diedAt: string },
  fetchImpl?: typeof fetch
): Promise<NotifyPetDeathResult> {
  if (typeof window === "undefined") return { ok: false, skipped: true };
  try {
    const doFetch = fetchImpl ?? fetch;
    const token = await getAccessToken();
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await doFetch("/api/mascot/pet-death-email", {
      method: "POST",
      headers,
      body: JSON.stringify({
        petName: args.petName,
        eggName: args.eggName,
        diedAt: args.diedAt,
      }),
    });
    const status = res.status;
    if (res.ok) return { ok: true, status };
    let detail: Record<string, unknown> = {};
    try {
      const parsed: unknown = await res.json();
      if (parsed && typeof parsed === "object")
        detail = parsed as Record<string, unknown>;
    } catch {
      // Non-JSON error body — the status below is all there is.
    }
    const outcome: NotifyPetDeathResult = {
      ok: false,
      status,
      needsServiceRole: detail.needsServiceRole === true ? true : undefined,
      serviceRoleInvalid:
        detail.serviceRoleInvalid === true ? true : undefined,
      needsGrant: detail.needsGrant === true ? true : undefined,
      needsMigration: detail.needsMigration === true ? true : undefined,
    };
    console.warn(
      "[petDeathNotify] pet-death email failed — the death is recorded locally but no email was queued:",
      JSON.stringify({ status, ...detail })
    );
    return outcome;
  } catch (err) {
    console.warn(
      "[petDeathNotify] pet-death email trigger threw:",
      err instanceof Error ? err.message : "unknown"
    );
    return { ok: false };
  }
}
