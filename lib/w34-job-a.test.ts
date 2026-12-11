/**
 * Logic tests for Wave 34 Job A — the avatar egg / Study Mascot
 * (lib/petEgg.ts, lib/petEggStore.ts, lib/petDeathEmail.ts,
 * lib/shopStore.ts spendXp). Pins the user's exact rules:
 *   - exactly one egg per account, created once, never re-issued;
 *   - accessories attach to that SAME egg;
 *   - a 1-day streak hatches the egg into the pet;
 *   - a streak freeze (shield) ACTUALLY preserves the streak across
 *     a missed day (the old code never consulted the shields);
 *   - an active egg never dies; 3 days of inactivity kills egg + pet;
 *   - egg / pet naming persists and is shown;
 *   - a pet death records a PENDING email (never "sent") and no live
 *     send is attempted while the mail provider is unconfigured.
 *
 * Run: npx tsx lib/w34-job-a.test.ts
 * (Same plain node:assert pattern as the other lib/*.test.ts files.)
 */
import assert from "node:assert";
import {
  addShieldToEgg,
  applyPetEggDailyCheck,
  attachAccessory,
  computeProtectedStreak,
  createPetEgg,
  dateKeyBefore,
  daysBetween,
  eggDisplayName,
  ensurePetEgg,
  isPetEggDead,
  mascotDisplayName,
  nameEgg,
  namePet,
  petDisplayName,
  recordEggActivity,
  type PetEggState,
} from "./petEgg";
import {
  ensurePetEggForUser,
  loadPetEgg,
  parsePetEgg,
  savePetEgg,
} from "./petEggStore";
import {
  buildPetDeathEmail,
  petDeathOutboxRow,
  petDeathSendStatus,
  sendPetDeathEmail,
} from "./petDeathEmail";
import { spendXp, type ShopState } from "./shopStore";

