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
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CAMPAIGN_STATUS_LABELS,
  DRIP_TEMPLATES,
  OUTREACH_STAGES,
  PILOT_ACTIVATION_EMAIL_TEMPLATE,
  STRIPE_WELCOME_EMAIL_TEMPLATE,
  buildRoleCodesEmailDraft,
  campaignStatusAfterStep,
  campaignStatusFromValue,
  canSendDripStep,
  isCampaignStatus,
  isCampaignTerminal,
  isDripDue,
  isOutreachStage,
  nextDripStep,
  outreachToCsv,
  parseCampaignCsv,
  parseOutreachCsv,
  regionForState,
  renderDripTemplate,
  roleCodesBlock,
  roleCodesEmailStepForSubscription,
  roleCodesEmailTemplateForStep,
  validDripTemplates,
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
    first_name: "Amy",
    role: "Department Chair",
    timezone: "EST",
    region: "Massachusetts",
    vip_code: "RIVERS-VIP30",
    campaign_status: "email1_sent",
    source_url: "https://rivers.org/directory",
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
    first_name: "Jane",
    role: "Tech Director",
    timezone: "PST",
    region: "West Coast",
    vip_code: "MENLO-VIP30",
    campaign_status: "queued",
    source_url: "https://menloschool.org/directory",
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
    schoolCode: "SCHOOL-MENLO-K7QX2M9P",
  },
  { demoVideoUrl: "", partnerLink: "https://studysmart-tau.vercel.app/schools-partner" }
);
assert.ok(campaignRendered.subject.includes("Menlo School"));
// Step 1 is the founder's Email 1: it greets by first name only
// ("Dear Jane,") — {{ContactName}} does not appear in it.
assert.ok(campaignRendered.body.startsWith("Dear Jane,"));
assert.ok(campaignRendered.body.includes("SCHOOL-MENLO-K7QX2M9P"), "Wave 73: one school code");
assert.ok(!campaignRendered.body.includes("MENLO-VIP30"), "no VIP code in email");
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

// ---------------------------------------------------------------------------
// Step 1 is Email 1 (Dec 5, updated Dec 26 Wave 67): renders clean
// for a sample Menlo contact, and the new aliases match the old tags.
// ---------------------------------------------------------------------------
const menloStep1 = renderDripTemplate(
  DRIP_TEMPLATES[0],
  {
    name: "Menlo School",
    contact_email: "dkiang@menloschool.org",
    contact_name: "Douglas Kiang",
    first_name: "Douglas",
    vip_code: "MENLO-VIP30",
    schoolCode: "SCHOOL-MENLO-K7QX2M9P",
  },
  { demoVideoUrl: "https://example.com/demo-video", partnerLink: "https://example.com/schools-partner" }
);
assert.equal(
  menloStep1.subject,
  "Built by an 8th grader: The only study subscription Menlo School will ever need"
);
assert.ok(!/\{\{[^}]+\}\}/.test(menloStep1.subject), "step-1 subject must have no unreplaced tags");
assert.ok(!/\{\{[^}]+\}\}/.test(menloStep1.body), "step-1 body must have no unreplaced tags");
assert.ok(menloStep1.body.startsWith("Dear Douglas,"));
assert.ok(menloStep1.body.includes("Your school code: SCHOOL-MENLO-K7QX2M9P"));
assert.ok(
  menloStep1.body.includes("Private School Partner & Activation Page: https://example.com/schools-partner")
);
assert.ok(menloStep1.body.includes("Full Walkthrough Demo Video: https://example.com/demo-video"));
assert.ok(menloStep1.body.includes("Founder of StudySMART"));

// The new aliases render identically to {{PartnerLink}} / {{DemoVideo}}.
const aliasRendered = renderDripTemplate(
  { step: 1, subject: "See {{SchoolsPartnerURL}}", body: "Watch {{DemoVideoURL}}" },
  { name: "Menlo School", contact_email: "dkiang@menloschool.org" },
  { demoVideoUrl: "https://example.com/demo-video", partnerLink: "https://example.com/schools-partner" }
);
const legacyAliasRendered = renderDripTemplate(
  { step: 1, subject: "See {{PartnerLink}}", body: "Watch {{DemoVideo}}" },
  { name: "Menlo School", contact_email: "dkiang@menloschool.org" },
  { demoVideoUrl: "https://example.com/demo-video", partnerLink: "https://example.com/schools-partner" }
);
assert.equal(aliasRendered.subject, legacyAliasRendered.subject);
assert.equal(aliasRendered.body, legacyAliasRendered.body);
assert.ok(aliasRendered.body.includes("https://example.com/demo-video"));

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

