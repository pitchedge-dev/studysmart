/**
 * Message-to-email forwarding — pure helpers (Wave 28 Job A, Dec 9 2026).
 *
 * The app has NO 1:1 DM system — messaging is group chats only (a
 * 2-person group is the DM equivalent). When a message is sent, the
 * browser fire-and-forget POSTs /api/messages/forward, and that
 * route uses these helpers to build one forward job per recipient,
 * build the plain-text email, and map send results back to outbox
 * rows. Everything in this file is pure and fully unit-testable:
 * no network, no Supabase, no window. The route owns all I/O.
 *
 * The plain-text body built here is the fallback the route sends
 * today. Job B will wrap this content in branded HTML — it imports
 * buildForwardEmailContent, so the shape it returns (subject, text,
 * preview, truncated, chatLabel, senderName) is stable by design.
 *
 * No DM label is ever invented: every forward names its group chat
 * by name ("in Test Group ABC"), because a 2-person group is the
 * only DM equivalent and the data cannot tell it apart from any
 * other group.
 */

import type { SendResult } from "./outreachMail";

/** Body preview cap — the email shows at most this much of the
 *  message, then a "read the full message" link to the chat. */
export const FORWARD_PREVIEW_MAX_CHARS = 500;
/** Subject cap — `[Sender] said: "[preview]"` stays under this. */
export const FORWARD_SUBJECT_MAX_CHARS = 100;

export type ForwardMessageType = "text" | "guide";

export type ForwardJob = {
  messageId: string;
  recipientId: string;
  chatId: string;
  chatName: string;
  senderId: string;
  senderName: string;
  content: string;
  messageType: ForwardMessageType;
  /** Guide-share messages only; null for plain text. */
  guideTitle: string | null;
};

export type ForwardEmailContent = {
  subject: string;
  text: string;
  /** The message preview the email shows (max ~500 chars). */
  preview: string;
  /** True when the preview was cut short — the email then links
   *  to the chat to read the full message. */
  truncated: boolean;
  /** "in <group name>" — the chat the message came from. */
  chatLabel: string;
  senderName: string;
};

/** Minimal message shape the jobs builder needs (a
 *  GroupChatMessageRow, or the route's select of it). */
export type ForwardMessageInput = {
  id: string;
  group_id: string;
  sender_id: string;
  message_type: ForwardMessageType;
  content: string;
  guide_snapshot?: Record<string, unknown> | null;
};

export type ForwardGroupInput = {
  id: string;
  name: string;
};

export type SenderProfileInput = {
  display_name?: string | null;
  username?: string | null;
} | null;

/**
 * Truncate at a word boundary, never mid-word, and append "…" when
 * anything was cut. Total length never exceeds maxChars (the "…"
 * is reserved inside the budget). A single word longer than the
 * budget is the only case that cuts mid-word — there is no boundary
 * to cut at. Whitespace is collapsed first, so the preview is one
 * clean line.
 */
export function truncatePreview(
  text: string,
  maxChars: number
): { text: string; truncated: boolean } {
  const clean = text.trim().replace(/\s+/g, " ");
  if (clean.length <= maxChars) return { text: clean, truncated: false };
  if (maxChars <= 1) return { text: "…", truncated: true };
  const slice = clean.slice(0, maxChars - 1);
  const lastSpace = slice.lastIndexOf(" ");
  const cut = lastSpace > 0 ? slice.slice(0, lastSpace) : slice;
  return { text: `${cut}…`, truncated: true };
}

/** HTML-escape for Job B's HTML template (one escaping helper for
 *  the whole forward feature — the plain-text body never needs it,
 *  but sender names, chat names and message text all reach HTML
 *  eventually, so escape at the boundary, not per caller). */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Defensive title for a shared-guide snapshot — mirrors
 * guideTitleOf in lib/groupChats.ts (kept local so this module
 * stays dependency-free; the snapshot only ever promises a topic).
 */
export function guideTitleFromSnapshot(
  snapshot: Record<string, unknown> | null | undefined
): string {
  if (!snapshot) return "Shared guide";
  const topic = snapshot.topic;
  if (typeof topic === "string" && topic.trim()) return topic.trim();
  const title = snapshot.guideTitle;
  if (typeof title === "string" && title.trim()) return title.trim();
  return "Shared guide";
}

/** Sender display name: display name, else username, else the
 *  honest fallback — never an empty string, never invented. */
export function senderDisplayName(
  senderProfile: SenderProfileInput
): string {
  return (
    senderProfile?.display_name?.trim() ||
    senderProfile?.username?.trim() ||
    "Someone"
  );
}

/**
 * The one line a message becomes in an email. Plain text: the full
 * content, collapsed to one line. Guide share: the share line
 * "shared a guide: [title]".
 */
export function forwardMessageLine(args: {
  messageType: ForwardMessageType;
  content: string;
  guideTitle: string | null;
}): string {
  if (args.messageType === "guide") {
    return `shared a guide: ${args.guideTitle?.trim() || "Shared guide"}`;
  }
  return args.content.trim();
}