async function main(): Promise<void> {
  // --- Deterministic dates (fixed "today", never the real clock) --------
  const TODAY = "2026-12-10";
  const day = (daysAgo: number) => dateKeyBefore(TODAY, daysAgo);

  assert.equal(daysBetween("2026-12-07", "2026-12-10"), 3);
  assert.equal(daysBetween("2026-12-10", "2026-12-10"), 0);
  assert.equal(day(1), "2026-12-09");
  assert.equal(day(3), "2026-12-07");

  // --- 1. A new account gets exactly one egg ----------------------------
  const egg = createPetEgg("egg-1", TODAY);
  assert.equal(egg.eggId, "egg-1");
  assert.equal(egg.createdAt, TODAY);
  assert.equal(egg.hatched, false);
  assert.equal(egg.hatchedAt, null);
  assert.equal(egg.shieldsOwned, 0);
  assert.deepEqual(egg.accessoryIds, []);
  assert.deepEqual(egg.shieldedDates, []);
  assert.equal(egg.lastActiveDate, TODAY, "creation day counts as active");
  assert.equal(egg.diedAt, null);
  assert.equal(egg.petDiedAt, null);
  assert.equal(egg.deathEmailStatus, "none");
  assert.equal(egg.eggName, null);
  assert.equal(egg.petName, null);

  // --- 2. A second load does NOT create another egg ----------------------
  const sameEgg = ensurePetEgg(egg, "egg-2", TODAY);
  assert.strictEqual(sameEgg, egg, "existing egg returned unchanged");
  assert.equal(sameEgg.eggId, "egg-1", "never a second egg id");
  const fresh = ensurePetEgg(null, "egg-9", TODAY);
  assert.equal(fresh.eggId, "egg-9");
  assert.strictEqual(ensurePetEgg(fresh, "egg-10", TODAY), fresh);

  // --- 3. Accessories attach to the SAME egg ----------------------------
  let dressed = attachAccessory(egg, "cap");
  assert.ok(dressed);
  assert.equal(dressed.eggId, "egg-1", "same egg, not a new one");
  assert.deepEqual(dressed.accessoryIds, ["cap"]);
  dressed = attachAccessory(dressed, "glasses") as PetEggState;
  assert.deepEqual(dressed.accessoryIds, ["cap", "glasses"]);
  assert.equal(
    attachAccessory(dressed, "cap"),
    null,
    "attaching twice is a no-op, never a duplicate"
  );
  assert.equal(
    attachAccessory(dressed, "not-a-real-accessory"),
    null,
    "unknown accessory ids are rejected"
  );
  assert.equal(attachAccessory(dressed, ""), null);

  // --- 4. A 1-day streak hatches the egg ---------------------------------
  const unhatched = applyPetEggDailyCheck(egg, { streak: 0, today: TODAY });
  assert.equal(unhatched.hatched, false, "no streak, no hatch");
  assert.strictEqual(unhatched, egg, "no change, same object");
  const hatched = applyPetEggDailyCheck(egg, { streak: 1, today: TODAY });
  assert.equal(hatched.hatched, true, "a 1-day streak hatches");
  assert.equal(hatched.hatchedAt, TODAY);
  assert.equal(hatched.eggId, "egg-1", "hatching keeps the same egg");
  // Hatch driven by the real streak walk: one study day today.
  const oneDay = computeProtectedStreak({
    days: { [TODAY]: true },
    shieldsOwned: 0,
    shieldedDates: [],
    today: TODAY,
  });
  assert.equal(oneDay.streak, 1);
  assert.equal(
    applyPetEggDailyCheck(egg, { streak: oneDay.streak, today: TODAY }).hatched,
    true
  );

  // --- 5. A freeze ACTUALLY saves the streak -----------------------------
  // Studied 3 and 2 days ago, missed yesterday, studied today.
  const gapDays = {
    [day(3)]: true,
    [day(2)]: true,
    [day(1)]: false,
    [day(0)]: true,
  };
  const unprotected = computeProtectedStreak({
    days: gapDays,
    shieldsOwned: 0,
    shieldedDates: [],
    today: TODAY,
  });
  assert.equal(unprotected.streak, 1, "no shield: the gap breaks the streak");
  assert.equal(unprotected.shieldsOwned, 0);

  const frozen = computeProtectedStreak({
    days: gapDays,
    shieldsOwned: 1,
    shieldedDates: [],
    today: TODAY,
  });
  assert.equal(frozen.streak, 3, "one shield preserves the 3-day streak");
  assert.equal(frozen.shieldsOwned, 0, "the shield was spent");
  assert.deepEqual(
    frozen.shieldedDates,
    [day(1)],
    "the missed day is recorded as shielded"
  );

  // Running the walk again with the recorded shielded date spends NO
  // second shield and keeps the streak.
  const frozenAgain = computeProtectedStreak({
    days: gapDays,
    shieldsOwned: frozen.shieldsOwned,
    shieldedDates: frozen.shieldedDates,
    today: TODAY,
  });
  assert.equal(frozenAgain.streak, 3);
  assert.equal(frozenAgain.shieldsOwned, 0, "no double-spend on a shielded day");
  assert.deepEqual(frozenAgain.shieldedDates, [day(1)]);

  // Two missed days, one shield: one shield cannot bridge two gaps,
  // so the streak breaks — and the shield is NOT wasted on a gap it
  // cannot bridge.
  const twoGaps = computeProtectedStreak({
    days: {
      [day(4)]: true,
      [day(3)]: false,
      [day(2)]: false,
      [day(1)]: true,
      [day(0)]: true,
    },
    shieldsOwned: 1,
    shieldedDates: [],
    today: TODAY,
  });
  assert.equal(twoGaps.streak, 2, "one shield cannot bridge two gaps");
  assert.equal(twoGaps.shieldsOwned, 1, "the shield is saved, not wasted");
  assert.deepEqual(twoGaps.shieldedDates, []);

  // Two missed days, two shields: the whole run is bridged.
  const twoGapsTwoShields = computeProtectedStreak({
    days: {
      [day(4)]: true,
      [day(3)]: false,
      [day(2)]: false,
      [day(1)]: true,
      [day(0)]: true,
    },
    shieldsOwned: 2,
    shieldedDates: [],
    today: TODAY,
  });
  assert.equal(twoGapsTwoShields.streak, 3, "two shields bridge two gaps");
  assert.equal(twoGapsTwoShields.shieldsOwned, 0);
  assert.deepEqual(twoGapsTwoShields.shieldedDates.sort(), [day(3), day(2)]);

  // Today has no activity yet: the streak is measured from yesterday
  // (same start rule as computeStreak) and no shield is spent.
  const fromYesterday = computeProtectedStreak({
    days: { [day(1)]: true },
    shieldsOwned: 1,
    shieldedDates: [],
    today: TODAY,
  });
  assert.equal(fromYesterday.streak, 1);
  assert.equal(fromYesterday.shieldsOwned, 1, "no gap, no shield spent");

  // Buying a shield adds one to the egg (the purchase path).
  const withShield = addShieldToEgg(egg);
  assert.ok(withShield);
  assert.equal(withShield.shieldsOwned, 1);
  assert.equal(withShield.eggId, "egg-1");

  // --- 6. An active egg NEVER dies ---------------------------------------
  for (const lastActive of [day(0), day(1), day(2)]) {
    const active = { ...egg, lastActiveDate: lastActive };
    const checked = applyPetEggDailyCheck(active, { streak: 0, today: TODAY });
    assert.equal(checked.diedAt, null, `active ${lastActive} must not die`);
    assert.equal(isPetEggDead(checked), false);
  }

  // --- 7. Three days of inactivity kills egg AND pet ---------------------
  const stalePet: PetEggState = {
    ...hatched,
    lastActiveDate: day(3),
  };
  const deadPet = applyPetEggDailyCheck(stalePet, { streak: 0, today: TODAY });
  assert.equal(isPetEggDead(deadPet), true);
  assert.equal(deadPet.diedAt, TODAY);
  assert.equal(deadPet.petDiedAt, TODAY, "the pet dies with the egg");
  assert.equal(
    deadPet.deathEmailStatus,
    "pending",
    "a pet death queues the email as pending"
  );
  assert.equal(deadPet.hatched, true, "it stays hatched — it died as a pet");

  // An unhatched egg dies too, but there is no pet, so no pet email.
  const staleEgg: PetEggState = { ...egg, lastActiveDate: day(3) };
  const deadEgg = applyPetEggDailyCheck(staleEgg, { streak: 0, today: TODAY });
  assert.equal(isPetEggDead(deadEgg), true);
  assert.equal(deadEgg.diedAt, TODAY);
  assert.equal(deadEgg.petDiedAt, null, "never hatched — no pet died");
  assert.equal(deadEgg.deathEmailStatus, "none");

  // Death is terminal: no revival, no replacement egg.
  assert.equal(recordEggActivity(deadPet, TODAY), null);
  assert.strictEqual(
    applyPetEggDailyCheck(deadPet, { streak: 5, today: TODAY }),
    deadPet
  );
  assert.strictEqual(
    ensurePetEgg(deadPet, "egg-new", TODAY),
    deadPet,
    "a dead egg is never replaced"
  );
  assert.equal(attachAccessory(deadPet, "cap"), null);
  assert.equal(addShieldToEgg(deadPet), null);
  assert.equal(nameEgg(deadPet, "New"), null);

  // --- 8. Naming persists and is shown -----------------------------------
  assert.equal(eggDisplayName(egg), "Your egg");
  assert.equal(petDisplayName(egg), "Your pet");
  assert.equal(mascotDisplayName(egg), "Your egg", "unhatched: egg name shows");
  assert.equal(mascotDisplayName(hatched), "Your pet", "hatched: pet name shows");

  const namedEgg = nameEgg(egg, "  Bubbles  ");
  assert.ok(namedEgg);
  assert.equal(namedEgg.eggName, "Bubbles", "name is trimmed");
  assert.equal(eggDisplayName(namedEgg), "Bubbles");
  assert.equal(mascotDisplayName(namedEgg), "Bubbles");
  const namedPet = namePet(namedEgg, "Professor Bubbles");
  assert.ok(namedPet);
  assert.equal(namedPet.petName, "Professor Bubbles");
  assert.equal(namedPet.eggName, "Bubbles", "naming the pet keeps the egg name");
  // A hatched pet shows the PET name, not the egg name.
  const namedHatched = { ...namedPet, hatched: true };
  assert.equal(mascotDisplayName(namedHatched), "Professor Bubbles");

  assert.equal(nameEgg(egg, ""), null, "empty name rejected");
  assert.equal(nameEgg(egg, "   "), null, "blank name rejected");
  assert.equal(namePet(egg, "x".repeat(31)), null, "over-30-char name rejected");
  assert.ok(namePet(egg, "x".repeat(30)), "30 chars is allowed");

  // --- 9. Pet-death email: pending record, NO live send ------------------
  const email = buildPetDeathEmail({
    petName: "Professor Bubbles",
    eggName: "Bubbles",
    diedAt: TODAY,
    siteUrl: "https://studysmart-tau.vercel.app",
  });
  assert.match(email.subject, /Professor Bubbles/);
  assert.match(email.text, /Professor Bubbles has died/);
  assert.match(email.text, /Bubbles/);
  assert.match(email.text, /2026-12-10/);
  assert.match(email.text, /3 days/);
  assert.match(email.html, /Professor Bubbles/);
  assert.match(email.html, /StudySMART/);

  // The mail provider is NOT configured in this environment — the send
  // must come back queued (never sent) and the outbox row stays pending.
  delete process.env.RESEND_API_KEY;
  delete process.env.OUTREACH_FROM_EMAIL;
  const sendResult = await sendPetDeathEmail({
    to: "owner@example.com",
    petName: "Professor Bubbles",
    eggName: "Bubbles",
    diedAt: TODAY,
    siteUrl: "https://studysmart-tau.vercel.app",
  });
  assert.equal(sendResult.sent, false, "no live send without a provider");
  assert.equal(sendResult.queued, true);
  assert.equal(
    petDeathSendStatus(sendResult).status,
    "pending",
    "queued send maps to a pending outbox row, never sent"
  );
  const row = petDeathOutboxRow({
    recipientId: "user-1",
    petName: "Professor Bubbles",
    eggName: "Bubbles",
    diedAt: TODAY,
  });
  assert.equal(row.status, "pending");
  assert.equal(row.recipient_id, "user-1");
  assert.equal(row.pet_name, "Professor Bubbles");
  assert.equal(row.died_at, TODAY);

  // --- 10. Store: one egg per account, round-trip, legacy adoption ------
  // In-memory localStorage stand-in (node has no window).
  const store = new Map<string, string>();
  (globalThis as unknown as { window: unknown }).window = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
  };

  assert.equal(parsePetEgg(null), null);
  assert.equal(parsePetEgg("not json{"), null);
  assert.equal(parsePetEgg(JSON.stringify({ eggId: 42 })), null);

  const stored1 = ensurePetEggForUser("user-1", TODAY, {
    shieldsOwned: 2,
    accessoryIds: ["cap"],
  })!;
  assert.equal(stored1.shieldsOwned, 2, "legacy shields adopted at creation");
  assert.deepEqual(stored1.accessoryIds, ["cap"]);
  const stored2 = ensurePetEggForUser("user-1", TODAY, { shieldsOwned: 99 })!;
  assert.equal(stored2.eggId, stored1.eggId, "second ensure returns the same egg");
  assert.deepEqual(stored2, stored1, "second ensure changes nothing");
  assert.equal(stored2.shieldsOwned, 2, "legacy is NOT re-adopted on later loads");
  assert.equal(loadPetEgg("user-1")?.eggId, stored1.eggId);

  // Naming + accessories survive a save/load round-trip.
  const renamed = namePet(nameEgg(stored1, "Bubbles") as PetEggState, "Prof") as PetEggState;
  const dressedStored = attachAccessory(renamed, "glasses") as PetEggState;
  savePetEgg("user-1", dressedStored);
  const reloaded = loadPetEgg("user-1");
  assert.equal(reloaded?.eggName, "Bubbles");
  assert.equal(reloaded?.petName, "Prof");
  assert.deepEqual(reloaded?.accessoryIds, ["cap", "glasses"]);
  assert.equal(reloaded?.eggId, stored1.eggId, "still the same egg");

  // A different account gets its own egg, never the first account's.
  const other = ensurePetEggForUser("user-2", TODAY)!;
  assert.notEqual(other.eggId, stored1.eggId);
  assert.equal(other.shieldsOwned, 0);
  assert.equal(loadPetEgg("user-2")?.eggId, other.eggId);

  // --- 11. XP spend for a shield (shop ledger) ---------------------------
  const shop: ShopState = {
    ownedIds: [],
    equippedId: null,
    spentXp: 0,
    shieldsOwned: 0,
  };
  const spent = spendXp(shop, 50, 120);
  assert.ok(spent);
  assert.equal(spent.spentXp, 50);
  assert.equal(spent.shieldsOwned, 0, "the egg owns shields now, not the shop");
  assert.equal(spendXp(shop, 50, 40), null, "unaffordable spend is refused");

  console.log("w34-job-a: all assertions passed");

}

main();
