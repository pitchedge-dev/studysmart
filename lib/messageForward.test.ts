/**
 * Logic tests for message-to-email forwarding (lib/messageForward.ts
 * + the notifyMessageSent trigger in lib/groupChats.ts).
 *
 * Run: npx tsx lib/messageForward.test.ts
 * (Plain node:assert, no network, no live sends anywhere. The
 * unconfigured-sender check calls the real sendOutreachEmail with
 * the mail env vars deleted — it must return { queued: true }
 * without touching the network. The route itself
 * (app/api/messages/forward/route.ts) cannot be imported under tsx
 * — next/server needs the Next runtime — so its DB work (the
 * upsert with ignoreDuplicates on (message_id, recipient_id), the
 * unique constraint that makes a double trigger send once) is
 * covered by the pure dedupe helper here and verified live once
 * migration 0052 is applied.)
 */
import assert from "node:assert";
import {
  buildForwardEmailContent,
  dedupeForwardJobs,
  escapeHtml,
  filterRecipientsByForwardPref,
  forwardJobsForMessage,
  FORWARD_PREVIEW_MAX_CHARS,
  FORWARD_SUBJECT_MAX_CHARS,
  sendResultToForwardStatus,
  truncatePreview,
  validateForwardMessage,
  type ForwardJob,
} from "./messageForward";
import { notifyMessageSent } from "./groupChats";
import { sendOutreachEmail } from "./outreachMail";

const SITE = "https://studysmart-tau.vercel.app";

function makeJob(overrides: Partial<ForwardJob> = {}): ForwardJob {
  return {
    messageId: "msg-1",
    recipientId: "user-b",
    chatId: "group-1",
    chatName: "Test Group ABC",
    senderId: "user-a",
    senderName: "Aarav",
    content: "Hey — quiz tomorrow!",
    messageType: "text",
    guideTitle: null,
    ...overrides,
  };
}

