/**
 * Wave 45 — family_groups server writes (service-role client).
 * Idempotent by stripe_subscription_id: webhook + success-page
 * backstop racing or repeating never mint a second code set.
 * Pre-migration 0076 the table is absent and every call fails
 * honestly ({ ok: false }) — codes are never faked.
 */
import {
  decideSeatClaim,
  generateFamilyCodeSet,
  planFamilyGrant,
  type FamilyGroupRow,
  type FamilyRole,
} from "./familyCodes";

/** Minimal structural surface; the real service-role client fits. */
export type FamilyGroupClient = {
  from(table: string): {
    select(columns: string): {
      eq(column: string, value: string): {
        maybeSingle(): Promise<{ data: FamilyGroupRow | null; error: { message: string; code?: string } | null }>;
      };
    };
    insert(row: Record<string, unknown>): Promise<{ error: { message: string; code?: string } | null }>;
    update(row: Record<string, unknown>): {
      eq(column: string, value: string): {
        is(column: string, value: null): {
          select(columns: string): Promise<{ data: FamilyGroupRow[] | null; error: { message: string; code?: string } | null }>;
        };
      };
    };
  };
};

const COLUMNS =
  "id, stripe_subscription_id, owner_user_id, parent_code_1, parent_code_2, child_code_1, child_code_2, referral_code, parent_user_id_1, parent_user_id_2, child_user_id_1, child_user_id_2";
/** Spec columns only — used when seat columns don't exist yet. */
const SPEC_COLUMNS =
  "id, stripe_subscription_id, owner_user_id, parent_code_1, parent_code_2, child_code_1, child_code_2, referral_code";

export type EnsureFamilyResult =
  | { ok: true; group: FamilyGroupRow; alreadyExisted: boolean }
  | { ok: false; error: string };

async function readGroup(
  client: FamilyGroupClient,
  subscriptionId: string
): Promise<{ group: FamilyGroupRow | null; error: string | null }> {
  const full = await client.from("family_groups").select(COLUMNS).eq("stripe_subscription_id", subscriptionId).maybeSingle();
  if (!full.error) return { group: full.data, error: null };
  // Seat columns may not exist pre-0076-final: retry spec columns.
  const spec = await client.from("family_groups").select(SPEC_COLUMNS).eq("stripe_subscription_id", subscriptionId).maybeSingle();
  if (!spec.error) return { group: spec.data, error: null };
  return { group: null, error: spec.error.message };
}

export async function getFamilyGroup(
  client: FamilyGroupClient | null,
  subscriptionId: string
): Promise<EnsureFamilyResult> {
  if (!client) return { ok: false, error: "service role not configured" };
  const { group, error } = await readGroup(client, subscriptionId);
  if (error) return { ok: false, error };
  if (!group) return { ok: false, error: "family group not found yet" };
  return { ok: true, group, alreadyExisted: true };
}

export async function ensureFamilyGroup(
  client: FamilyGroupClient | null,
  args: { subscriptionId: string; ownerUserId: string }
): Promise<EnsureFamilyResult> {
  if (!args.subscriptionId) return { ok: false, error: "no subscription id" };
  if (!client) return { ok: false, error: "service role not configured" };
  for (let attempt = 0; attempt < 5; attempt++) {
    const { group: existing, error: readError } = await readGroup(client, args.subscriptionId);
    if (readError) return { ok: false, error: readError };
    const planned = planFamilyGrant(existing, {
      subscriptionId: args.subscriptionId,
      ownerUserId: args.ownerUserId,
      codes: generateFamilyCodeSet(),
    });
    if (planned.action === "existing")
      return { ok: true, group: planned.group, alreadyExisted: true };
    const { error: insertError } = await client
      .from("family_groups")
      .insert(planned.row as unknown as Record<string, unknown>);
    if (!insertError) {
      const { group } = await readGroup(client, args.subscriptionId);
      return { ok: true, group: group ?? planned.row, alreadyExisted: false };
    }
    // Unique violation: concurrent grant for this subscription
    // (next loop's re-read returns it) or a code collision
    // (next loop regenerates). Anything else is a real failure
    // (e.g. table absent pre-0076) — stop honestly.
    if (insertError.code !== "23505") return { ok: false, error: insertError.message };
  }
  return { ok: false, error: "could not create family group" };
}

export type ClaimSeatResult =
  | { ok: true; group: FamilyGroupRow; alreadyClaimed: boolean; code: string }
  | { ok: false; reason: "seat_taken" | "not_ready" | "no_user"; error: string };

/**
 * Consume seat 1 for the chosen role, bound to the signed-in
 * account. Race-guarded update (only while the seat is still
 * empty); same-user re-claim is idempotent. If the seat columns
 * don't exist yet, fails honestly as not_ready.
 */
export async function claimFamilySeat(
  client: FamilyGroupClient | null,
  args: { subscriptionId: string; role: FamilyRole; userId: string }
): Promise<ClaimSeatResult> {
  if (!client)
    return { ok: false, reason: "not_ready", error: "Family seats aren't connected yet — your codes below still work." };
  const ensured = await getFamilyGroup(client, args.subscriptionId);
  if (!ensured.ok)
    return { ok: false, reason: "not_ready", error: "Your family group isn't ready yet — try again in a moment." };
  const decision = decideSeatClaim(ensured.group, args.role, args.userId);
  if (!decision.ok)
    return {
      ok: false,
      reason: decision.reason === "no_user" ? "no_user" : "seat_taken",
      error:
        decision.reason === "no_user"
          ? "Sign in first so the seat can go on your account."
          : "That seat is already taken by another account — use the second code to join instead.",
    };
  if (decision.alreadyClaimed)
    return { ok: true, group: ensured.group, alreadyClaimed: true, code: decision.code };
  const { data, error } = await client
    .from("family_groups")
    .update({ [decision.seatColumn]: args.userId })
    .eq("stripe_subscription_id", args.subscriptionId)
    .is(decision.seatColumn, null)
    .select(COLUMNS);
  if (error)
    return { ok: false, reason: "not_ready", error: "Seat binding isn't ready yet — your codes below still work." };
  if (!data || data.length === 0) {
    // Lost a race: re-read and re-decide (idempotent if it's us).
    const again = await getFamilyGroup(client, args.subscriptionId);
    if (again.ok) {
      const recheck = decideSeatClaim(again.group, args.role, args.userId);
      if (recheck.ok && recheck.alreadyClaimed)
        return { ok: true, group: again.group, alreadyClaimed: true, code: recheck.code };
    }
    return { ok: false, reason: "seat_taken", error: "That seat was just taken by another account — use the second code to join instead." };
  }
  return { ok: true, group: data[0], alreadyClaimed: false, code: decision.code };
}
