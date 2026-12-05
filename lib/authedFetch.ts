/**
 * Authenticated fetch (Dec 5, plans job).
 *
 * One shared helper for every client call to a metered API route:
 * when the user is signed in, the Supabase session access token rides
 * as `Authorization: Bearer <token>` so the route can resolve the
 * user's plan and count server-side usage; when signed out, it is a
 * plain fetch and the route serves as before with the client-side
 * localStorage limits. Request/response shapes are unchanged — only
 * the header is added.
 */

import { getSupabase } from "./supabase";

/** The signed-in user's current access token, or null when signed out. */
export async function getAccessToken(): Promise<string | null> {
  try {
    const sb = getSupabase();
    if (!sb) return null;
    const { data } = await sb.auth.getSession();
    return data?.session?.access_token ?? null;
  } catch {
    return null;
  }
}

/**
 * fetch() with the Authorization header added when signed in.
 * Drops to a plain fetch when signed out or when the session cannot
 * be read — never throws for auth reasons.
 */
export async function authedFetch(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  const token = await getAccessToken();
  if (!token) return fetch(input, init);
  const headers = new Headers(init?.headers);
  headers.set("Authorization", `Bearer ${token}`);
  return fetch(input, { ...init, headers });
}
