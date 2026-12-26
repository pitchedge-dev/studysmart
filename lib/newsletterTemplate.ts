/**
 * Newsletter email template (Wave 60) — professional, on-brand,
 * email-client-safe.
 *
 * One template system, three issue types (weekly digest /
 * milestone special / new-feature announcement) with a distinct
 * eyebrow + accent each. Header with the StudySMART wordmark,
 * hero, "How the site is doing" stats block, content sections,
 * footer with why-you-got-this + unsubscribe.
 *
 * Rules:
 *   - Table layout, inline CSS only, max-width 600px — the subset
 *     every email client (Gmail, Outlook, Apple Mail) renders.
 *   - Dark-mode friendly: `color-scheme` meta + a
 *     prefers-color-scheme block for clients that honour it, and
 *     colours chosen to stay readable if a client force-inverts.
 *   - Stats are DATA PASSED IN by the caller from real queries.
 *     This renderer invents nothing: no stats in, no stats block
 *     out. (The admin preview passes clearly-labelled sample data
 *     in the preview UI only — never in product copy.)
 *   - The per-person unsubscribe URL is the placeholder
 *     {{unsubscribe_url}}, substituted at send time. Sending is
 *     OFF until the founder domain email exists (Wave 60); drafts
 *     keep the placeholder.
 *   - No external images: there is no hosted logo asset yet, and
 *     a broken-image header would look cheap. The wordmark is
 *     live text in brand colours — crisp everywhere, and it
 *     survives images-off. When the domain email is bought, a
 *     hosted logo can replace the cap glyph cell.
 */

import {
  NEWSLETTER_ISSUE_TYPES,
  type NewsletterIssueType,
} from "./newsletter";

export const NEWSLETTER_SITE_URL = "https://studysmart-tau.vercel.app";
export const UNSUBSCRIBE_PLACEHOLDER = "{{unsubscribe_url}}";

export type NewsletterStat = {
  label: string;
  value: string;
  note?: string;
};

export type NewsletterSection = {
  heading: string;
  body: string;
  bullets?: string[];
  ctaLabel?: string;
  ctaUrl?: string;
};

export type NewsletterIssueContent = {
  type: NewsletterIssueType;
  subject: string;
  preheader: string;
  headline: string;
  intro: string;
  /** Real numbers only, from the caller. Omit = no stats block. */
  stats?: NewsletterStat[];
  statsHeading?: string;
  sections: NewsletterSection[];
  /** Founder sign-off line. Defaults to Aarav's standing line. */
  signoff?: string;
};

const INK = "#17152b";
const INK_SOFT = "#4b4763";
const INK_FAINT = "#8a86a3";
const BRAND = "#4f46e5";
const BRAND_LIGHT = "#6366f1";
const AMBER = "#f59e0b";
const BG = "#f4f4fa";
const CARD = "#ffffff";
const LINE = "#e6e4f2";
const FONT =
  "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function paragraphs(body: string): string {
  return body
    .split(/\n{2,}/)
    .map(
      (p) =>
        `<p style="margin:0 0 14px;font-size:15px;line-height:1.65;color:${INK_SOFT};">${esc(p.trim())}</p>`,
    )
    .join("");
}

function statsBlock(stats: NewsletterStat[], heading: string, accent: string): string {
  if (!stats.length) return "";
  const cells = stats
    .slice(0, 4)
    .map(
      (s) => `
        <td class="stat-cell" valign="top" style="padding:0 6px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f7f7fd;border:1px solid ${LINE};border-radius:14px;">
            <tr><td style="padding:14px 10px;text-align:center;">
              <div style="font-size:24px;font-weight:800;letter-spacing:-0.02em;color:${INK};">${esc(s.value)}</div>
              <div style="margin-top:3px;font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:${accent};">${esc(s.label)}</div>
              ${s.note ? `<div style="margin-top:4px;font-size:11px;line-height:1.45;color:${INK_FAINT};">${esc(s.note)}</div>` : ""}
            </td></tr>
          </table>
        </td>`,
    )
    .join("");
  return `
    <tr><td style="padding:6px 32px 4px;">
      <div style="font-size:11px;font-weight:800;letter-spacing:0.16em;text-transform:uppercase;color:${INK_FAINT};">${esc(heading)}</div>
    </td></tr>
    <tr><td style="padding:10px 26px 8px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${cells}</tr></table>
    </td></tr>`;
}

