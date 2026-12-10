import { NextRequest, NextResponse } from "next/server";
import {
  getSupabaseWithToken,
  getSupabaseServiceRole,
  getServiceRoleKeyRole,
  isSupabaseConfigured,
} from "@/lib/supabase";
import { isMissingRelation } from "@/lib/groupChats";
import {
  petDeathOutboxRow,
  petDeathSendStatus,
  sendPetDeathEmail,
} from "@/lib/petDeathEmail";
import { siteUrl } from "@/lib/outreach";
import {
  isServiceRoleAuthError,
} from "@/lib/messageForward";

export const maxDuration = 30;

function bearerToken(req: NextRequest): string | null {
  const auth = req.headers.get("authorization") ?? "";
  return /^Bearer\s+(.+)$/i.exec(auth)?.[1]?.trim() ?? null;
}

function result(
  ok: boolean,
  extra?: Record<string, unknown>,
  status = 200
) {
  return NextResponse.json({ ok, ...extra }, { status });
}

/**
 * Wave 33 Job A pattern — map an admin-client auth-shaped failure to
 * its honest 503. The decoded key role (a role string only — never
 * key material) is what tells the two 42501 causes apart:
 *   - role "anon" (or undecodable / absent): the Vercel value is
 *     NOT a service key → serviceRoleInvalid.
 *   - role "service_role": the key IS a service key, so the 42501
 *     is a missing table GRANT for service_role (migration 0055
 *     grants pet_death_emails to service_role) → needsGrant.
 */
function serviceRoleFailure(serviceKeyRole: string | null) {
  if (serviceKeyRole === "service_role") {
    return result(false, { needsServiceRole: true, needsGrant: true }, 503);
  }
  return result(
    false,
    { needsServiceRole: true, serviceRoleInvalid: true },
    503
  );
}

