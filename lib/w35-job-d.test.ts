/**
 * Logic tests for Wave 35 Job D — remaining re-test blockers:
 *   (1) /api/silent-help 42501 on school_memberships: migration
 *       0057 grants anon exactly the policy subquery's columns and
 *       fixes the impossible status='active' check (file content
 *       pinned here; applying it live is the parent's step).
 *   (2) A newly created class code never listed in /school-admin:
 *       the panel now scopes list/create to its own school and
 *       merges the just-created row in immediately.
 *   (3) 3D Arena: ArrowRight did nothing while the pad worked;
 *       Q1's timer ran while the world was still building.
 *   (4) Egg widget copy contradicted the hatched state.
 *   (5) Mascot/shop localStorage leaked across accounts + guest.
 *
 * Run: npx tsx lib/w35-job-d.test.ts
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import {
  classCodesListPath,
  mergeClassCodeRows,
  type ClassCodeListRow,
} from "./classCodes";
import {
  isEditableKeyTarget,
  normalizeRoamKey,
  nudgeRoamOffset,
} from "./arenaWorldRoam";
import { shouldStartArenaTimer } from "./arenaGenerate";
import { mascotDisplay } from "./mascot";
import {
  ensurePetEggForUser,
  loadPetEgg,
  petEggStorageKeyFor,
  savePetEgg,
} from "./petEggStore";
import { createPetEgg } from "./petEgg";
import {
  buyItem,
  emptyShop,
  equipItem,
  loadShop,
  shopStorageKeyFor,
} from "./shopStore";

// --- (1) Migration 0057: least-privilege grant + status fix -----------
const migration = readFileSync(
  new URL(
    "../supabase/migrations/0057_silent_help_membership_grant.sql",
    import.meta.url
  ),
  "utf8"
);
const migrationSql = migration.replace(/--.*$/gm, "");
assert.match(
  migrationSql,
  /grant select \(school_id, user_id, role, status\)\s+on public\.school_memberships to anon;/,
  "anon gets exactly the four policy-subquery columns, SELECT only"
);
assert.doesNotMatch(
  migrationSql,
  /grant [^;]*\b(insert|update|delete)\b[^;]*school_memberships/i,
  "no write grant on school_memberships"
);
assert.doesNotMatch(
  migrationSql,
  /grant[^;]*school_memberships[^;]*to (authenticated|service_role)/i,
  "authenticated already has 0016 grants; service_role is unused by the route"
);
assert.match(migrationSql, /m\.status = 'approved'/, "staff branch checks a real status");
assert.doesNotMatch(
  migrationSql,
  /status = 'active'/,
  "the impossible 'active' membership status is gone from the SQL"
);

// --- (2) Class codes: school-scoped list + just-created merge ---------
assert.equal(
  classCodesListPath("school 1/x"),
  "/api/classes/list?schoolId=school%201%2Fx"
);
const row = (id: string, code: string): ClassCodeListRow => ({
  id,
  code,
  name: code,
  teacherId: "t1",
  teacherName: "Teacher",
  studentCount: null,
  createdAt: "2026-12-11T00:00:00Z",
});
const created = row("id-new", "RETEST-QR-1211");
// Stale/wrong-scope refresh missing the new code: it still shows.
assert.deepEqual(
  mergeClassCodeRows([row("id-1", "CLASS-1")], [created]).map((r) => r.code),
  ["CLASS-1", "RETEST-QR-1211"],
  "just-created code lists immediately even if the refresh misses it"
);
// Server list catches up: one row, server version wins, no dupe.
const serverRow = { ...created, studentCount: 3, teacherName: "Ms T" };
const merged = mergeClassCodeRows([serverRow], [created]);
assert.equal(merged.length, 1);
assert.equal(merged[0].studentCount, 3);
// Dedupe by code even if ids differ; empty extras = same reference.
assert.equal(
  mergeClassCodeRows([row("a", "BIO-1")], [row("b", "BIO-1")]).length,
  1
);
const serverOnly = [row("a", "BIO-1")];
assert.strictEqual(mergeClassCodeRows(serverOnly, []), serverOnly);

// --- (3) Arena keyboard mapping + timer gate --------------------------
assert.equal(normalizeRoamKey("ArrowRight", "ArrowRight"), "arrowright");
assert.equal(normalizeRoamKey("Right", undefined), "arrowright", "legacy key");
assert.equal(normalizeRoamKey("W", "KeyW"), "w");
assert.equal(normalizeRoamKey("z", "KeyW"), "w", "e.code wins over layout");
assert.equal(normalizeRoamKey("d", ""), "d");
assert.equal(normalizeRoamKey(" ", "Space"), null);
assert.equal(normalizeRoamKey("Enter", "Enter"), null);
assert.equal(normalizeRoamKey(null, null), null);
// The mapped key actually moves the avatar (same math as the pad).
assert.ok(nudgeRoamOffset({ x: 0, z: 0 }, normalizeRoamKey("ArrowRight", "ArrowRight")!).x > 0);
assert.equal(isEditableKeyTarget({ tagName: "INPUT" }), true);
assert.equal(isEditableKeyTarget({ tagName: "SELECT" }), true);
assert.equal(isEditableKeyTarget({ tagName: "TEXTAREA" }), true);
assert.equal(isEditableKeyTarget({ tagName: "DIV", isContentEditable: true }), true);
assert.equal(isEditableKeyTarget({ tagName: "BODY" }), false);
assert.equal(isEditableKeyTarget({ tagName: "BUTTON" }), false);
assert.equal(isEditableKeyTarget(null), false);

// Q1 timer: realm + 3D + panel mounted but world still building
// ("Building your 3D world…") must NOT start; ready world starts.
const timerBase = {
  hasGame: true,
  playMode: "realm",
  timedSeconds: 15,
  selected: null,
  finished: false,
  loading: false,
  arenaWorldMode: "3d",
  worldReady: false,
  triviaPanelReady: false,
  realmPanelReady: true,
};
assert.equal(shouldStartArenaTimer(timerBase), false, "no timer while world builds");
assert.equal(
  shouldStartArenaTimer({ ...timerBase, worldReady: true }),
  true,
  "timer starts once the world is ready"
);
assert.equal(
  shouldStartArenaTimer({ ...timerBase, worldReady: true, realmPanelReady: false }),
  false,
  "and only with the question panel mounted"
);

// --- (4) Egg copy matches state deterministically ---------------------
// Hatched pet under 100 XP: never the egg blurb again.
const hatchedLow = mascotDisplay(40, "hatched");
assert.equal(hatchedLow.tier.tier, "Rookie");
assert.match(hatchedLow.blurb, /^It hatched!/);
assert.equal(hatchedLow.next?.tier, "Scholar");
// Unhatched egg over 100 XP: still the egg, streak instruction,
// no XP-to-next line (XP does not hatch it).
const unhatchedHigh = mascotDisplay(600, "unhatched");
assert.equal(unhatchedHigh.tier.tier, "Egg");
assert.match(unhatchedHigh.blurb, /1-day streak/);
assert.doesNotMatch(unhatchedHigh.blurb, /It hatched/);
assert.equal(unhatchedHigh.next, null);
// Legacy (no egg entity): XP tier exactly as before.
assert.equal(mascotDisplay(0, "legacy").tier.tier, "Egg");
assert.equal(mascotDisplay(600, "legacy").tier.tier, "Scholar");
assert.equal(mascotDisplay(600, "hatched").tier.tier, "Scholar");

// --- (5) Per-account mascot/shop storage; guest gets none -------------
const store = new Map<string, string>();
(globalThis as unknown as { window: unknown }).window = {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  },
};
// Legacy unscoped buckets from the last account on this browser.
store.set(
  "studysmart-shop:v1",
  JSON.stringify({ ownedIds: ["crown"], equippedId: "crown", spentXp: 1000, shieldsOwned: 5 })
);
store.set(
  "studysmart-pet-egg:v1",
  JSON.stringify({ ...createPetEgg("egg-legacy", "2026-12-01"), hatched: true, petName: "Leaked" })
);

assert.equal(shopStorageKeyFor(null), null);
assert.equal(shopStorageKeyFor("user-1"), "studysmart-shop:v1:user-1");
assert.equal(petEggStorageKeyFor(null), null);
assert.equal(petEggStorageKeyFor("user-1"), "studysmart-pet-egg:v1:user-1");

// Guest: empty shop, no egg — legacy buckets never surface.
assert.deepEqual(loadShop(null), emptyShop());
assert.equal(loadPetEgg(null), null);
assert.equal(ensurePetEggForUser(null, "2026-12-11"), null);
savePetEgg(null, createPetEgg("egg-guest", "2026-12-11"));
assert.equal(loadPetEgg(null), null, "guest save persists nothing");

// A different account does not inherit the legacy shop or egg.
assert.deepEqual(loadShop("user-2"), emptyShop(), "legacy shop not adopted");
assert.equal(loadPetEgg("user-2"), null, "legacy egg not adopted");

// Account 1 buys + equips; account 2 and guest see none of it.
const bought = buyItem(emptyShop(), "cap", 50, 500, "user-1");
assert.ok(bought);
const equipped = equipItem(bought, "cap", "user-1");
assert.equal(equipped.equippedId, "cap");
assert.deepEqual(loadShop("user-1").ownedIds, ["cap"]);
assert.equal(loadShop("user-1").equippedId, "cap");
assert.deepEqual(loadShop("user-2"), emptyShop());
assert.deepEqual(loadShop(null), emptyShop());

// Account 1's own egg still loads for account 1 only.
const egg1 = ensurePetEggForUser("user-1", "2026-12-11");
assert.ok(egg1);
assert.equal(loadPetEgg("user-1")?.eggId, egg1.eggId);
assert.equal(loadPetEgg("user-2"), null);
assert.equal(loadPetEgg(null), null);

console.log("w35-job-d: all assertions passed");
