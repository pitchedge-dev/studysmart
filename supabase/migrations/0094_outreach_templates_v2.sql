-- StudySMART — Outreach templates v2 (Wave 67, Dec 26 2026).
-- Aarav: "Update email to schools in same style mentioning new
-- features. Don't make it sound AI. Use the same tone and idea we
-- were and build off of paragraphs."
-- Same structure/subjects/voice as the Dec 5 emails (0033 + 0036),
-- new features woven into the existing paragraphs: AI Video/AI Text
-- Homework Help, Arena coins/shop, Music instrument onboarding,
-- Memorization mode, Your Path, Browse library, parent weekly
-- report, teacher demo (no sign-up), What's New + newsletter.
-- Upserts steps 1-3 of outreach_templates so stored wording matches
-- DRIP_TEMPLATES in lib/outreach.ts. NOTHING SENDS from this
-- migration; campaign still launches Jan 12 2027 only with domain +
-- Start click + sender configured. Re-running is safe.

insert into public.outreach_templates (step, subject, body, updated_at)
values
  (1,
  'Built by an 8th grader: The only study subscription {{SchoolName}} will ever need',
  'Dear {{FirstName}},

I am Aarav Khanna, a current 8th grader at The Rivers School and the founder of StudySMART. It''s difficult to study, I know that; but what''s even more difficult is motivating students to study properly.

In an AI-dominated world where innovation will be rewarded in the future, schools are left stuck: they could buy a Gemini subscription to help students grasp new concepts, which in moments of stress becomes a cheating resource; they could buy a Quizlet subscription to help students practice, which raises student data concerns; or they could buy a Duolingo subscription to practice a language, which doesn''t follow the school''s given curriculum. Students'' brains are still developing, and when a great school like {{SchoolName}} provides resources that weren''t built for real classroom integrity, it holds back their potential.

That''s why I built StudySMART. At first it was just a resource to generate reliable study guides for me and my friends, until I realized this is a nationwide issue:
• Battle Arena: Generates unique review games based on student or teacher notes, similar to Gimkit or Kahoot. Students earn coins for right answers and spend them in a shop between questions, so they actually want to keep going.
• Homework Help: Completely eliminates the need for mainstream AI chatbots that are often used for cheating. Students can talk it through face to face on AI Video or type it in AI Text Assistance. Either way it hints first and never just hands over the answer.
• Mathematical & Graphing Calculator: Provides proper online calculation and graphing, eliminating external subscriptions like Desmos.
• Music Studio: Motivates students to practice with warmups, note-by-note and camera positioning breakdowns, and an AI evaluation that grades them out of 100 across all of the most important categories. It asks each student their instrument and experience level first, then adjusts everything to match.

In addition to that, we have many more features on the student version of the site, such as:
• Explainer videos, flashcards, and a Browse library of shared guides
• A Memorization mode inside guide creation, for when a student has to actually remember it
• Your Path, a map of exactly what a student has mastered and what keeps tripping them up
• Printable Notability worksheets
• 60-Second Brain Dumps
• Graded final tests
• Foreign language roleplay practice
• Day-by-day countdown study schedules
• Built-in Pomodoro focus timers
• Focus-enhancing design themes

That''s when I realized an issue: the site had reached a level of depth where students were spending serious time on it, and it would be a major inconvenience if teachers and the school couldn''t monitor and guide their work.

So I built a separate version of the site for teachers, routed automatically based on the account type created at sign-up. Teachers get full tracking of student understanding, so they can dedicate class time to weak spots, reach out directly, or assign study guides with due dates under the student Task section. Parents get a short weekly report too, so they see what their kid actually studied. I also built a big red "Activate Study Mode" button that prevents students from leaving the tab or using AI hints and calculators during tests or quizzes, an online schedule calendar synced with future class blocks, and a drag-and-drop Assignment Builder so teachers can easily design custom worksheets—plus:
• A specialized math, science, and language symbol keyboard for creating equations and accents effortlessly
• A 3-Level Class Splitter that turns one study guide into Foundational, Grade-Level, and Honors versions in one click
• Automatic AI follow-up practice generated specifically around the concepts a student is struggling with most
• Direct inline feedback, emoji reactions, and 1-on-1 question threads with students
• A "Silent Help" button so shy students can quietly alert their teacher during class without raising their hand
• 5-minute QR code Bell-Ringer warmups and 3-minute Exit Tickets
• Teacher-to-teacher Staff Lounge chat to share study kits and coordinate exam dates across departments
• 1-click gradebook CSV exports for Canvas, PowerSchool, and Google Classroom

There is also a teacher demo you can click through in about a minute, no sign-up: https://studysmart-tau.vercel.app/demo

I am emailing to pitch StudySMART as the only subscription {{SchoolName}} will ever need. We are currently offering a free 30-day test run for up to 5 teachers—I hope you will use the school code below and have a few of your teachers test it out before making a decision. New features go on our What''s New page, with a short newsletter when something big goes live:

Your School''s 30-Day VIP Pilot Code: {{VIPCode}}
Your school''s 4 role codes (each person uses their own — the 30 days start when the first code is activated):
Your School''s Administration Code: {{AdminCode}}
Your School''s Tech Department Code: {{TechCode}}
Your School''s Teacher Code: {{TeacherCode}}
Your School''s Student Code: {{StudentCode}}
Private School Partner & Activation Page: {{SchoolsPartnerURL}}
Full Walkthrough Demo Video: {{DemoVideoURL}}

After your 30-day pilot, if you choose to continue, our Founding Schools rate is $299 a month (or $2,999 a year) for unlimited school-wide access.

The only subscription your school will ever need.
StudySMART

Sincerely,
Aarav Khanna
Founder of StudySMART',
  now()),
  (2,
  'Re: Built by an 8th grader: The only study subscription {{SchoolName}} will ever need',
  'Hi {{FirstName}},

Just floating this back up to the top of your inbox in case it got buried during a busy school week!

As an 8th grader building StudySMART, I’d genuinely love for a few teachers at {{SchoolName}} to test it out completely free for 30 days—including our anti-cheat "Activate Study Mode" tab-lock, the drag-and-drop Assignment Builder, and Music Studio. Since I first wrote, Homework Help also got an AI Video mode where students talk a problem through face to face (hints first, never just the answer), and Battle Arena students now earn coins and spend them in a shop between questions.

Whenever you have 2 minutes, you can watch the full walkthrough video here: {{DemoVideoURL}}

Or skip the video and click through the teacher demo yourself, no sign-up: https://studysmart-tau.vercel.app/demo

Or activate your school''s free 30-day pilot right away at {{SchoolsPartnerURL}} using code: {{VIPCode}}

Your school''s 4 role codes (the 30 days start when the first code is activated):
Your School''s Administration Code: {{AdminCode}}
Your School''s Tech Department Code: {{TechCode}}
Your School''s Teacher Code: {{TeacherCode}}
Your School''s Student Code: {{StudentCode}}

Let me know what you think!

Best,
Aarav Khanna
Founder of StudySMART',
  now()),
  (3,
  'Re: Built by an 8th grader: The only study subscription {{SchoolName}} will ever need',
  'Hi {{FirstName}},

I’ll keep this super brief so I don’t crowd your inbox—this will be my last note!

One quick thing I forgot to mention: because StudySMART replaces separate tools for core academics (math, science, languages, essays) AND performing arts (band, orchestra, and choir in Music Studio), your Academic Dean and Performing Arts Chair can split the $299/month Founding Schools rate ($149.50/mo each) for unlimited building-wide access. Parents also get a short weekly report on what their kid studied, which tends to be the part families mention first.

Your free 30-day pilot code ({{VIPCode}}) is still active whenever a few teachers at {{SchoolName}} want to give it a test run: {{SchoolsPartnerURL}}

And if a minute is all you have, the teacher demo needs no sign-up: https://studysmart-tau.vercel.app/demo

Your school''s 4 role codes (the 30 days start when the first code is activated):
Your School''s Administration Code: {{AdminCode}}
Your School''s Tech Department Code: {{TechCode}}
Your School''s Teacher Code: {{TeacherCode}}
Your School''s Student Code: {{StudentCode}}

Thanks again for everything you do for your students!

Sincerely,
Aarav Khanna
8th Grader & Founder, StudySMART',
  now())
on conflict (step) do update
  set subject = excluded.subject,
      body = excluded.body,
      updated_at = excluded.updated_at;
