/**
 * Logic tests for the founder-outreach pure helpers (lib/outreach.ts).
 *
 * Run: npx tsc lib/outreach.test.ts --outDir /tmp/outreach-test \
 *        --module commonjs --target es2020 --esModuleInterop --skipLibCheck \
 *        && node /tmp/outreach-test/outreach.test.js
 * (No test runner in package.json; plain node:assert, no network, no DB.
 *  Relative imports only — the @/ alias does not resolve when a test
 *  file is compiled standalone.)
 */
import assert from "node:assert";
import {
  CAMPAIGN_STATUS_LABELS,
  DRIP_TEMPLATES,
  OUTREACH_STAGES,
  campaignStatusAfterStep,
  isCampaignTerminal,
  isDripDue,
  isOutreachStage,
  nextDripStep,
  outreachToCsv,
  parseCampaignCsv,
  parseOutreachCsv,
  regionForState,
  renderDripTemplate,
  validateOutreachSchoolInput,
  type OutreachSchool,
} from "./outreach";

// ---------------------------------------------------------------------------
// Stages
// ---------------------------------------------------------------------------
assert.deepEqual([...OUTREACH_STAGES], [
  "contacted",
  "replied",
  "pilot",
  "live",
  "declined",
]);
assert.equal(isOutreachStage("pilot"), true);
assert.equal(isOutreachStage("ghosted"), false);
assert.equal(isOutreachStage(undefined), false);

// ---------------------------------------------------------------------------
// Drip templates — exactly 3 steps, in order, placeholders render
// ---------------------------------------------------------------------------
assert.equal(DRIP_TEMPLATES.length, 3);
assert.deepEqual(
  DRIP_TEMPLATES.map((t) => t.step),
  [1, 2, 3]
);
for (const t of DRIP_TEMPLATES) {
  assert.ok(t.subject.length > 0, `step ${t.step} needs a subject`);
  assert.ok(t.body.length > 0, `step ${t.step} needs a body`);
}
const rendered = renderDripTemplate(DRIP_TEMPLATES[0], {
  name: "Menlo School",
  contact_email: "jane@menloschool.org",
});
assert.ok(rendered.subject.includes("Menlo School"));
assert.ok(!rendered.subject.includes("{{school}}"));
assert.ok(!rendered.body.includes("{{school}}"));
assert.ok(!rendered.body.includes("{{name}}"));

// Drip progression: 0→1, 1→2, 2→3, 3+→done.
assert.equal(nextDripStep(0), 1);
assert.equal(nextDripStep(1), 2);
assert.equal(nextDripStep(2), 3);
assert.equal(nextDripStep(3), null);
assert.equal(nextDripStep(9), null);

// Due logic: never-sent rows are due; future next_send_at is not due;
// past next_send_at is due; finished drips are never due.
assert.equal(isDripDue({ drip_step: 0, next_send_at: null }), true);
assert.equal(
  isDripDue(
    { drip_step: 1, next_send_at: "2999-01-01T00:00:00Z" },
    new Date("2026-12-05T00:00:00Z")
  ),
  false
);
assert.equal(
  isDripDue(
    { drip_step: 1, next_send_at: "2026-01-01T00:00:00Z" },
    new Date("2026-12-05T00:00:00Z")
  ),
  true
);
assert.equal(
  isDripDue({ drip_step: 3, next_send_at: null }),
  false
);
assert.equal(
  isDripDue({ drip_step: 2, next_send_at: "not-a-date" }),
  true
);

// ---------------------------------------------------------------------------
// CSV round-trip
// ---------------------------------------------------------------------------
const sample: OutreachSchool[] = [
  {
    id: "1",
    name: 'Rivers, The School',
    contact_email: "admissions@rivers.org",
    domain: "rivers.org",
    status: "replied",
    notes: 'Said "call me Tuesday", then\nfollow up.',
    drip_step: 1,
    next_send_at: "2026-12-06T15:00:00Z",
    created_at: "2026-12-05T00:00:00Z",
    city: "Weston",
    state: "MA",
    contact_name: "Amy Lee",
    role: "Department Chair",
    timezone: "EST",
    region: "Massachusetts",
    vip_code: "RIVERS-VIP30",
    campaign_status: "email1_sent",
    thread_message_id: "<msg1@example.org>",
    step1_sent_at: "2026-12-05T12:30:00Z",
    step2_sent_at: null,
    step3_sent_at: null,
    replied_at: null,
    pilot_activated_at: null,
    paid_at: null,
    do_not_contact: false,
  },
  {
    id: "2",
    name: "Menlo School",
    contact_email: "jane@menloschool.org",
    domain: "menloschool.org",
    status: "contacted",
    notes: "",
    drip_step: 0,
    next_send_at: null,
    created_at: "2026-12-05T00:00:00Z",
    city: "Atherton",
    state: "CA",
    contact_name: "Jane Smith",
    role: "Tech Director",
    timezone: "PST",
    region: "West Coast",
    vip_code: "MENLO-VIP30",
    campaign_status: "queued",
    thread_message_id: null,
    step1_sent_at: null,
    step2_sent_at: null,
    step3_sent_at: null,
    replied_at: null,
    pilot_activated_at: null,
    paid_at: null,
    do_not_contact: false,
  },
];
const csv = outreachToCsv(sample);
assert.ok(csv.startsWith("name,contact_email,domain,status,notes,drip_step,next_send_at\r\n"));
assert.ok(csv.includes('"Rivers, The School"'));
assert.ok(csv.includes('"Said ""call me Tuesday"", then\nfollow up."'));

