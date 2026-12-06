/**
 * School-wide settings — the model behind /school-admin/executive
 * (Hint-Only default) and /school-admin/tech (feature toggles),
 * Wave 8 (Dec 6 2026).
 *
 * One row per school in `school_settings` (migration 0039). Pure
 * logic, no Supabase, no React — same convention as lib/school.ts.
 *
 * HONESTY RULE (tech toggles): a setting is a real SAVED value the
 * app reads — never a fake switch. Where the app has no enforcement
 * point for a key yet, settingsEnforcementNote says so plainly
 * ("Setting saved — enforcement coming with the next release") and
 * the portals render that label next to the control. Today NO key
 * has a live enforcement point (checked Dec 6 — see the per-key
 * notes): calculator limits are per-assignment, Hint-Only is
 * per-assignment, Battle Arena / external links / tab-lock /
 * Chromebook mode / SSO have no school-wide read anywhere, Music
 * Studio calls getUserMedia directly, and age-tier moderation runs
 * on AI outputs but takes no school-wide strictness override. So
 * every key currently returns a saved-only note and none returns
 * null. When a future release wires an enforcement point, flip
 * that key's note to null and say where it is enforced.
 */

export type SchoolSettings = {
  hintOnlyEnforced: boolean;
  battleArenaEnabled: boolean;
  externalLinksEnabled: boolean;
  musicCameraEnabled: boolean;
  musicMicEnabled: boolean;
  calculatorMode: "full" | "scientific" | "basic" | "off";
  tabLockEnforced: boolean;
  chromebookMode: boolean;
  contentFilterStrictness: "standard" | "strict" | "extra-strict";
  ssoDomains: string[];
};

export type CalculatorMode = SchoolSettings["calculatorMode"];
export type ContentFilterStrictness = SchoolSettings["contentFilterStrictness"];

/** All features on, calculator "full", tab-lock off, Chromebook off,
 *  filter "standard", no SSO domains — the state a school is in
 *  before it ever saves settings (a missing school_settings row
 *  reads as exactly this). */
export const DEFAULT_SCHOOL_SETTINGS: SchoolSettings = {
  hintOnlyEnforced: false,
  battleArenaEnabled: true,
  externalLinksEnabled: true,
  musicCameraEnabled: true,
  musicMicEnabled: true,
  calculatorMode: "full",
  tabLockEnforced: false,
  chromebookMode: false,
  contentFilterStrictness: "standard",
  ssoDomains: [],
};

export const CALCULATOR_MODES: readonly CalculatorMode[] = [
  "full",
  "scientific",
  "basic",
  "off",
];

export const CONTENT_FILTER_STRICTNESSES: readonly ContentFilterStrictness[] = [
  "standard",
  "strict",
  "extra-strict",
];

export const SCHOOL_SETTING_KEYS: readonly (keyof SchoolSettings)[] = [
  "hintOnlyEnforced",
  "battleArenaEnabled",
  "externalLinksEnabled",
  "musicCameraEnabled",
  "musicMicEnabled",
  "calculatorMode",
  "tabLockEnforced",
  "chromebookMode",
  "contentFilterStrictness",
  "ssoDomains",
];

/** Human label per setting, for the portals. */
export const SCHOOL_SETTING_LABELS: Record<keyof SchoolSettings, string> = {
  hintOnlyEnforced: "Hint-Only mode school-wide",
  battleArenaEnabled: "Battle Arena",
  externalLinksEnabled: "External links",
  musicCameraEnabled: "Music Studio camera",
  musicMicEnabled: "Music Studio microphone",
  calculatorMode: "Calculator mode",
  tabLockEnforced: "Tab-lock enforcement",
  chromebookMode: "Chromebook optimization mode",
  contentFilterStrictness: "Content filter strictness",
  ssoDomains: "SSO / allowed email domains",
};

const DOMAIN_RE = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i;

