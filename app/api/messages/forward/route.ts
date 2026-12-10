import { NextRequest, NextResponse } from "next/server";
import { getSupabaseWithToken, getSupabaseServiceRole, getServiceRoleKeyRole, isSupabaseConfigured } from "@/lib/supabase";
import { isMissingRelation } from "@/lib/groupChats";
import { mailConfigured } from "@/lib/outreachMail";
import {
  buildMessageForwardEmail,
  sendMessageForwardEmail,
} from "@/lib/messageForwardEmail";
import { siteUrl } from "@/lib/outreach";
import {
  dedupeForwardJobs,
  filterRecipientsByForwardPref,
  forwardJobsForMessage,
  isServiceRoleAuthError,
  sendResultToForwardStatus,
  validateForwardMessage,
  type ForwardJob,
} from "@/lib/messageForward";

export const maxDuration = 30;

function bearerToken(req: NextRequest): string | null {
  const auth = req.headers.get("authorization") ?? "";
  return /^Bearer\s+(.+)$/i.exec(auth)?.[1]?.trim() ?? null;
}

type ForwardCounts = { forwarded: number; pending: number; skipped: number };

function result(
  ok: boolean,
  counts: ForwardCounts,
  extra?: Record<string, unknown>,
  status = 200
) {
  return NextResponse.json({ ok, ...counts, ...extra }, { status });
}

/**
 * Wave 33 Job A — map an admin-client auth-shaped failure to its
 * honest 503. The decoded key role (a role string only — never
 * key material) is what tells the two 42501 causes apart:
 *   - role "anon" (or undecodable / absent): the Vercel value is
 *     NOT a service key → serviceRoleInvalid. Fix the VALUE in
 *     Vercel (Preview scope), not the code.
 *   - role "service_role": the key IS a service key, so the 42501
 *     is a missing table GRANT for service_role (migration 0054
 *     — group_chats / group_chat_members / profiles /
 *     message_email_forwards have no service_role grant in the
 *     repo, and Supabase no longer auto-grants new tables) →
 *     needsGrant. Re-typing the key cannot fix this; applying the
 *     grant migration can. serviceRoleInvalid is deliberately NOT
 *     set here — reporting a genuine key as invalid sent the Dec
 *     10 investigation after the wrong fix.
 */
function serviceRoleFailure(
  serviceKeyRole: string | null,
  counts: ForwardCounts = { forwarded: 0, pending: 0, skipped: 0 }
) {
  if (serviceKeyRole === "service_role") {
    return result(false, counts, { needsServiceRole: true, needsGrant: true }, 503);
  }
  return result(
    false,
    counts,
    { needsServiceRole: true, serviceRoleInvalid: true },
    503
  );
}