async function main(): Promise<void> {
  // --- builder: subject + body -------------------------------------------
  const short = buildForwardEmailContent({
    senderName: "Aarav",
    chatName: "Test Group ABC",
    chatKind: "group",
    messageType: "text",
    content: "Hey — quiz tomorrow!",
    guideTitle: null,
    siteUrl: SITE,
  });
  assert.equal(short.subject, 'Aarav said: "Hey — quiz tomorrow!"');
  assert.equal(short.truncated, false);
  assert.equal(short.chatLabel, "in Test Group ABC");
  assert.equal(short.senderName, "Aarav");
  assert.ok(short.text.includes("Aarav said in Test Group ABC:"));
  assert.ok(short.text.includes('"Hey — quiz tomorrow!"'));
  assert.ok(short.text.includes(`${SITE}/?section=friends`));
  assert.ok(!short.text.includes("direct message"));

  // --- long message: word-boundary truncation, flag, read-more link -----
  const longContent = "word ".repeat(120).trim(); // ~600 chars
  assert.ok(longContent.length > FORWARD_PREVIEW_MAX_CHARS);
  const long = buildForwardEmailContent({
    senderName: "Aarav",
    chatName: "Test Group ABC",
    chatKind: "group",
    messageType: "text",
    content: longContent,
    guideTitle: null,
    siteUrl: SITE,
  });
  assert.equal(long.truncated, true);
  assert.ok(long.preview.length <= FORWARD_PREVIEW_MAX_CHARS);
  assert.ok(long.preview.endsWith("word…"), long.preview.slice(-20));
  assert.ok(!long.preview.includes("wor…"), "never cut mid-word");
  assert.ok(long.text.includes("open the chat to read it in full"));
  // Subject stays under the ~100-char cap even for a long message.
  assert.ok(
    long.subject.length <= FORWARD_SUBJECT_MAX_CHARS,
    `subject too long: ${long.subject.length}`
  );
  assert.ok(long.subject.startsWith('Aarav said: "'));

  // --- truncatePreview: exact boundary behaviour -------------------------
  assert.deepEqual(truncatePreview("short", 500), {
    text: "short",
    truncated: false,
  });
  assert.deepEqual(truncatePreview("one two three four", 10), {
    text: "one two…",
    truncated: true,
  });
  assert.deepEqual(truncatePreview("  spaced   out  ", 500), {
    text: "spaced out",
    truncated: false,
  });

  // --- guide message: the share line, not the (empty) content ------------
  const guide = buildForwardEmailContent({
    senderName: "Aarav",
    chatName: "Test Group ABC",
    chatKind: "group",
    messageType: "guide",
    content: "",
    guideTitle: "Cell Division",
    siteUrl: SITE,
  });
  assert.equal(guide.subject, 'Aarav said: "shared a guide: Cell Division"');
  assert.ok(guide.text.includes("shared a guide: Cell Division"));
  assert.equal(guide.truncated, false);

  // --- escaping: neutralises markup and quotes ---------------------------
  const nasty = '<script>alert("x")</script> & \'quotes\'';
  const escaped = escapeHtml(nasty);
  assert.ok(!escaped.includes("<script>"));
  assert.ok(!escaped.includes('"x"'));
  assert.ok(escaped.includes("&lt;script&gt;"));
  assert.ok(escaped.includes("&quot;x&quot;"));
  assert.ok(escaped.includes("&amp;"));
  assert.ok(escaped.includes("&#39;quotes&#39;"));

  // --- validation: empty text rejected, guide content is empty by design -
  assert.ok(validateForwardMessage({ messageType: "text", content: "   " }));
  assert.ok(validateForwardMessage({ messageType: "text", content: "" }));
  assert.equal(
    validateForwardMessage({ messageType: "text", content: "hello" }),
    null
  );
  assert.equal(
    validateForwardMessage({ messageType: "guide", content: "" }),
    null
  );

  // --- jobs: sender excluded, non-members excluded, exactly once ---------
  const jobs = forwardJobsForMessage({
    message: {
      id: "msg-1",
      group_id: "group-1",
      sender_id: "user-a",
      message_type: "text",
      content: "Hey — quiz tomorrow!",
    },
    group: { id: "group-1", name: "Test Group ABC" },
    // Sender twice, one member twice, one stranger who is NOT in
    // memberIds at all (never a recipient — membership is the only
    // source of recipients).
    memberIds: ["user-a", "user-a", "user-b", "user-c", "user-c"],
    senderProfile: { display_name: "Aarav", username: "aarav" },
  });
  assert.deepEqual(
    jobs.map((j) => j.recipientId),
    ["user-b", "user-c"]
  );
  assert.ok(jobs.every((j) => j.senderId === "user-a"));
  assert.ok(jobs.every((j) => j.senderName === "Aarav"));
  assert.ok(jobs.every((j) => j.messageId === "msg-1"));

  // Guide job carries the title from the snapshot topic.
  const guideJobs = forwardJobsForMessage({
    message: {
      id: "msg-2",
      group_id: "group-1",
      sender_id: "user-a",
      message_type: "guide",
      content: "",
      guide_snapshot: { topic: "Cell Division" },
    },
    group: { id: "group-1", name: "Test Group ABC" },
    memberIds: ["user-a", "user-b"],
    senderProfile: null,
  });
  assert.equal(guideJobs.length, 1);
  assert.equal(guideJobs[0].guideTitle, "Cell Division");
  assert.equal(guideJobs[0].senderName, "Someone");

  // --- dedupe: (message, recipient) collapses to one ----------------------
  const dupes = dedupeForwardJobs([
    makeJob(),
    makeJob(),
    makeJob({ recipientId: "user-c" }),
    makeJob({ messageId: "msg-2" }),
  ]);
  assert.equal(dupes.length, 3);
  assert.deepEqual(
    dupes.map((j) => `${j.messageId}:${j.recipientId}`),
    ["msg-1:user-b", "msg-1:user-c", "msg-2:user-b"]
  );

  // --- toggle: only an explicit OFF suppresses; missing pref is ON -------
  const prefs = new Map<string, boolean | null | undefined>([
    ["user-b", true],
    ["user-c", false],
    // user-d absent: the 0052 column is not applied yet → ON.
  ]);
  assert.deepEqual(
    filterRecipientsByForwardPref(
      ["user-b", "user-c", "user-d", "user-b"],
      prefs
    ),
    ["user-b", "user-d"]
  );

  // --- status mapping: sent / queued / refused ---------------------------
  assert.deepEqual(
    sendResultToForwardStatus({ sent: true, queued: false, messageId: "re_123", provider: "resend" }),
    { status: "sent", providerMessageId: "re_123" }
  );
  assert.deepEqual(
    sendResultToForwardStatus({
      sent: false,
      queued: true,
      provider: null,
      reason: "No mail provider configured",
    }),
    { status: "pending", error: "No mail provider configured" }
  );
  assert.deepEqual(
    sendResultToForwardStatus({
      sent: false,
      queued: false,
      provider: "resend",
      reason: "Mail provider refused the send (401)",
    }),
    { status: "failed", error: "Mail provider refused the send (401)" }
  );

  // --- unconfigured sender: rows stay pending, never sent ----------------
  const savedResendKey = process.env.RESEND_API_KEY;
  const savedFrom = process.env.OUTREACH_FROM_EMAIL;
  delete process.env.RESEND_API_KEY;
  delete process.env.OUTREACH_FROM_EMAIL;
  try {
    const dry = await sendOutreachEmail({
      to: "friend@example.com",
      subject: "Test",
      body: "Hello",
    });
    assert.equal(dry.sent, false);
    if (dry.queued !== true) throw new Error("expected a queued result");
    const mapped = sendResultToForwardStatus(dry);
    assert.equal(mapped.status, "pending");
    assert.ok((mapped.error ?? "").includes("RESEND_API_KEY"));
  } finally {
    if (savedResendKey !== undefined) process.env.RESEND_API_KEY = savedResendKey;
    else delete process.env.RESEND_API_KEY;
    if (savedFrom !== undefined) process.env.OUTREACH_FROM_EMAIL = savedFrom;
    else delete process.env.OUTREACH_FROM_EMAIL;
  }

  // --- trigger: fire-and-forget, never throws, never runs without window -
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const stubFetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init: init ?? {} });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }) as unknown as typeof fetch;

  // No window (tsx): the trigger is skipped entirely.
  await notifyMessageSent({ groupId: "group-1", messageId: "msg-1" }, stubFetch);
  assert.equal(calls.length, 0);

  // With a window: one POST with the ids as JSON.
  (globalThis as Record<string, unknown>).window = {};
  try {
    await notifyMessageSent(
      { groupId: "group-1", messageId: "msg-1" },
      stubFetch
    );
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "/api/messages/forward");
    assert.equal(calls[0].init.method, "POST");
    assert.deepEqual(JSON.parse(String(calls[0].init.body)), {
      groupId: "group-1",
      messageId: "msg-1",
    });
    // A failing fetch still never throws out of the trigger.
    const throwingFetch = (async () => {
      throw new Error("network down");
    }) as unknown as typeof fetch;
    const thrown = await notifyMessageSent(
      { groupId: "group-1", messageId: "msg-1" },
      throwingFetch
    );
    assert.equal(thrown.ok, false);

    // --- Wave 31 Job B: the route's answer is no longer swallowed -------
    // Capture console.warn: a failed forward must be VISIBLE, with
    // the route's flags, so a re-test can see WHY the outbox is empty.
    const warnings: unknown[][] = [];
    const realWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnings.push(args);
    };
    try {
      // Success: ok + status, no warning.
      const okRes = await notifyMessageSent(
        { groupId: "group-1", messageId: "msg-1" },
        stubFetch
      );
      assert.deepEqual(okRes, { ok: true, status: 200 });
      assert.equal(warnings.length, 0);

      // 503 needsServiceRole (the Dec 10 re-test state): the flags
      // come back on the result AND in a warning.
      const noKeyFetch = (async () =>
        new Response(
          JSON.stringify({ ok: false, forwarded: 0, pending: 0, skipped: 0, needsServiceRole: true }),
          { status: 503 }
        )) as unknown as typeof fetch;
      const noKeyRes = await notifyMessageSent(
        { groupId: "group-1", messageId: "msg-1" },
        noKeyFetch
      );
      assert.equal(noKeyRes.ok, false);
      assert.equal(noKeyRes.status, 503);
      assert.equal(noKeyRes.needsServiceRole, true);
      assert.equal(noKeyRes.serviceRoleInvalid, undefined);
      assert.equal(warnings.length, 1);
      assert.ok(
        JSON.stringify(warnings[0]).includes("needsServiceRole"),
        "warning must carry the route's flag"
      );

      // Mistyped key: serviceRoleInvalid passes through too.
      const badKeyFetch = (async () =>
        new Response(
          JSON.stringify({ ok: false, forwarded: 0, pending: 0, skipped: 0, needsServiceRole: true, serviceRoleInvalid: true }),
          { status: 503 }
        )) as unknown as typeof fetch;
      const badKeyRes = await notifyMessageSent(
        { groupId: "group-1", messageId: "msg-1" },
        badKeyFetch
      );
      assert.equal(badKeyRes.ok, false);
      assert.equal(badKeyRes.needsServiceRole, true);
      assert.equal(badKeyRes.serviceRoleInvalid, true);
      assert.equal(warnings.length, 2);
      assert.ok(
        JSON.stringify(warnings[1]).includes("serviceRoleInvalid"),
        "warning must carry the mistyped-key flag"
      );

      // A throwing fetch warns (never throws) and reports ok:false.
      const beforeThrow = warnings.length;
      const throwRes = await notifyMessageSent(
        { groupId: "group-1", messageId: "msg-1" },
        throwingFetch
      );
      assert.equal(throwRes.ok, false);
      assert.equal(warnings.length, beforeThrow + 1);
      assert.ok(
        JSON.stringify(warnings[beforeThrow]).includes("network down"),
        "warning must name the trigger failure"
      );
    } finally {
      console.warn = realWarn;
    }
  } finally {
    delete (globalThis as Record<string, unknown>).window;
  }

  console.log("messageForward: all checks passed");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
