/**
 * OAuth sign-in providers (Wave 8, Dec 6 2026).
 *
 * HONEST LIMIT — READ THIS FIRST: these flags do NOT configure a
 * provider. A provider only works when it is enabled in the Supabase
 * dashboard (Authentication → Providers → Google / Apple / Azure)
 * with that provider's client ID / secret — a step code cannot do,
 * and a user or parent must do it in the dashboard. The flags below
 * only tell the UI which providers have already been configured, so
 * a button never pretends to sign in through a provider that is not
 * connected. Until a provider is configured its button shows an
 * honest "not connected yet" state and email sign-in stays the
 * working path. Never invent a working OAuth flow.
 *
 * Wiring a provider up (a parent / admin step):
 *   1. Supabase dashboard → Authentication → Providers → enable
 *      Google / Apple / Azure and add the provider's client ID and
 *      secret (from that provider's own developer console).
 *   2. Set the matching flag in Vercel (Production + Preview):
 *      NEXT_PUBLIC_OAUTH_GOOGLE_ENABLED=true (and/or
 *      NEXT_PUBLIC_OAUTH_APPLE_ENABLED / NEXT_PUBLIC_OAUTH_MICROSOFT_ENABLED).
 *   3. Redeploy. The button then becomes live; until then it stays
 *      visibly disabled with "not connected yet".
 *
 * The Microsoft provider id in Supabase Auth is "azure" — that is
 * the value passed to signInWithOAuth, even though the button says
 * "Microsoft".
 */

export type OAuthProvider = "google" | "apple" | "azure";

export const OAUTH_PROVIDERS: {
  id: OAuthProvider;
  label: string;
  envFlag: string;
}[] = [
  {
    id: "google",
    label: "Continue with Google",
    envFlag: "NEXT_PUBLIC_OAUTH_GOOGLE_ENABLED",
  },
  {
    id: "apple",
    label: "Continue with Apple",
    envFlag: "NEXT_PUBLIC_OAUTH_APPLE_ENABLED",
  },
  {
    id: "azure",
    label: "Continue with Microsoft",
    envFlag: "NEXT_PUBLIC_OAUTH_MICROSOFT_ENABLED",
  },
];

/**
 * True only when the provider's env flag is exactly the string
 * "true". Anything else — unset, empty, "1", "True" — means not
 * connected. Default is off: a provider is never assumed to work.
 * `env` is injectable so tests can pass a fake env; callers pass
 * nothing and it reads process.env (NEXT_PUBLIC_* flags are inlined
 * into the browser bundle by Next.js at build time).
 */
export function isOAuthProviderEnabled(
  provider: OAuthProvider,
  env: NodeJS.ProcessEnv = process.env
): boolean {
  const flag = OAUTH_PROVIDERS.find((p) => p.id === provider)?.envFlag;
  if (!flag) return false;
  return env[flag] === "true";
}

/** UI status for one provider: "ready" when its flag is on, else
 *  "not-connected". Pure helper — it never attempts a sign-in. */
export function oauthProviderStatus(
  provider: OAuthProvider,
  env: NodeJS.ProcessEnv = process.env
): "ready" | "not-connected" {
  return isOAuthProviderEnabled(provider, env) ? "ready" : "not-connected";
}
