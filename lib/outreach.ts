/**
 * Founder outreach — pure logic (Dec 5, gap-closure job 1 of 6).
 *
 * School pipeline stages, the 3-step email drip templates, and the
 * CSV parse/serialize for the tracker. No network, no database, no
 * secrets: the dashboard page and the /api/outreach routes import
 * these helpers, and lib/outreach.test.ts covers them with plain
 * node:assert (no test runner in package.json).
 *
 * Nothing here invents schools, contacts, or results: every row the
 * tracker shows comes from the outreach_schools table (migration
 * 0021), and every email the drip route returns is built from a real
 * row + a template the founder edited — never from a made-up list.
 */

export const OUTREACH_STAGES = [
  "contacted",
  "replied",
  "pilot",
  "live",
  "declined",
] as const;

export type OutreachStage = (typeof OUTREACH_STAGES)[number];

export function isOutreachStage(value: unknown): value is OutreachStage {
  return (
    typeof value === "string" &&
    (OUTREACH_STAGES as readonly string[]).includes(value)
  );
}

// ---------------------------------------------------------------------------
// Campaign model (Dec 5, outreach auto-email engine).
//
// The tracker row gains the campaign columns the founder's spec needs:
// city/state, contact name, role, local time zone, region, the
// per-school VIP pilot code, and a campaign_status that tracks the
// DRIP (Queued → Email 1 Sent → Day 4 Bump Sent → Day 9 Final Sent),
// separate from `status`, which stays the human pipeline stage
// (contacted / replied / pilot / live / declined). A reply or a VIP
// redemption moves BOTH: status → replied/pilot and campaign_status
// → replied/pilot_activated, and cancels every remaining follow-up.
// ---------------------------------------------------------------------------

export const OUTREACH_REGIONS = [
  "Massachusetts",
  "West Coast",
  "Northeast",
  "South/Southwest",
  "Midwest",
] as const;

export type OutreachRegion = (typeof OUTREACH_REGIONS)[number];

export function isOutreachRegion(value: unknown): value is OutreachRegion {
  return (
    typeof value === "string" &&
    (OUTREACH_REGIONS as readonly string[]).includes(value)
  );
}

export const OUTREACH_ROLES = [
  "Tech Director",
  "Division Head",
  "Department Chair",
  "Music Chair",
  "Other",
] as const;

export type OutreachRole = (typeof OUTREACH_ROLES)[number];

export function isOutreachRole(value: unknown): value is OutreachRole {
  return (
    typeof value === "string" &&
    (OUTREACH_ROLES as readonly string[]).includes(value)
  );
}

export const OUTREACH_TIMEZONES = ["EST", "CST", "MST", "PST"] as const;

export type OutreachTimezone = (typeof OUTREACH_TIMEZONES)[number];

/** IANA zone per campaign time-zone label (US school time zones). */
export const OUTREACH_TIMEZONE_IANA: Record<OutreachTimezone, string> = {
  EST: "America/New_York",
  CST: "America/Chicago",
  MST: "America/Denver",
  PST: "America/Los_Angeles",
};

export function isOutreachTimezone(value: unknown): value is OutreachTimezone {
  return (
    typeof value === "string" &&
    (OUTREACH_TIMEZONES as readonly string[]).includes(value)
  );
}

/** Campaign (drip) state of one tracker row. "ready_template" is the
 * pre-send state for contacts imported before the founder has pasted
 * their demo email: the row waits for the template, then joins the
 * drip (queued → email1_sent → …) when the campaign starts. It is
 * NOT terminal — a ready row is still due a first email. */
export const CAMPAIGN_STATUSES = [
  "ready_template",
  "queued",
  "email1_sent",
  "day4_sent",
  "day9_sent",
  "replied",
  "pilot_activated",
  "paid",
  // Wave 43 Job U: bounce / unsubscribe suppression states. Terminal
  // like replied — a bounced or unsubscribed address is never resent.
  "bounced",
  "unsubscribed",
] as const;

export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];

export function isCampaignStatus(value: unknown): value is CampaignStatus {
  return (
    typeof value === "string" &&
    (CAMPAIGN_STATUSES as readonly string[]).includes(value)
  );
}

/**
 * Accept a campaign status as written in a CSV: either the stored
 * enum value ("ready_template") or the human-readable label
 * ("Ready (Waiting for Email Template)"), case-insensitive.
 * Returns null for anything else — the row is then skipped, never
 * silently invented.
 */
export function campaignStatusFromValue(value: string): CampaignStatus | null {
  const raw = value.trim();
  if (isCampaignStatus(raw)) return raw;
  const lower = raw.toLowerCase();
  for (const status of CAMPAIGN_STATUSES) {
    if (CAMPAIGN_STATUS_LABELS[status].toLowerCase() === lower) return status;
  }
  return null;
}

/** Human-readable label for a campaign status (dashboard table). */
export const CAMPAIGN_STATUS_LABELS: Record<CampaignStatus, string> = {
  ready_template: "Ready (Waiting for Email Template)",
  queued: "Queued",
  email1_sent: "Email 1 Sent",
  day4_sent: "Day 4 Bump Sent",
  day9_sent: "Day 9 Final Sent",
  replied: "Replied",
  pilot_activated: "Pilot Activated",
  paid: "Paid $299/mo",
  bounced: "Bounced (suppressed)",
  unsubscribed: "Unsubscribed (suppressed)",
};

/** Terminal campaign states — no further follow-up is ever scheduled. */
export function isCampaignTerminal(status: CampaignStatus): boolean {
  return (
    status === "replied" ||
    status === "pilot_activated" ||
    status === "paid" ||
    status === "bounced" ||
    status === "unsubscribed"
  );
}

/** Campaign status after a given drip step was just sent. */
export function campaignStatusAfterStep(step: 1 | 2 | 3): CampaignStatus {
  if (step === 1) return "email1_sent";
  if (step === 2) return "day4_sent";
  return "day9_sent";
}

/**
 * Derive a campaign region from a US state abbreviation. Massachusetts
 * is its own region per the founder's spec; everything else follows
 * the Census-ish grouping the spec names. Unknown/blank states yield
 * "" (the founder picks a region by hand instead of us guessing).
 */
