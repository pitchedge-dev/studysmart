/**
 * Wave 44 — signed parent checkout link token (server only).
 * HMAC-SHA256 over {studentId, name, exp}; tampering with the
 * student id invalidates the token, so a parent payment can only
 * ever bind to the student who generated the link. Secret from
 * PARENT_LINK_SECRET, falling back to server-only keys already in
 * Vercel env. No secret => no token (honest failure, never unsigned).
 */
import { createHmac, timingSafeEqual } from "crypto";

export type ParentLinkPayload = { studentId: string; name: string; exp: number };

function secret(): string | null {
  return (
    process.env.PARENT_LINK_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.STRIPE_WEBHOOK_SECRET ||
    null
  );
}
export function isParentLinkConfigured(): boolean {
  return Boolean(secret());
}
const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64url");
const unb64 = (s: string) => Buffer.from(s, "base64url").toString("utf8");

export function createParentLinkToken(
  studentId: string,
  name: string,
  now = Date.now(),
  ttlMs = 14 * 24 * 3600 * 1000
): string | null {
  const key = secret();
  if (!key || !studentId) return null;
  const payload: ParentLinkPayload = {
    studentId,
    name: (name || "your student").slice(0, 60),
    exp: now + ttlMs,
  };
  const body = b64(JSON.stringify(payload));
  const sig = createHmac("sha256", key).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function verifyParentLinkToken(
  token: string | null | undefined,
  now = Date.now()
): ParentLinkPayload | null {
  const key = secret();
  if (!key || !token) return null;
  const [body, sig, ...rest] = token.split(".");
  if (!body || !sig || rest.length) return null;
  const expected = createHmac("sha256", key).update(body).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(unb64(body)) as ParentLinkPayload;
    if (!payload.studentId || typeof payload.exp !== "number") return null;
    if (payload.exp < now) return null;
    return payload;
  } catch {
    return null;
  }
}