// Campaign CSV: bad timezone / missing email are skipped with errors.
// Role is free text (the exact published title), so "Principal"
// parses fine — it is no longer a rejection reason.
const badCampaign = parseCampaignCsv(
  "school_name,city,state,contact_name,role,email,timezone,region,vip_code\n" +
    "Principal School,,,,Principal,bad@x.org,EST,,\n" +
    "Bad TZ School,,,,Tech Director,tz@x.org,XYZ,,\n" +
    "No Email School,,,,Tech Director,,EST,,\n" +
    "Good School,,,,Tech Director,good@x.org,EST,,\n"
);
assert.equal(badCampaign.rows.length, 2);
assert.equal(badCampaign.rows[0].name, "Principal School");
assert.equal(badCampaign.rows[0].role, "Principal");
assert.equal(badCampaign.rows[1].name, "Good School");
assert.equal(badCampaign.errors.length, 2);

// Campaign CSV: missing required column → no rows, honest error.
const noEmailCol = parseCampaignCsv("school_name,city\nMenlo,Atherton\n");
assert.equal(noEmailCol.rows.length, 0);
assert.ok(noEmailCol.errors.some((e) => e.includes("email")));

// New-field validation: bad timezone / region are rejected; role is
// free text (the exact published title), so any title validates.
assert.equal(
  validateOutreachSchoolInput({ name: "X", contact_email: "a@b.org", role: "Director of Academic Technology" }),
  null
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

// ---------------------------------------------------------------------------
// 150-school contact import (Dec 5): ready status, FirstName tag,
// new CSV columns, template validator
// ---------------------------------------------------------------------------

// "Ready (Waiting for Email Template)" is a real campaign status:
// a pre-send state, not terminal — a ready row is still due a
// first email once the template is saved and the campaign starts.
assert.equal(CAMPAIGN_STATUS_LABELS.ready_template, "Ready (Waiting for Email Template)");
assert.equal(isCampaignStatus("ready_template"), true);
assert.equal(isCampaignStatus("bogus"), false);
assert.equal(campaignStatusFromValue("ready_template"), "ready_template");
assert.equal(campaignStatusFromValue("Ready (Waiting for Email Template)"), "ready_template");
assert.equal(campaignStatusFromValue("READY (WAITING FOR EMAIL TEMPLATE)"), "ready_template");
assert.equal(campaignStatusFromValue("Queued"), "queued");
assert.equal(campaignStatusFromValue("bogus"), null);
assert.equal(isCampaignTerminal("ready_template"), false);

// {{FirstName}}: stored first_name wins; otherwise the first word
// of the contact name; empty when there is no name at all.
const firstNameStored = renderDripTemplate(
  { step: 1, subject: "Hi {{FirstName}}", body: "Hi {{FirstName}} ({{ContactName}})" },
  { name: "Menlo School", contact_email: "jane@menloschool.org", contact_name: "Jane Smith", first_name: "Jane" }
);
assert.equal(firstNameStored.subject, "Hi Jane");
assert.equal(firstNameStored.body, "Hi Jane (Jane Smith)");
const firstNameDerived = renderDripTemplate(
  { step: 1, subject: "Hi {{FirstName}}", body: "Hi {{FirstName}}" },
  { name: "Menlo School", contact_email: "jane@menloschool.org", contact_name: "Mary-Jane Watson" }
);
assert.equal(firstNameDerived.subject, "Hi Mary-Jane");
const firstNameEmpty = renderDripTemplate(
  { step: 1, subject: "Hi {{FirstName}}", body: "Hi {{FirstName}}" },
  { name: "Menlo School", contact_email: "jane@menloschool.org", contact_name: "" }
);
// No stored name: the name falls back to the email local part
// (the same fallback {{ContactName}} uses), so {{FirstName}} does too.
assert.equal(firstNameEmpty.subject, "Hi jane");
const firstNameBlank = renderDripTemplate(
  { step: 1, subject: "Hi {{FirstName}}", body: "Hi {{FirstName}}" },
  { name: "Menlo School", contact_email: "", contact_name: "" }
);
assert.equal(firstNameBlank.subject, "Hi ");
assert.ok(!firstNameBlank.subject.includes("{{FirstName}}"));

// Campaign CSV with the new columns: first_name, campaign_status
// (label or enum value), source_url. first_name derives from the
// contact name when blank.
const fullCsv = parseCampaignCsv(
  "school_name,city,state,contact_name,first_name,role,email,timezone,region,vip_code,campaign_status,source_url\n" +
    "Menlo School,Atherton,CA,Jane Smith,Jane,Director of Academic Technology,jane@menloschool.org,PST,West Coast,MENLO-VIP30,Ready (Waiting for Email Template),https://menloschool.org/directory\n" +
    "Rivers,Weston,MA,Amy Lee,,Upper School Division Head,amy@rivers.org,EST,Massachusetts,RIVERS-VIP30,ready_template,https://rivers.org/faculty\n"
);
assert.deepEqual(fullCsv.errors, []);
assert.equal(fullCsv.rows.length, 2);
assert.equal(fullCsv.rows[0].first_name, "Jane");
assert.equal(fullCsv.rows[0].campaign_status, "ready_template");
assert.equal(fullCsv.rows[0].source_url, "https://menloschool.org/directory");
assert.equal(fullCsv.rows[0].role, "Director of Academic Technology");
assert.equal(fullCsv.rows[1].first_name, "Amy");
assert.equal(fullCsv.rows[1].campaign_status, "ready_template");
assert.equal(fullCsv.rows[1].role, "Upper School Division Head");

// Unknown campaign status is skipped, never silently invented.
const badStatusCsv = parseCampaignCsv(
  "school_name,email,campaign_status\nBad School,bad@x.org,carrier pigeon\nGood School,good@x.org,Ready (Waiting for Email Template)\n"
);
assert.equal(badStatusCsv.rows.length, 1);
assert.equal(badStatusCsv.rows[0].name, "Good School");
assert.equal(badStatusCsv.errors.length, 1);
assert.ok(badStatusCsv.errors[0].includes("campaign status"));

// validDripTemplates: exactly 3 steps, non-empty subject + body.
assert.ok(validDripTemplates(DRIP_TEMPLATES) !== null);
assert.equal(validDripTemplates(DRIP_TEMPLATES.slice(0, 2)), null);
assert.equal(
  validDripTemplates([
    { step: 1, subject: "a", body: "b" },
    { step: 2, subject: "a", body: "b" },
    { step: 3, subject: "a", body: "" },
  ]),
  null
);
assert.equal(
  validDripTemplates([
    { step: 1, subject: "a", body: "b" },
    { step: 1, subject: "a", body: "b" },
    { step: 3, subject: "a", body: "b" },
  ]),
  null
);

// ---------------------------------------------------------------------------
// Steps 2 and 3 are Email 2 (Day 4 bump) and Email 3 (Day 9
// final), Dec 5 Wave 6, updated Dec 26 Waves 67+73 in the same
// voice; DRIP_TEMPLATES and migration 0099 carry the same text.
// Rendered here for a sample Menlo School contact (first name
// Test, school code SCHOOL-MENLO-K7QX2M9P) —
// zero unreplaced tags, every line verbatim, including the curly
// apostrophes (I’d, don’t, I’ll) and the em-dashes.
// ---------------------------------------------------------------------------
const menloSample = {
  name: "Menlo School",
  contact_email: "test@menloschool.org",
  contact_name: "Test Person",
  first_name: "Test",
  vip_code: "MENLO-VIP30",
  schoolCode: "SCHOOL-MENLO-K7QX2M9P",
};
const menloSampleOpts = {
  demoVideoUrl: "https://example.com/demo-video",
  partnerLink: "https://example.com/schools-partner",
};
const email23Subject =
  "Re: Built by an 8th grader: The only study subscription {{SchoolName}} will ever need";
assert.equal(DRIP_TEMPLATES[1].subject, email23Subject);
assert.equal(DRIP_TEMPLATES[2].subject, email23Subject);

const menloStep2 = renderDripTemplate(DRIP_TEMPLATES[1], menloSample, menloSampleOpts);
assert.equal(
  menloStep2.subject,
  "Re: Built by an 8th grader: The only study subscription Menlo School will ever need"
);
assert.ok(!/\{\{[^}]+\}\}/.test(menloStep2.subject), "step-2 subject must have no unreplaced tags");
assert.ok(!/\{\{[^}]+\}\}/.test(menloStep2.body), "step-2 body must have no unreplaced tags");
assert.equal(
  menloStep2.body,
  `Hi Test,

Just floating this back up to the top of your inbox in case it got buried during a busy school week!

As an 8th grader building StudySMART, I’d genuinely love for a few teachers at Menlo School to test it out completely free for 30 days—including our anti-cheat "Activate Study Mode" tab-lock, the drag-and-drop Assignment Builder, and Music Studio. Since I first wrote, Homework Help also got an AI Video mode where students talk a problem through face to face (hints first, never just the answer), and Battle Arena students now earn coins and spend them in a shop between questions.

Whenever you have 2 minutes, you can watch the full walkthrough video here: https://example.com/demo-video

Or skip the video and click through the teacher demo yourself, no sign-up: https://studysmart-tau.vercel.app/demo

Or activate your school's free 30-day pilot right away at https://example.com/schools-partner — just enter your school code there: SCHOOL-MENLO-K7QX2M9P

It will show your 4 codes (Administration, Tech Department, Teacher, and Student) for everyone to sign up with. The 30 days start when the first code is activated, not when you look at them.

Let me know what you think!

Best,
Aarav Khanna
Founder of StudySMART`
);
assert.ok(menloStep2.body.includes("I’d genuinely love for a few teachers at Menlo School"));
assert.ok(menloStep2.body.includes("30 days—including our anti-cheat"));
assert.ok(menloStep2.body.includes("enter your school code there: SCHOOL-MENLO-K7QX2M9P"));