export function regionForState(state: string): OutreachRegion | "" {
  const s = state.trim().toUpperCase();
  if (s === "MA") return "Massachusetts";
  if (["CA", "OR", "WA", "AK", "HI", "ID", "MT", "WY", "UT", "NV", "CO"].includes(s)) return "West Coast";
  if (["ME", "NH", "VT", "RI", "CT", "NY", "NJ", "PA"].includes(s)) return "Northeast";
  if (
    ["TX", "OK", "AR", "LA", "MS", "AL", "TN", "KY", "WV", "VA", "NC", "SC", "GA", "FL", "AZ", "NM", "DC", "MD", "DE"].includes(s)
  ) {
    return "South/Southwest";
  }
  if (
    ["OH", "MI", "IN", "WI", "IL", "MN", "IA", "MO", "KS", "NE", "SD", "ND"].includes(s)
  ) {
    return "Midwest";
  }
  return "";
}

/** One row of public.outreach_schools as the API returns it. */
export type OutreachSchool = {
  id: string;
  name: string;
  contact_email: string;
  domain: string;
  status: OutreachStage;
  notes: string;
  drip_step: number;
  next_send_at: string | null;
  created_at: string;
  // Campaign columns (migration 0030; older rows read as "" / null).
  city: string;
  state: string;
  contact_name: string;
  first_name: string;
  role: string;
  timezone: string;
  region: string;
  vip_code: string;
  /** Wave 73 one school code, attached by the schools API from
   *  access_codes ("" until the pilot set is ensured). */
  school_code?: string;
  campaign_status: CampaignStatus;
  source_url: string;
  thread_message_id: string | null;
  step1_sent_at: string | null;
  step2_sent_at: string | null;
  step3_sent_at: string | null;
  replied_at: string | null;
  pilot_activated_at: string | null;
  paid_at: string | null;
  do_not_contact: boolean;
};

/** Fields the founder can set when adding / editing a tracker row. */
export type OutreachSchoolInput = {
  name: string;
  contact_email: string;
  domain: string;
  status: OutreachStage;
  notes: string;
  city?: string;
  state?: string;
  contact_name?: string;
  first_name?: string;
  role?: string;
  timezone?: string;
  region?: string;
  vip_code?: string;
  campaign_status?: CampaignStatus;
  source_url?: string;
};

// ---------------------------------------------------------------------------
// Drip — 3 steps. Originally the founder's exact Emails 1-3
// (Dec 5, 2026, Wave 6); updated Dec 26, 2026 (Wave 67) with new
// features, then Dec 26 night (Wave 73): ONE school code instead
// of four codes in the email — entering it on /schools-partner
// reveals the 4 role codes. Same structure, subjects and voice.
// These code defaults mirror outreach_templates (migrations
// 0033 + 0036, superseded by 0094, then 0099); the dashboard
// template editor can change the stored rows, and the send engine
// uses the STORED wording, never these defaults, until the founder
// saves their own. Step order matters: step 1 is the intro, step 2
// the follow-up, step 3 the last touch. A school moves one step per
// send; drip_step in the table is the NEXT step to send (0 = nothing
// sent yet).
// ---------------------------------------------------------------------------

export type DripTemplate = {
  step: 1 | 2 | 3;
  subject: string;
  body: string;
};

/**
 * The demo-video link for the emails. The ~3-minute Teacher &
 * School Walkthrough Video is recorded automatically only after the
 * site publishes — until then there IS no video URL, so the tag
 * renders as an empty line instead of an invented link. Set
 * OUTREACH_DEMO_VIDEO_URL in Vercel once the video exists; the
 * dashboard says plainly when it is unset.
 */
/**
 * Validate a 3-step drip template set: exactly steps 1, 2 and 3,
 * each with a non-empty subject and body. Returns the sorted set or
 * null. Shared by the templates route, the drip route, and the
 * server helper that reports whether the founder has saved their
 * own wording yet — one rule, not three copies.
 */
export function validDripTemplates(value: unknown): DripTemplate[] | null {
  if (!Array.isArray(value) || value.length !== 3) return null;
  const steps = new Set<number>();
  for (const t of value as Record<string, unknown>[]) {
    if (
      typeof t !== "object" ||
      t === null ||
      typeof t.step !== "number" ||
      ![1, 2, 3].includes(t.step) ||
      typeof t.subject !== "string" ||
      !t.subject.trim() ||
      typeof t.body !== "string" ||
      !t.body.trim()
    ) {
      return null;
    }
    steps.add(t.step);
  }
  if (steps.size !== 3) return null;
  return (value as DripTemplate[]).slice().sort((a, b) => a.step - b.step);
}

export function demoVideoUrl(): string {
  const value = process.env.OUTREACH_DEMO_VIDEO_URL;
  if (value && value.trim().length > 0) return value.trim();
  // Approved full v10 walkthrough (Dec 23 2026), served from public/. The
  // env var still overrides (e.g. after the custom domain lands).
  return `${siteUrl()}/walkthrough.mp4`;
}

/** Public site URL (the unlisted /schools-partner page lives here). */
export function siteUrl(): string {
  const value = process.env.NEXT_PUBLIC_SITE_URL;
  if (value && value.trim().length > 0) return value.trim().replace(/\/+$/, "");
  return "https://studysmart-tau.vercel.app";
}

export function partnerLink(): string {
  return `${siteUrl()}/schools-partner`;
}