/**
 * Build the plain-text forward email. Subject: `[Sender] said:
 * "[preview]"`, kept under ~100 chars by shortening the quoted
 * part at a word boundary. Body: the sender line, the message
 * preview (max ~500 chars — the full message when it fits), which
 * chat it came from, and a link to open the chat. When the preview
 * was cut short the body says so and points at the same chat link
 * (there is no per-message deep link — /?section=friends opens
 * the chat list). The footer tells the recipient how to stop these
 * emails; the toggle itself is Job C's UI.
 */
export function buildForwardEmailContent(args: {
  senderName: string;
  chatName: string;
  chatKind: "group";
  messageType: ForwardMessageType;
  content: string;
  guideTitle: string | null;
  siteUrl: string;
}): ForwardEmailContent {
  const senderName = args.senderName.trim() || "Someone";
  const chatName = args.chatName.trim() || "your group chat";
  const chatLabel = `in ${chatName}`;
  const chatUrl = `${args.siteUrl.replace(/\/+$/, "")}/?section=friends`;
  const line = forwardMessageLine({
    messageType: args.messageType,
    content: args.content,
    guideTitle: args.guideTitle,
  });
  const preview = truncatePreview(line, FORWARD_PREVIEW_MAX_CHARS);

  const prefix = `${senderName} said: "`;
  const suffix = `"`;
  const quoteBudget = Math.max(
    0,
    FORWARD_SUBJECT_MAX_CHARS - prefix.length - suffix.length
  );
  const subjectPreview = truncatePreview(preview.text, quoteBudget).text;
  const subject = `${prefix}${subjectPreview}${suffix}`;

  const bodyLines = [
    `${senderName} said ${chatLabel}:`,
    "",
    `"${preview.text}"`,
    "",
  ];
  if (preview.truncated) {
    bodyLines.push(
      "This message was longer — open the chat to read it in full:",
      "",
      chatUrl,
      ""
    );
  } else {
    bodyLines.push(`Open the chat: ${chatUrl}`, "");
  }
  bodyLines.push(
    "To stop these emails, turn off message forwarding in your StudySMART account settings."
  );

  return {
    subject,
    text: bodyLines.join("\n"),
    preview: preview.text,
    truncated: preview.truncated,
    chatLabel,
    senderName,
  };
}

/**
 * One forward job per recipient: every member EXCEPT the sender,
 * never the sender themself, never anyone who is not a member
 * (memberIds is the group's membership — the only source of
 * recipients). Duplicates in memberIds collapse to one job each.
 * The route still filters by the per-user toggle and still upserts
 * with ignoreDuplicates — this is the first layer, the database
 * unique constraint is the guarantee.
 */
export function forwardJobsForMessage(args: {
  message: ForwardMessageInput;
  group: ForwardGroupInput;
  memberIds: string[];
  senderProfile?: SenderProfileInput;
}): ForwardJob[] {
  const senderName = senderDisplayName(args.senderProfile ?? null);
  const recipients = [...new Set(args.memberIds)].filter(
    (id) => id && id !== args.message.sender_id
  );
  return recipients.map((recipientId) => ({
    messageId: args.message.id,
    recipientId,
    chatId: args.group.id,
    chatName: args.group.name,
    senderId: args.message.sender_id,
    senderName,
    content: args.message.content ?? "",
    messageType: args.message.message_type,
    guideTitle:
      args.message.message_type === "guide"
        ? guideTitleFromSnapshot(args.message.guide_snapshot)
        : null,
  }));
}

/**
 * Dedupe jobs by (messageId, recipientId), keeping the first —
 * the in-code mirror of the outbox unique constraint. The route
 * applies this before the upsert; the constraint is what makes a
 * double trigger send once even if this layer is bypassed.
 */
