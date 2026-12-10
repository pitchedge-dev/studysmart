/**
 * Pet-death email (Wave 34 Job A, Dec 10 2026).
 *
 * When a Study Mascot pet dies (3 days of inactivity — see
 * lib/petEgg.ts), the owner gets an email saying so. It reuses the
 * SAME sending path as the Wave 28 message-to-email forwarding:
 * the branded StudySMART email is built here and sent through
 * `sendOutreachEmail` (lib/outreachMail.ts), which dry-runs
 * (queued, never sent) until RESEND_API_KEY + OUTREACH_FROM_EMAIL
 * are configured — the live Resend key is NOT set, so nothing here
 * ever claims an email was sent. The send is recorded in the
 * `pet_death_emails` outbox (migration 0055) as pending/sent/failed
 * with the same status mapping the forward route uses
 * (`sendResultToForwardStatus` in lib/messageForward.ts).
 *
 * HTML mirrors the Wave 28 Job B branded forward email: inline
 * styles only, no external images, the StudySMART wordmark as styled
 * text (there is no logo image asset in the repo), and every
 * user-supplied string escaped at the boundary.
 */

import { escapeHtml, sendResultToForwardStatus } from "./messageForward";
import { sendOutreachEmail, type SendResult } from "./outreachMail";

/** Brand indigo — the app's default style (lib/style.ts). */
const BRAND = "#4f46e5";
const BRAND_DARK = "#3730a3";
const INK = "#17152b";
const MUTED = "#6b7280";
const CARD_BG = "#f5f5fa";
const BORDER = "#e5e7eb";

export type PetDeathEmailArgs = {
  petName: string;
  eggName: string;
  /** YYYY-MM-DD the pet died. */
  diedAt: string;
  siteUrl: string;
  /** Optional greeting name for the recipient — HTML only; the
   *  subject and plain-text body never include it. */
  recipientName?: string;
};

export type PetDeathEmail = {
  subject: string;
  html: string;
  text: string;
};

/**
 * Build the branded pet-death email. The subject names the pet; the
 * body says plainly that the pet died after 3 days without studying,
 * and that a Streak Shield (freeze) would have protected the streak
 * — no invented detail, no claim the pet can come back (death is
 * terminal; the account never gets a replacement egg).
 */
export function buildPetDeathEmail(args: PetDeathEmailArgs): PetDeathEmail {
  const petName = args.petName.trim() || "Your pet";
  const eggName = args.eggName.trim() || "Your egg";
  const subject = `Your StudySMART pet ${petName} has died`;
  const homeUrl = `${args.siteUrl.replace(/\/+$/, "")}/`;

  const text = [
    `Sad news from StudySMART: your pet ${petName} has died.`,
    "",
    `${petName} hatched from your egg ${eggName}, and stayed alive as long as you kept studying. After 3 days without any study activity, your pet died on ${args.diedAt}.`,
    "",
    "A Streak Shield protects your streak — and your pet — through a missed day. Next time, a shield can keep a break from ending the streak.",
    "",
    `Open StudySMART: ${homeUrl}`,
    "",
    "This email was sent because your StudySMART pet died. There is no way to bring a pet back — your account keeps its one egg's history.",
  ].join("\n");

  const safePet = escapeHtml(petName);
  const safeEgg = escapeHtml(eggName);
  const safeHomeUrl = escapeHtml(homeUrl);
  const safeDiedAt = escapeHtml(args.diedAt);
  const greetingName = args.recipientName?.trim();
  const greeting = greetingName
    ? `<p style="margin:0 0 16px 0;font-size:15px;line-height:1.5;color:${INK};">Hi ${escapeHtml(greetingName)},</p>`
    : "";

  const html = [
    `<div style="margin:0;padding:0;background-color:#ffffff;font-family:Arial,Helvetica,sans-serif;">`,
    `<div style="max-width:560px;margin:0 auto;padding:24px 20px;">`,
    `<div style="background-color:${BRAND};border-radius:8px 8px 0 0;padding:20px 24px;"><span style="color:#ffffff;font-size:22px;font-weight:bold;letter-spacing:2px;">StudySMART</span></div>`,
    `<div style="border:1px solid ${BORDER};border-top:none;border-radius:0 0 8px 8px;padding:24px;">`,
    greeting,
    `<p style="margin:0 0 16px 0;font-size:15px;line-height:1.5;color:${INK};">Sad news: your pet <strong>${safePet}</strong> has died.</p>`,
    `<div style="background-color:${CARD_BG};border-left:4px solid ${BRAND};border-radius:4px;padding:16px 18px;"><p style="margin:0;font-size:15px;line-height:1.6;color:${INK};">${safePet} hatched from your egg ${safeEgg}, and stayed alive as long as you kept studying. After 3 days without any study activity, your pet died on ${safeDiedAt}.</p></div>`,
    `<p style="margin:16px 0 0 0;font-size:15px;line-height:1.6;color:${INK};">A Streak Shield protects your streak — and your pet — through a missed day. Next time, a shield can keep a break from ending the streak.</p>`,
    `<p style="margin:24px 0 0 0;"><a href="${safeHomeUrl}" style="display:inline-block;background-color:${BRAND};color:#ffffff;font-size:15px;font-weight:bold;text-decoration:none;padding:12px 24px;border-radius:6px;">Open StudySMART</a></p>`,
    `<hr style="margin:28px 0 16px 0;border:none;border-top:1px solid ${BORDER};">`,
    `<p style="margin:0 0 8px 0;font-size:12px;line-height:1.6;color:${MUTED};">You got this email because your StudySMART pet died. There is no way to bring a pet back — your account keeps its one egg's history.</p>`,
    `<p style="margin:0;font-size:12px;line-height:1.6;color:${MUTED};">StudySMART &middot; <a href="${safeHomeUrl}" style="color:${BRAND_DARK};text-decoration:underline;">studysmart-tau.vercel.app</a></p>`,
    `</div>`,
    `</div>`,
    `</div>`,
  ].join("");

  return { subject, html, text };
}

/**
 * Thin send wrapper: passes the branded HTML plus the plain-text
 * fallback through sendOutreachEmail, which still owns the
 * unconfigured dry-run path and the Resend call. Never throws.
 */
export async function sendPetDeathEmail(args: {
  to: string;
  petName: string;
  eggName: string;
  diedAt: string;
  siteUrl: string;
  recipientName?: string;
}): Promise<SendResult> {
  const email = buildPetDeathEmail({
    petName: args.petName,
    eggName: args.eggName,
    diedAt: args.diedAt,
    siteUrl: args.siteUrl,
    recipientName: args.recipientName,
  });
  return sendOutreachEmail({
    to: args.to,
    subject: email.subject,
    body: email.text,
    html: email.html,
  });
}

/**
 * The outbox row the route inserts BEFORE attempting the send, and
 * the status update it applies after — the same mapping the forward
 * route uses, so a queued (mail unconfigured) send stays 'pending'
 * with the sender's reason, never 'sent'.
 */
export function petDeathOutboxRow(args: {
  recipientId: string;
  petName: string;
  eggName: string;
  diedAt: string;
}): {
  recipient_id: string;
  pet_name: string;
  egg_name: string;
  died_at: string;
  status: "pending";
  attempts: 0;
} {
  return {
    recipient_id: args.recipientId,
    pet_name: args.petName,
    egg_name: args.eggName,
    died_at: args.diedAt,
    status: "pending",
    attempts: 0,
  };
}

export function petDeathSendStatus(result: SendResult): {
  status: "sent" | "pending" | "failed";
  providerMessageId?: string;
  error?: string;
} {
  return sendResultToForwardStatus(result);
}