export const DRIP_TEMPLATES: DripTemplate[] = [
  {
    step: 1,
    // Email 1 — founder's Dec 5 text, updated Dec 26 (Waves 67+73)
    // in the same voice. Dashboard editor + migration 0099 match.
    subject: "Built by an 8th grader: The only study subscription {{SchoolName}} will ever need",
    body: [
      "Dear {{FirstName}},",
      "",
      "I am Aarav Khanna, a current 8th grader at The Rivers School and the founder of StudySMART. It's difficult to study, I know that; but what's even more difficult is motivating students to study properly.",
      "",
      "In an AI-dominated world where innovation will be rewarded in the future, schools are left stuck: they could buy a Gemini subscription to help students grasp new concepts, which in moments of stress becomes a cheating resource; they could buy a Quizlet subscription to help students practice, which raises student data concerns; or they could buy a Duolingo subscription to practice a language, which doesn't follow the school's given curriculum. Students' brains are still developing, and when a great school like {{SchoolName}} provides resources that weren't built for real classroom integrity, it holds back their potential.",
      "",
      "That's why I built StudySMART. At first it was just a resource to generate reliable study guides for me and my friends, until I realized this is a nationwide issue:",
      "• Battle Arena: Generates unique review games based on student or teacher notes, similar to Gimkit or Kahoot. Students earn coins for right answers and spend them in a shop between questions, so they actually want to keep going.",
      "• Homework Help: Completely eliminates the need for mainstream AI chatbots that are often used for cheating. Students can talk it through face to face on AI Video or type it in AI Text Assistance. Either way it hints first and never just hands over the answer.",
      "• Mathematical & Graphing Calculator: Provides proper online calculation and graphing, eliminating external subscriptions like Desmos.",
      "• Music Studio: Motivates students to practice with warmups, note-by-note and camera positioning breakdowns, and an AI evaluation that grades them out of 100 across all of the most important categories. It asks each student their instrument and experience level first, then adjusts everything to match.",
      "",
      "In addition to that, we have many more features on the student version of the site, such as:",
      "• Explainer videos, flashcards, and a Browse library of shared guides",
      "• A Memorization mode inside guide creation, for when a student has to actually remember it",
      "• Your Path, a map of exactly what a student has mastered and what keeps tripping them up",
      "• Printable Notability worksheets",
      "• 60-Second Brain Dumps",
      "• Graded final tests",
      "• Foreign language roleplay practice",
      "• Day-by-day countdown study schedules",
      "• Built-in Pomodoro focus timers",
      "• Focus-enhancing design themes",
      "",
      "That's when I realized an issue: the site had reached a level of depth where students were spending serious time on it, and it would be a major inconvenience if teachers and the school couldn't monitor and guide their work.",
      "",
      "So I built a separate version of the site for teachers, routed automatically based on the account type created at sign-up. Teachers get full tracking of student understanding, so they can dedicate class time to weak spots, reach out directly, or assign study guides with due dates under the student Task section. Parents get a short weekly report too, so they see what their kid actually studied. I also built a big red \"Activate Study Mode\" button that prevents students from leaving the tab or using AI hints and calculators during tests or quizzes, an online schedule calendar synced with future class blocks, and a drag-and-drop Assignment Builder so teachers can easily design custom worksheets—plus:",
      "• A specialized math, science, and language symbol keyboard for creating equations and accents effortlessly",
      "• A 3-Level Class Splitter that turns one study guide into Foundational, Grade-Level, and Honors versions in one click",
      "• Automatic AI follow-up practice generated specifically around the concepts a student is struggling with most",
      "• Direct inline feedback, emoji reactions, and 1-on-1 question threads with students",
      "• A \"Silent Help\" button so shy students can quietly alert their teacher during class without raising their hand",
      "• 5-minute QR code Bell-Ringer warmups and 3-minute Exit Tickets",
      "• Teacher-to-teacher Staff Lounge chat to share study kits and coordinate exam dates across departments",
      "• 1-click gradebook CSV exports for Canvas, PowerSchool, and Google Classroom",
      "",
      "There is also a teacher demo you can click through in about a minute, no sign-up: https://studysmart-tau.vercel.app/demo",
      "",
      "I am emailing to pitch StudySMART as the only subscription {{SchoolName}} will ever need. We are currently offering a free 30-day test run for up to 5 teachers—I hope you will use the school code below and have a few of your teachers test it out before making a decision. New features go on our What's New page, with a short newsletter when something big goes live:",
      "",
      "Your school code: {{SchoolCode}}",
      "That's the only code you need from me. Enter it on our school page and it will show your school's 4 codes — Administration, Tech Department, Teacher, and Student — so each person can sign up with the right one. Your 30 days don't start until the first of those codes is activated, so there's no rush to use it today:",
      "Private School Partner & Activation Page: {{SchoolsPartnerURL}}",
      "Full Walkthrough Demo Video: {{DemoVideoURL}}",
      "",
      "After your 30-day pilot, if you choose to continue, our Founding Schools rate is $299 a month (or $2,999 a year) for unlimited school-wide access.",
      "",
      "The only subscription your school will ever need.",
      "StudySMART",
      "",
      "Sincerely,",
      "Aarav Khanna",
      "Founder of StudySMART",
    ].join("\n"),
  },
  {
    step: 2,
    // Email 2 (Day 4 bump) — founder's Dec 5 text, updated Dec 26
    // (Waves 67+73) in the same voice. Dashboard + 0099 match.
    // Curly apostrophe in "I’d" and the
    // em-dash in "30 days—including" kept from the original.
    subject: "Re: Built by an 8th grader: The only study subscription {{SchoolName}} will ever need",
    body: [
      "Hi {{FirstName}},",
      "",
      "Just floating this back up to the top of your inbox in case it got buried during a busy school week!",
      "",
      "As an 8th grader building StudySMART, I’d genuinely love for a few teachers at {{SchoolName}} to test it out completely free for 30 days—including our anti-cheat \"Activate Study Mode\" tab-lock, the drag-and-drop Assignment Builder, and Music Studio. Since I first wrote, Homework Help also got an AI Video mode where students talk a problem through face to face (hints first, never just the answer), and Battle Arena students now earn coins and spend them in a shop between questions.",
      "",
      "Whenever you have 2 minutes, you can watch the full walkthrough video here: {{DemoVideoURL}}",
      "",
      "Or skip the video and click through the teacher demo yourself, no sign-up: https://studysmart-tau.vercel.app/demo",
      "",
      "Or activate your school's free 30-day pilot right away at {{SchoolsPartnerURL}} — just enter your school code there: {{SchoolCode}}",
      "",
      "It will show your 4 codes (Administration, Tech Department, Teacher, and Student) for everyone to sign up with. The 30 days start when the first code is activated, not when you look at them.",
      "",
      "Let me know what you think!",
      "",
      "Best,",
      "Aarav Khanna",
      "Founder of StudySMART",
    ].join("\n"),
  },
  {
    step: 3,
    // Email 3 (Day 9 final) — founder's Dec 5 text, updated Dec 26
    // (Waves 67+73) in the same voice. Dashboard + 0099 match.
    // Curly apostrophes in "I’ll" /
    // "don’t" and the em-dash in "inbox—this" kept.
    subject: "Re: Built by an 8th grader: The only study subscription {{SchoolName}} will ever need",
    body: [
      "Hi {{FirstName}},",
      "",
      "I’ll keep this super brief so I don’t crowd your inbox—this will be my last note!",
      "",
      "One quick thing I forgot to mention: because StudySMART replaces separate tools for core academics (math, science, languages, essays) AND performing arts (band, orchestra, and choir in Music Studio), your Academic Dean and Performing Arts Chair can split the $299/month Founding Schools rate ($149.50/mo each) for unlimited building-wide access. Parents also get a short weekly report on what their kid studied, which tends to be the part families mention first.",
      "",
      "Your school code ({{SchoolCode}}) is still active whenever a few teachers at {{SchoolName}} want to give it a test run — enter it at {{SchoolsPartnerURL}} and it will show your 4 codes (Administration, Tech Department, Teacher, and Student). The 30 days start when the first code is activated.",
      "",
      "And if a minute is all you have, the teacher demo needs no sign-up: https://studysmart-tau.vercel.app/demo",
      "",
      "Thanks again for everything you do for your students!",
      "",
      "Sincerely,",
      "Aarav Khanna",
      "8th Grader & Founder, StudySMART",
    ].join("\n"),
  },
];