function sectionBlock(s: NewsletterSection, accent: string): string {
  const bullets = s.bullets?.length
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:2px 0 14px;">${s.bullets
        .map(
          (b) =>
            `<tr><td valign="top" style="padding:3px 8px 3px 0;color:${accent};font-size:15px;line-height:1.5;">&#10003;</td><td style="padding:3px 0;font-size:15px;line-height:1.6;color:${INK_SOFT};">${esc(b)}</td></tr>`,
        )
        .join("")}</table>`
    : "";
  const cta =
    s.ctaLabel && s.ctaUrl
      ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:4px 0 6px;"><tr>
           <td style="border-radius:12px;background:${accent};">
             <a href="${esc(s.ctaUrl)}" style="display:inline-block;padding:12px 22px;font-size:14px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:12px;">${esc(s.ctaLabel)} &rarr;</a>
           </td></tr></table>`
      : "";
  return `
    <tr><td style="padding:18px 32px 2px;">
      <h2 style="margin:0 0 10px;font-size:19px;font-weight:800;letter-spacing:-0.01em;color:${INK};">${esc(s.heading)}</h2>
      ${paragraphs(s.body)}${bullets}${cta}
    </td></tr>`;
}

export function renderNewsletterHtml(c: NewsletterIssueContent): string {
  const meta = NEWSLETTER_ISSUE_TYPES[c.type];
  const accent = meta.accent;
  const signoff =
    c.signoff ??
    "Thanks for being part of this — reply any time with what you'd like to see next. — Aarav, founder (8th grade)";
  return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${esc(c.subject)}</title>
<style>
  @media (prefers-color-scheme: dark) {
    .nl-bg { background:#12101f !important; }
    .nl-card { background:#1c1a30 !important; }
    .nl-ink { color:#f2f1fa !important; }
    .nl-soft { color:#c6c3da !important; }
  }
  @media only screen and (max-width:620px) {
    .nl-wrap { width:100% !important; }
    .stat-cell { display:block !important; width:100% !important; padding:0 0 8px !important; }
  }
</style>
</head>
<body class="nl-bg" style="margin:0;padding:0;background:${BG};font-family:${FONT};">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${esc(c.preheader)}&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="nl-bg" style="background:${BG};">
<tr><td align="center" style="padding:28px 12px 36px;">
<table role="presentation" class="nl-wrap" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:600px;">

  <!-- Header -->
  <tr><td style="padding:0 8px 16px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
      <td valign="middle">
        <table role="presentation" cellpadding="0" cellspacing="0"><tr>
          <td valign="middle" style="width:42px;height:42px;border-radius:12px;background:${BRAND};background:linear-gradient(135deg,${BRAND_LIGHT},${BRAND});text-align:center;font-size:22px;line-height:42px;">&#127891;</td>
          <td valign="middle" style="padding-left:11px;font-size:23px;font-weight:800;letter-spacing:-0.02em;color:${INK};">Study<span style="color:${BRAND};">SMART</span></td>
        </tr></table>
      </td>
      <td valign="middle" align="right" style="font-size:11px;font-weight:800;letter-spacing:0.16em;text-transform:uppercase;color:${accent};">${esc(meta.eyebrow)}</td>
    </tr></table>
  </td></tr>

  <!-- Card -->
  <tr><td class="nl-card" style="background:${CARD};border:1px solid ${LINE};border-radius:20px;overflow:hidden;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
      <tr><td style="height:6px;background:${accent};background:linear-gradient(90deg,${BRAND},${BRAND_LIGHT} 55%,${AMBER});font-size:0;line-height:0;">&nbsp;</td></tr>

      <!-- Hero -->
      <tr><td style="padding:30px 32px 6px;">
        <h1 class="nl-ink" style="margin:0 0 12px;font-size:29px;line-height:1.18;font-weight:800;letter-spacing:-0.02em;color:${INK};">${esc(c.headline)}</h1>
        ${paragraphs(c.intro)}
      </td></tr>

      ${statsBlock(c.stats ?? [], c.statsHeading ?? "How the site is doing", accent)}
      ${c.sections.map((s) => sectionBlock(s, accent)).join("")}

      <!-- Sign-off -->
      <tr><td style="padding:20px 32px 28px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid ${LINE};"><tr>
          <td style="padding-top:16px;font-size:14px;line-height:1.65;color:${INK_SOFT};">${esc(signoff)}</td>
        </tr></table>
      </td></tr>
    </table>
  </td></tr>

  <!-- Footer -->
  <tr><td style="padding:20px 24px 0;text-align:center;">
    <div style="font-size:15px;font-weight:800;letter-spacing:-0.01em;color:${INK};">Study<span style="color:${BRAND};">SMART</span></div>
    <p style="margin:8px 0 0;font-size:12px;line-height:1.65;color:${INK_FAINT};">
      Your notes in. A full study kit out.<br>
      You're getting this because you joined the StudySMART newsletter —
      the weekly update, milestone specials, and new features the moment they go public.
    </p>
    <p style="margin:12px 0 0;font-size:12px;line-height:1.65;color:${INK_FAINT};">
      <a href="${NEWSLETTER_SITE_URL}" style="color:${BRAND};font-weight:700;text-decoration:none;">Open StudySMART</a>
      &nbsp;&middot;&nbsp;
      <a href="${UNSUBSCRIBE_PLACEHOLDER}" style="color:${INK_FAINT};text-decoration:underline;">Unsubscribe</a>
    </p>
    <p style="margin:10px 0 0;font-size:11px;line-height:1.6;color:${INK_FAINT};">
      Built by an 8th-grade founder. Free to start — no card.
    </p>
  </td></tr>

</table>
</td></tr>
</table>
</body>
</html>`;
}

export function renderNewsletterText(c: NewsletterIssueContent): string {
  const meta = NEWSLETTER_ISSUE_TYPES[c.type];
  const signoff =
    c.signoff ??
    "Thanks for being part of this — reply any time with what you'd like to see next. — Aarav, founder (8th grade)";
  const lines: string[] = [
    `StudySMART — ${meta.eyebrow}`,
    "",
    c.headline,
    "",
    c.intro.trim(),
    "",
  ];
  if (c.stats?.length) {
    lines.push((c.statsHeading ?? "How the site is doing").toUpperCase(), "");
    for (const s of c.stats.slice(0, 4)) {
      lines.push(`  ${s.value}  ${s.label}${s.note ? ` — ${s.note}` : ""}`);
    }
    lines.push("");
  }
  for (const s of c.sections) {
    lines.push(s.heading, "", s.body.trim(), "");
    for (const b of s.bullets ?? []) lines.push(`  ✓ ${b}`);
    if (s.bullets?.length) lines.push("");
    if (s.ctaLabel && s.ctaUrl) lines.push(`${s.ctaLabel}: ${s.ctaUrl}`, "");
  }
  lines.push(
    "—",
    signoff,
    "",
    "You're getting this because you joined the StudySMART newsletter —",
    "the weekly update, milestone specials, and new features the moment they go public.",
    `Open StudySMART: ${NEWSLETTER_SITE_URL}`,
    `Unsubscribe: ${UNSUBSCRIBE_PLACEHOLDER}`,
  );
  return lines.join("\n");
}

export function renderNewsletterIssue(c: NewsletterIssueContent): {
  subject: string;
  html: string;
  text: string;
} {
  return {
    subject: c.subject,
    html: renderNewsletterHtml(c),
    text: renderNewsletterText(c),
  };
}
