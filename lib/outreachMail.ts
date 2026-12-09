/**
 * Outreach mail sender — pluggable, dry-run by default (Dec 5,
 * auto-email engine).
 *
 * The app has NO mail sender until the founder configures one. This
 * module is the single place a send happens, and it refuses to
 * pretend: with no provider configured it returns
 * { sent: false, queued: true } and NOTHING is recorded as sent, so
 * the drip never advances past an email that never went out.
 *
 * To enable live sending, set in Vercel (free tier, no card):
 *   RESEND_API_KEY   — a Resend API key (resend.com; free tier is
 *                      100 emails/day, 3,000/month — above the
 *                      campaign's 45/day cap).
 *   OUTREACH_FROM_EMAIL — the sender address, e.g.
 *                      "StudySMART <hello@studysmart-tau.vercel.app>".
 *                      It must be a domain verified in Resend, or
 *                      Resend rejects the send and the email stays
 *                      queued with the provider's error.
 * The sender is plain fetch to the Resend API — no new npm package.
 * Swap `sendViaResend` for another provider here if the founder ever
 * moves off Resend; every caller only sees the SendResult shape.
 */

export type OutreachEmail = {
  to: string;
  subject: string;
  body: string;
  /** Optional HTML part (Wave 28 Job B) — when present the send is
   *  multipart: `text` stays the plain-text fallback for clients
   *  that ignore HTML. Callers that omit it send text-only, as
   *  before. */
  html?: string;
  /** Threading headers (steps 2–3 reply in the step-1 thread). */
  inReplyTo?: string;
  references?: string;
};

export type SendResult =
  | {
      sent: true;
      queued: false;
      messageId: string;
      provider: "resend";
    }
  | {
      sent: false;
      queued: true;
      provider: null;
      reason: string;
    }
  | {
      sent: false;
      queued: false;
      provider: "resend";
      reason: string;
    };

/** Which mail env vars are missing (empty = ready to send). */
export function missingMailConfig(): string[] {
  const missing: string[] = [];
  if (!process.env.RESEND_API_KEY?.trim()) missing.push("RESEND_API_KEY");
  if (!process.env.OUTREACH_FROM_EMAIL?.trim()) missing.push("OUTREACH_FROM_EMAIL");
  return missing;
}

export function mailConfigured(): boolean {
  return missingMailConfig().length === 0;
}

async function sendViaResend(email: OutreachEmail): Promise<SendResult> {
  const apiKey = process.env.RESEND_API_KEY as string;
  const from = process.env.OUTREACH_FROM_EMAIL as string;
  const headers: Record<string, string> = {};
  if (email.inReplyTo) headers["In-Reply-To"] = email.inReplyTo;
  if (email.references) headers["References"] = email.references;
  let res: Response;
  try {
    res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [email.to],
        subject: email.subject,
        text: email.body,
        ...(email.html ? { html: email.html } : {}),
        ...(Object.keys(headers).length > 0 ? { headers } : {}),
      }),
    });
  } catch (err) {
    return {
      sent: false,
      queued: false,
      provider: "resend",
      reason: `Couldn't reach the mail provider: ${err instanceof Error ? err.message : "network error"}`,
    };
  }
  let body: { id?: string; message?: string; error?: string } = {};
  try {
    body = (await res.json()) as typeof body;
  } catch {
    body = {};
  }
  if (!res.ok) {
    return {
      sent: false,
      queued: false,
      provider: "resend",
      reason: `Mail provider refused the send (${res.status}): ${body.message ?? body.error ?? "no detail returned"}. The email stays queued — nothing was recorded as sent.`,
    };
  }
  if (!body.id) {
    return {
      sent: false,
      queued: false,
      provider: "resend",
      reason: "Mail provider answered without a message ID — treating it as not sent, so the email stays queued.",
    };
  }
  return { sent: true, queued: false, messageId: body.id, provider: "resend" };
}

/**
 * Send one outreach email. Dry-run (queued, never sent) until a
 * provider is configured. Never throws — failures come back as a
 * SendResult so the caller can leave the drip state untouched.
 */
export async function sendOutreachEmail(email: OutreachEmail): Promise<SendResult> {
  const missing = missingMailConfig();
  if (missing.length > 0) {
    return {
      sent: false,
      queued: true,
      provider: null,
      reason: `No mail provider configured — set ${missing.join(" and ")} in Vercel to enable live sending. This email is queued, not sent.`,
    };
  }
  return sendViaResend(email);
}