export function dedupeForwardJobs(jobs: ForwardJob[]): ForwardJob[] {
  const seen = new Set<string>();
  return jobs.filter((job) => {
    const key = `${job.messageId}:${job.recipientId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * The route's toggle decision, pure: keep every recipient whose
 * email_forward_messages pref is ON. A pref of `undefined` means
 * the row was not returned — the 0052 column is not applied live
 * yet, or the profile could not be read — and a missing pref
 * cannot mean OFF, so it counts as ON. Only an explicit `false`
 * suppresses the forward, and then the route queues NOTHING for
 * that user (no outbox row at all).
 */
export function filterRecipientsByForwardPref(
  recipientIds: string[],
  prefByRecipientId: Map<string, boolean | null | undefined>
): string[] {
  return [...new Set(recipientIds)].filter(
    (id) => prefByRecipientId.get(id) !== false
  );
}

/**
 * True when a Supabase/PostgREST error means "the service-role key
 * in use is NOT a service key" — as opposed to missing. Two
 * shapes, both from the admin client:
 *   - REJECTED outright: PostgREST answers a bad key with 401 and
 *     a body of just { "message": "Invalid API key" } (no `code`
 *     field — postgrest-js defaults it to ""), and an expired JWT
 *     with code PGRST301.
 *   - PRIVILEGE-REFUSED (42501): the key is valid JWT for some
 *     other role — the anon key pasted in SUPABASE_SERVICE_ROLE_KEY's
 *     place, the Dec 5 hand-typed value. PostgREST then runs as
 *     role `anon`, which has no grant on the tables (group_chats is
 *     granted to `authenticated` only, migration 0014), so the
 *     first admin-client call fails with 42501 "permission denied
 *     for table ..." instead of a 401.
 *
 * Wave 33 Job A — CORRECTION to the paragraph this replaces: a
 * 42501 from the admin client does NOT by itself prove the key in
 * use is not a service key. A genuine service key gets the SAME
 * 42501 when the table has no GRANT for service_role — and in
 * this project it has none on group_chats / group_chat_members /
 * profiles / message_email_forwards: Supabase stopped auto-granting
 * new public tables (new projects since May 30 2026, all existing
 * projects Oct 30 2026; this project was created after May 30, so
 * nothing here was ever auto-granted), and migration 0014 granted
 * the group-chat tables to `authenticated` only while 0052 granted
 * the outbox to nobody. Only the decoded role claim (see
 * getServiceRoleKeyRole in lib/supabase.ts) tells the two 42501
 * causes apart: role "anon" = wrong key value; role
 * "service_role" = right key, missing grant (migration 0054).
 * The route uses this detector to recognise the auth-shaped
 * failure, then the role to say WHICH cause it is — the two key
 * failures are distinguishable in the response, and a missing
 * grant is never again misreported as a bad key (or a bad key as
 * a missing grant). (Dec 10 live case: the forward route's group
 * load failed exactly this way at 07:53–07:56 and again at
 * 13:38:50 / 13:39:16 on the 6e27faf deployment, while B's
 * messages were sending fine — the old detector did not
 * recognise 42501, so the route logged "load group failed" and
 * answered a bare 404, and the outbox stayed at 0 rows with no
 * distinguishable signal.)
 *
 * CALLERS MUST gate on the admin client (the route's `admin &&`
 * check): a 42501 from the CALLER's own client is an ordinary RLS
 * refusal — "this user may not do that" — not a key problem, and
 * must never be reported as serviceRoleInvalid. The route uses
 * this to tell the two key failures apart: a missing key (or the
 * anon key pasted in its place, when no admin client exists) fails
 * the outbox insert with 42501 / RLS and returns
 * { needsServiceRole: true }; a key that IS set but is not a
 * service key fails the FIRST admin-client call with 42501 and
 * returns { needsServiceRole: true, serviceRoleInvalid: true };
 * a genuine service key failing with 42501 returns
 * { needsServiceRole: true, needsGrant: true }. Without this, a
 * mistyped key looked exactly like "group not found" (bare 404)
 * or a generic 502.
 */
export function isServiceRoleAuthError(error: {
  code?: string;
  message?: string;
} | null | undefined): boolean {
  if (!error) return false;
  if (error.code === "PGRST301") return true; // JWT expired
  // 42501 from the admin client: the key in use carries no
  // service-role privileges (anon key pasted as the service key).
  // The message match covers PostgREST's two renderings of the
  // same denial ("permission denied for table ..." on a read,
  // "new row violates row-level security policy" on a write).
  if (error.code === "42501") return true;
  const message = error.message ?? "";
  if (/permission denied for table|row-level security/i.test(message))
    return true;
  return (
    /invalid (api key|jwt|token)/i.test(message) ||
    /jwt (expired|invalid)/i.test(message) ||
    /unauthorized/i.test(message)
  );
}

/**
 * Empty/whitespace content is rejected — the same validation the
 * route relies on before it builds a forward. Guide messages
 * carry empty content by design (the snapshot is the message),
 * so they always pass; only a text message with nothing to say
 * is rejected.
 */
export function validateForwardMessage(args: {
  messageType: ForwardMessageType;
  content: string;
}): string | null {
  if (args.messageType === "guide") return null;
  if (!args.content || args.content.trim().length === 0)
    return "That message has no text to forward.";
  return null;
}

export type ForwardRowStatus = "sent" | "pending" | "failed";

/**
 * Map a send result to the outbox row update — the route's
 * status-mapping function. Sent → 'sent' with the provider id.
 * Queued (mail unconfigured) → 'pending' with the sender's
 * reason: the row stays queued for a later retry, NEVER 'sent'.
 * Refused → 'failed' with the reason, also retryable. Nothing
 * is ever silently dropped.
 */
export function sendResultToForwardStatus(result: SendResult): {
  status: ForwardRowStatus;
  providerMessageId?: string;
  error?: string;
} {
  if (result.sent) {
    return { status: "sent", providerMessageId: result.messageId };
  }
  if (result.queued) {
    return { status: "pending", error: result.reason };
  }
  return { status: "failed", error: result.reason };
}
