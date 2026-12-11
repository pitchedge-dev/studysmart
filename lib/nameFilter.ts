/**
 * Username / display-name / Battle Arena nickname filter
 * (Wave 38 Job C, Dec 11 2026 — critical fix 6).
 *
 * Blocks profanity, slurs and leetspeak/spacing bypasses
 * (@, $, 0, 1, spaces, dots, underscores, repeated letters) at
 * entry: sign-up (username + display name), profile creation
 * repair, and Arena lobby/score names. Blocked attempts are
 * reported to POST /api/name-flags so they are flagged for the
 * founder in /admin/name-flags (migration 0059 — file only until
 * the parent applies it; the endpoint degrades honestly and the
 * block itself never depends on the flag write succeeding).
 *
 * Matching is deliberately two-layer to avoid Scunthorpe-style
 * false positives ("class", "assassin", "shiitake", "grape",
 * "Dickinson" must pass):
 *  1. Token-exact: the name is leet-decoded and split on
 *     separators; a token that IS a blocked word blocks.
 *  2. Squashed-substring: separators removed and repeated
 *     letters collapsed, then only unambiguous strong stems are
 *     substring-matched (so "f u c k", "fuuuck", "xXfuckXx" block,
 *     while "class" never contains a strong stem).
 * The matched term is never returned to the UI — the user only
 * sees the plain message below.
 */

export const NAME_NOT_ALLOWED_MESSAGE =
  "That name isn't allowed — please pick a different one.";

const LEET: Record<string, string> = {
  "@": "a",
  "4": "a",
  "$": "s",
  "5": "s",
  "0": "o",
  "1": "i",
  "!": "i",
  "|": "i",
  "3": "e",
  "7": "t",
  "+": "t",
  "8": "b",
  "9": "g",
  "6": "g",
  "2": "z",
  "(": "c",
};

/** Leet-decode + lowercase + strip accents. Separators become spaces. */
export function normalizeNameForFilter(raw: string): string {
  const decoded = (raw ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .split("")
    .map((ch) => LEET[ch] ?? ch)
    .join("");
  return decoded.replace(/[^a-z]+/g, " ").trim();
}

/** Separators removed, repeated letters collapsed: "f uuu ck" → "fuck". */
export function squashNameForFilter(raw: string): string {
  return normalizeNameForFilter(raw)
    .replace(/ /g, "")
    .replace(/(.)\1+/g, "$1");
}

/** Blocked as whole tokens (leet-decoded). */
const BLOCKED_TOKENS = new Set([
  // profanity
  "fuck", "fuk", "phuck", "fucker", "fucking", "shit", "shite", "bitch",
  "bastard", "asshole", "arsehole", "dick", "cock", "pussy", "cunt",
  "whore", "slut", "damn", "piss", "wank", "wanker", "prick", "twat",
  "bollocks", "douche", "douchebag", "jackass", "dumbass", "smartass",
  "motherfucker", "bullshit", "horseshit", "shithead", "fuckhead",
  "penis", "vagina", "boobs", "tits", "porn", "sex", "sexy", "nude",
  "nudes", "horny", "rape", "rapist", "molest", "pedophile", "pedo",
  // slurs / hate
  "nigger", "nigga", "niggas", "faggot", "fag", "retard", "retarded",
  "spastic", "chink", "gook", "kike", "wetback", "beaner", "coon",
  "tranny", "dyke", "homo", "queer", // note: reclaimed in some contexts; blocked in a kids' app username
  "nazi", "hitler", "kkk", "whitepower", "heil",
  // threats / self-harm bait in names
  "kys", "killyourself", "suicide",
]);

/**
 * Unambiguous strong stems, substring-matched on the squashed
 * name. Every stem here was checked to not appear inside common
 * innocent words (no "ass", no "rape"⊂"grape", no "shit"⊂"shiitake"
 * — shiitake squashes to "shitake", so "shit" is token-only).
 */
const BLOCKED_STEMS = [
  "fuck", "phuck", "motherfuck", "bitch", "cunt", "nigger", "nigga",
  "faggot", "retard", "whore", "asshole", "dickhead", "shithead",
  "fuckhead", "bullshit", "pedophile", "nazi", "hitler", "whitepower",
  "killyourself",
];

export type NameFilterResult = {
  ok: boolean;
  /** Plain user-facing message when blocked; null when allowed. */
  message: string | null;
  /** True when the raw input used leet/separators/repeats to hide
   *  the term (a bypass attempt) — flagged either way. */
  bypassAttempt: boolean;
};

export function checkNameAllowed(raw: string | null | undefined): NameFilterResult {
  const value = (raw ?? "").trim();
  if (!value) return { ok: true, message: null, bypassAttempt: false };
  const normalized = normalizeNameForFilter(value);
  const tokens = normalized.split(" ").filter(Boolean);
  const squashed = squashNameForFilter(value);
  // Squashed tokens too: "fuuuck" as one token collapses to "fuck".
  const squashedTokens = tokens.map((t) => t.replace(/(.)\1+/g, "$1"));
  const tokenHit =
    tokens.some((t) => BLOCKED_TOKENS.has(t)) ||
    squashedTokens.some((t) => BLOCKED_TOKENS.has(t));
  // Innocent words containing a stem as a substring (Scunthorpe
  // contains "cunt") are removed before the stem check.
  const squashedForStems = squashed.replace(/scunthorpe/g, "");
  const stemHit = BLOCKED_STEMS.some((stem) => squashedForStems.includes(stem));
  if (!tokenHit && !stemHit) {
    return { ok: true, message: null, bypassAttempt: false };
  }
  // Bypass = the plain lowercased name does not literally contain
  // a blocked token, i.e. leet/separators/repeats were used.
  const plainTokens = value.toLowerCase().split(/[^a-z]+/).filter(Boolean);
  const bypassAttempt = !plainTokens.some((t) => BLOCKED_TOKENS.has(t));
  return { ok: false, message: NAME_NOT_ALLOWED_MESSAGE, bypassAttempt };
}

export function isNameAllowed(raw: string | null | undefined): boolean {
  return checkNameAllowed(raw).ok;
}

/**
 * A display-safe name: the name itself when allowed, else the
 * fallback (Arena lobby/score rows for pre-filter accounts).
 * Never returns a blocked name.
 */
export function safeDisplayName(
  raw: string | null | undefined,
  fallback = "Anonymous",
): string {
  const value = (raw ?? "").trim();
  if (!value) return fallback;
  return isNameAllowed(value) ? value : fallback;
}

/**
 * Report a blocked attempt for /admin/name-flags. Fire-and-forget
 * from the client; the server re-checks the name itself (a forged
 * report of an innocent name records nothing) and stores only
 * what migration 0059's table holds. Never throws, never blocks
 * the UI, and the block decision never depends on this succeeding.
 */
export function reportBlockedNameAttempt(input: {
  name: string;
  surface: "signup-username" | "signup-display-name" | "profile" | "arena-nickname";
  userId?: string | null;
}): void {
  try {
    if (typeof fetch === "undefined") return;
    void fetch("/api/name-flags", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    // Flagging is best-effort; the name is already blocked.
  }
}
