-- StudySMART — Outreach step-2 and step-3 templates: the founder's
-- exact Email 2 (Day 4 bump) and Email 3 (Day 9 final follow-up),
-- Dec 5 2026 (Wave 6).
-- Apply in the Supabase SQL editor after 0035. NOT applied live by the
-- agent — the parent applies it.
--
-- Upserts ONLY steps 2 and 3 of outreach_templates (step is the
-- primary key, migration 0031) with the founder's exact wording, so
-- the stored templates agree with the DRIP_TEMPLATES code defaults
-- in lib/outreach.ts. Step 1 is left untouched (migration 0033).
-- Re-running is safe (on conflict updates the same rows).
--
-- NOTE: the bodies contain one straight apostrophe ("school's"),
-- escaped as '' per SQL rules — the stored value has a plain single
-- apostrophe, identical to the code default. The curly apostrophes
-- (I’d, don’t, I’ll) and em-dashes need no escaping.

insert into public.outreach_templates (step, subject, body, updated_at)
values (
  2,
  'Re: Built by an 8th grader: The only study subscription {{SchoolName}} will ever need',
  'Hi {{FirstName}},

Just floating this back up to the top of your inbox in case it got buried during a busy school week!

As an 8th grader building StudySMART, I’d genuinely love for a few teachers at {{SchoolName}} to test it out completely free for 30 days—including our anti-cheat "Activate Study Mode" tab-lock, the drag-and-drop Assignment Builder, and Music Studio.

Whenever you have 2 minutes, you can watch the full walkthrough video here: {{DemoVideoURL}}

Or activate your school''s free 30-day pilot right away at {{SchoolsPartnerURL}} using code: {{VIPCode}}

Let me know what you think!

Best,
Aarav Khanna
Founder of StudySMART',
  now()
),
(
  3,
  'Re: Built by an 8th grader: The only study subscription {{SchoolName}} will ever need',
  'Hi {{FirstName}},

I’ll keep this super brief so I don’t crowd your inbox—this will be my last note!

One quick thing I forgot to mention: because StudySMART replaces separate tools for core academics (math, science, languages, essays) AND performing arts (band, orchestra, and choir in Music Studio), your Academic Dean and Performing Arts Chair can split the $299/month Founding Schools rate ($149.50/mo each) for unlimited building-wide access.

Your free 30-day pilot code ({{VIPCode}}) is still active whenever a few teachers at {{SchoolName}} want to give it a test run: {{SchoolsPartnerURL}}

Thanks again for everything you do for your students!

Sincerely,
Aarav Khanna
8th Grader & Founder, StudySMART',
  now()
)
on conflict (step) do update set
  subject = excluded.subject,
  body = excluded.body,
  updated_at = now();