/**
 * Message-to-email forwarding trigger (Wave 28 Job A).
 *
 * POST /api/messages/forward { groupId, messageId } — called
 * fire-and-forget by the browser right after sendGroupMessage /
 * shareGuideToGroup stores the message. The caller must be the
 * message SENDER (and a group member); anyone else gets a bare
 * 404 that reveals nothing about whether the message exists.
 *
 * Flow: load the message with the caller's token-scoped client →
 * load the group + member ids (service role when available, the
 * caller's client otherwise — the caller is a member, so RLS
 * allows it) → one forward job per member except the sender →
 * drop recipients whose profiles.email_forward_messages is OFF
 * (no row at all for them; a missing pref column counts as ON)
 * → upsert one outbox row per remaining recipient with
 * ignoreDuplicates on (message_id, recipient_id), so a double
 * trigger inserts once and sends once → for each NEWLY inserted
 * row only, resolve the recipient's email via the service-role
 * admin API and send through lib/outreachMail.ts. Rows that
 * cannot be sent stay 'pending'/'failed' with an honest reason
 * in `error` — nothing is ever silently dropped, and nothing is
 * ever marked 'sent' unless the provider accepted it.
 *
 * Response: { ok, forwarded, pending, skipped } — counts only,
 * no emails or private data. forwarded = emails the provider
 * accepted in this call; pending = new rows left queued (mail
 * unconfigured, or the email could not be resolved); skipped =
 * recipients with forwarding off, plus recipients whose forward
 * row already existed (a repeat trigger sends nothing twice).
 *
 * Never throws: every failure path returns a JSON result.
 * Degradation: 0052 not applied → { ok:false, needsMigration:true }
 * (42P01 on the outbox insert); no service role → the outbox
 * insert is refused by RLS and the route returns
 * { ok:false, needsServiceRole:true }; a service-role key that is
 * PRESENT but rejected by PostgREST (mistyped, wrong project,
 * expired — the Dec 7 role-code failure was the same key typed by
 * hand — or the anon key pasted in its place, which fails the
 * first admin-client call with 42501 instead of a 401) fails the
 * first admin-client call and returns
 * { ok:false, needsServiceRole:true, serviceRoleInvalid:true } —
 * the two key failures are distinguishable in the response, and a
 * rejected key is never again masked as a bare 404 ("group not
 * found") or a generic 502. The client trigger (notifyMessageSent)
 * logs any non-OK answer with these flags, so a re-test can see
 * WHICH failure happened from the browser console alone. Mail
 * unconfigured → rows stay 'pending' with the sender's reason.
 * The in-app message itself was already sent before this trigger
 * runs, so a failed forward never takes the message down with it.
 *
 * Diagnostic matrix (what the re-test sees, Dec 10: 0 outbox rows):
 * - no POST in the network tab → the client trigger never fired
 *   (or the fetch threw — both are now console.warned).
 * - 401 → no Bearer token (signed out / session lost).
 * - 404 → genuinely not the sender, not a member, or no such message.
 * - 503 needsServiceRole (no serviceRoleInvalid) → the key is
 *   missing in Vercel Preview: no admin client exists, so the
 *   outbox insert ran as the caller and RLS refused it.
 * - 503 needsServiceRole + serviceRoleInvalid → the key IS set in
 *   Preview but is not a service key: a rejected key (401 "Invalid
 *   API key", PGRST301 expired JWT) OR the anon key pasted in the
 *   service key's place (42501 "permission denied for table ..." on
 *   the first admin-client call). Fix the VALUE in Vercel
 *   (Preview scope), not the code. The Dec 10 live case was this
 *   shape: the group load failed with 42501 at 07:53–07:56 while
 *   B's messages sent fine, and the old detector did not recognise
 *   42501, so the route logged "load group failed" and answered a
 *   bare 404 instead of this 503.
 * - 503 needsServiceRole + needsGrant (Wave 33 Job A) → the key
 *   IS a genuine service key (the Vercel runtime log reads
 *   "[supabase] service-role key role: service_role") and the
 *   42501 is a missing table GRANT for service_role instead:
 *   group_chats / group_chat_members / profiles /
 *   message_email_forwards have no service_role grant anywhere in
 *   the repo, and Supabase no longer auto-grants new public
 *   tables (new projects since May 30 2026, all existing projects
 *   Oct 30 2026). A genuine service key bypasses RLS but still
 *   needs a table GRANT — the old claim that a 42501 "proves the
 *   key is not a service key" was true only under the old
 *   auto-grant default and is false now. Fix: apply migration
 *   0054 live; re-typing the key cannot fix this one. The decoded
 *   role is what separates this case from the one above — never
 *   guess from the 42501 alone.
 * - The same missing-grant cause, on a DIFFERENT table, is behind
 *   the recurring "[/api/silent-help] list failed: permission
 *   denied for table silent_help_alerts" (every ~30s): that route
 *   reads with the ANON client and migration 0017 granted the
 *   table to nobody at all. Migration 0054 grants it to anon +
 *   authenticated per its policies; it has nothing to do with the
 *   service key.
 */
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => null)) as {
      groupId?: unknown;
      messageId?: unknown;
    } | null;
    const groupId = typeof body?.groupId === "string" ? body.groupId.trim() : "";
    const messageId = typeof body?.messageId === "string" ? body.messageId.trim() : "";
    if (!groupId || !messageId) {
      return result(false, { forwarded: 0, pending: 0, skipped: 0 }, undefined, 400);
    }

    const token = bearerToken(req);
    if (!token || !isSupabaseConfigured()) {
      return result(false, { forwarded: 0, pending: 0, skipped: 0 }, undefined, 401);
    }
    const sb = getSupabaseWithToken(token);
    if (!sb) {
      return result(false, { forwarded: 0, pending: 0, skipped: 0 }, undefined, 401);
    }
    const { data: userData, error: userError } = await sb.auth.getUser(token);
    const user = !userError ? userData?.user ?? null : null;
    if (!user) {
      return result(false, { forwarded: 0, pending: 0, skipped: 0 }, undefined, 401);
    }

    // (a) The message, read as the caller — RLS already limits
    // this to groups the caller belongs to. Sender-only: a
    // non-sender gets the same bare 404 as a missing message.
    const { data: messageRow, error: messageError } = await sb
      .from("group_chat_messages")
      .select("id, group_id, sender_id, message_type, content, guide_snapshot")
      .eq("id", messageId)
      .maybeSingle();
    if (messageError && isMissingRelation(messageError)) {
      return result(
        false,
        { forwarded: 0, pending: 0, skipped: 0 },
        { needsMigration: true },
        503
      );
    }
    const message = messageRow as {
      id: string;
      group_id: string;
      sender_id: string;
      message_type: "text" | "guide";
      content: string;
      guide_snapshot?: Record<string, unknown> | null;
    } | null;
    if (
      !message ||
      message.group_id !== groupId ||
      message.sender_id !== user.id
    ) {
      return result(false, { forwarded: 0, pending: 0, skipped: 0 }, undefined, 404);
    }
    // Caller must still be a member (left the group after sending).
    const { data: membership, error: memberError } = await sb
      .from("group_chat_members")
      .select("user_id")
      .eq("group_id", groupId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (memberError && isMissingRelation(memberError)) {
      return result(
        false,
        { forwarded: 0, pending: 0, skipped: 0 },
        { needsMigration: true },
        503
      );
    }
    if (!membership) {
      return result(false, { forwarded: 0, pending: 0, skipped: 0 }, undefined, 404);
    }

    const contentError = validateForwardMessage({
      messageType: message.message_type,
      content: message.content,
    });
    if (contentError) {
      return result(false, { forwarded: 0, pending: 0, skipped: 0 }, undefined, 422);
    }

    // (b) Group + member ids. Service role when configured; the
    // caller's client otherwise (the caller is a member, so RLS
    // allows these reads). The outbox write below still needs the
    // service role — RLS has no policies for anon/authenticated.
    const admin = getSupabaseServiceRole();
    // Wave 33 Job A — the decoded role of the configured key
    // (role string only, never key material): what separates a
    // wrong key (role "anon" → serviceRoleInvalid) from a missing
    // table grant (role "service_role" → needsGrant) when an
    // admin-client call fails with 42501. Also logged once per
    // instance by getSupabaseServiceRole itself.
    const serviceKeyRole = getServiceRoleKeyRole();
    const db = admin ?? sb;
    const { data: groupRow, error: groupError } = await db
      .from("group_chats")
      .select("id, name")
      .eq("id", groupId)
      .maybeSingle();
    const group = groupRow as { id: string; name: string } | null;
    if (groupError || !group) {
      // A rejected service-role key fails HERE first (the group
      // load is the first admin-client call) — surface it as the
      // key failure it is, never as a bare 404. That includes the
      // 42501 shape: the anon key pasted as the service key runs
      // as role `anon`, which has no grant on group_chats, so
      // PostgREST answers "permission denied for table
      // group_chats" instead of a 401. Wave 33 Job A: a genuine
      // service key fails the SAME way when the table has no
      // GRANT for service_role (migration 0014 granted
      // group_chats to `authenticated` only, and Supabase no
      // longer auto-grants) — the decoded role in the log line
      // is what tells the two apart, and the response flag
      // follows it (serviceRoleInvalid = wrong key value,
      // needsGrant = right key, missing grant).
      if (groupError && admin && isServiceRoleAuthError(groupError)) {
        console.error(
          "[messages/forward] service-role key rejected by PostgREST:",
          groupError.message,
          `(key role: ${serviceKeyRole ?? "unknown"})`
        );
        return serviceRoleFailure(serviceKeyRole);
      }
      if (groupError) {
        console.error("[messages/forward] load group failed:", groupError.message);
      }
      return result(false, { forwarded: 0, pending: 0, skipped: 0 }, undefined, 404);
    }
    const { data: memberRows, error: membersError } = await db
      .from("group_chat_members")
      .select("user_id")
      .eq("group_id", groupId);
    if (membersError) {
      if (admin && isServiceRoleAuthError(membersError)) {
        console.error(
          "[messages/forward] service-role key rejected by PostgREST:",
          membersError.message,
          `(key role: ${serviceKeyRole ?? "unknown"})`
        );
        return serviceRoleFailure(serviceKeyRole);
      }
      console.error("[messages/forward] load members failed:", membersError.message);
      return result(false, { forwarded: 0, pending: 0, skipped: 0 }, undefined, 502);
    }
    const memberIds = ((memberRows ?? []) as Array<{ user_id: string }>).map(
      (m) => m.user_id
    );

    // Sender display name for the email (profile first, then the
    // auth metadata name, then the honest fallback).
    let senderProfile: {
      display_name?: string | null;
      username?: string | null;
    } | null = null;
    if (admin) {
      const { data: profileRow } = await admin
        .from("profiles")
        .select("display_name, username")
        .eq("user_id", user.id)
        .maybeSingle();
      const row = profileRow as {
        display_name?: string | null;
        username?: string | null;
      } | null;
      if (row) senderProfile = row;
    }
    const metaName = user.user_metadata?.display_name as string | undefined;
    if (metaName && !senderProfile?.display_name) {
      senderProfile = { ...(senderProfile ?? {}), display_name: metaName };
    }

    const jobs = forwardJobsForMessage({
      message,
      group,
      memberIds,
      senderProfile,
    });
    if (jobs.length === 0) {
      return result(true, { forwarded: 0, pending: 0, skipped: 0 });
    }

    // (c) Per-user toggle. Service role only — another member's
    // pref is not the caller's to read through RLS. A missing
    // column/table (0052 not applied yet) means ON for everyone;
    // any other read failure degrades the same way, never crashes.
    // OFF means no outbox row at all for that user.
    const recipientIds = jobs.map((j) => j.recipientId);
    const prefByRecipient = new Map<string, boolean | null | undefined>();
    if (admin && recipientIds.length > 0) {
      const { data: prefRows, error: prefError } = await admin
        .from("profiles")
        .select("user_id, email_forward_messages")
        .in("user_id", recipientIds);
      if (prefError) {
        console.error(
          "[messages/forward] pref read failed, treating as ON:",
          prefError.message
        );
      } else {
        for (const row of (prefRows ?? []) as Array<{
          user_id: string;
          email_forward_messages?: boolean | null;
        }>) {
          prefByRecipient.set(row.user_id, row.email_forward_messages);
        }
      }
    }
    const onIds = new Set(
      filterRecipientsByForwardPref(recipientIds, prefByRecipient)
    );
    const counts: ForwardCounts = {
      forwarded: 0,
      pending: 0,
      skipped: recipientIds.length - onIds.size,
    };
    const jobsOn = dedupeForwardJobs(
      jobs.filter((j) => onIds.has(j.recipientId))
    );
    if (jobsOn.length === 0) {
      return result(true, counts);
    }

    // (d) Outbox upsert. ignoreDuplicates on (message_id,
    // recipient_id) is the idempotency guarantee: only newly
    // inserted rows come back in `data`, and ONLY those are
    // processed below — a double trigger sends once.
    const outboxRows = jobsOn.map((job) => ({
      message_id: job.messageId,
      recipient_id: job.recipientId,
      chat_kind: "group",
      chat_id: job.chatId,
      chat_name: job.chatName,
      sender_id: job.senderId,
      sender_name: job.senderName,
      content: job.content,
      message_type: job.messageType,
      guide_title: job.guideTitle,
      status: "pending",
      attempts: 0,
    }));
    const { data: inserted, error: insertError } = await db
      .from("message_email_forwards")
      .upsert(outboxRows, {
        onConflict: "message_id,recipient_id",
        ignoreDuplicates: true,
      })
      .select("id, message_id, recipient_id");
    if (insertError) {
      if (isMissingRelation(insertError)) {
        return result(
          false,
          { forwarded: 0, pending: 0, skipped: 0 },
          { needsMigration: true },
          503
        );
      }
      // A rejected service-role key fails the insert with 401
      // ("Invalid API key", no code) — or with 42501 when the key
      // in use is the anon key (it runs as role `anon`, which has
      // no grant on the outbox table) — same flag as the group-load
      // site above, so the key failure reads the same wherever it
      // surfaces. Wave 33 Job A: a genuine service key fails the
      // insert with the SAME 42501 — migration 0052 granted the
      // outbox to nobody — so the decoded role decides the flag
      // (serviceRoleInvalid = wrong key, needsGrant = missing
      // grant). Gated on admin: without a service key the insert
      // ran as the caller, and a 42501 there is the caller's RLS
      // refusal, not a key problem (the branch below handles it).
      if (admin && isServiceRoleAuthError(insertError)) {
        console.error(
          "[messages/forward] service-role key rejected by PostgREST:",
          insertError.message,
          `(key role: ${serviceKeyRole ?? "unknown"})`
        );
        return serviceRoleFailure(serviceKeyRole);
      }
      if (
        insertError.code === "42501" ||
        /row-level security/i.test(insertError.message ?? "")
      ) {
        console.error(
          "[messages/forward] outbox insert refused (no service role):",
          insertError.message
        );
        return result(
          false,
          { forwarded: 0, pending: 0, skipped: 0 },
          { needsServiceRole: true },
          503
        );
      }
      console.error("[messages/forward] outbox insert failed:", insertError.message);
      return result(false, { forwarded: 0, pending: 0, skipped: 0 }, undefined, 502);
    }
    const insertedRows = (inserted ?? []) as Array<{
      id: string;
      message_id: string;
      recipient_id: string;
    }>;
    // Rows that already existed were skipped by the upsert — a
    // repeat trigger, counted as skipped, never re-sent.
    counts.skipped += jobsOn.length - insertedRows.length;
    const jobByRecipient = new Map(jobsOn.map((j) => [j.recipientId, j]));

    // (e) Send each newly inserted row, sequentially (groups are
    // small). A row that cannot be sent stays pending/failed with
    // its reason — a later retry can pick it up.
    for (const row of insertedRows) {
      const job: ForwardJob | undefined = jobByRecipient.get(row.recipient_id);
      if (!job) continue;
      const mark = async (patch: Record<string, unknown>) => {
        if (!admin) return;
        const { error } = await admin
          .from("message_email_forwards")
          .update(patch)
          .eq("id", row.id);
        if (error) {
          console.error("[messages/forward] outbox update failed:", error.message);
        }
      };
      const leavePending = async (reason: string) => {
        await mark({ status: "pending", error: reason, attempts: 1 });
        counts.pending += 1;
      };
      // Email resolution needs the service role — profiles have
      // no email column, the admin API is the only source.
      if (!admin) {
        await leavePending(
          "Service role is not configured — cannot look up the recipient's email address. The forward stays queued."
        );
        continue;
      }
      const { data: recipientData, error: lookupError } =
        await admin.auth.admin.getUserById(row.recipient_id);
      const email = recipientData?.user?.email ?? null;
      if (lookupError || !email) {
        await leavePending(
          lookupError
            ? `Could not look up the recipient's email address: ${lookupError.message}. The forward stays queued.`
            : "The recipient has no email address on file. The forward stays queued."
        );
        continue;
      }
      // Branded email (Job B): same subject + plain-text body Job A
      // built, plus the HTML part — the text part is unchanged.
      const forwardEmail = buildMessageForwardEmail({
        senderName: job.senderName,
        chatName: job.chatName,
        chatKind: "group",
        messageType: job.messageType,
        content: job.content,
        guideTitle: job.guideTitle,
        siteUrl: siteUrl(),
      });
      if (!mailConfigured()) {
        // sendMessageForwardEmail short-circuits to { queued:true }
        // with no network call when unconfigured — reuse its reason
        // verbatim so there is one source of truth for it.
        const queued = await sendMessageForwardEmail({
          to: email,
          subject: forwardEmail.subject,
          html: forwardEmail.html,
          text: forwardEmail.text,
        });
        const reason =
          !queued.sent && queued.queued
            ? queued.reason
            : "No mail provider is configured. The forward stays queued.";
        await leavePending(reason);
        continue;
      }
      const sendResult = await sendMessageForwardEmail({
        to: email,
        subject: forwardEmail.subject,
        html: forwardEmail.html,
        text: forwardEmail.text,
      });
      const mapped = sendResultToForwardStatus(sendResult);
      if (mapped.status === "sent") {
        await mark({
          status: "sent",
          provider_message_id: mapped.providerMessageId ?? null,
          error: null,
          attempts: 1,
          sent_at: new Date().toISOString(),
        });
        counts.forwarded += 1;
      } else if (mapped.status === "failed") {
        // Counted under pending: the row is not sent, it awaits a
        // later retry — same as a pending row, with its reason kept.
        await mark({
          status: "failed",
          error: mapped.error ?? "Mail provider refused the send.",
          attempts: 1,
        });
        counts.pending += 1;
      } else {
        await leavePending(
          mapped.error ?? "Mail is not configured. The forward stays queued."
        );
      }
    }

    return result(true, counts);
  } catch (err) {
    console.error(
      "[messages/forward] unexpected error:",
      err instanceof Error ? err.message : "unknown"
    );
    return result(false, { forwarded: 0, pending: 0, skipped: 0 }, undefined, 500);
  }
}
