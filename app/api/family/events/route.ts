import { NextRequest, NextResponse } from "next/server";
import { requireFamilyAuth, loadFamilyForUser } from "@/lib/familyServer";
import { familyRoleOf } from "@/lib/familyPortal";
import { allFamilyParticipants, validateFamilyEvent, type FamilyEventInput } from "@/lib/familyQuests";

export const maxDuration = 30;

/**
 * Wave 121 — family quest/event (migration 0113). A parent creates
 * it; EVERY linked family-plan member is a participant automatically.
 * Until 0113 is applied, returns live:false — never fake rows.
 */
async function ctx(req: NextRequest) {
  const auth = await requireFamilyAuth(req);
  if (!auth.ok) return { error: NextResponse.json({ ok: false, message: auth.message }, { status: auth.status }) };
  const { live, family } = await loadFamilyForUser(auth.db, auth.userId);
  if (!live || !family)
    return { error: NextResponse.json({ ok: true, live: false, events: [], message: "Family tables are not live yet." }) };
  return { auth, family };
}

export async function GET(req: NextRequest) {
  const c = await ctx(req);
  if ("error" in c) return c.error;
  const { data, error } = await c.auth.db
    .from("family_events").select("*").eq("family_group_id", c.family.id)
    .order("starts_on", { ascending: true }).limit(50);
  if (error)
    return NextResponse.json({ ok: true, live: false, events: [], message: "Family quests switch on once the family database update is applied." });
  return NextResponse.json({ ok: true, live: true, events: data ?? [] });
}

export async function POST(req: NextRequest) {
  const c = await ctx(req);
  if ("error" in c) return c.error;
  if (familyRoleOf(c.family, c.auth.userId) !== "parent")
    return NextResponse.json({ ok: false, message: "Only a parent seat can create a family quest or event." }, { status: 403 });
  const body = (await req.json().catch(() => null)) as FamilyEventInput | null;
  if (!body) return NextResponse.json({ ok: false, message: "Missing details." }, { status: 400 });
  const invalid = validateFamilyEvent(body);
  if (invalid) return NextResponse.json({ ok: false, message: invalid }, { status: 400 });
  const participants = allFamilyParticipants(c.family.seats);
  const { data, error } = await c.auth.db.from("family_events").insert({
    family_group_id: c.family.id,
    created_by: c.auth.userId,
    title: body.title.trim(),
    kind: body.kind,
    metric: body.kind === "quest" ? body.metric : null,
    target: body.kind === "quest" ? body.target : null,
    starts_on: body.startsOn,
    ends_on: body.endsOn,
    participant_user_ids: participants,
  }).select().single();
  if (error)
    return NextResponse.json({ ok: true, live: false, message: "Family quests switch on once the family database update is applied — nothing was saved." });
  return NextResponse.json({ ok: true, live: true, event: data, participantCount: participants.length });
}
