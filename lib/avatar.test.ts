/**
 * Logic tests for the custom-avatar helpers (lib/avatar.ts).
 *
 * Run: npx tsc lib/avatar.test.ts --outDir /tmp/avatar-test \
 *        --module commonjs --target es2020 --esModuleInterop --skipLibCheck \
 *        && node /tmp/avatar-test/avatar.test.js
 * (No test runner in package.json; plain node:assert, no network, no DB.
 *  Relative imports only — the @/ alias does not resolve when a test
 *  file is compiled standalone.)
 */
import assert from "node:assert";
import {
  AVATAR_CHOICES,
  AVATAR_IDS,
  avatarChoiceById,
  isValidAvatarChoice,
  resolveAvatarChoice,
} from "./avatar";

// ---------------------------------------------------------------------------
// The shipped set
// ---------------------------------------------------------------------------
assert.equal(AVATAR_IDS.length, 25, "25 built-in avatar choices ship (25 pets)");
assert.deepEqual(
  [...AVATAR_IDS],
  [
    "fox",
    "panda",
    "robot",
    "cat",
    "dog",
    "penguin",
    "frog",
    "lion",
    "owl",
    "koala",
    "tiger",
    "monkey",
    "alien",
    "unicorn","bear","rabbit","turtle","elephant","giraffe","zebra","hippo","deer","raccoon","sheep","hamster",
  ],
  "ids are stable and in picker order"
);
assert.equal(
  new Set(AVATAR_IDS).size,
  AVATAR_IDS.length,
  "ids are unique"
);
for (const choice of AVATAR_CHOICES) {
  assert.equal(typeof choice.label, "string");
  assert.ok(choice.label.length > 0, `${choice.id} has a label`);
  for (const color of [choice.bg, choice.face, choice.earColor]) {
    assert.match(color, /^#[0-9A-Fa-f]{6}$/, `${choice.id} color ${color} is hex`);
  }
  assert.ok(
    ["pointy", "round", "floppy", "none"].includes(choice.ears),
    `${choice.id} has a known ear style`
  );
  assert.ok(
    ["mane", "stripes", "horn", "antenna", "mask", "none"].includes(choice.extra),
    `${choice.id} has a known extra`
  );
}

// ---------------------------------------------------------------------------
// Allowlist: every shipped id is accepted
// ---------------------------------------------------------------------------
for (const id of AVATAR_IDS) {
  assert.equal(isValidAvatarChoice(id), true, `${id} is valid`);
  assert.equal(avatarChoiceById(id)?.id, id, `lookup finds ${id}`);
  assert.equal(resolveAvatarChoice(id)?.id, id, `resolve finds ${id}`);
}

// ---------------------------------------------------------------------------
// Allowlist: everything else is rejected — never stored
// ---------------------------------------------------------------------------
const rejected: unknown[] = [
  "",
  " ",
  "  fox",
  "fox ",
  "fox\n",
  "Fox",
  "FOX",
  "fOx",
  "dragon",
  "photo",
  "https://example.com/avatar.png",
  "fox,panda",
  null,
  undefined,
  42,
  0,
  true,
  {},
  [],
  ["fox"],
];
for (const value of rejected) {
  assert.equal(
    isValidAvatarChoice(value),
    false,
    `rejected: ${JSON.stringify(value)}`
  );
  assert.equal(
    avatarChoiceById(value),
    null,
    `lookup rejects: ${JSON.stringify(value)}`
  );
  assert.equal(
    resolveAvatarChoice(value),
    null,
    `resolve rejects: ${JSON.stringify(value)}`
  );
}

// ---------------------------------------------------------------------------
// Render fallback: no valid choice -> null, so the caller shows
// display-name initials instead of an avatar
// ---------------------------------------------------------------------------
assert.equal(resolveAvatarChoice(null), null, "null -> initials fallback");
assert.equal(resolveAvatarChoice(undefined), null, "undefined -> initials fallback");
assert.equal(resolveAvatarChoice(""), null, "empty string -> initials fallback");
assert.equal(
  resolveAvatarChoice("not-a-real-avatar"),
  null,
  "arbitrary string -> initials fallback"
);

console.log("avatar.test.ts: all assertions passed");
