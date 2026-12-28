import { NextResponse } from "next/server";

/**
 * Wave 112 — the VAPID public key for Web Push subscriptions.
 * Returns null until VAPID_PUBLIC_KEY is set in the server env;
 * the client then honestly reports closed-browser push as not
 * active yet instead of failing silently.
 */
export async function GET() {
  return NextResponse.json({
    publicKey: process.env.VAPID_PUBLIC_KEY ?? null,
  });
}
