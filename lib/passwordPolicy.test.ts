import assert from "node:assert/strict";
import { checkNewPassword } from "./passwordPolicy";

assert.equal(checkNewPassword("short").ok, false);
assert.equal(checkNewPassword("password123").ok, false); // common
assert.equal(checkNewPassword("StudySmart").ok, false); // product name, common list case-insensitive
assert.equal(checkNewPassword("correct horse battery").ok, true);
assert.equal(checkNewPassword("TestPass123!").ok, true); // existing test-account style stays valid for new accounts
assert.ok(checkNewPassword("CorrectHorse42!x").strength >= 2);
console.log("passwordPolicy.test ok");
