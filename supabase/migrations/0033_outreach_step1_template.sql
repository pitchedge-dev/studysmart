-- StudySMART — Outreach step-1 template: the founder's exact Email 1 (Dec 5 2026).
-- Apply in the Supabase SQL editor after 0032. NOT applied live by the
-- agent — the parent applies it.
--
-- Upserts ONLY step 1 of outreach_templates (step is the primary key,
-- migration 0031) with the founder's exact wording, so the stored
-- template agrees with the DRIP_TEMPLATES code default in
-- lib/outreach.ts. Steps 2 and 3 are left untouched. Re-running is
-- safe (on conflict updates the same row).
--
-- NOTE: the body contains apostrophes, escaped as '' per SQL rules —
-- the stored value has plain single apostrophes, identical to the
-- code default.

insert into public.outreach_templates (step, subject, body, updated_at)
values (
  1,
  'Built by an 8th grader: The only study subscription {{SchoolName}} will ever need',
  'Dear {{FirstName}},

I am Aarav Khanna, a current 8th grader at The Rivers School and the founder of StudySMART. It''s difficult to study, I know that; but what''s even more difficult is motivating students to study properly.

In an AI-dominated world where innovation will be rewarded in the future, schools are left stuck: they could buy a Gemini subscription to help students grasp new concepts, which in moments of stress becomes a cheating resource; they could buy a Quizlet subscription to help students practice, which raises student data concerns; or they could buy a Duolingo subscription to practice a language, which doesn''t follow the school''s given curriculum. Students'' brains are still developing, and when a great school like {{SchoolName}} provides resources that weren''t built for real classroom integrity, it holds back their potential.

That''s why I built StudySMART. At first it was just a resource to generate reliable study guides for me and my friends, until I realized this is a nationwide issue:
• Battle Arena: Generates unique review games based on student or teacher notes, similar to Gimkit or Kahoot.
• Homework Help: Completely eliminates the need for mainstream AI chatbots that are often used for cheating.
• Mathematical & Graphing Calculator: Provides proper online calculation and graphing, eliminating external subscriptions like Desmos.
• Music Studio: Motivates students to practice with warmups, note-by-note and camera positioning breakdowns, and an AI evaluation that grades them out of 100 across all of the most important categories.

In addition to that, we have many more features on the student version of the site, such as:
• Explainer videos
• Flashcards
• Printable Notability worksheets
• 60-Second Brain Dumps
• Graded final tests
• Foreign language roleplay practice
• Day-by-day countdown study schedules
• Built-in Pomodoro focus timers
• Focus-enhancing design themes

That''s when I realized an issue: the site had reached a level of depth where students were spending serious time on it, and it would be a major inconvenience if teachers and the school couldn''t monitor and guide their work.

So I built a separate version of the site for teachers, routed automatically based on the account type created at sign-up. Teachers get full tracking of student understanding so they can dedicate class time to weak spots, reach out directly, or assign study guides with due dates under the student Task section. I also built a big red "Activate Study Mode" button that prevents students from leaving the tab or using AI hints and calculators during tests or quizzes, an online schedule calendar synced with future class blocks, and a drag-and-drop Assignment Builder so teachers can easily design custom worksheets—plus:
• A specialized math, science, and language symbol keyboard for creating equations and accents effortlessly
• A 3-Level Class Splitter that turns one study guide into Foundational, Grade-Level, and Honors versions in one click
• Automatic AI follow-up practice generated specifically around the concepts a student is struggling with most
• Direct inline feedback, emoji reactions, and 1-on-1 question threads with students
• A "Silent Help" button so shy students can quietly alert their teacher during class without raising their hand
• 5-minute QR code Bell-Ringer warmups and 3-minute Exit Tickets
• Teacher-to-teacher Staff Lounge chat to share study kits and coordinate exam dates across departments
• 1-click gradebook CSV exports for Canvas, PowerSchool, and Google Classroom

I am emailing to pitch StudySMART as the only subscription {{SchoolName}} will ever need. We are currently offering a free 30-day test run for up to 5 teachers—I hope you will use the school code below and have a few of your teachers test it out before making a decision:

Your School''s 30-Day VIP Pilot Code: {{VIPCode}}
Private School Partner & Activation Page: {{SchoolsPartnerURL}}
Full Walkthrough Demo Video: {{DemoVideoURL}}

After your 30-day pilot, if you choose to continue, our Founding Schools rate is $299 a month (or $2,999 a year) for unlimited school-wide access.

The only subscription your school will ever need.
StudySMART

Sincerely,
Aarav Khanna
Founder of StudySMART',
  now()
)
on conflict (step) do update set
  subject = excluded.subject,
  body = excluded.body,
  updated_at = now();
