/**
 * Logic tests for lib/schoolSettings.ts (Wave 8, Dec 6 2026).
 * Run: npx tsx lib/schoolSettings.test.ts
 * (Plain node:assert, no network, no DB — only the pure helpers.)
 */
import assert from "node:assert";
import {
  DEFAULT_SCHOOL_SETTINGS,
  dbRowToSettings,
  diffSchoolSettings,
  SCHOOL_SETTING_KEYS,
  settingsEnforcementNote,
  settingsToDbRow,
  validateSchoolSettings,
  type SchoolSettings,
} from "./schoolSettings";

let passed = 0;
function check(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`ok - ${name}`);
  } catch (e) {
    console.error(`FAIL - ${name}\n  ${(e as Error).message}`);
    process.exitCode = 1;
  }
}

const VALID: SchoolSettings = {
  hintOnlyEnforced: true,
  battleArenaEnabled: false,
  externalLinksEnabled: true,
  musicCameraEnabled: false,
  musicMicEnabled: true,
  calculatorMode: "scientific",
  tabLockEnforced: true,
  chromebookMode: true,
  contentFilterStrictness: "strict",
  ssoDomains: ["rivers.org", "example.edu"],
};

check("defaults: all features on, calculator full, tab-lock off, chromebook off, filter standard, no SSO domains", () => {
  const d = DEFAULT_SCHOOL_SETTINGS;
  assert.strictEqual(d.battleArenaEnabled, true);
  assert.strictEqual(d.externalLinksEnabled, true);
  assert.strictEqual(d.musicCameraEnabled, true);
  assert.strictEqual(d.musicMicEnabled, true);
  assert.strictEqual(d.calculatorMode, "full");
  assert.strictEqual(d.hintOnlyEnforced, false);
  assert.strictEqual(d.tabLockEnforced, false);
  assert.strictEqual(d.chromebookMode, false);
  assert.strictEqual(d.contentFilterStrictness, "standard");
  assert.deepStrictEqual(d.ssoDomains, []);
});

check("validateSchoolSettings accepts a full valid object", () => {
  const res = validateSchoolSettings(VALID);
  assert.strictEqual(res.ok, true);
  if (res.ok) assert.deepStrictEqual(res.settings, VALID);
});

check("validateSchoolSettings accepts the defaults", () => {
  const res = validateSchoolSettings(DEFAULT_SCHOOL_SETTINGS);
  assert.strictEqual(res.ok, true);
  if (res.ok) assert.deepStrictEqual(res.settings, DEFAULT_SCHOOL_SETTINGS);
});

check("validateSchoolSettings rejects a bad calculatorMode", () => {
  const res = validateSchoolSettings({ ...VALID, calculatorMode: "graphing" });
  assert.strictEqual(res.ok, false);
  if (!res.ok) assert.match(res.reason, /calculatorMode/);
  const res2 = validateSchoolSettings({ ...VALID, calculatorMode: "none" });
  assert.strictEqual(res2.ok, false, "per-task 'none' is not a school calculatorMode");
});

check("validateSchoolSettings rejects a bad contentFilterStrictness", () => {
  const res = validateSchoolSettings({ ...VALID, contentFilterStrictness: "paranoid" });
  assert.strictEqual(res.ok, false);
  if (!res.ok) assert.match(res.reason, /contentFilterStrictness/);
});

check("validateSchoolSettings rejects non-array ssoDomains and bad domains", () => {
  const res = validateSchoolSettings({ ...VALID, ssoDomains: "rivers.org" });
  assert.strictEqual(res.ok, false);
  if (!res.ok) assert.match(res.reason, /ssoDomains/);
  const res2 = validateSchoolSettings({ ...VALID, ssoDomains: ["not a domain"] });
  assert.strictEqual(res2.ok, false);
  const res3 = validateSchoolSettings({ ...VALID, ssoDomains: ["rivers.org", 42] });
  assert.strictEqual(res3.ok, false);
});