// ---------------------------------------------------------------------------
// Role-code emails — pilot activation + Stripe license welcome
// (Wave 8 Step 4, Dec 6 2026).
//
// When a school activates its 30-day pilot or buys a school license,
// it must receive all four of its school's custom access codes,
// labelled exactly:
//   Your School's Administration Code: {{AdminCode}}
//   Your School's Tech Department Code: {{TechCode}}
//   Your School's Teacher Code: {{TeacherCode}}
//   Your School's Student Code: {{StudentCode}}
// Codes are the shared format from lib/roleCodes.ts:
// {PREFIX}-{ROLE}-{4 digits}, ROLE = STUDENT / TEACHER / ADMIN /
// TECH (e.g. MENLO-STUDENT-7392), generated on pilot/subscription
// activation and stored in school_role_codes (migration 0037).
//
// These two templates are STORED, not sent — nothing sends them
// today:
//   - The pilot-activation email has no sender wired yet:
//     POST /api/outreach/pilot-activated only marks the tracker row
//     (campaign_status = pilot_activated, drip finished); it sends
//     no email (verified Dec 6). To send it, a sender must load the
//     school's four codes from school_role_codes, render this
//     template with roleCodes + the partner link, and call
//     sendOutreachEmail (lib/outreachMail.ts) — which needs
//     RESEND_API_KEY + OUTREACH_FROM_EMAIL set in Vercel (not set
//     today) and the demo video URL (OUTREACH_DEMO_VIDEO_URL, not
//     set; the template uses {{DemoVideoLine}}, so no video line
//     renders until the video exists).
//   - The Stripe welcome email has no sender wired yet either: the
//     webhook (app/api/checkout/webhook → lib/checkout.ts) grants
//     the plan and registers the school on
//     checkout.session.completed but sends no email (verified
//     Dec 6). To send it, the webhook handler (or a follow-up step
//     after checkout.session.completed) must fetch the four codes,
//     build {{PlanSummary}} from the Stripe price — e.g.
//     "$299/month — Founding Schools rate lock" — render this
//     template, and send it via sendOutreachEmail; same mail env
//     vars needed.
//   - Drip sends stay blocked as before: nothing goes out until the
//     founder's demo email is saved AND OUTREACH_DEMO_VIDEO_URL is
//     set AND the user clicks Start Campaign.
// Wave 47 (Dec 12): founder directive — every outreach email now
// carries the school's 4 pre-generated pilot codes (access_codes,
// migration 0078). The rest of the verbatim wording is unchanged;
// only the code block was added. The 30-day clock starts at first
// activation, never at send.
//
// MECHANISM (one, pinned by lib/outreach.test.ts): each template
// body is built by calling roleCodesBlock() with the four tag
// placeholders as values, so the four label lines are defined in
// exactly one place. renderDripTemplate substitutes the tags when
// all four codes are supplied. When ANY code is missing, the whole
// 4-code block is omitted: the renderer strips every line starting
// with one of the four labels (a partial block would mislead a
// school into thinking a role has no code), and a bare tag outside
// the block renders as "".
// ---------------------------------------------------------------------------

/** The four shared role codes for one school (lib/roleCodes.ts). */
export type RoleCodes = {
  admin?: string;
  tech?: string;
  teacher?: string;
  student?: string;
};

/** The exact label prefixes of the four role-code lines, in order:
 * Administration, Tech Department, Teacher, Student. */
export const ROLE_CODE_BLOCK_LABELS = [
  "Your School's Administration Code:",
  "Your School's Tech Department Code:",
  "Your School's Teacher Code:",
  "Your School's Student Code:",
] as const;

/**
 * The four labelled role-code lines, joined with newlines — or ""
 * when ANY of the four codes is missing/blank (all-or-nothing: a
 * partial block would mislead a school into thinking a role has no
 * code). Callers pass real codes; the two templates below pass the
 * {{AdminCode}} / {{TechCode}} / {{TeacherCode}} / {{StudentCode}}
 * tag placeholders, so the labels live in exactly one place.
 */
export function roleCodesBlock(codes: RoleCodes): string {
  const admin = codes.admin?.trim() || "";
  const tech = codes.tech?.trim() || "";
  const teacher = codes.teacher?.trim() || "";
  const student = codes.student?.trim() || "";
  if (!admin || !tech || !teacher || !student) return "";
  return [
    `${ROLE_CODE_BLOCK_LABELS[0]} ${admin}`,
    `${ROLE_CODE_BLOCK_LABELS[1]} ${tech}`,
    `${ROLE_CODE_BLOCK_LABELS[2]} ${teacher}`,
    `${ROLE_CODE_BLOCK_LABELS[3]} ${student}`,
  ].join("\n");
}

/** A role-code email: subject + body (no drip step — these are
 * one-off activation / purchase emails, not drip steps 1–3). */
export type RoleCodesEmailTemplate = {
  subject: string;
  body: string;
};

/**
 * The email a school receives when its 30-day pilot activates.
 * Congratulates the school by name, states the 30-day pilot for up
 * to 5 teachers, links the partner page, explains each role uses
 * its own code, then the 4-code block. The video line uses
 * {{DemoVideoLine}}: Email 1 inlines {{DemoVideoURL}} because the
 * drip engine holds step-1 sends until the video exists, so that
 * line is never rendered empty in a real send — but this email has
 * no sender/hold yet, so the whole line is omitted until the video
 * exists instead of rendering a dangling "Demo Video:" label.
 * Stored in outreach_templates as step 4 (migration 0040).
 */