const parsed = parseOutreachCsv(csv);
assert.deepEqual(parsed.errors, []);
assert.equal(parsed.rows.length, 2);
assert.equal(parsed.rows[0].name, "Rivers, The School");
assert.equal(parsed.rows[0].notes, 'Said "call me Tuesday", then\nfollow up.');
assert.equal(parsed.rows[0].status, "replied");
assert.equal(parsed.rows[1].name, "Menlo School");
assert.equal(parsed.rows[1].status, "contacted");

// Minimal CSV: only required columns; defaults apply.
const minimal = parseOutreachCsv(
  "name,contact_email\nMenlo School,jane@menloschool.org\n"
);
assert.deepEqual(minimal.errors, []);
assert.equal(minimal.rows.length, 1);
assert.equal(minimal.rows[0].status, "contacted");
assert.equal(minimal.rows[0].domain, "");

// Bad rows are skipped with an error, never silently invented.
const bad = parseOutreachCsv(
  "name,contact_email,domain,status,notes\n" +
    ",nobody@example.org,,contacted,\n" +
    "Ghost School,ghost@example.org,,haunted,\n" +
    "Good School,good@example.org,good.org,pilot,Real row\n"
);
assert.equal(bad.rows.length, 1);
assert.equal(bad.rows[0].name, "Good School");
assert.equal(bad.errors.length, 2);
assert.ok(bad.errors[0].includes("Line 2"));
assert.ok(bad.errors[1].includes("haunted"));

// Missing required column → no rows, honest error.
const noCol = parseOutreachCsv("name,domain\nMenlo,menloschool.org\n");
assert.equal(noCol.rows.length, 0);
assert.ok(noCol.errors.some((e) => e.includes("contact_email")));

// Empty input → no rows, no errors.
assert.deepEqual(parseOutreachCsv(""), { rows: [], errors: [] });

// ---------------------------------------------------------------------------
// Input validation
// ---------------------------------------------------------------------------
assert.equal(
  validateOutreachSchoolInput({ name: "Menlo", contact_email: "jane@menloschool.org", status: "contacted" }),
  null
);
assert.equal(validateOutreachSchoolInput({ name: "", contact_email: "a@b.org" }), "School name is required.");
assert.equal(validateOutreachSchoolInput({ name: "X", contact_email: "" }), "Contact email is required.");
assert.ok(
  (validateOutreachSchoolInput({ name: "X", contact_email: "not-an-email" }) ?? "").includes("email")
);
assert.ok(
  (validateOutreachSchoolInput({ name: "X", contact_email: "a@b.org", status: "haunted" as never }) ?? "").includes("Unknown status")
);

// ---------------------------------------------------------------------------
// Campaign model — new tags, statuses, regions, campaign CSV
// ---------------------------------------------------------------------------

// New tags render; the demo-video line is empty until a video URL exists.
const campaignRendered = renderDripTemplate(
  DRIP_TEMPLATES[0],
  {
    name: "Menlo School",
    contact_email: "jane@menloschool.org",
    contact_name: "Jane Smith",
    role: "Tech Director",
    vip_code: "MENLO-VIP30",
  },
  { demoVideoUrl: "", partnerLink: "https://studysmart-tau.vercel.app/schools-partner" }
);
assert.ok(campaignRendered.subject.includes("Menlo School"));
assert.ok(campaignRendered.body.includes("Jane Smith"));
assert.ok(campaignRendered.body.includes("MENLO-VIP30"));
const roleRendered = renderDripTemplate(
  { step: 1, subject: "For our {{Role}}", body: "Hi {{ContactName}}, our {{Role}} contact." },
  {
    name: "Menlo School",
    contact_email: "jane@menloschool.org",
    contact_name: "Jane Smith",
    role: "Tech Director",
  },
  { demoVideoUrl: "", partnerLink: "" }
);
assert.equal(roleRendered.subject, "For our Tech Director");
assert.ok(!roleRendered.body.includes("{{Role}}"));
assert.ok(campaignRendered.body.includes("https://studysmart-tau.vercel.app/schools-partner"));
assert.ok(!campaignRendered.body.includes("{{SchoolName}}"));
assert.ok(!campaignRendered.body.includes("{{ContactName}}"));
assert.ok(!campaignRendered.body.includes("{{VIPCode}}"));
assert.ok(!campaignRendered.body.includes("{{PartnerLink}}"));
assert.ok(!campaignRendered.body.includes("{{DemoVideoLine}}"));
assert.ok(!campaignRendered.body.includes("{{DemoVideo}}"));