const menloStep3 = renderDripTemplate(DRIP_TEMPLATES[2], menloSample, menloSampleOpts);
assert.equal(
  menloStep3.subject,
  "Re: Built by an 8th grader: The only study subscription Menlo School will ever need"
);
assert.ok(!/\{\{[^}]+\}\}/.test(menloStep3.subject), "step-3 subject must have no unreplaced tags");
assert.ok(!/\{\{[^}]+\}\}/.test(menloStep3.body), "step-3 body must have no unreplaced tags");
assert.equal(
  menloStep3.body,
  `Hi Test,

I’ll keep this super brief so I don’t crowd your inbox—this will be my last note!

One quick thing I forgot to mention: because StudySMART replaces separate tools for core academics (math, science, languages, essays) AND performing arts (band, orchestra, and choir in Music Studio), your Academic Dean and Performing Arts Chair can split the $299/month Founding Schools rate ($149.50/mo each) for unlimited building-wide access. Parents also get a short weekly report on what their kid studied, which tends to be the part families mention first.

Your school code (SCHOOL-MENLO-K7QX2M9P) is still active whenever a few teachers at Menlo School want to give it a test run — enter it at https://example.com/schools-partner and it will show your 4 codes (Administration, Tech Department, Teacher, and Student). The 30 days start when the first code is activated.

And if a minute is all you have, the teacher demo needs no sign-up: https://studysmart-tau.vercel.app/demo

Thanks again for everything you do for your students!

Sincerely,
Aarav Khanna
8th Grader & Founder, StudySMART`
);
assert.ok(menloStep3.body.includes("I’ll keep this super brief so I don’t crowd your inbox—this will be my last note!"));
assert.ok(menloStep3.body.includes("($149.50/mo each) for unlimited building-wide access."));
assert.ok(menloStep3.body.includes("Your school code (SCHOOL-MENLO-K7QX2M9P) is still active"));

