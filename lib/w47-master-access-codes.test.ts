import assert from "node:assert";
import { readFileSync } from "fs";
import {
  generatePilotSet, schoolSlug, pilotExpiresAt, isPilotExpired,
  daysRemaining, redemptionAllowed, groupPilotSets, pilotGate,
  maxRedemptionsFor, type AccessCodeRow,
} from "./masterAccessCodes";
import { DRIP_TEMPLATES, renderDripTemplate } from "./outreach";
import { generateSchoolCode } from "./schoolCode";

// Deterministic rng
let seed = 42;
const rng = () => { seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648; };

// Slug + set format/distinct
assert.equal(schoolSlug("The Meadowbrook School"), "MEADOWBROOK");
assert.equal(schoolSlug("Dana Hall School"), "DANAHALL");
const set = generatePilotSet("The Meadowbrook School", rng);
assert.match(set.stu, /^STU-MEADOWBROOK-[A-Z2-9]{4}$/);
assert.match(set.tch, /^TCH-MEADOWBROOK-[A-Z2-9]{4}$/);
assert.match(set.adm, /^ADM-MEADOWBROOK-[A-Z2-9]{4}$/);
assert.match(set.tech, /^TECH-MEADOWBROOK-[A-Z2-9]{4}$/);
assert.match(set.mus, /^MUS-MEADOWBROOK-[A-Z2-9]{4}$/);
assert.equal(new Set(Object.values(set)).size, 5);

// Caps: TCH 5 pilot, SCH single, STU/ADM/TECH unlimited
assert.equal(maxRedemptionsFor("tch"), 5);
assert.equal(maxRedemptionsFor("sch"), 1);
assert.equal(maxRedemptionsFor("stu"), null);
assert.equal(redemptionAllowed({ type: "tch", status: "active",
  maxRedemptions: 5, linkedCount: 5, alreadyLinked: false }).ok, false);
assert.equal(redemptionAllowed({ type: "tch", status: "paid",
  maxRedemptions: 5, linkedCount: 50, alreadyLinked: false }).ok, true);
assert.equal(redemptionAllowed({ type: "sch", status: "active",
  maxRedemptions: 1, linkedCount: 1, alreadyLinked: false }).reason,
  "code-already-used");
assert.equal(redemptionAllowed({ type: "stu", status: "active",
  maxRedemptions: null, linkedCount: 900, alreadyLinked: false }).ok, true);
assert.equal(redemptionAllowed({ type: "tch", status: "active",
  maxRedemptions: 5, linkedCount: 5, alreadyLinked: true }).ok, true);

// Exact 30-day sync expiry
const act = new Date("2027-01-12T12:30:00Z");
assert.equal(pilotExpiresAt(act).toISOString(), "2027-02-11T12:30:00.000Z");
const row = { status: "active" as const,
  activated_at: act.toISOString(),
  expires_at: pilotExpiresAt(act).toISOString() };
assert.equal(isPilotExpired(row, new Date("2027-02-11T12:29:59Z")), false);
assert.equal(isPilotExpired(row, new Date("2027-02-11T12:30:00Z")), true);
assert.equal(isPilotExpired({ ...row, status: "paid" },
  new Date("2030-01-01Z")), false);
assert.equal(daysRemaining(row, act), 30);
assert.equal(daysRemaining(row, new Date("2027-02-11T12:30:00Z")), 0);
assert.equal(pilotGate(row, new Date("2027-02-12Z")).blocked, true);
assert.match(pilotGate(row, new Date("2027-02-12Z")).headline ?? "",
  /\$299\/mo \(\$2,999\/yr\)/);

// Grouping + linked counts
const rows: AccessCodeRow[] = (["stu", "tch", "adm", "tech"] as const)
  .map((type, i) => ({ id: `id${i}`, code: set[type], type,
    set_id: "set1", school_id: null, school_name: "Meadowbrook",
    outreach_school_id: null, status: "active",
    activated_at: act.toISOString(), expires_at: row.expires_at,
    max_redemptions: maxRedemptionsFor(type), metadata: {},
    created_at: act.toISOString(), linked_count: i * 2 }));
const grouped = groupPilotSets(rows, act);
assert.equal(grouped.length, 1);
assert.equal(grouped[0].codes.length, 4);
assert.equal(grouped[0].daysRemaining, 30);
assert.equal(grouped[0].codes[1].linked, 2);
assert.equal(grouped[0].schoolCode, "", "no school row yet reads blank");

// Templates: all 3 carry the ONE school code (Wave 73), never the
// 4 role codes, render 0 unresolved
const meadowbrookSchoolCode = generateSchoolCode("Meadowbrook", rng);
for (const t of DRIP_TEMPLATES) {
  const r = renderDripTemplate(t, { name: "Meadowbrook",
    contact_email: "a@b.org", first_name: "Emma", vip_code: "MEADOWBROOK-VIP30",
    schoolCode: meadowbrookSchoolCode,
    roleCodes: { student: set.stu, teacher: set.tch,
                 admin: set.adm, tech: set.tech } });
  assert.ok(r.body.includes(meadowbrookSchoolCode));
  for (const code of Object.values(set)) assert.ok(!r.body.includes(code));
  assert.ok(!/\{\{[A-Za-z]+\}\}/.test(r.subject + r.body),
    `unresolved placeholder in step ${t.step}`);
}

// Dry-run all 150 schools x 3 templates with generated sets
const list = JSON.parse(readFileSync(
  process.env.OUTREACH_150_JSON ??
  "/home/hatch/workspace/goals/studysmart-educational-web-app/hidden_files/outreach-150-school-list.json",
  "utf8")) as { regions: { schools: { name: string; vip_code: string }[] }[] };
const schools = list.regions.flatMap((r) => r.schools);
assert.equal(schools.length, 150);
const taken = new Set<string>();
let renders = 0;
for (const s of schools) {
  const codes = generatePilotSet(s.name, rng, taken);
  for (const t of DRIP_TEMPLATES) {
    const r = renderDripTemplate(t, { name: s.name,
      contact_email: "x@y.org", first_name: "Sam", vip_code: s.vip_code,
      schoolCode: generateSchoolCode(s.name, rng),
      roleCodes: { student: codes.stu, teacher: codes.tch,
                   admin: codes.adm, tech: codes.tech } });
    assert.ok(!/\{\{[A-Za-z]+\}\}/.test(r.subject + r.body));
    renders++;
  }
}
assert.equal(renders, 450);
assert.equal(taken.size, 750); // every code distinct (150 schools x 5)

console.log("w47-master-access-codes: all assertions passed");