export const PILOT_ACTIVATION_EMAIL_TEMPLATE: RoleCodesEmailTemplate = {
  subject: "Your StudySMART pilot is live — access codes for {{SchoolName}}",
  body: [
    "Hi {{FirstName}},",
    "",
    "Great news — your school's 30-day pilot of StudySMART is now active. Up to 5 teachers can try the full school version free for 30 days.",
    "",
    "Everyone at {{SchoolName}} signs in with their own role code. Each role has a different code, so please share each code only with the people in that role:",
    "",
    roleCodesBlock({
      admin: "{{AdminCode}}",
      tech: "{{TechCode}}",
      teacher: "{{TeacherCode}}",
      student: "{{StudentCode}}",
    }),
    "",
    "Activate and manage your pilot here: {{SchoolsPartnerURL}}",
    "{{DemoVideoLine}}",
    "",
    "Thanks for trying StudySMART — I would love to hear how your teachers get on.",
    "",
    "Best,",
    "Aarav Khanna",
    "Founder of StudySMART",
  ].join("\n"),
};

/**
 * The email a school receives when its license purchase completes
 * (Stripe checkout.session.completed). Same 4-code block with the
 * exact labels. The plan is stated only via {{PlanSummary}}, which
 * the caller builds from the Stripe price (e.g. "$299/month —
 * Founding Schools rate lock") — never a hardcoded price claim in
 * this template. Stored in outreach_templates as step 5
 * (migration 0040).
 */
export const STRIPE_WELCOME_EMAIL_TEMPLATE: RoleCodesEmailTemplate = {
  subject: "Welcome to StudySMART — access codes for {{SchoolName}}",
  body: [
    "Hi {{FirstName}},",
    "",
    "Thank you — {{SchoolName}}'s StudySMART school license is now active.",
    "",
    "Your plan: {{PlanSummary}}",
    "",
    "Everyone at {{SchoolName}} signs in with their own role code. Each role has a different code, so please share each code only with the people in that role:",
    "",
    roleCodesBlock({
      admin: "{{AdminCode}}",
      tech: "{{TechCode}}",
      teacher: "{{TeacherCode}}",
      student: "{{StudentCode}}",
    }),
    "",
    "Manage your school's access here: {{SchoolsPartnerURL}}",
    "{{DemoVideoLine}}",
    "",
    "Thanks for choosing StudySMART.",
    "",
    "Best,",
    "Aarav Khanna",
    "Founder of StudySMART",
  ].join("\n"),
};

export type DripRenderContext = {
  name: string;
  contact_email: string;
  contact_name?: string;
  first_name?: string;
  role?: string;
  vip_code?: string;
  /** Wave 73: the ONE school code the drip emails carry. */
  schoolCode?: string;
  /** The school's four shared role codes (Wave 8 Step 4). Still
   *  used by the step 4/5 activation/welcome templates; the drip
   *  emails no longer print them (Wave 73). */
  roleCodes?: RoleCodes;
  /** Plan summary for the Stripe welcome email, built by the caller
   * from the Stripe price — e.g. "$299/month — Founding Schools
   * rate lock". Never hardcoded in the template. */
  planSummary?: string;
};

// ---------------------------------------------------------------------------
// Role-code re-issue drafts (Wave 9 Item 3, Dec 6 2026).
//
// When a school admin regenerates the four shared codes
// (POST /api/school-admin/regenerate-role-codes), the new codes
// must go out with the same 4-code format as the activation /
// welcome emails above — so the route renders one of those two
// stored templates (step 4 pilot activation, step 5 Stripe
// welcome) as a DRAFT. The draft is STORED, never sent: sending
// still needs RESEND_API_KEY + OUTREACH_FROM_EMAIL (and the demo
// video URL for the video line), so until those exist the route
// returns the rendered draft and stores it in
// outreach_email_drafts (migration 0041) for the founder/admin to
// send later. Nothing here calls a sender.
// ---------------------------------------------------------------------------

/** Which stored template a re-issue draft uses: the Stripe welcome
 *  (step 5) once the school has a paid license, otherwise the
 *  pilot-activation email (step 4). */
export function roleCodesEmailStepForSubscription(
  subscriptionStatus: string | null | undefined,
): 4 | 5 {
  return subscriptionStatus === "active" ? 5 : 4;
}

/** The code-default template for a re-issue step — the same text
 *  migration 0040 stores. The route prefers the STORED row when
 *  it exists and falls back to this. */
export function roleCodesEmailTemplateForStep(
  step: 4 | 5,
): RoleCodesEmailTemplate {
  return step === 5
    ? STRIPE_WELCOME_EMAIL_TEMPLATE
    : PILOT_ACTIVATION_EMAIL_TEMPLATE;
}

export type RoleCodesDraftInput = {
  schoolName: string;
  contactEmail: string;
  contactName?: string;
  firstName?: string;
  roleCodes: RoleCodes;
  /** Built by the caller from the Stripe price when known; when
   *  omitted the "Your plan:" line is dropped by the renderer
   *  rather than rendered dangling (see renderDripTemplate). */
  planSummary?: string;
};

/**
 * Render a re-issued-codes draft email: subject + body with the
 * four labelled code lines, the partner link, and the video line
 * only when a demo video URL exists. Pure — no sending, no
 * storage. A missing code drops the whole 4-code block (the
 * renderer's all-or-nothing rule), so a draft with a partial
 * block can never be produced.
 */
export function buildRoleCodesEmailDraft(
  template: RoleCodesEmailTemplate,
  input: RoleCodesDraftInput,
): { subject: string; body: string } {
  return renderDripTemplate(template, {
    name: input.schoolName,
    contact_email: input.contactEmail,
    contact_name: input.contactName,
    first_name: input.firstName,
    roleCodes: input.roleCodes,
    planSummary: input.planSummary,
  });
}

