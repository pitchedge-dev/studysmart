// Wave 94 — messaging truth layer.
//
// Before this wave there was NO unread tracking anywhere: the bell
// badge counted review-due cards, the group list never refreshed,
// and a new message was invisible until you reopened Friends.
// This lib owns: per-group last-read stamps (DB table
// group_chat_reads, migration 0108, with a per-account localStorage
// fallback so unread works before the migration is applied),
// unread counting, blocked-user filtering, and message reports.
//
// School-safe rules are unchanged: chats only ever contain accepted
// friends / classmates / teachers (enforced in groupChats + RLS).
// Blocking hides that person's messages for you and stops you
// opening a DM with them; reporting stores a row for review.

import { getSupabase } from "@/lib/supabase";
import type { GroupChatMessageRow, GroupChatSummary } from "@/lib/groupChats";

export type LastReadMap = Record<string, string>; // groupId -> ISO

const LS_PREFIX = "studysmart-chat-reads:";

export function loadLocalReads(userId: string): LastReadMap {
  try {
    const raw = localStorage.getItem(LS_PREFIX + userId);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    const out: LastReadMap = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "string" && !Number.isNaN(Date.parse(v))) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

export function saveLocalReads(userId: string, reads: LastReadMap): void {
  try {
    localStorage.setItem(LS_PREFIX + userId, JSON.stringify(reads));
  } catch {
    /* private mode — DB copy still applies */
  }
}

/** Merge two last-read maps keeping the LATEST stamp per group. */
export function mergeReads(a: LastReadMap, b: LastReadMap): LastReadMap {
  const out: LastReadMap = { ...a };
  for (const [k, v] of Object.entries(b)) {
    if (!out[k] || v.localeCompare(out[k]) > 0) out[k] = v;
  }
  return out;
}

/**
 * Unread count for one group from its summary: messages after my
 * last-read stamp that I did not send. With only the last message
 * known (list view) this is a floor of 0/1+; exact counts come from
 * countUnreadInMessages when the message rows are loaded.
 */
export function summaryHasUnread(
  summary: GroupChatSummary,
  reads: LastReadMap,
  myId: string
): boolean {
  const last = summary.lastMessage;
  if (!last || last.sender_id === myId) return false;
  const read = reads[summary.group.id];
  if (!read) return true;
  return last.created_at.localeCompare(read) > 0;
}

export function countUnreadInMessages(
  messages: GroupChatMessageRow[],
  lastReadIso: string | undefined,
  myId: string
): number {
  return messages.filter(
    (m) =>
      m.sender_id !== myId &&
      (!lastReadIso || m.created_at.localeCompare(lastReadIso) > 0)
  ).length;
}

export function totalUnreadGroups(
  summaries: GroupChatSummary[],
  reads: LastReadMap,
  myId: string
): number {
  return summaries.filter((s) => summaryHasUnread(s, reads, myId)).length;
}

/** Hide messages from people I blocked (never my own). */
export function filterBlockedMessages(
  messages: GroupChatMessageRow[],
  blockedIds: Set<string>,
  myId: string
): GroupChatMessageRow[] {
  if (blockedIds.size === 0) return messages;
  return messages.filter((m) => m.sender_id === myId || !blockedIds.has(m.sender_id));
}

// ---------------------------------------------------------------------------
// DB access (all degrade gracefully pre-migration 0108).
// ---------------------------------------------------------------------------

export async function loadReads(userId: string): Promise<LastReadMap> {
  const local = loadLocalReads(userId);
  const sb = getSupabase();
  if (!sb) return local;
  const { data, error } = await sb
    .from("group_chat_reads")
    .select("group_id, last_read_at")
    .eq("user_id", userId);
  if (error || !data) return local;
  const db: LastReadMap = {};
  for (const r of data as Array<{ group_id: string; last_read_at: string }>) {
    db[r.group_id] = r.last_read_at;
  }
  const merged = mergeReads(local, db);
  saveLocalReads(userId, merged);
  return merged;
}

export async function markGroupRead(
  userId: string,
  groupId: string,
  atIso: string
): Promise<LastReadMap> {
  const next = mergeReads(loadLocalReads(userId), { [groupId]: atIso });
  saveLocalReads(userId, next);
  const sb = getSupabase();
  if (sb) {
    await sb
      .from("group_chat_reads")
      .upsert(
        { user_id: userId, group_id: groupId, last_read_at: atIso },
        { onConflict: "user_id,group_id" }
      )
      .then(
        () => undefined,
        () => undefined
      );
  }
  return next;
}

export async function loadBlockedIds(userId: string): Promise<Set<string>> {
  const sb = getSupabase();
  if (!sb) return new Set();
  const { data, error } = await sb
    .from("blocked_users")
    .select("blocked_id")
    .eq("blocker_id", userId);
  if (error || !data) return new Set();
  return new Set(
    (data as Array<{ blocked_id: string }>).map((r) => r.blocked_id)
  );
}

export async function setBlocked(
  userId: string,
  targetId: string,
  blocked: boolean
): Promise<{ ok: boolean; message?: string }> {
  const sb = getSupabase();
  if (!sb) return { ok: false, message: "Accounts are not set up yet." };
  if (userId === targetId) return { ok: false, message: "You cannot block yourself." };
  const { error } = blocked
    ? await sb
        .from("blocked_users")
        .upsert(
          { blocker_id: userId, blocked_id: targetId },
          { onConflict: "blocker_id,blocked_id" }
        )
    : await sb
        .from("blocked_users")
        .delete()
        .eq("blocker_id", userId)
        .eq("blocked_id", targetId);
  if (error) {
    console.error("[messaging] setBlocked failed:", error.message);
    return { ok: false, message: "Could not update that block. Try again." };
  }
  return { ok: true };
}

export async function reportMessage(args: {
  reporterId: string;
  messageId: string;
  groupId: string;
  reportedUserId: string;
  reason: string;
}): Promise<{ ok: boolean; message?: string }> {
  const sb = getSupabase();
  if (!sb) return { ok: false, message: "Accounts are not set up yet." };
  const { error } = await sb.from("message_reports").insert({
    reporter_id: args.reporterId,
    message_id: args.messageId,
    group_id: args.groupId,
    reported_user_id: args.reportedUserId,
    reason: args.reason.trim().slice(0, 500) || "Reported from chat",
  });
  if (error) {
    console.error("[messaging] reportMessage failed:", error.message);
    return { ok: false, message: "Could not send that report. Try again." };
  }
  return { ok: true };
}

export type ReactionRow = { message_id: string; user_id: string; emoji: string };
export const REACTION_EMOJIS = ["❤️", "👍", "😂", "🎉", "🤔"] as const;

/** Tick state for MY message: read when another member's last-read
 *  stamp is at/after the message time. */
export function tickState(
  message: GroupChatMessageRow,
  othersReads: LastReadMap,
  myId: string
): "sent" | "read" {
  if (message.sender_id !== myId) return "sent";
  return Object.values(othersReads).some(
    (iso) => iso.localeCompare(message.created_at) >= 0
  ) ? "read" : "sent";
}

export async function loadGroupReads(
  groupId: string, myId: string
): Promise<LastReadMap> {
  const sb = getSupabase();
  if (!sb) return {};
  const { data, error } = await sb.from("group_chat_reads")
    .select("user_id, last_read_at").eq("group_id", groupId).neq("user_id", myId);
  if (error || !data) return {};
  const out: LastReadMap = {};
  for (const r of data as Array<{ user_id: string; last_read_at: string }>)
    out[r.user_id] = r.last_read_at;
  return out;
}

export async function loadReactions(messageIds: string[]): Promise<ReactionRow[]> {
  const sb = getSupabase();
  if (!sb || messageIds.length === 0) return [];
  const { data, error } = await sb.from("message_reactions")
    .select("message_id, user_id, emoji").in("message_id", messageIds.slice(-100));
  if (error || !data) return [];
  return data as ReactionRow[];
}

export async function toggleReaction(args: {
  messageId: string; userId: string; emoji: string; active: boolean;
}): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return false;
  const { error } = args.active
    ? await sb.from("message_reactions").delete()
        .eq("message_id", args.messageId).eq("user_id", args.userId).eq("emoji", args.emoji)
    : await sb.from("message_reactions").upsert(
        { message_id: args.messageId, user_id: args.userId, emoji: args.emoji },
        { onConflict: "message_id,user_id,emoji" });
  return !error;
}
