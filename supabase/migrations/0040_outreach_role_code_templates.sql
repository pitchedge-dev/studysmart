-- StudySMART — Outreach role-code email templates: pilot activation
-- (step 4) and Stripe license welcome (step 5), Wave 8 Step 4,
-- Dec 6 2026.
-- Apply in the Supabase SQL editor after 0039. NOT applied live by the
-- agent — the parent applies it.
--
-- WARNING — READ BEFORE APPLYING: outreach_templates currently holds
-- only steps 1-3 (migration 0031 check constraint), and two readers
-- assume exactly three rows: app/api/outreach/templates/route.ts GET
-- (data.length !== 3 falls back to the repo defaults, saved false)
-- and loadSavedTemplates in lib/outreachServer.ts
-- (validDripTemplates requires exactly steps 1-3). Until those
-- readers filter to steps 1-3, applying this migration makes the drip
-- engine report no saved templates, and its no-template guard then
-- blocks every drip send. Apply this migration ONLY together with (or
-- after) that reader follow-up. The templates themselves are stored,
-- not sent: no sender calls them yet (see the header comment above
-- PILOT_ACTIVATION_EMAIL_TEMPLATE in lib/outreach.ts).
--
-- Step 4 is the pilot-activation email a school receives when its
-- 30-day pilot activates; step 5 is the Stripe license welcome email
-- a school receives when its license purchase completes. Both carry
-- the four school role-code lines with the exact labels from
-- roleCodesBlock in lib/outreach.ts. The stored bodies must stay
-- byte-identical to the code templates; the test in
-- lib/outreach.test.ts reads this file and compares them.
-- Re-running is safe (on conflict updates the same rows).
--
-- NOTE: the bodies contain straight apostrophes, escaped as '' per
-- SQL rules — the stored values have plain single apostrophes,
-- identical to the code defaults. Em-dashes need no escaping.
-- The CHECK constraint below is the one migration 0031 created
-- inline on the step column (Postgres auto-name
-- outreach_templates_step_check); the drop is guarded with IF EXISTS.

alter table public.outreach_templates drop constraint if exists outreach_templates_step_check;
alter table public.outreach_templates add constraint outreach_templates_step_check check (step in (1, 2, 3, 4, 5));

insert into public.outreach_templates (step, subject, body, updated_at)
values (
  4,
  'Your StudySMART pilot is live — access codes for {{SchoolName}}',
  'Hi {{FirstName}},

Great news — your school''s 30-day pilot of StudySMART is now active. Up to 5 teachers can try the full school version free for 30 days.

Everyone at {{SchoolName}} signs in with their own role code. Each role has a different code, so please share each code only with the people in that role:

Your School''s Administration Code: {{AdminCode}}
Your School''s Tech Department Code: {{TechCode}}
Your School''s Teacher Code: {{TeacherCode}}
Your School''s Student Code: {{StudentCode}}

Activate and manage your pilot here: {{SchoolsPartnerURL}}
{{DemoVideoLine}}

Thanks for trying StudySMART — I would love to hear how your teachers get on.

Best,
Aarav Khanna
Founder of StudySMART',
  now()
),
(
  5,
  'Welcome to StudySMART — access codes for {{SchoolName}}',
  'Hi {{FirstName}},

Thank you — {{SchoolName}}''s StudySMART school license is now active.

Your plan: {{PlanSummary}}

Everyone at {{SchoolName}} signs in with their own role code. Each role has a different code, so please share each code only with the people in that role:

Your School''s Administration Code: {{AdminCode}}
Your School''s Tech Department Code: {{TechCode}}
Your School''s Teacher Code: {{TeacherCode}}
Your School''s Student Code: {{StudentCode}}

Manage your school''s access here: {{SchoolsPartnerURL}}
{{DemoVideoLine}}

Thanks for choosing StudySMART.

Best,
Aarav Khanna
Founder of StudySMART',
  now()
)
on conflict (step) do update set
  subject = excluded.subject,
  body = excluded.body,
  updated_at = now();
