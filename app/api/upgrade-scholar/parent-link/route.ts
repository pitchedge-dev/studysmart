import { NextRequest, NextResponse } from "next/server";
import { createParentLinkToken, verifyParentLinkToken } from "@/lib/parentLink";
import { getSupabaseWithToken, isSupabaseConfigured } from "@/lib/supabase";

export const maxDuration = 30;
const bearer = (req: NextRequest) =>
  /^Bearer\s+(.+)$/i.exec(req.headers.get("authorization") ?? "")?.[1]?.trim() ?? null;

/** POST: signed-in student mints their signed parent link. */
export async function POST(req: NextRequest) {
  const token = bearer(req);
  if (!token || !isSupabaseConfigured())
    return NextResponse.json({ ok: false, message: "Sign in first to create a parent link." }, { status: 401 });
  const sb = getSupabaseWithToken(token);
  const { data, error } = sb ? await sb.auth.getUser(token) : { data: null, error: true };
  const user = !error ? data?.user : null;
  if (!user || !sb)
    return NextResponse.json({ ok: false, message: "Sign in first to create a parent link." }, { status: 401 });
  const { data: profile } = await sb
    .from("profiles").select("display_name, username").eq("user_id", user.id).maybeSingle();
  const name =
    (profile as { display_name?: string; username?: string } | null)?.display_name ||
    (profile as { username?: string } | null)?.username ||
    (user.user_metadata?.display_name as string | undefined) ||
    "your student";
  const linkToken = createParentLinkToken(user.id, name);
  if (!linkToken)
    return NextResponse.json(
      { ok: false, message: "Parent links aren't connected yet — checkout from your own account still works." },
      { status: 503 }
    );
  const origin = req.headers.get("origin") ?? req.nextUrl.origin;
  return NextResponse.json({
    ok: true,
    name,
    url: `${origin}/upgrade-scholar?parent=${encodeURIComponent(linkToken)}&name=${encodeURIComponent(name)}`,
  });
}

/** GET ?parent=token (alias ?forStudent=token): parent banner data
 *  (name only, never id). */
export async function GET(req: NextRequest) {
  const payload = verifyParentLinkToken(
    req.nextUrl.searchParams.get("parent") ?? req.nextUrl.searchParams.get("forStudent")
  );
  if (!payload)
    return NextResponse.json({ ok: false, message: "This parent link is invalid or expired — ask your student for a fresh one." }, { status: 400 });
  return NextResponse.json({ ok: true, name: payload.name });
}
