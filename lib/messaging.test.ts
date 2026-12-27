/** Wave 94 messaging: unread logic, blocked filtering, wiring.
 * Run: npx tsx lib/messaging.test.ts */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  countUnreadInMessages, filterBlockedMessages, mergeReads,
  summaryHasUnread, tickState, totalUnreadGroups,
} from "./messaging";
import { validateChatMedia } from "./groupChats";
import type { GroupChatMessageRow, GroupChatSummary } from "./groupChats";

const msg = (id: string, sender: string, at: string): GroupChatMessageRow => ({
  id, group_id: "g1", sender_id: sender, message_type: "text",
  content: "hi", created_at: at,
});
const summary = (last: GroupChatMessageRow | null): GroupChatSummary => ({
  group: { id: "g1", name: "Crew", created_by: "me", created_at: "2026-12-01T00:00:00Z" },
  memberCount: 2, memberIds: ["me", "friend"], lastMessage: last,
});

// Unread: never-read group with friend's message = unread.
assert.equal(summaryHasUnread(summary(msg("1", "friend", "2026-12-27T10:00:00Z")), {}, "me"), true);
// My own last message is never unread.
assert.equal(summaryHasUnread(summary(msg("1", "me", "2026-12-27T10:00:00Z")), {}, "me"), false);
// Read stamp at/after last message = read; before = unread.
assert.equal(summaryHasUnread(summary(msg("1", "friend", "2026-12-27T10:00:00Z")), { g1: "2026-12-27T10:00:00Z" }, "me"), false);
assert.equal(summaryHasUnread(summary(msg("1", "friend", "2026-12-27T10:00:00Z")), { g1: "2026-12-27T09:00:00Z" }, "me"), true);
// No messages = not unread.
assert.equal(summaryHasUnread(summary(null), {}, "me"), false);
assert.equal(totalUnreadGroups([summary(msg("1", "friend", "2026-12-27T10:00:00Z"))], {}, "me"), 1);

// Exact counts exclude mine and already-read.
assert.equal(countUnreadInMessages([
  msg("1", "friend", "2026-12-27T09:00:00Z"),
  msg("2", "me", "2026-12-27T09:30:00Z"),
  msg("3", "friend", "2026-12-27T10:00:00Z"),
], "2026-12-27T09:15:00Z", "me"), 1);

// Merge keeps latest stamp.
assert.deepEqual(
  mergeReads({ g1: "2026-12-27T09:00:00Z" }, { g1: "2026-12-27T10:00:00Z", g2: "2026-12-27T08:00:00Z" }),
  { g1: "2026-12-27T10:00:00Z", g2: "2026-12-27T08:00:00Z" }
);

// Blocked sender hidden, mine never hidden.
const filtered = filterBlockedMessages(
  [msg("1", "bad", "2026-12-27T10:00:00Z"), msg("2", "me", "2026-12-27T10:01:00Z")],
  new Set(["bad", "me"]), "me"
);
assert.deepEqual(filtered.map((m) => m.id), ["2"]);

// Wiring pins.
const root = join(process.cwd());
const groupChats = readFileSync(join(root, "components/GroupChats.tsx"), "utf8");
assert.ok(groupChats.includes("postgres_changes"), "realtime subscription");
assert.ok(groupChats.includes("summaryHasUnread"), "unread badge");
assert.ok(groupChats.includes("dmRequest"), "DM open path");
assert.ok(groupChats.includes("reportMessage"), "report action");
const friends = readFileSync(join(root, "components/Friends.tsx"), "utf8");
assert.ok(friends.includes("setDmRequest"), "Message button per friend");
const teacher = readFileSync(join(root, "components/MessageTeacherCard.tsx"), "utf8");
assert.ok(teacher.includes("listMyTeacherQuestions"), "teacher replies surface");
const page = readFileSync(join(root, "app/page.tsx"), "utf8");
assert.ok(page.includes("unreadChats"), "bell unread count");
const migration = readFileSync(join(root, "supabase/migrations/0108_messaging_reads_blocks_reports.sql"), "utf8");
for (const t of ["group_chat_reads", "blocked_users", "message_reports", "supabase_realtime"]) {
  assert.ok(migration.includes(t), `migration has ${t}`);
}
// Ticks: read only when another member read at/after my message.
assert.equal(tickState(msg("1", "me", "2026-12-27T10:00:00Z"), { friend: "2026-12-27T10:05:00Z" }, "me"), "read");
assert.equal(tickState(msg("1", "me", "2026-12-27T10:00:00Z"), { friend: "2026-12-27T09:00:00Z" }, "me"), "sent");
assert.equal(tickState(msg("1", "friend", "2026-12-27T10:00:00Z"), { friend: "2026-12-27T11:00:00Z" }, "me"), "sent");
// Media validation: type + size caps.
assert.equal(validateChatMedia("photo", "data:image/jpeg;base64,abc"), null);
assert.ok(validateChatMedia("photo", "data:text/html;base64,abc"));
assert.ok(validateChatMedia("voice", "data:audio/webm;base64," + "a".repeat(500000)));
console.log("messaging.test.ts: all assertions passed");
