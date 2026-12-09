/**
 * Branded message-forward email (Wave 28 Job B, Dec 9 2026).
 *
 * Wraps Job A's plain-text forward in a polished HTML email. The
 * subject, the plain-text body, the preview and the truncation all
 * come from buildForwardEmailContent in lib/messageForward.ts —
 * this module never re-derives them, so the text part of the email
 * is byte-identical to what the route sent before Job B and the
 * HTML part can never disagree with it.
 *
 * The HTML is deliberately plain: all styling inline (no <style>
 * block, no external CSS, no external images — mail clients strip
 * those), the StudySMART wordmark is styled text in a coloured
 * band (there is no logo image asset in the repo — no invented
 * file), and every user-supplied string (sender name, chat name,
 * message text, guide title, greeting name) goes through Job A's
 * escapeHtml before it reaches the markup.
 */

import {
  buildForwardEmailContent,
  escapeHtml,
  type ForwardMessageType,
} from "./messageForward";
import { sendOutreachEmail, type SendResult } from "./outreachMail";

/** Brand indigo — the app's default style (lib/style.ts). */
const BRAND = "#4f46e5";
const BRAND_DARK = "#3730a3";
const INK = "#17152b";
const MUTED = "#6b7280";
const CARD_BG = "#f5f5fa";
const BORDER = "#e5e7eb";

export type MessageForwardEmailArgs = {
  senderName: string;
  chatName: string;
  chatKind: "group";
  messageType: ForwardMessageType;
  content: string;
  guideTitle: string | null;
  siteUrl: string;
  /** Optional greeting name for the recipient — HTML only; the
   *  subject and plain-text body never include it. */
  recipientName?: string;
};

export type MessageForwardEmail = {
  subject: string;
  html: string;
  text: string;
};

/**
 * Build the branded forward email. Subject and `text` are Job A's
 * builder output verbatim; `html` renders the same content with
 * the StudySMART header band, a quote card for the message, an
 * "Open StudySMART" button to the chat, a "Read the full message"
 * link when the preview was cut short, and the footer explaining
 * why the email arrived and how to turn these emails off.
 */
export function buildMessageForwardEmail(
  args: MessageForwardEmailArgs
): MessageForwardEmail {
  const content = buildForwardEmailContent({
    senderName: args.senderName,
    chatName: args.chatName,
    chatKind: args.chatKind,
    messageType: args.messageType,
    content: args.content,
    guideTitle: args.guideTitle,
    siteUrl: args.siteUrl,
  });
  const chatUrl = `${args.siteUrl.replace(/\/+$/, "")}/?section=friends`;
  const safeSender = escapeHtml(content.senderName);
  const safeChat = escapeHtml(args.chatName.trim() || "your group chat");
  const safeChatUrl = escapeHtml(chatUrl);
  // Guide shares read as a sentence in the card ("Aarav shared a
  // guide: Photosynthesis"); plain text shows the message preview.
  const cardText =
    args.messageType === "guide"
      ? `${safeSender} shared a guide: ${escapeHtml(
          content.preview.replace(/^shared a guide: /, "")
        )}`
      : escapeHtml(content.preview);
  const greetingName = args.recipientName?.trim();
  const greeting = greetingName
    ? `<p style="margin:0 0 16px 0;font-size:15px;line-height:1.5;color:${INK};">Hi ${escapeHtml(greetingName)},</p>`
    : "";
  const readMore = content.truncated
    ? `<p style="margin:16px 0 0 0;font-size:14px;line-height:1.5;color:${MUTED};"><a href="${safeChatUrl}" style="color:${BRAND_DARK};text-decoration:underline;">Read the full message</a></p>`
    : "";

  const html = [
    `<div style="margin:0;padding:0;background-color:#ffffff;font-family:Arial,Helvetica,sans-serif;">`,
    `<div style="max-width:560px;margin:0 auto;padding:24px 20px;">`,
    `<div style="background-color:${BRAND};border-radius:8px 8px 0 0;padding:20px 24px;"><span style="color:#ffffff;font-size:22px;font-weight:bold;letter-spacing:2px;">StudySMART</span></div>`,
    `<div style="border:1px solid ${BORDER};border-top:none;border-radius:0 0 8px 8px;padding:24px;">`,
    greeting,
    `<p style="margin:0 0 16px 0;font-size:15px;line-height:1.5;color:${INK};">${safeSender} said in ${safeChat}:</p>`,
    `<div style="background-color:${CARD_BG};border-left:4px solid ${BRAND};border-radius:4px;padding:16px 18px;"><p style="margin:0;font-size:15px;line-height:1.6;color:${INK};">${cardText}</p></div>`,
    readMore,
    `<p style="margin:24px 0 0 0;"><a href="${safeChatUrl}" style="display:inline-block;background-color:${BRAND};color:#ffffff;font-size:15px;font-weight:bold;text-decoration:none;padding:12px 24px;border-radius:6px;">Open StudySMART</a></p>`,
    `<hr style="margin:28px 0 16px 0;border:none;border-top:1px solid ${BORDER};">`,
    `<p style="margin:0 0 8px 0;font-size:12px;line-height:1.6;color:${MUTED};">You got this email because ${safeSender} messaged you on StudySMART.</p>`,
    `<p style="margin:0;font-size:12px;line-height:1.6;color:${MUTED};">Turn off message emails in your StudySMART Profile &rarr; Settings.</p>`,
    `</div>`,
    `</div>`,
    `</div>`,
  ].join("");

  return { subject: content.subject, html, text: content.text };
}

/**
 * Thin send wrapper: passes the branded HTML plus the plain-text
 * fallback through sendOutreachEmail, which still owns the
 * unconfigured dry-run path and the Resend call.
 */
export async function sendMessageForwardEmail(args: {
  to: string;
  subject: string;
  html: string;
  text: string;
}): Promise<SendResult> {
  return sendOutreachEmail({
    to: args.to,
    subject: args.subject,
    body: args.text,
    html: args.html,
  });
}