/**
 * Fill template tags from a tracker row. Supported tags:
 * {{SchoolName}} {{ContactName}} {{FirstName}} (the stored
 * first_name, or the first word of the contact name when none is
 * stored) {{Role}} {{VIPCode}} {{DemoVideo}} (the video URL, or ""
 * until the video exists) {{DemoVideoURL}} (alias of {{DemoVideo}})
 * {{DemoVideoLine}} (the whole "Watch our walkthrough…" line, or ""
 * until the video exists) {{PartnerLink}} (the unlisted
 * /schools-partner URL) {{SchoolsPartnerURL}} (alias of
 * {{PartnerLink}}), plus the legacy {{school}} / {{name}} tags the
 * old templates used. Unknown tags are left untouched so a typo is
 * visible, never silently swallowed.
 *
 * Role-code tags (Wave 8 Step 4): {{AdminCode}} {{TechCode}}
 * {{TeacherCode}} {{StudentCode}} (from context.roleCodes) and
 * {{PlanSummary}} (from context.planSummary). RULE — never render a
 * fake or partial code block: when ANY of the four role codes is
 * missing/blank, the whole 4-code block is omitted — every line
 * starting with one of the four "Your School's … Code:" labels is
 * stripped from the rendered output. A bare role-code tag outside
 * the block renders as "" (it should not happen in our templates).
 * When the plan summary is missing, the "Your plan:" line is
 * likewise omitted rather than rendered dangling.
 */
export function renderDripTemplate(
  template: DripTemplate | RoleCodesEmailTemplate,
  school: DripRenderContext,
  opts?: { demoVideoUrl?: string; partnerLink?: string }
): { subject: string; body: string } {
  const contactName =
    school.contact_name?.trim() ||
    school.contact_email.split("@")[0] ||
    "";
  const firstName =
    school.first_name?.trim() || contactName.split(/\s+/)[0] || "";
  const video = opts?.demoVideoUrl ?? demoVideoUrl();
  const demoLine = video
    ? `Watch our ~3-minute teacher walkthrough here: ${video}`
    : "";
  const partner = opts?.partnerLink ?? partnerLink();
  // The four shared role codes (Wave 8 Step 4). All-or-nothing:
  // the block renders only when every code is present.
  const codes = {
    admin: school.roleCodes?.admin?.trim() || "",
    tech: school.roleCodes?.tech?.trim() || "",
    teacher: school.roleCodes?.teacher?.trim() || "",
    student: school.roleCodes?.student?.trim() || "",
  };
  const codesComplete =
    codes.admin !== "" &&
    codes.tech !== "" &&
    codes.teacher !== "" &&
    codes.student !== "";
  const planSummary = school.planSummary?.trim() || "";
  const schoolCode = school.schoolCode?.trim() || "";
  const stripIncompleteLines = (text: string): string => {
    let out = text;
    if (!codesComplete) {
      out = out
        .split("\n")
        .filter(
          (line) =>
            !ROLE_CODE_BLOCK_LABELS.some((label) =>
              line.trimStart().startsWith(label)
            ) &&
            !line.trimStart().startsWith("Your school's 4 role codes")
        )
        .join("\n");
    }
    if (!schoolCode) {
      // Never render a dangling "Your school code:" with nothing
      // after it — the send validator blocks blank school codes,
      // this only keeps previews honest.
      out = out
        .split("\n")
        .filter((line) => !line.trimStart().startsWith("Your school code:"))
        .join("\n");
    }
    if (!planSummary) {
      out = out
        .split("\n")
        .filter((line) => !line.trimStart().startsWith("Your plan:"))
        .join("\n");
    }
    // Stripping lines can leave runs of blank lines behind; collapse
    // them back to a single blank line, but only when something was
    // actually stripped, so untouched templates render byte-identical.
    if (out !== text) out = out.replace(/\n{3,}/g, "\n\n");
    return out;
  };
  const replace = (text: string): string =>
    stripIncompleteLines(text)
      .split("{{SchoolName}}")
      .join(school.name)
      .split("{{ContactName}}")
      .join(contactName)
      .split("{{FirstName}}")
      .join(firstName)
      .split("{{Role}}")
      .join(school.role?.trim() || "")
      .split("{{VIPCode}}")
      .join(school.vip_code?.trim() || "")
      .split("{{SchoolCode}}")
      .join(schoolCode)
      .split("{{AdminCode}}")
      .join(codes.admin)
      .split("{{TechCode}}")
      .join(codes.tech)
      .split("{{TeacherCode}}")
      .join(codes.teacher)
      .split("{{StudentCode}}")
      .join(codes.student)
      .split("{{PlanSummary}}")
      .join(planSummary)
      .split("{{DemoVideoLine}}")
      .join(demoLine)
      .split("{{DemoVideo}}")
      .join(video)
      .split("{{DemoVideoURL}}")
      .join(video)
      .split("{{PartnerLink}}")
      .join(partner)
      .split("{{SchoolsPartnerURL}}")
      .join(partner)
      .split("{{school}}")
      .join(school.name)
      .split("{{name}}")
      .join(contactName);
  return { subject: replace(template.subject), body: replace(template.body) };
}

/** The next drip step for a row, or null when the drip is finished. */
export function nextDripStep(dripStep: number): 1 | 2 | 3 | null {
  if (dripStep === 0) return 1;
  if (dripStep === 1) return 2;
  if (dripStep === 2) return 3;
  return null;
}

/**
 * Auto-stop guard (Dec 5, Wave 6) — the ONE rule that decides
 * whether a drip step may go out to a row, used both when the due
 * list is built AND re-checked fresh immediately before each send
 * (the drip route re-reads the row, because a reply or a VIP
 * redemption marked after the due list was built must still stop
 * the send). A step may send only when:
 * - the campaign is not terminal for the row (replied /
 *   pilot_activated / paid), AND
 * - no reply / pilot activation is stamped on the row even if the
 *   status somehow lags (belt and braces — the /replied and
 *   /pilot-activated endpoints set status + stamp together), AND
 * - the row is actually due that step (drip_step is the NEXT step
 *   to send: 0 → step 1, 1 → step 2, 2 → step 3).
 * A replied / activated contact therefore never gets step 2 or 3 —
 * the remaining follow-ups are cancelled, not just the current one.
 */
export function canSendDripStep(
  row: {
    campaign_status: CampaignStatus;
    drip_step: number;
    replied_at?: string | null;
    pilot_activated_at?: string | null;
  },
  step: 1 | 2 | 3
): boolean {
  if (isCampaignTerminal(row.campaign_status)) return false;
  if (row.replied_at || row.pilot_activated_at) return false;
  return nextDripStep(row.drip_step) === step;
}

/**
 * Is a row due a drip email right now? Due = the drip is not finished
 * and next_send_at is unset (never scheduled — send step 1 now) or in
 * the past. Rows with a future next_send_at are not due yet.
 */
