/**
 * Logic tests for the branded message-forward email
 * (lib/messageForwardEmail.ts + the html part in lib/outreachMail.ts
 * + the GET shape of app/api/messages/forward-status/route.ts).
 *
 * Run: npx tsx lib/messageForwardEmail.test.ts
 * (Plain node:assert, no network, no live sends anywhere. The send
 * wrapper is tested with a stubbed fetch; the unconfigured path
 * calls the real sendOutreachEmail dry-run with the mail env vars
 * deleted — it must return { queued: true } without touching the
 * network. The status route itself cannot be imported under tsx —
 * next/server needs the Next runtime — so its logic is tested as
 * the pure mapping { mailConfigured: mailConfigured() } plus a
 * structural check that the route file wires exactly that.)
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import {
  buildMessageForwardEmail,
  sendMessageForwardEmail,
} from "./messageForwardEmail";
import { buildForwardEmailContent } from "./messageForward";
import { mailConfigured } from "./outreachMail";

const SITE = "https://studysmart-tau.vercel.app";
const CHAT_URL = `${SITE}/?section=friends`;

function baseArgs(overrides: Record<string, unknown> = {}) {
  return {
    senderName: "Aarav",
    chatName: "Test Group ABC",
    chatKind: "group" as const,
    messageType: "text" as const,
    content: "Hey — quiz tomorrow!",
    guideTitle: null,
    siteUrl: SITE,
    ...overrides,
  };
}

async function main(): Promise<void> {
  // --- template: sender + message + chat render -------------------------
  const short = buildMessageForwardEmail(baseArgs());
  assert.ok(short.html.includes("Aarav said in Test Group ABC:"));
  assert.ok(short.html.includes("Hey — quiz tomorrow!"));
  assert.ok(short.html.includes(CHAT_URL));

  // --- wordmark header (styled text, no image) --------------------------
  assert.ok(short.html.includes("StudySMART"));
  assert.ok(short.html.includes("letter-spacing:2px"));
  assert.ok(short.html.includes("background-color:#4f46e5"));
  assert.ok(!short.html.includes("<img"));
  assert.ok(!short.html.includes("logo"));

  // --- "Open StudySMART" button links to the chat URL -------------------
  assert.ok(short.html.includes(">Open StudySMART</a>"));
  assert.ok(short.html.includes(`<a href="${CHAT_URL}"`));

  // --- footer: why + how to turn it off ---------------------------------
  assert.ok(
    short.html.includes(
      "You got this email because Aarav messaged you on StudySMART."
    )
  );
  assert.ok(
    short.html.includes(
      "Turn off message emails in your StudySMART Profile"
    )
  );
  assert.ok(short.html.includes("Settings."));

  // --- all styling inline, no <style> block, no external CSS/images ----
  assert.ok(!short.html.includes("<style"));
  assert.ok(!short.html.includes("<link"));
  assert.ok(!short.html.includes("http://"));
  assert.ok(!short.html.includes("<script"));

  // --- subject + text match Job A's builder exactly ----------------------
  const jobA = buildForwardEmailContent(baseArgs());
  assert.equal(short.subject, jobA.subject);
  assert.equal(short.text, jobA.text);
  assert.equal(short.subject, 'Aarav said: "Hey — quiz tomorrow!"');

  // --- greeting: only when a recipient name is given --------------------
  const greeted = buildMessageForwardEmail(
    baseArgs({ recipientName: "Maya" })
  );
  assert.ok(greeted.html.includes("Hi Maya,"));
  assert.equal(greeted.subject, jobA.subject);
  assert.equal(greeted.text, jobA.text);
  assert.ok(!short.html.includes("Hi "));

  // --- long message: word-boundary truncation + read-more link ----------
  const longContent = "word ".repeat(120).trim(); // ~600 chars
  assert.ok(longContent.length > 500);
  const long = buildMessageForwardEmail(baseArgs({ content: longContent }));
  const longJobA = buildForwardEmailContent(baseArgs({ content: longContent }));
  assert.equal(long.subject, longJobA.subject);
  assert.equal(long.text, longJobA.text);
  assert.ok(longJobA.truncated);
  // The preview is NOT cut mid-word: it ends with a whole word + "…".
  assert.ok(longJobA.preview.endsWith("word…"));
  assert.ok(long.html.includes(longJobA.preview));
  assert.ok(!long.html.includes(longContent));
  assert.ok(long.html.includes("Read the full message"));
  assert.ok(long.html.includes(`<a href="${CHAT_URL}"`));
  // A short message has no read-more link.
  assert.ok(!short.html.includes("Read the full message"));

  // --- guide-share variant renders the title ----------------------------
  const guide = buildMessageForwardEmail(
    baseArgs({
      messageType: "guide",
      content: "",
      guideTitle: "Photosynthesis",
    })
  );
  const guideJobA = buildForwardEmailContent(
    baseArgs({ messageType: "guide", content: "", guideTitle: "Photosynthesis" })
  );
  assert.equal(guide.subject, guideJobA.subject);
  assert.equal(guide.text, guideJobA.text);
  assert.ok(guide.html.includes("Aarav shared a guide: Photosynthesis"));
  assert.ok(guide.html.includes(">Open StudySMART</a>"));

  // --- escaping: script / markup / quotes never appear raw --------------
  const evil = buildMessageForwardEmail(
    baseArgs({
      senderName: 'Evil <script>alert("x")</script>',
      chatName: 'Chat <img src=x onerror=alert(1)>',
      content: 'Hello <b>world</b> & "friends"',
    })
  );
  const evilJobA = buildForwardEmailContent(
    baseArgs({
      senderName: 'Evil <script>alert("x")</script>',
      chatName: 'Chat <img src=x onerror=alert(1)>',
      content: 'Hello <b>world</b> & "friends"',
    })
  );
  assert.equal(evil.subject, evilJobA.subject);
  assert.equal(evil.text, evilJobA.text);
  assert.ok(!evil.html.includes("<script>"));
  assert.ok(!evil.html.includes("<b>world</b>"));
  assert.ok(!evil.html.includes("<img src=x"));
  assert.ok(evil.html.includes("&lt;script&gt;"));
  assert.ok(evil.html.includes("&lt;b&gt;world&lt;/b&gt;"));
  assert.ok(evil.html.includes("&amp;"));
  assert.ok(evil.html.includes("&quot;friends&quot;"));

  // --- send wrapper: stubbed fetch, payload has html + text -------------
  const savedResendKey = process.env.RESEND_API_KEY;
  const savedFrom = process.env.OUTREACH_FROM_EMAIL;
  const savedFetch = globalThis.fetch;
  try {
    process.env.RESEND_API_KEY = "re_test_key";
    process.env.OUTREACH_FROM_EMAIL = "StudySMART <hello@studysmart-tau.vercel.app>";
    let fetchCalls = 0;
    let captured: Record<string, unknown> | null = null;
    (globalThis as unknown as { fetch: unknown }).fetch = async (
      _url: string,
      init: { body?: string }
    ) => {
      fetchCalls += 1;
      captured = JSON.parse(init.body ?? "{}") as Record<string, unknown>;
      return {
        ok: true,
        status: 200,
        json: async () => ({ id: "re_test123" }),
      } as unknown as Response;
    };
    const sent = await sendMessageForwardEmail({
      to: "maya@example.org",
      subject: short.subject,
      html: short.html,
      text: short.text,
    });
    assert.equal(fetchCalls, 1);
    assert.equal(sent.sent, true);
    if (!sent.sent) throw new Error("expected a sent result");
    assert.equal(sent.messageId, "re_test123");
    assert.equal(sent.provider, "resend");
    assert.ok(captured);
    const payload = captured as Record<string, unknown>;
    assert.deepEqual(payload.to, ["maya@example.org"]);
    assert.equal(payload.subject, short.subject);
    assert.equal(payload.text, short.text);
    assert.equal(payload.html, short.html);
    assert.equal(
      payload.from,
      "StudySMART <hello@studysmart-tau.vercel.app>"
    );

    // --- unconfigured sender: queued, never sent, no network call -------
    delete process.env.RESEND_API_KEY;
    delete process.env.OUTREACH_FROM_EMAIL;
    fetchCalls = 0;
    const queued = await sendMessageForwardEmail({
      to: "maya@example.org",
      subject: short.subject,
      html: short.html,
      text: short.text,
    });
    assert.equal(fetchCalls, 0);
    assert.equal(queued.sent, false);
    if (queued.queued !== true) throw new Error("expected a queued result");
    assert.equal(queued.provider, null);
    assert.ok(queued.reason.includes("RESEND_API_KEY"));

    // --- status endpoint logic: the pure mapping -------------------------
    // Unconfigured → { mailConfigured: false }.
    assert.equal(mailConfigured(), false);
    assert.deepEqual({ mailConfigured: mailConfigured() }, {
      mailConfigured: false,
    });
    // Configured → { mailConfigured: true }.
    process.env.RESEND_API_KEY = "re_test_key";
    process.env.OUTREACH_FROM_EMAIL = "StudySMART <hello@studysmart-tau.vercel.app>";
    assert.equal(mailConfigured(), true);
    assert.deepEqual({ mailConfigured: mailConfigured() }, {
      mailConfigured: true,
    });
  } finally {
    if (savedResendKey !== undefined) {
      process.env.RESEND_API_KEY = savedResendKey;
    } else {
      delete process.env.RESEND_API_KEY;
    }
    if (savedFrom !== undefined) {
      process.env.OUTREACH_FROM_EMAIL = savedFrom;
    } else {
      delete process.env.OUTREACH_FROM_EMAIL;
    }
    globalThis.fetch = savedFetch;
  }

  // --- status route file wires exactly that mapping ----------------------
  const routeSrc = readFileSync(
    new URL(
      "../app/api/messages/forward-status/route.ts",
      import.meta.url
    ),
    "utf8"
  );
  assert.ok(routeSrc.includes("mailConfigured"));
  assert.ok(
    routeSrc.includes("NextResponse.json({ mailConfigured: mailConfigured() })")
  );

  console.log("lib/messageForwardEmail.test.ts: all assertions passed");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