// Waves 67+73: all 3 steps render zero unreplaced tags for a sample
// contact WITH role codes, and carry the new-feature lines.
for (const t of DRIP_TEMPLATES) {
  const r = renderDripTemplate(t, {
    ...menloSample,
    roleCodes: { admin: "ADM-MENLO-2345", tech: "TECH-MENLO-2345", teacher: "TCH-MENLO-2345", student: "STU-MENLO-2345" },
  }, menloSampleOpts);
  assert.ok(!/\{\{[^}]+\}\}/.test(r.subject + r.body), `step ${t.step} must have no unreplaced tags`);
  assert.ok(r.body.includes("studysmart-tau.vercel.app/demo"), `step ${t.step} mentions the no-sign-up demo`);
}
assert.ok(DRIP_TEMPLATES[0].body.includes("AI Video"));
assert.ok(DRIP_TEMPLATES[0].body.includes("Your Path"));
assert.ok(DRIP_TEMPLATES[0].body.includes("What's New"));

// Auto-stop guard (Wave 6): a replied / pilot-activated / paid
// contact NEVER gets step 2 or 3 — the remaining follow-ups are
// cancelled, not just the current one. The drip route applies this
// same rule twice: when the due list is built, and re-checked fresh
// immediately before each send (so a reply / redemption marked
// mid-run still stops the send).
assert.equal(canSendDripStep({ campaign_status: "replied", drip_step: 1 }, 2), false);
assert.equal(canSendDripStep({ campaign_status: "replied", drip_step: 1 }, 3), false);
assert.equal(canSendDripStep({ campaign_status: "replied", drip_step: 2 }, 3), false);
assert.equal(canSendDripStep({ campaign_status: "pilot_activated", drip_step: 1 }, 2), false);
assert.equal(canSendDripStep({ campaign_status: "pilot_activated", drip_step: 2 }, 3), false);
assert.equal(canSendDripStep({ campaign_status: "paid", drip_step: 1 }, 2), false);
// A stamped reply / activation stops the send even if the status
// somehow lags behind it.
assert.equal(
  canSendDripStep({ campaign_status: "email1_sent", drip_step: 1, replied_at: "2026-12-05T12:00:00Z" }, 2),
  false
);
assert.equal(
  canSendDripStep({ campaign_status: "email1_sent", drip_step: 1, pilot_activated_at: "2026-12-05T12:00:00Z" }, 2),
  false
);
// Mid-drip contacts get exactly their next step — nothing else.
assert.equal(canSendDripStep({ campaign_status: "email1_sent", drip_step: 1 }, 2), true);
assert.equal(canSendDripStep({ campaign_status: "email1_sent", drip_step: 1 }, 3), false);
assert.equal(canSendDripStep({ campaign_status: "day4_sent", drip_step: 2 }, 3), true);
assert.equal(canSendDripStep({ campaign_status: "day4_sent", drip_step: 2 }, 2), false);
assert.equal(canSendDripStep({ campaign_status: "queued", drip_step: 0 }, 1), true);
assert.equal(canSendDripStep({ campaign_status: "queued", drip_step: 0 }, 2), false);
assert.equal(canSendDripStep({ campaign_status: "ready_template", drip_step: 0 }, 1), true);
assert.equal(canSendDripStep({ campaign_status: "day9_sent", drip_step: 3 }, 3), false);