export function isDripDue(
  row: { drip_step: number; next_send_at: string | null },
  now: Date = new Date()
): boolean {
  if (nextDripStep(row.drip_step) === null) return false;
  if (!row.next_send_at) return true;
  const at = new Date(row.next_send_at).getTime();
  if (Number.isNaN(at)) return true;
  return at <= now.getTime();
}

// ---------------------------------------------------------------------------
// CSV — the tracker export/import format. Columns are fixed and in this
// order: name, contact_email, domain, status, notes, drip_step,
// next_send_at. Quoting follows RFC 4180: fields containing a comma,
// quote, or newline are double-quoted, and a quote inside a field is
// doubled. The parser handles the same quoting back, so an export
// round-trips through an import.
// ---------------------------------------------------------------------------

export const OUTREACH_CSV_COLUMNS = [
  "name",
  "contact_email",
  "domain",
  "status",
  "notes",
  "drip_step",
  "next_send_at",
] as const;

function csvEscape(field: string): string {
  if (/[",\n\r]/.test(field)) return `"${field.split('"').join('""')}"`;
  return field;
}

/** Serialise tracker rows to CSV text (with header row). */
export function outreachToCsv(rows: OutreachSchool[]): string {
  const lines = [OUTREACH_CSV_COLUMNS.join(",")];
  for (const row of rows) {
    lines.push(
      [
        row.name,
        row.contact_email,
        row.domain,
        row.status,
        row.notes,
        String(row.drip_step),
        row.next_send_at ?? "",
      ]
        .map(csvEscape)
        .join(",")
    );
  }
  return lines.join("\r\n") + "\r\n";
}

export type CsvParseResult = {
  rows: OutreachSchoolInput[];
  errors: string[];
};

/**
 * Parse tracker CSV text. The header must match OUTREACH_CSV_COLUMNS
 * (extra columns are rejected; missing optional columns default:
 * status "contacted", notes "", drip_step 0, next_send_at null).
 * Rows with a missing name or contact_email, or an unknown status,
 * are skipped and reported in `errors` — never silently invented.
 * drip_step / next_send_at are import-only (export carries them);
 * imported rows start their drip from the given step.
 */
export function parseOutreachCsv(text: string): CsvParseResult {
  const rows: OutreachSchoolInput[] = [];
  const errors: string[] = [];

  // Split into records respecting quoted newlines (RFC 4180).
  const records: string[][] = [];
  let field = "";
  let record: string[] = [];
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      continue;
    }
    if (ch === ",") {
      record.push(field);
      field = "";
      continue;
    }
    if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      record.push(field);
      field = "";
      records.push(record);
      record = [];
      continue;
    }
    field += ch;
  }
  if (field.length > 0 || record.length > 0) {
    record.push(field);
    records.push(record);
  }

  const nonEmpty = records.filter((r) => r.some((c) => c.trim() !== ""));
  if (nonEmpty.length === 0) return { rows, errors };

  const header = nonEmpty[0].map((h) => h.trim().toLowerCase());
  const required = ["name", "contact_email"];
  for (const col of required) {
    if (!header.includes(col)) {
      errors.push(`CSV is missing the required "${col}" column.`);
    }
  }
  if (errors.length > 0) return { rows, errors };
  for (const col of header) {
    if (!(OUTREACH_CSV_COLUMNS as readonly string[]).includes(col)) {
      errors.push(`Unknown column "${col}" — expected: ${OUTREACH_CSV_COLUMNS.join(", ")}.`);
    }
  }
  if (errors.length > 0) return { rows, errors };

  const idx = (col: string): number => header.indexOf(col);
  for (let r = 1; r < nonEmpty.length; r++) {
    const rec = nonEmpty[r];
    const lineNo = r + 1;
    const get = (col: string): string => {
      const i = idx(col);
      return i >= 0 ? (rec[i] ?? "").trim() : "";
    };
    const name = get("name");
    const contactEmail = get("contact_email");
    if (!name || !contactEmail) {
      errors.push(`Line ${lineNo}: skipped — name and contact_email are both required.`);
      continue;
    }
    const statusRaw = get("status") || "contacted";
    if (!isOutreachStage(statusRaw)) {
      errors.push(
        `Line ${lineNo}: skipped — unknown status "${statusRaw}" (expected one of: ${OUTREACH_STAGES.join(", ")}).`
      );
      continue;
    }
    rows.push({
      name,
      contact_email: contactEmail,
      domain: get("domain"),
      status: statusRaw,
      notes: get("notes"),
    });
  }
  return { rows, errors };
}

/** Validate a new/edited tracker row before it is sent to the API. */
export function validateOutreachSchoolInput(
  input: Partial<OutreachSchoolInput>
): string | null {
  if (!input.name || !input.name.trim()) return "School name is required.";
  if (!input.contact_email || !input.contact_email.trim()) {
    return "Contact email is required.";
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.contact_email.trim())) {
    return "That contact email doesn't look like an email address.";
  }
  if (input.status !== undefined && !isOutreachStage(input.status)) {
    return `Unknown status — expected one of: ${OUTREACH_STAGES.join(", ")}.`;
  }
  // Role is the contact's EXACT title as published on the school's
  // site ("Director of Academic Technology", "Upper School Division
  // Head", …) — free text since the Dec 5 150-school import. The
  // OUTREACH_ROLES list is only the dashboard's quick-pick filter
  // set, not a validation gate: rejecting an exact title would
  // throw away a verified contact.
  if (
    input.timezone !== undefined &&
    input.timezone.trim() !== "" &&
    !isOutreachTimezone(input.timezone.trim())
  ) {
    return `Unknown time zone — expected one of: ${OUTREACH_TIMEZONES.join(", ")}.`;
  }
  if (
    input.region !== undefined &&
    input.region.trim() !== "" &&
    !isOutreachRegion(input.region.trim())
  ) {
    return `Unknown region — expected one of: ${OUTREACH_REGIONS.join(", ")}.`;
  }
  if (input.campaign_status !== undefined && !isCampaignStatus(input.campaign_status)) {
    return "Unknown campaign status.";
  }
  return null;
}