export type SchoolSettingsValidation =
  | { ok: true; settings: SchoolSettings }
  | { ok: false; reason: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Validate a settings object before it is ever persisted. The
 * input must be the COMPLETE object — every key present, every
 * value the right type. Unknown keys, missing keys, a bad
 * calculatorMode / filter value, a non-array ssoDomains, a
 * malformed domain, or a non-boolean flag are all rejected with a
 * reason — never persisted as garbage. Callers POST the full
 * object they GET first, with one key changed.
 */
export function validateSchoolSettings(
  input: unknown
): SchoolSettingsValidation {
  if (!isRecord(input)) {
    return { ok: false, reason: "Settings must be an object." };
  }
  for (const key of Object.keys(input)) {
    if (!(SCHOOL_SETTING_KEYS as readonly string[]).includes(key)) {
      return { ok: false, reason: `Unknown setting: ${key}.` };
    }
  }
  for (const key of SCHOOL_SETTING_KEYS) {
    if (!(key in input)) {
      return { ok: false, reason: `Missing setting: ${key}.` };
    }
  }
  const booleanKeys: (keyof SchoolSettings)[] = [
    "hintOnlyEnforced",
    "battleArenaEnabled",
    "externalLinksEnabled",
    "musicCameraEnabled",
    "musicMicEnabled",
    "tabLockEnforced",
    "chromebookMode",
  ];
  for (const key of booleanKeys) {
    if (typeof input[key] !== "boolean") {
      return { ok: false, reason: `${key} must be true or false.` };
    }
  }
  if (
    typeof input.calculatorMode !== "string" ||
    !(CALCULATOR_MODES as readonly string[]).includes(input.calculatorMode)
  ) {
    return {
      ok: false,
      reason: `calculatorMode must be one of: ${CALCULATOR_MODES.join(", ")}.`,
    };
  }
  if (
    typeof input.contentFilterStrictness !== "string" ||
    !(CONTENT_FILTER_STRICTNESSES as readonly string[]).includes(
      input.contentFilterStrictness
    )
  ) {
    return {
      ok: false,
      reason: `contentFilterStrictness must be one of: ${CONTENT_FILTER_STRICTNESSES.join(", ")}.`,
    };
  }
  if (!Array.isArray(input.ssoDomains)) {
    return { ok: false, reason: "ssoDomains must be a list of domains." };
  }
  for (const domain of input.ssoDomains as unknown[]) {
    if (typeof domain !== "string" || !DOMAIN_RE.test(domain.trim())) {
      return {
        ok: false,
        reason: `ssoDomains holds a bad domain: ${String(domain)}. Use plain domains like rivers.org, one per line.`,
      };
    }
  }
  return {
    ok: true,
    settings: {
      hintOnlyEnforced: input.hintOnlyEnforced as boolean,
      battleArenaEnabled: input.battleArenaEnabled as boolean,
      externalLinksEnabled: input.externalLinksEnabled as boolean,
      musicCameraEnabled: input.musicCameraEnabled as boolean,
      musicMicEnabled: input.musicMicEnabled as boolean,
      calculatorMode: input.calculatorMode as CalculatorMode,
      tabLockEnforced: input.tabLockEnforced as boolean,
      chromebookMode: input.chromebookMode as boolean,
      contentFilterStrictness:
        input.contentFilterStrictness as ContentFilterStrictness,
      ssoDomains: (input.ssoDomains as string[]).map((d) =>
        d.trim().toLowerCase()
      ),
    },
  };
}

/**
 * The honest enforcement label for one setting, or null when the
 * app really enforces it. Every key is saved-only today (see the
 * file header for where each was checked) — so this returns a
 * string for every key. Flip a key to null only when a release
 * wires a real enforcement point for it.
 */
export function settingsEnforcementNote(
  key: keyof SchoolSettings
): string | null {
  switch (key) {
    case "hintOnlyEnforced":
      return "Setting saved — the app does not yet apply a school-wide Hint-Only default. Each assignment still sets Hint-Only on its own, and that per-assignment setting is enforced.";
    case "battleArenaEnabled":
      return "Setting saved — enforcement coming with the next release. Battle Arena has no school-wide on/off check in the app yet.";
    case "externalLinksEnabled":
      return "Setting saved — enforcement coming with the next release. External links are not yet gated by a school setting.";
    case "musicCameraEnabled":
      return "Setting saved — enforcement coming with the next release. Music Studio still asks for the camera directly.";
    case "musicMicEnabled":
      return "Setting saved — enforcement coming with the next release. Music Studio still asks for the microphone directly.";
    case "calculatorMode":
      return "Setting saved — enforcement coming with the next release. Calculator limits today are set per assignment (full / scientific / none), not school-wide.";
    case "tabLockEnforced":
      return "Setting saved — enforcement coming with the next release. Tab locks today run per Study Mode session, not school-wide.";
    case "chromebookMode":
      return "Setting saved — enforcement coming with the next release. There is no Chromebook optimization mode in the app yet.";
    case "contentFilterStrictness":
      return "Setting saved — age-tier moderation already runs on AI outputs at every tier, but this school-wide strictness override is not yet wired in.";
    case "ssoDomains":
      return "Setting saved — enforcement coming with the next release. There is no SSO sign-in in the app yet; school membership is by email domain.";
  }
}

/** Keys whose value differs between two settings objects. */
export function diffSchoolSettings(
  oldSettings: SchoolSettings,
  newSettings: SchoolSettings
): (keyof SchoolSettings)[] {
  const changed: (keyof SchoolSettings)[] = [];
  for (const key of SCHOOL_SETTING_KEYS) {
    const a = oldSettings[key];
    const b = newSettings[key];
    const same = Array.isArray(a)
      ? Array.isArray(b) &&
        a.length === b.length &&
        a.every((v, i) => v === b[i])
      : a === b;
    if (!same) changed.push(key);
  }
  return changed;
}

// ---------------------------------------------------------------------------
// DB row mapping — school_settings columns are snake_case.
// ---------------------------------------------------------------------------

/** A school_settings row as Supabase returns it (snake_case). */
export type SchoolSettingsRow = {
  school_id: string;
  hint_only_enforced?: boolean | null;
  battle_arena_enabled?: boolean | null;
  external_links_enabled?: boolean | null;
  music_camera_enabled?: boolean | null;
  music_mic_enabled?: boolean | null;
  calculator_mode?: string | null;
  tab_lock_enforced?: boolean | null;
  chromebook_mode?: boolean | null;
  content_filter_strictness?: string | null;
  sso_domains?: string[] | null;
  updated_at?: string | null;
};

/** A stored row (or null = no row yet) merged over the defaults.
 *  A column with the wrong type falls back to its default rather
 *  than surfacing garbage. */
export function dbRowToSettings(row: SchoolSettingsRow | null): SchoolSettings {
  if (!row) return { ...DEFAULT_SCHOOL_SETTINGS };
  const bool = (value: boolean | null | undefined, fallback: boolean) =>
    typeof value === "boolean" ? value : fallback;
  const mode = (value: string | null | undefined): CalculatorMode =>
    typeof value === "string" &&
    (CALCULATOR_MODES as readonly string[]).includes(value)
      ? (value as CalculatorMode)
      : DEFAULT_SCHOOL_SETTINGS.calculatorMode;
  const filter = (value: string | null | undefined): ContentFilterStrictness =>
    typeof value === "string" &&
    (CONTENT_FILTER_STRICTNESSES as readonly string[]).includes(value)
      ? (value as ContentFilterStrictness)
      : DEFAULT_SCHOOL_SETTINGS.contentFilterStrictness;
  return {
    hintOnlyEnforced: bool(
      row.hint_only_enforced,
      DEFAULT_SCHOOL_SETTINGS.hintOnlyEnforced
    ),
    battleArenaEnabled: bool(
      row.battle_arena_enabled,
      DEFAULT_SCHOOL_SETTINGS.battleArenaEnabled
    ),
    externalLinksEnabled: bool(
      row.external_links_enabled,
      DEFAULT_SCHOOL_SETTINGS.externalLinksEnabled
    ),
    musicCameraEnabled: bool(
      row.music_camera_enabled,
      DEFAULT_SCHOOL_SETTINGS.musicCameraEnabled
    ),
    musicMicEnabled: bool(
      row.music_mic_enabled,
      DEFAULT_SCHOOL_SETTINGS.musicMicEnabled
    ),
    calculatorMode: mode(row.calculator_mode),
    tabLockEnforced: bool(
      row.tab_lock_enforced,
      DEFAULT_SCHOOL_SETTINGS.tabLockEnforced
    ),
    chromebookMode: bool(
      row.chromebook_mode,
      DEFAULT_SCHOOL_SETTINGS.chromebookMode
    ),
    contentFilterStrictness: filter(row.content_filter_strictness),
    ssoDomains: Array.isArray(row.sso_domains)
      ? row.sso_domains.filter((d) => typeof d === "string")
      : [],
  };
}

/** Settings object → snake_case columns for the upsert. */
export function settingsToDbRow(settings: SchoolSettings): Record<string, unknown> {
  return {
    hint_only_enforced: settings.hintOnlyEnforced,
    battle_arena_enabled: settings.battleArenaEnabled,
    external_links_enabled: settings.externalLinksEnabled,
    music_camera_enabled: settings.musicCameraEnabled,
    music_mic_enabled: settings.musicMicEnabled,
    calculator_mode: settings.calculatorMode,
    tab_lock_enforced: settings.tabLockEnforced,
    chromebook_mode: settings.chromebookMode,
    content_filter_strictness: settings.contentFilterStrictness,
    sso_domains: settings.ssoDomains,
  };
}
