/**
 * Share watermark (Wave 46, marketing engine spec Dec 12).
 *
 * Every public/shared surface — shared guides and flashcards
 * (Browse cards, public /guide/[id]), Arena join links/invites,
 * Music Studio scorecard summaries, shared progress snapshots —
 * carries this exact line, so anything a student shares points
 * back to StudySMART. Pure helpers; the visual badge/footer is
 * components/ShareWatermark.tsx.
 */

export const SHARE_WATERMARK_TEXT = "Made with StudySMART — Try Free";

/** Append the watermark to generated share text, once. */
export function withShareWatermark(text: string): string {
  const trimmed = text.replace(/\s+$/, "");
  if (trimmed.includes(SHARE_WATERMARK_TEXT)) return trimmed;
  return trimmed ? `${trimmed}\n\n${SHARE_WATERMARK_TEXT}` : SHARE_WATERMARK_TEXT;
}

/** Arena invite share text: code + join link + watermark. */
export function arenaInviteShareText(code: string, joinUrl: string | null): string {
  const lines = [`Join my Battle Arena room — code ${code}`];
  if (joinUrl) lines.push(joinUrl);
  return withShareWatermark(lines.join("\n"));
}
