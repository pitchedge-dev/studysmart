/**
 * Logic tests for the Wave 12 home-flow deep links
 * (lib/homeDeepLinks.ts).
 *
 * Run: npx tsx lib/wave12-home-flow.test.ts
 * (Plain node:assert, no test runner, no network — same convention
 * as the other lib/*.test.ts files. Relative imports only.)
 *
 * Covered: ?section= validation against the real nav sections
 * (Fix 3 — the /friends route redirects to /?section=friends),
 * and stripping one query param from a URL while keeping the rest
 * (Fix 4 — ?role= is cleared after the trial modal opens).
 */
import assert from "node:assert";
import {
  sectionFromQueryParam,
  urlWithoutQueryParam,
} from "./homeDeepLinks";

// ---------------------------------------------------------------------------
// sectionFromQueryParam
// ---------------------------------------------------------------------------

assert.equal(
  sectionFromQueryParam("friends"),
  "friends",
  "friends → the Friends section",
);
assert.equal(
  sectionFromQueryParam("generate"),
  "generate",
  "generate → the default section",
);
assert.equal(
  sectionFromQueryParam("tasks"),
  "tasks",
  "tasks is a real section (the page's own gate still applies)",
);
// Case-insensitive + trimmed, like roleFromQueryParam.
assert.equal(
  sectionFromQueryParam("  Friends "),
  "friends",
  "whitespace + case do not break a real section",
);
// Unknown values never open a section — the home opens on its
// default instead of a blank or wrong one.
assert.equal(sectionFromQueryParam("admin"), null, "admin → null");
assert.equal(sectionFromQueryParam(""), null, "empty → null");
assert.equal(sectionFromQueryParam(null), null, "null → null");
assert.equal(
  sectionFromQueryParam(undefined),
  null,
  "undefined → null",
);
assert.equal(
  sectionFromQueryParam("school-admin"),
  null,
  "school-admin is a route, not a section → null",
);

// ---------------------------------------------------------------------------
// urlWithoutQueryParam
// ---------------------------------------------------------------------------

assert.equal(
  urlWithoutQueryParam("https://studysmart.example/?role=teacher", "role"),
  "https://studysmart.example/",
  "sole param is removed",
);
assert.equal(
  urlWithoutQueryParam(
    "https://studysmart.example/?role=student&section=friends",
    "role",
  ),
  "https://studysmart.example/?section=friends",
  "other params survive",
);
assert.equal(
  urlWithoutQueryParam("https://studysmart.example/?section=friends", "role"),
  "https://studysmart.example/?section=friends",
  "absent param leaves the URL alone",
);
assert.equal(
  urlWithoutQueryParam(
    "https://studysmart.example/?role=teacher#trial-roles",
    "role",
  ),
  "https://studysmart.example/#trial-roles",
  "hash survives",
);
assert.equal(
  urlWithoutQueryParam("not a url", "role"),
  "not a url",
  "unparseable URL comes back unchanged",
);

console.log("wave12-home-flow: all assertions passed");