// ---------------------------------------------------------------------------
// Campaign CSV — the bulk-import format for the founder's school list.
// Columns (all but school_name/email optional):
// school_name, city, state, contact_name, first_name, role, email,
// timezone, region, vip_code, campaign_status, source_url.
// - role is the contact's EXACT title as published on the school's
//   site (free text — "Director of Academic Technology", not the
//   dashboard's 5-value quick-pick list).
// - campaign_status accepts the stored value ("ready_template") or
//   the human label ("Ready (Waiting for Email Template)"); when
//   the column is absent the row starts as "queued" (the schools
//   route default).
// - first_name defaults to the first word of contact_name when
//   blank; source_url is the directory page the email was found on
//   (audit trail, never sent anywhere).
// Rows are deduplicated by email in the API route (and again at send
// time) — this parser only reports malformed rows. A pasted block of
// rows uses the same format, so the dashboard's paste box and its
// file picker share this one parser.
// ---------------------------------------------------------------------------

export const CAMPAIGN_CSV_COLUMNS = [
  "school_name",
  "city",
  "state",
  "contact_name",
  "first_name",
  "role",
  "email",
  "timezone",
  "region",
  "vip_code",
  "campaign_status",
  "source_url",
] as const;

export type CampaignCsvRow = {
  name: string;
  city: string;
  state: string;
  contact_name: string;
  first_name: string;
  role: string;
  contact_email: string;
  timezone: OutreachTimezone;
  region: OutreachRegion | "";
  vip_code: string;
  campaign_status: CampaignStatus | "";
  source_url: string;
};

export type CampaignCsvParseResult = {
  rows: CampaignCsvRow[];
  errors: string[];
};

/** Split CSV text into records, respecting RFC 4180 quoting. Shared by both parsers. */
export function splitCsvRecords(text: string): string[][] {
  const records: string[][] = [];
  let field = "";
  let record: string[] = [];
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      continue;
    }
    if (ch === ",") {
      record.push(field);
      field = "";
      continue;
    }
    if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      record.push(field);
      field = "";
      records.push(record);
      record = [];
      continue;
    }
    field += ch;
  }
  if (field.length > 0 || record.length > 0) {
    record.push(field);
    records.push(record);
  }
  return records.filter((r) => r.some((c) => c.trim() !== ""));
}

/**
 * Parse campaign CSV/pasted rows. The header must include
 * school_name and email (either may also be spelled "name" /
 * "contact_email" — the tracker export's names are accepted too).
 * Rows with a missing school name or email, an unknown time zone /
 * region / campaign status, are skipped and reported — never
 * silently invented. Region is derived from the state when the
 * column is blank; time zone defaults to EST when blank. Role is
 * free text (the exact published title); first_name defaults to
 * the first word of contact_name.
 */
export function parseCampaignCsv(text: string): CampaignCsvParseResult {
  const rows: CampaignCsvRow[] = [];
  const errors: string[] = [];
  const records = splitCsvRecords(text);
  if (records.length === 0) return { rows, errors };
  const header = records[0].map((h) => h.trim().toLowerCase());
  const nameCol = header.includes("school_name")
    ? "school_name"
    : header.includes("name")
      ? "name"
      : null;
  const emailCol = header.includes("email")
    ? "email"
    : header.includes("contact_email")
      ? "contact_email"
      : null;
  if (!nameCol) errors.push('CSV is missing the required "school_name" column.');
  if (!emailCol) errors.push('CSV is missing the required "email" column.');
  if (errors.length > 0) return { rows, errors };
  for (const col of header) {
    if (
      !(CAMPAIGN_CSV_COLUMNS as readonly string[]).includes(col) &&
      col !== "name" &&
      col !== "contact_email"
    ) {
      errors.push(`Unknown column "${col}" — expected: ${CAMPAIGN_CSV_COLUMNS.join(", ")}.`);
    }
  }
  if (errors.length > 0) return { rows, errors };
  const idx = (col: string): number => header.indexOf(col);
  const seen = new Set<string>();
  for (let r = 1; r < records.length; r++) {
    const rec = records[r];
    const lineNo = r + 1;
    const get = (col: string): string => {
      const i = idx(col);
      return i >= 0 ? (rec[i] ?? "").trim() : "";
    };
    const name = get(nameCol as string);
    const email = get(emailCol as string);
    if (!name || !email) {
      errors.push(`Line ${lineNo}: skipped — school_name and email are both required.`);
      continue;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      errors.push(`Line ${lineNo}: skipped — "${email}" doesn't look like an email address.`);
      continue;
    }
    const emailKey = email.toLowerCase();
    if (seen.has(emailKey)) {
      errors.push(`Line ${lineNo}: skipped — "${email}" already appears in this import.`);
      continue;
    }
    seen.add(emailKey);
    // Role is the exact published title — any non-empty string is
    // accepted (free text since the Dec 5 150-school import).
    const roleRaw = get("role");
    const contactName = get("contact_name");
    const firstNameRaw = get("first_name");
    const statusRaw = get("campaign_status");
    let campaignStatus: CampaignStatus | "" = "";
    if (statusRaw !== "") {
      const mapped = campaignStatusFromValue(statusRaw);
      if (!mapped) {
        errors.push(
          `Line ${lineNo}: skipped — unknown campaign status "${statusRaw}" (expected one of: ${CAMPAIGN_STATUSES.join(", ")}).`
        );
        continue;
      }
      campaignStatus = mapped;
    }
    const tzRaw = get("timezone") || "EST";
    if (!isOutreachTimezone(tzRaw)) {
      errors.push(
        `Line ${lineNo}: skipped — unknown time zone "${tzRaw}" (expected one of: ${OUTREACH_TIMEZONES.join(", ")}).`
      );
      continue;
    }
    const regionRaw = get("region");
    const region =
      regionRaw !== ""
        ? isOutreachRegion(regionRaw)
          ? (regionRaw as OutreachRegion)
          : null
        : regionForState(get("state"));
    if (region === null) {
      errors.push(
        `Line ${lineNo}: skipped — unknown region "${regionRaw}" (expected one of: ${OUTREACH_REGIONS.join(", ")}).`
      );
      continue;
    }
    rows.push({
      name,
      city: get("city"),
      state: get("state"),
      contact_name: contactName,
      first_name: firstNameRaw || contactName.split(/\s+/)[0] || "",
      role: roleRaw,
      contact_email: email,
      timezone: tzRaw as OutreachTimezone,
      region,
      vip_code: get("vip_code"),
      campaign_status: campaignStatus,
      source_url: get("source_url"),
    });
  }
  return { rows, errors };
}
