import assert from "node:assert";
import { petGuideNextStep } from "./petGuide";

const base = { petName: "Buddy", speciesId: "dog", streak: 10, mood: "excited" as const, habitatTier: 1, xpBalance: 0, canAdopt: false };
assert.equal(petGuideNextStep({ ...base, canAdopt: true }).action, "adopt");
assert.equal(petGuideNextStep({ ...base, xpBalance: 99999 }).action, "upgrade");
assert.equal(petGuideNextStep({ ...base, mood: "sleepy" }).action, "study");
assert.equal(petGuideNextStep({ ...base, streak: 28 }).action, "streak");
const earn = petGuideNextStep(base);
assert.equal(earn.action, "study");
assert.match(earn.message, /more XP/);
console.log("petGuide.test PASS");
