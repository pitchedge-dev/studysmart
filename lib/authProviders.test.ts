/**
 * Logic tests for the OAuth provider flags (lib/authProviders.ts).
 *
 * Run: npx tsx lib/authProviders.test.ts
 * (Plain node:assert, no test runner, no network — same convention
 * as the other lib/*.test.ts files. Relative imports only.)
 *
 * Covered: the three providers and their exact labels / env flags,
 * flags default off, only the exact string "true" enables a
 * provider, and the ready / not-connected status helper.
 */
import assert from "node:assert";
import {
  OAUTH_PROVIDERS,
  isOAuthProviderEnabled,
  oauthProviderStatus,
  type OAuthProvider,
} from "./authProviders";

// ---------------------------------------------------------------------------
// The three providers
// ---------------------------------------------------------------------------

assert.equal(OAUTH_PROVIDERS.length, 3, "exactly three OAuth providers");
assert.deepEqual(
  OAUTH_PROVIDERS.map((p) => p.id),
  ["google", "apple", "azure"],
  "provider ids are google / apple / azure (Supabase calls Microsoft 'azure')"
);
assert.deepEqual(
  OAUTH_PROVIDERS.map((p) => p.label),
  ["Continue with Google", "Continue with Apple", "Continue with Microsoft"],
  "button labels are exact"
);
assert.deepEqual(
  OAUTH_PROVIDERS.map((p) => p.envFlag),
  [
    "NEXT_PUBLIC_OAUTH_GOOGLE_ENABLED",
    "NEXT_PUBLIC_OAUTH_APPLE_ENABLED",
    "NEXT_PUBLIC_OAUTH_MICROSOFT_ENABLED",
  ],
  "env flags are exact"
);

// ---------------------------------------------------------------------------
// Flags default off
// ---------------------------------------------------------------------------

function fakeEnv(flags: Record<string, string>): NodeJS.ProcessEnv {
  return { NODE_ENV: "test", ...flags };
}

const emptyEnv = fakeEnv({});
for (const provider of ["google", "apple", "azure"] as OAuthProvider[]) {
  assert.equal(
    isOAuthProviderEnabled(provider, emptyEnv),
    false,
    `${provider} is off when its flag is unset`
  );
  assert.equal(
    oauthProviderStatus(provider, emptyEnv),
    "not-connected",
    `${provider} reports not-connected when its flag is unset`
  );
}

// The real process env has no OAuth flags set in this repo either.
for (const provider of ["google", "apple", "azure"] as OAuthProvider[]) {
  assert.equal(
    isOAuthProviderEnabled(provider),
    false,
    `${provider} is off by default in the real env`
  );
}

// ---------------------------------------------------------------------------
// Only the exact string "true" enables a provider
// ---------------------------------------------------------------------------

assert.equal(
  isOAuthProviderEnabled("google", fakeEnv({ NEXT_PUBLIC_OAUTH_GOOGLE_ENABLED: "true" })),
  true,
  '"true" enables Google'
);
assert.equal(
  oauthProviderStatus("google", fakeEnv({ NEXT_PUBLIC_OAUTH_GOOGLE_ENABLED: "true" })),
  "ready",
  '"true" reports ready for Google'
);
assert.equal(
  isOAuthProviderEnabled("apple", fakeEnv({ NEXT_PUBLIC_OAUTH_APPLE_ENABLED: "true" })),
  true,
  '"true" enables Apple'
);
assert.equal(
  isOAuthProviderEnabled("azure", fakeEnv({ NEXT_PUBLIC_OAUTH_MICROSOFT_ENABLED: "true" })),
  true,
  '"true" enables Microsoft (azure)'
);

// Near-misses must NOT enable anything — a provider is never
// assumed to work.
for (const value of ["1", "True", "TRUE", "yes", " true", "true ", ""]) {
  assert.equal(
    isOAuthProviderEnabled(
      "google",
      fakeEnv({ NEXT_PUBLIC_OAUTH_GOOGLE_ENABLED: value })
    ),
    false,
    `Google stays off for flag value ${JSON.stringify(value)}`
  );
}

// One provider's flag never enables another.
assert.equal(
  isOAuthProviderEnabled("apple", fakeEnv({ NEXT_PUBLIC_OAUTH_GOOGLE_ENABLED: "true" })),
  false,
  "Google's flag does not enable Apple"
);
assert.equal(
  isOAuthProviderEnabled("azure", fakeEnv({ NEXT_PUBLIC_OAUTH_APPLE_ENABLED: "true" })),
  false,
  "Apple's flag does not enable Microsoft"
);

// An unknown provider id is never enabled (defensive: the type
// forbids it, but a bad cast at runtime must still fail closed).
assert.equal(
  isOAuthProviderEnabled("facebook" as OAuthProvider, fakeEnv({
    NEXT_PUBLIC_OAUTH_GOOGLE_ENABLED: "true",
  })),
  false,
  "unknown provider is never enabled"
);

console.log("authProviders: all assertions passed");
