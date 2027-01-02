import assert from "node:assert/strict";
import { allFamilyParticipants, seasonalQuest, validateFamilyEvent } from "./familyQuests";

assert.equal(seasonalQuest(new Date(2027, 0, 2)).season, "Winter");
assert.equal(seasonalQuest(new Date(2027, 0, 2)).endsOn, "2027-02-28");
assert.equal(seasonalQuest(new Date(2026, 11, 30)).endsOn, "2027-02-28"); // winter wraps year
assert.equal(seasonalQuest(new Date(2027, 6, 1)).season, "Summer");
assert.equal(seasonalQuest(new Date(2027, 9, 1)).season, "Fall");

assert.equal(validateFamilyEvent({ title: "Read together", kind: "event", startsOn: "2027-01-10", endsOn: "2027-01-10" }), null);
assert.ok(validateFamilyEvent({ title: "", kind: "event", startsOn: "2027-01-10", endsOn: "2027-01-10" }));
assert.ok(validateFamilyEvent({ title: "Q", kind: "quest", startsOn: "2027-01-10", endsOn: "2027-01-09", metric: "focusMinutes", target: 10 }));
assert.ok(validateFamilyEvent({ title: "Q", kind: "quest", startsOn: "2027-01-10", endsOn: "2027-01-12" })); // no metric/target
assert.equal(validateFamilyEvent({ title: "Q", kind: "quest", startsOn: "2027-01-10", endsOn: "2027-01-12", metric: "arenaGames", target: 5 }), null);

assert.deepEqual(
  allFamilyParticipants([{ userId: "a" }, { userId: null }, { userId: "b" }, { userId: "a" }]),
  ["a", "b"]
);
console.log("familyQuests.test ok");
