#!/usr/bin/env node
/**
 * Seed Master Access Code pilot sets for all 150 outreach schools
 * (Wave 47). Idempotent: schools with a live set are skipped.
 * Usage (after migration 0078 is live):
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
 *   node scripts/seed-access-codes.mjs <outreach-150-school-list.json>
 * Codes are never printed — only counts.
 */
import { readFileSync } from "fs";
import { randomUUID } from "crypto";

const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const file = process.argv[2];
if (!url || !key || !file) {
  console.error("Need SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and the 150-school JSON path.");
  process.exit(1);
}
const data = JSON.parse(readFileSync(file, "utf8"));
const schools = data.regions.flatMap((r) => r.schools);
const headers = { apikey: key, Authorization: `Bearer ${key}`,
  "Content-Type": "application/json", Prefer: "return=minimal" };
const slug = (name) => (name.toUpperCase().replace(/[^A-Z0-9 ]/g, " ")
  .split(/\s+/).filter((w) => w && !["THE", "SCHOOL", "ACADEMY", "OF"].includes(w))
  .join("") || "SCHOOL").slice(0, 12);
const chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const suffix = () => Array.from({ length: 4 },
  () => chars[Math.floor(Math.random() * chars.length)]).join("");

let created = 0, skipped = 0;
for (const s of schools) {
  const q = await fetch(`${url}/rest/v1/access_codes?select=id` +
    `&school_name=ilike.${encodeURIComponent(s.name)}&status=in.(active,paid)`,
    { headers });
  if (!q.ok) { console.error("Read failed:", q.status, await q.text()); process.exit(1); }
  if ((await q.json()).length > 0) { skipped++; continue; }
  const setId = randomUUID();
  const rows = [["stu", "STU", null], ["tch", "TCH", 5],
    ["adm", "ADM", null], ["tech", "TECH", null]].map(([type, prefix, max]) => ({
    code: `${prefix}-${slug(s.name)}-${suffix()}`, type, set_id: setId,
    school_name: s.name, status: "active", max_redemptions: max,
    metadata: { domain: s.domain ?? null, source: "wave47-seed-150" },
  }));
  const ins = await fetch(`${url}/rest/v1/access_codes`,
    { method: "POST", headers, body: JSON.stringify(rows) });
  if (!ins.ok) { console.error("Insert failed:", s.name, ins.status); process.exit(1); }
  created++;
}
console.log(`Pilot sets: ${created} created, ${skipped} already existed, ${schools.length} schools total.`);
