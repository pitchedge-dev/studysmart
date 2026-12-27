/**
 * Wave 107 — relative timestamps ("2h ago"), the Duolingo/Notion
 * convention. Pair with a title attribute carrying the exact date.
 */
export function relativeTime(
  value: string | number | Date,
  now: Date = new Date(),
): string {
  const then = value instanceof Date ? value : new Date(value);
  const ms = then.getTime();
  if (!Number.isFinite(ms)) return "";
  const diffSec = Math.round((now.getTime() - ms) / 1000);
  if (diffSec < -60) {
    const mins = Math.round(-diffSec / 60);
    if (mins < 60) return `in ${mins}m`;
    const hours = Math.round(mins / 60);
    if (hours < 24) return `in ${hours}h`;
    return `in ${Math.round(hours / 24)}d`;
  }
  if (diffSec < 45) return "just now";
  const mins = Math.round(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return days === 1 ? "yesterday" : `${days}d ago`;
  const weeks = Math.round(days / 7);
  if (weeks < 5) return `${weeks}w ago`;
  return then.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: then.getFullYear() === now.getFullYear() ? undefined : "numeric",
  });
}

export function exactTimeTitle(value: string | number | Date): string {
  const d = value instanceof Date ? value : new Date(value);
  return Number.isFinite(d.getTime()) ? d.toLocaleString() : "";
}
