import { NextRequest, NextResponse } from "next/server";
import { getSupabase, isSupabaseConfigured } from "@/lib/supabase";

/**
 * POST /api/school-po-request — Purchase Order invoice request from
 * the /schools-partner page (Dec 5, full Stripe spec). A school
 * business office asks to pay the $2,999/year School License by
 * school check/PO instead of card. The request is stored server-side
 * (school_po_requests, migration 0027) for the founder to follow up.
 * The response NEVER claims payment was received — it says plainly
 * the request was saved and the founder will follow up. A signed-in
 * account is not required (a business office is usually signed out);
 * the insert policy allows anon inserts.
 */
export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Provide your school's details." }, { status: 400 });
  }
  const schoolName = typeof body?.schoolName === "string" ? body.schoolName.trim() : "";
  const domain = typeof body?.domain === "string" ? body.domain.trim().toLowerCase() : "";
  const contactEmail = typeof body?.contactEmail === "string" ? body.contactEmail.trim().toLowerCase() : "";
  const plan = body?.plan === "monthly" ? "monthly" : "yearly";
  if (!schoolName) {
    return NextResponse.json({ error: "Give your school's name." }, { status: 400 });
  }
  if (!/^[a-z0-9][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)+$/.test(domain)) {
    return NextResponse.json({ error: "Give your school's official email domain (e.g. rivers.org)." }, { status: 400 });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) {
    return NextResponse.json({ error: "Give a contact email for the business office." }, { status: 400 });
  }
  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { error: "po_unavailable", message: "The request couldn't be saved right now — please try again in a moment." },
      { status: 503 }
    );
  }
  const sb = getSupabase();
  if (!sb) {
    return NextResponse.json(
      { error: "po_unavailable", message: "The request couldn't be saved right now — please try again in a moment." },
      { status: 503 }
    );
  }
  const { error } = await sb.from("school_po_requests").insert({
    school_name: schoolName,
    domain,
    contact_email: contactEmail,
    plan,
  });
  if (error) {
    console.error("[school-po-request] insert failed:", error.message);
    return NextResponse.json(
      { error: "po_unavailable", message: "The request couldn't be saved right now — please try again in a moment." },
      { status: 503 }
    );
  }
  return NextResponse.json({
    saved: true,
    message:
      "Request saved — the StudySMART founder will follow up with your business office about the purchase order. No payment has been made.",
  });
}