// ---------------------------------------------------------------------------
// Wave 8 Step 4 — role-code emails (Dec 6): the four school codes in
// the pilot-activation and Stripe-welcome emails.
// ---------------------------------------------------------------------------

// roleCodesBlock: all four codes → the four exact label lines, in
// order; ANY code missing/blank → "" (all-or-nothing).
const sampleCodes = {
  admin: "MENLO-ADMIN-1234",
  tech: "MENLO-TECH-5678",
  teacher: "MENLO-TEACHER-9012",
  student: "MENLO-STUDENT-7392",
};
assert.equal(
  roleCodesBlock(sampleCodes),
  `Your School's Administration Code: MENLO-ADMIN-1234
Your School's Tech Department Code: MENLO-TECH-5678
Your School's Teacher Code: MENLO-TEACHER-9012
Your School's Student Code: MENLO-STUDENT-7392`
);
assert.equal(roleCodesBlock({}), "");
assert.equal(roleCodesBlock({ admin: "MENLO-ADMIN-1234" }), "");
assert.equal(roleCodesBlock({ ...sampleCodes, admin: "" }), "");
assert.equal(roleCodesBlock({ ...sampleCodes, tech: "   " }), "");
assert.equal(roleCodesBlock({ ...sampleCodes, teacher: undefined }), "");
assert.equal(roleCodesBlock({ ...sampleCodes, student: "" }), "");

// Both new templates contain the four EXACT label lines (with tags).
const ROLE_CODE_LABEL_LINES = [
  "Your School's Administration Code: {{AdminCode}}",
  "Your School's Tech Department Code: {{TechCode}}",
  "Your School's Teacher Code: {{TeacherCode}}",
  "Your School's Student Code: {{StudentCode}}",
];
for (const line of ROLE_CODE_LABEL_LINES) {
  assert.ok(PILOT_ACTIVATION_EMAIL_TEMPLATE.body.includes(line), `pilot template must contain "${line}"`);
  assert.ok(STRIPE_WELCOME_EMAIL_TEMPLATE.body.includes(line), `stripe template must contain "${line}"`);
}
// Neither template hardcodes a price: the plan comes from the caller
// via {{PlanSummary}} only.
assert.ok(STRIPE_WELCOME_EMAIL_TEMPLATE.body.includes("Your plan: {{PlanSummary}}"));
assert.ok(!STRIPE_WELCOME_EMAIL_TEMPLATE.body.includes("$299"));
assert.ok(!STRIPE_WELCOME_EMAIL_TEMPLATE.body.includes("$2,999"));
assert.ok(!PILOT_ACTIVATION_EMAIL_TEMPLATE.body.includes("{{VIPCode}}"));