/**
 * Pet-death email trigger (Wave 34 Job A).
 *
 * POST /api/mascot/pet-death-email { petName, eggName, diedAt } —
 * called fire-and-forget by the browser the moment the daily check
 * (lib/petEgg.ts `applyPetEggDailyCheck`) records a pet death. The
 * caller is the pet's OWNER (their own user id is the recipient);
 * anyone else gets a 401/404 that reveals nothing.
 *
 * Flow: upsert one outbox row into pet_death_emails with
 * ignoreDuplicates on (recipient_id, died_at), so a double trigger
 * records once and sends once → resolve the owner's email via the
 * service-role admin API → send through lib/petDeathEmail.ts, which
 * is the same sendOutreachEmail path as Wave 28 forwarding. Rows
 * that cannot be sent stay 'pending'/'failed' with an honest reason
 * in `error` — nothing is ever silently dropped, and nothing is
 * ever marked 'sent' unless the provider accepted it. With no mail
 * provider configured (the live state — no Resend key is set), the
 * row stays 'pending' with the sender's reason.
 *
 * Response: { ok, sent, pending } — counts only, no emails or
 * private data. sent = the provider accepted the email in this
 * call; pending = the row left queued (mail unconfigured, or the
 * email could not be resolved).
 *
 * Never throws: every failure path returns a JSON result.
 * Degradation: 0055 not applied → { ok:false, needsMigration:true }
 * (42P01 on the outbox insert); no service role → the outbox
 * insert is refused by RLS and the route returns
 * { ok:false, needsServiceRole:true }; a service-role key that is
 * PRESENT but rejected by PostgREST fails the first admin-client
 * call and returns { ok:false, needsServiceRole:true,
 * serviceRoleInvalid:true } — a genuine service key failing with
 * 42501 returns { ok:false, needsServiceRole:true, needsGrant:true }.
 */
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => null)) as {
      petName?: unknown;
      eggName?: unknown;
      diedAt?: unknown;
    } | null;
    const petName =
      typeof body?.petName === "string" ? body.petName.trim() : "";
    const eggName =
      typeof body?.eggName === "string" ? body.eggName.trim() : "";
    const diedAt =
      typeof body?.diedAt === "string" ? body.diedAt.trim() : "";
    if (!petName || !eggName || !/^\d{4}-\d{2}-\d{2}$/.test(diedAt)) {
      return result(false, undefined, 400);
    }

    const token = bearerToken(req);
    if (!token || !isSupabaseConfigured()) {
      return result(false, undefined, 401);
    }
    const sb = getSupabaseWithToken(token);
    if (!sb) {
      return result(false, undefined, 401);
    }
    const { data: userData, error: userError } = await sb.auth.getUser(token);
    const user = !userError ? userData?.user ?? null : null;
    if (!user) {
      return result(false, undefined, 401);
    }

    const admin = getSupabaseServiceRole();
    const serviceKeyRole = getServiceRoleKeyRole();
    const db = admin ?? sb;

    // Outbox upsert. ignoreDuplicates on (recipient_id, died_at) is
    // the idempotency guarantee: only a newly inserted row comes
    // back in `data`, and ONLY it is processed below — a double
    // trigger sends once.
    const row = petDeathOutboxRow({
      recipientId: user.id,
      petName,
      eggName,
      diedAt,
    });
    const { data: inserted, error: insertError } = await db
      .from("pet_death_emails")
      .upsert(row, {
        onConflict: "recipient_id,died_at",
        ignoreDuplicates: true,
      })
      .select("id");
    if (insertError) {
      if (isMissingRelation(insertError)) {
        return result(false, { needsMigration: true }, 503);
      }
      if (admin && isServiceRoleAuthError(insertError)) {
        console.error(
          "[mascot/pet-death-email] service-role key rejected by PostgREST:",
          insertError.message,
          `(key role: ${serviceKeyRole ?? "unknown"})`
        );
        return serviceRoleFailure(serviceKeyRole);
      }
      if (!admin) {
        // No service role: the outbox insert ran as the caller and
        // RLS refused it (server-only table, no policies).
        return result(false, { needsServiceRole: true }, 503);
      }
      console.error(
        "[mascot/pet-death-email] outbox insert failed:",
        insertError.message
      );
      return result(false, undefined, 502);
    }
    const insertedRows = (inserted ?? []) as Array<{ id: string }>;
    if (insertedRows.length === 0) {
      // A row for this pet death already exists — a repeat trigger
      // sends nothing twice.
      return result(true, { sent: 0, pending: 0, skipped: 1 });
    }
    const outboxId = insertedRows[0]?.id;
    if (!outboxId) {
      return result(true, { sent: 0, pending: 1, skipped: 0 });
    }

    // Resolve the owner's email via the service-role admin API —
    // profiles have no email column, so this is the only source.
    let to: string | null = null;
    let recipientName: string | undefined;
    if (admin) {
      const { data: authUser, error: authError } =
        await admin.auth.admin.getUserById(user.id);
      if (!authError && authUser?.user?.email) {
        to = authUser.user.email;
        const metaName = authUser.user.user_metadata?.display_name;
        if (typeof metaName === "string" && metaName.trim()) {
          recipientName = metaName.trim();
        }
      } else if (authError) {
        console.error(
          "[mascot/pet-death-email] resolve email failed:",
          authError.message
        );
      }
    }
    if (!to) {
      const reason =
        "The owner's email address could not be resolved, so the email stays queued.";
      await db
        .from("pet_death_emails")
        .update({ attempts: 1, error: reason })
        .eq("id", outboxId);
      return result(true, { sent: 0, pending: 1, skipped: 0 });
    }

    const sendResult = await sendPetDeathEmail({
      to,
      petName,
      eggName,
      diedAt,
      siteUrl: siteUrl(),
      recipientName,
    });
    const mapped = petDeathSendStatus(sendResult);
    await db
      .from("pet_death_emails")
      .update({
        status: mapped.status,
        provider_message_id: mapped.providerMessageId ?? null,
        error: mapped.error ?? null,
        attempts: 1,
        sent_at: mapped.status === "sent" ? new Date().toISOString() : null,
      })
      .eq("id", outboxId);
    return result(true, {
      sent: mapped.status === "sent" ? 1 : 0,
      pending: mapped.status === "sent" ? 0 : 1,
      skipped: 0,
    });
  } catch (err) {
    console.error(
      "[mascot/pet-death-email] unexpected failure:",
      err instanceof Error ? err.message : "unknown"
    );
    return result(false, undefined, 502);
  }
}