check("validateSchoolSettings rejects non-boolean flags, missing and unknown keys, non-objects", () => {
  assert.strictEqual(validateSchoolSettings({ ...VALID, tabLockEnforced: "yes" }).ok, false);
  assert.strictEqual(validateSchoolSettings({ ...VALID, battleArenaEnabled: 1 }).ok, false);
  const { chromebookMode: _dropped, ...missing } = VALID;
  assert.strictEqual(validateSchoolSettings(missing).ok, false);
  assert.strictEqual(
    validateSchoolSettings({ ...VALID, unknownSetting: true }).ok,
    false
  );
  assert.strictEqual(validateSchoolSettings(null).ok, false);
  assert.strictEqual(validateSchoolSettings("settings").ok, false);
  assert.strictEqual(validateSchoolSettings([]).ok, false);
});

check("validateSchoolSettings normalises ssoDomains (trim + lowercase)", () => {
  const res = validateSchoolSettings({ ...VALID, ssoDomains: [" Rivers.ORG "] });
  assert.strictEqual(res.ok, true);
  if (res.ok) assert.deepStrictEqual(res.settings.ssoDomains, ["rivers.org"]);
});

check("settingsEnforcementNote returns a string for every saved-only key", () => {
  // Today every key is saved-only (no live enforcement point —
  // see the header in lib/schoolSettings.ts), so every key must
  // carry an honest label and none may claim enforcement (null).
  for (const key of SCHOOL_SETTING_KEYS) {
    const note = settingsEnforcementNote(key);
    assert.strictEqual(typeof note, "string", `${key} should have a note`);
    assert.ok((note as string).length > 20, `${key} note is suspiciously short`);
    assert.match(note as string, /Setting saved/, `${key} note must say it is saved`);
  }
});

check("dbRowToSettings: null row is defaults; row maps snake_case; bad types fall back", () => {
  assert.deepStrictEqual(dbRowToSettings(null), DEFAULT_SCHOOL_SETTINGS);
  const row = dbRowToSettings({
    school_id: "s1",
    hint_only_enforced: true,
    battle_arena_enabled: false,
    external_links_enabled: true,
    music_camera_enabled: true,
    music_mic_enabled: true,
    calculator_mode: "basic",
    tab_lock_enforced: true,
    chromebook_mode: false,
    content_filter_strictness: "extra-strict",
    sso_domains: ["rivers.org"],
  });
  assert.strictEqual(row.hintOnlyEnforced, true);
  assert.strictEqual(row.battleArenaEnabled, false);
  assert.strictEqual(row.calculatorMode, "basic");
  assert.strictEqual(row.contentFilterStrictness, "extra-strict");
  assert.deepStrictEqual(row.ssoDomains, ["rivers.org"]);
  const bad = dbRowToSettings({
    school_id: "s1",
    calculator_mode: "graphing",
    content_filter_strictness: "paranoid",
    sso_domains: null,
  });
  assert.strictEqual(bad.calculatorMode, "full");
  assert.strictEqual(bad.contentFilterStrictness, "standard");
  assert.deepStrictEqual(bad.ssoDomains, []);
});

check("settingsToDbRow + dbRowToSettings round-trip", () => {
  const row = settingsToDbRow(VALID);
  assert.strictEqual(row.calculator_mode, "scientific");
  assert.strictEqual(row.hint_only_enforced, true);
  const back = dbRowToSettings({ school_id: "s1", ...(row as Record<string, never>) });
  assert.deepStrictEqual(back, VALID);
});

check("diffSchoolSettings lists exactly the changed keys", () => {
  assert.deepStrictEqual(diffSchoolSettings(VALID, VALID), []);
  assert.deepStrictEqual(
    diffSchoolSettings(DEFAULT_SCHOOL_SETTINGS, {
      ...DEFAULT_SCHOOL_SETTINGS,
      tabLockEnforced: true,
      ssoDomains: ["rivers.org"],
    }),
    ["tabLockEnforced", "ssoDomains"]
  );
});

console.log(`\n${passed} school-settings checks passed`);