// Rendering with all four codes: every tag substitutes, zero
// unreplaced tags, full bodies verbatim.
const roleCodesSample = {
  name: "Menlo School",
  contact_email: "jane@menloschool.org",
  contact_name: "Jane Smith",
  first_name: "Jane",
  roleCodes: sampleCodes,
};
const roleCodesOpts = {
  demoVideoUrl: "https://example.com/demo-video",
  partnerLink: "https://example.com/schools-partner",
};
const pilotRendered = renderDripTemplate(PILOT_ACTIVATION_EMAIL_TEMPLATE, roleCodesSample, roleCodesOpts);
assert.equal(
  pilotRendered.subject,
  "Your StudySMART pilot is live — access codes for Menlo School"
);
assert.ok(!/\{\{[^}]+\}\}/.test(pilotRendered.subject), "pilot subject must have no unreplaced tags");
assert.ok(!/\{\{[^}]+\}\}/.test(pilotRendered.body), "pilot body must have no unreplaced tags");
assert.equal(
  pilotRendered.body,
  `Hi Jane,

Great news — your school's 30-day pilot of StudySMART is now active. Up to 5 teachers can try the full school version free for 30 days.

Everyone at Menlo School signs in with their own role code. Each role has a different code, so please share each code only with the people in that role:

Your School's Administration Code: MENLO-ADMIN-1234
Your School's Tech Department Code: MENLO-TECH-5678
Your School's Teacher Code: MENLO-TEACHER-9012
Your School's Student Code: MENLO-STUDENT-7392

Activate and manage your pilot here: https://example.com/schools-partner
Watch our ~3-minute teacher walkthrough here: https://example.com/demo-video

Thanks for trying StudySMART — I would love to hear how your teachers get on.

Best,
Aarav Khanna
Founder of StudySMART`
);

const stripeRendered = renderDripTemplate(
  STRIPE_WELCOME_EMAIL_TEMPLATE,
  { ...roleCodesSample, planSummary: "$299/month — Founding Schools rate lock" },
  roleCodesOpts
);
assert.equal(
  stripeRendered.subject,
  "Welcome to StudySMART — access codes for Menlo School"
);
assert.ok(!/\{\{[^}]+\}\}/.test(stripeRendered.subject), "stripe subject must have no unreplaced tags");
assert.ok(!/\{\{[^}]+\}\}/.test(stripeRendered.body), "stripe body must have no unreplaced tags");
assert.equal(
  stripeRendered.body,
  `Hi Jane,

Thank you — Menlo School's StudySMART school license is now active.

Your plan: $299/month — Founding Schools rate lock

Everyone at Menlo School signs in with their own role code. Each role has a different code, so please share each code only with the people in that role:

Your School's Administration Code: MENLO-ADMIN-1234
Your School's Tech Department Code: MENLO-TECH-5678
Your School's Teacher Code: MENLO-TEACHER-9012
Your School's Student Code: MENLO-STUDENT-7392

Manage your school's access here: https://example.com/schools-partner
Watch our ~3-minute teacher walkthrough here: https://example.com/demo-video

Thanks for choosing StudySMART.

Best,
Aarav Khanna
Founder of StudySMART`
);

// Missing ANY code → the whole 4-code block is omitted (no partial
// block, no dangling label, no unreplaced tag). The rest of the
// email still renders.
const partialRendered = renderDripTemplate(
  PILOT_ACTIVATION_EMAIL_TEMPLATE,
  {
    ...roleCodesSample,
    roleCodes: { ...sampleCodes, student: "" },
  },
  roleCodesOpts
);
assert.ok(!/\{\{[^}]+\}\}/.test(partialRendered.body), "partial-code body must have no unreplaced tags");
for (const line of ROLE_CODE_LABEL_LINES) {
  assert.ok(!partialRendered.body.includes(line.split(":")[0]), `partial-code body must omit "${line}"`);
}
assert.ok(!partialRendered.body.includes("MENLO-ADMIN-1234"));
assert.ok(partialRendered.body.includes("Activate and manage your pilot here: https://example.com/schools-partner"));
assert.ok(partialRendered.body.includes("30-day pilot of StudySMART is now active"));