// With a video URL, the demo line renders the link.
const withVideo = renderDripTemplate(
  DRIP_TEMPLATES[0],
  { name: "Menlo School", contact_email: "jane@menloschool.org" },
  { demoVideoUrl: "https://example.org/walkthrough.mp4", partnerLink: "https://example.org/partner" }
);
assert.ok(withVideo.body.includes("https://example.org/walkthrough.mp4"));
assert.ok(!withVideo.body.includes("{{DemoVideoLine}}"));

// Legacy tags still render (old templates / old rows).
const legacyRendered = renderDripTemplate(
  { step: 1, subject: "Hi {{school}}", body: "Dear {{name}}" },
  { name: "Rivers", contact_email: "amy@rivers.org" }
);
assert.equal(legacyRendered.subject, "Hi Rivers");
assert.equal(legacyRendered.body, "Dear amy");

// Campaign statuses: labels + terminal states + after-step mapping.
assert.equal(CAMPAIGN_STATUS_LABELS.queued, "Queued");
assert.equal(CAMPAIGN_STATUS_LABELS.paid, "Paid $299/mo");
assert.equal(isCampaignTerminal("replied"), true);
assert.equal(isCampaignTerminal("pilot_activated"), true);
assert.equal(isCampaignTerminal("paid"), true);
assert.equal(isCampaignTerminal("queued"), false);
assert.equal(isCampaignTerminal("email1_sent"), false);
assert.equal(campaignStatusAfterStep(1), "email1_sent");
assert.equal(campaignStatusAfterStep(2), "day4_sent");
assert.equal(campaignStatusAfterStep(3), "day9_sent");

// Regions derive from state; Massachusetts is its own region.
assert.equal(regionForState("MA"), "Massachusetts");
assert.equal(regionForState("ca"), "West Coast");
assert.equal(regionForState("NY"), "Northeast");
assert.equal(regionForState("TX"), "South/Southwest");
assert.equal(regionForState("IL"), "Midwest");
assert.equal(regionForState("ZZ"), "");
assert.equal(regionForState(""), "");

// Campaign CSV: region derived from state, timezone defaults to EST.
const campaignCsv = parseCampaignCsv(
  "school_name,city,state,contact_name,role,email,timezone,region,vip_code\n" +
    "Menlo School,Atherton,CA,Jane Smith,Tech Director,jane@menloschool.org,PST,,\n" +
    "Rivers,Weston,MA,Amy Lee,Department Chair,amy@rivers.org,,,\n"
);
assert.deepEqual(campaignCsv.errors, []);
assert.equal(campaignCsv.rows.length, 2);
assert.equal(campaignCsv.rows[0].region, "West Coast");
assert.equal(campaignCsv.rows[0].timezone, "PST");
assert.equal(campaignCsv.rows[1].region, "Massachusetts");
assert.equal(campaignCsv.rows[1].timezone, "EST");
assert.equal(campaignCsv.rows[1].role, "Department Chair");

// Campaign CSV: duplicate email in one import is skipped, not sent twice.
const dupCsv = parseCampaignCsv(
  "school_name,email\nMenlo School,jane@menloschool.org\nMenlo Again,JANE@menloschool.org\n"
);
assert.equal(dupCsv.rows.length, 1);
assert.equal(dupCsv.errors.length, 1);
assert.ok(dupCsv.errors[0].includes("already appears"));

// Campaign CSV: bad role / timezone / missing email are skipped with errors.
const badCampaign = parseCampaignCsv(
  "school_name,city,state,contact_name,role,email,timezone,region,vip_code\n" +
    "Bad Role School,,,,Principal,bad@x.org,EST,,\n" +
    "Bad TZ School,,,,Tech Director,tz@x.org,XYZ,,\n" +
    "No Email School,,,,Tech Director,,EST,,\n" +
    "Good School,,,,Tech Director,good@x.org,EST,,\n"
);
assert.equal(badCampaign.rows.length, 1);
assert.equal(badCampaign.rows[0].name, "Good School");
assert.equal(badCampaign.errors.length, 3);

// Campaign CSV: missing required column → no rows, honest error.
const noEmailCol = parseCampaignCsv("school_name,city\nMenlo,Atherton\n");
assert.equal(noEmailCol.rows.length, 0);
assert.ok(noEmailCol.errors.some((e) => e.includes("email")));

// New-field validation: bad role / timezone / region are rejected.
assert.ok(
  (validateOutreachSchoolInput({ name: "X", contact_email: "a@b.org", role: "Principal" }) ?? "").includes("role")
);
assert.ok(
  (validateOutreachSchoolInput({ name: "X", contact_email: "a@b.org", timezone: "GMT" }) ?? "").includes("time zone")
);
assert.ok(
  (validateOutreachSchoolInput({ name: "X", contact_email: "a@b.org", region: "Atlantis" }) ?? "").includes("region")
);
assert.equal(
  validateOutreachSchoolInput({
    name: "X",
    contact_email: "a@b.org",
    role: "Music Chair",
    timezone: "PST",
    region: "West Coast",
  }),
  null
);

console.log("lib/outreach.test.ts: all assertions passed");
