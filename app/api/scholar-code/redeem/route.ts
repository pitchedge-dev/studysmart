import { NextRequest, NextResponse } from "next/server";
import { getSupabaseWithToken, isSupabaseConfigured } from "@/lib/supabase";
import { isScholarCodeFormat, normalizeScholarCode } from "@/lib/scholarCodes";

export const maxDuration = 30;

function bearerToken(req: NextRequest): string | null {
  const auth = req.headers.get("authorization") ?? "";
  return /^Bearer\s+(.+)$/i.exec(auth)?.[1]?.trim() ?? null;
}

/**
 * Scholar code redeem (Wave 16 Job B, Dec 8 2026) — the POST half
 * of migration 0046 (scholar_access_codes + redeem_scholar_code).
 *
 * POST /api/scholar-code/redeem { code } — signed-in user redeems
 * one unused code for Scholar. The RPC decides (it also refuses
 * when the account already has Scholar or a School License, so a
 * code is never consumed needlessly and a School row is never
 * overwritten). Returns { ok, reason } — the client maps the
 * reason to the plain sentence (lib/scholarCodes.ts).
 *
 * NOTE: this handler used to live in app/api/scholar-code/route.ts,
 * which serves only /api/scholar-code — but both clients POST to
 * /api/scholar-code/redeem, so every redeem hit a Next.js 404 and
 * the clients silently collapsed it into the generic
 * "couldn't be applied just now" message. The redeem RPC was never
 * reached. This file exists so the URL the clients call has a route.
 */

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { ok: false, reason: "not-recognised" },
      { status: 400 }
    );
  }
  const rawCode = typeof body?.code === "string" ? body.code : "";
  const code = normalizeScholarCode(rawCode);
  if (!isScholarCodeFormat(code)) {
    return NextResponse.json({ ok: false, reason: "not-recognised" });
  }
  const token = bearerToken(req);
  if (!token || !isSupabaseConfigured()) {
    return NextResponse.json(
      { ok: false, reason: "redeem-failed", message: "Sign in to use a Scholar code — it needs an account to go on." },
      { status: 401 }
    );
  }
  const sb = getSupabaseWithToken(token);
  if (!sb) {
    return NextResponse.json(
      { ok: false, reason: "redeem-failed", message: "Sign in to use a Scholar code — it needs an account to go on." },
      { status: 401 }
    );
  }
  const { data: userData, error: userError } = await sb.auth.getUser(token);
  if (userError || !userData?.user) {
    return NextResponse.json(
      { ok: false, reason: "redeem-failed", message: "Sign in to use a Scholar code — it needs an account to go on." },
      { status: 401 }
    );
  }
  const { data, error } = await sb.rpc("redeem_scholar_code", {
    p_code: code,
  });
  if (error) {
    console.error("[scholar-code] redeem rpc failed:", error.message);
    // The RPC function missing (migration 0046 not applied yet)
    // is the common cause — say so honestly instead of blaming
    // the code.
    const missing =
      error.code === "PGRST202" || error.code === "42883";
    return NextResponse.json({
      ok: false,
      reason: "redeem-failed",
      ...(missing
        ? { message: "Scholar codes need a quick database update before they can be used — try again later." }
        : {}),
    });
  }
  const result = (data ?? {}) as { ok?: unknown; reason?: unknown };
  if (result.ok === true) {
    return NextResponse.json({ ok: true });
  }
  const reason =
    typeof result.reason === "string" ? result.reason : "redeem-failed";
  return NextResponse.json({ ok: false, reason });
}