// No codes at all → same omission, and no demo-video line when the
// video URL is absent ({{DemoVideoLine}} renders as nothing).
const noCodesRendered = renderDripTemplate(
  PILOT_ACTIVATION_EMAIL_TEMPLATE,
  { name: "Menlo School", contact_email: "jane@menloschool.org", first_name: "Jane" },
  { demoVideoUrl: "", partnerLink: "https://example.com/schools-partner" }
);
assert.ok(!noCodesRendered.body.includes("Your School's Administration Code:"));
assert.ok(!noCodesRendered.body.includes("Watch our"));
assert.ok(!/\{\{[^}]+\}\}/.test(noCodesRendered.body));

// A bare role-code tag outside the block renders as "" (never left
// as template syntax, never a fake code).
const bareTagRendered = renderDripTemplate(
  { subject: "Code: {{AdminCode}}", body: "x {{TechCode}} y {{StudentCode}}" },
  { name: "Menlo School", contact_email: "jane@menloschool.org" }
);
assert.equal(bareTagRendered.subject, "Code: ");
assert.equal(bareTagRendered.body, "x  y ");

// No plan summary → the "Your plan:" line is omitted, not dangling.
const noPlanRendered = renderDripTemplate(STRIPE_WELCOME_EMAIL_TEMPLATE, roleCodesSample, roleCodesOpts);
assert.ok(!noPlanRendered.body.includes("Your plan:"));
assert.ok(noPlanRendered.body.includes("Your School's Administration Code: MENLO-ADMIN-1234"));

// Migration 0040 bodies byte-match the code template bodies: read
// the .sql file, strip its -- comment lines, then extract the four
// single-quoted literals in order (subject 4, body 4, subject 5,
// body 5), unescaping '' → '. There are no other quoted literals
// in the file, so exactly four must be found.
function extractSqlStringLiterals(sql: string): string[] {
  const withoutComments = sql
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");
  const literals: string[] = [];
  let i = 0;
  while (i < withoutComments.length) {
    if (withoutComments[i] !== "'") {
      i++;
      continue;
    }
    let value = "";
    i++;
    while (i < withoutComments.length) {
      const ch = withoutComments[i];
      if (ch === "'") {
        if (withoutComments[i + 1] === "'") {
          value += "'";
          i += 2;
          continue;
        }
        i++;
        break;
      }
      value += ch;
      i++;
    }
    literals.push(value);
  }
  return literals;
}
const migration0040 = readFileSync(
  join(process.cwd(), "supabase/migrations/0040_outreach_role_code_templates.sql"),
  "utf8"
);
const migrationLiterals = extractSqlStringLiterals(migration0040);
assert.equal(migrationLiterals.length, 4, "migration 0040 must hold exactly 4 string literals (2 subjects + 2 bodies)");
assert.equal(migrationLiterals[0], PILOT_ACTIVATION_EMAIL_TEMPLATE.subject);
assert.equal(migrationLiterals[1], PILOT_ACTIVATION_EMAIL_TEMPLATE.body);
assert.equal(migrationLiterals[2], STRIPE_WELCOME_EMAIL_TEMPLATE.subject);
assert.equal(migrationLiterals[3], STRIPE_WELCOME_EMAIL_TEMPLATE.body);

// Role-code re-issue drafts (Wave 9 Item 3, Dec 6 2026): the
// regenerate route renders a stored template (step 4 pilot /
// step 5 Stripe welcome) as a draft — same 4-code format, never
// sent. The demo video URL is unset in tests, so no video line
// renders.
assert.equal(roleCodesEmailStepForSubscription("active"), 5, "paid school → Stripe welcome (step 5)");
assert.equal(roleCodesEmailStepForSubscription("pilot"), 4, "pilot school → pilot activation (step 4)");
assert.equal(roleCodesEmailStepForSubscription(null), 4, "unknown status → pilot activation (step 4)");
assert.equal(roleCodesEmailTemplateForStep(4), PILOT_ACTIVATION_EMAIL_TEMPLATE, "step 4 is the pilot template");
assert.equal(roleCodesEmailTemplateForStep(5), STRIPE_WELCOME_EMAIL_TEMPLATE, "step 5 is the Stripe welcome template");

const reissueCodes = {
  admin: "MENLO-ADMIN-1234",
  tech: "MENLO-TECH-5678",
  teacher: "MENLO-TEACHER-4821",
  student: "MENLO-STUDENT-7392",
};
const pilotDraft = buildRoleCodesEmailDraft(PILOT_ACTIVATION_EMAIL_TEMPLATE, {
  schoolName: "Menlo School",
  contactEmail: "admin@menloschool.org",
  firstName: "Jordan",
  roleCodes: reissueCodes,
});
assert.equal(pilotDraft.subject, "Your StudySMART pilot is live — access codes for Menlo School");
assert.ok(pilotDraft.body.includes("Hi Jordan,"), "draft greets the admin by first name");
assert.ok(pilotDraft.body.includes("Your School's Administration Code: MENLO-ADMIN-1234"), "draft carries the admin code");
assert.ok(pilotDraft.body.includes("Your School's Tech Department Code: MENLO-TECH-5678"), "draft carries the tech code");
assert.ok(pilotDraft.body.includes("Your School's Teacher Code: MENLO-TEACHER-4821"), "draft carries the teacher code");
assert.ok(pilotDraft.body.includes("Your School's Student Code: MENLO-STUDENT-7392"), "draft carries the student code");
assert.ok(!pilotDraft.body.includes("{{"), "no unrendered tags survive in the draft");
assert.ok(pilotDraft.body.includes("walkthrough.mp4"), "video line renders now the demo video exists (Dec 12)");

// A missing code drops the whole 4-code block — a draft with a
// partial block can never be produced.
const partialDraft = buildRoleCodesEmailDraft(PILOT_ACTIVATION_EMAIL_TEMPLATE, {
  schoolName: "Menlo School",
  contactEmail: "admin@menloschool.org",
  firstName: "Jordan",
  roleCodes: { ...reissueCodes, student: "" },
});
assert.ok(!partialDraft.body.includes("MENLO-ADMIN-1234"), "one missing code omits the whole block");
assert.ok(!partialDraft.body.includes("Your School's Teacher Code:"), "no code label lines survive a partial block");

// Stripe welcome draft: same 4-code block; without a plan summary
// the "Your plan:" line is dropped, never rendered dangling.
const welcomeDraft = buildRoleCodesEmailDraft(STRIPE_WELCOME_EMAIL_TEMPLATE, {
  schoolName: "Menlo School",
  contactEmail: "admin@menloschool.org",
  firstName: "Jordan",
  roleCodes: reissueCodes,
});
assert.equal(welcomeDraft.subject, "Welcome to StudySMART — access codes for Menlo School");
assert.ok(welcomeDraft.body.includes("Your School's Student Code: MENLO-STUDENT-7392"), "welcome draft carries the student code");
assert.ok(!welcomeDraft.body.includes("Your plan:"), "no plan summary → no dangling plan line");
const welcomeWithPlan = buildRoleCodesEmailDraft(STRIPE_WELCOME_EMAIL_TEMPLATE, {
  schoolName: "Menlo School",
  contactEmail: "admin@menloschool.org",
  firstName: "Jordan",
  roleCodes: reissueCodes,
  planSummary: "$299/month — Founding Schools rate lock",
});
assert.ok(
  welcomeWithPlan.body.includes("Your plan: $299/month — Founding Schools rate lock"),
  "a caller-supplied plan summary renders on the plan line",
);

// DRIP_TEMPLATES steps 1–3 anchors (founder voice; Wave 73 one
// school code): pin at least one anchor per step.
assert.equal(DRIP_TEMPLATES[0].subject, "Built by an 8th grader: The only study subscription {{SchoolName}} will ever need");
assert.ok(DRIP_TEMPLATES[0].body.includes("Your school code: {{SchoolCode}}"));
for (const t of DRIP_TEMPLATES) {
  assert.ok(!t.body.includes("{{VIPCode}}"), `step ${t.step}: no VIP code tag`);
  assert.ok(!t.body.includes("{{AdminCode}}"), `step ${t.step}: no role code tags`);
}
assert.ok(DRIP_TEMPLATES[0].body.includes("Full Walkthrough Demo Video: {{DemoVideoURL}}"));
assert.ok(DRIP_TEMPLATES[1].body.includes("Just floating this back up to the top of your inbox"));
assert.ok(DRIP_TEMPLATES[1].body.includes("I’d genuinely love for a few teachers at {{SchoolName}}"));
assert.ok(DRIP_TEMPLATES[2].body.includes("I’ll keep this super brief so I don’t crowd your inbox—this will be my last note!"));
assert.ok(DRIP_TEMPLATES[2].body.includes("($149.50/mo each) for unlimited building-wide access."));

console.log("lib/outreach.test.ts: all assertions passed");
