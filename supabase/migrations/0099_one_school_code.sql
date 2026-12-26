-- StudySMART — Wave 73: ONE school code (Dec 26 2026 night).
-- Aarav: instead of sending schools 4 codes, send ONE school code;
-- entering it on /schools-partner reveals the 4 designated codes
-- (Administration / Tech Department / Teacher / Student).
--
-- 1. access_codes gains type 'school': SCHOOL-{SLUG}-{8 random}
--    (lib/schoolCode.ts), sharing the pilot set's set_id. The old
--    VIP code is deterministic/guessable (MENLO-VIP30) so it is
--    NOT reused as the reveal key. Existing 4 codes keep working;
--    ensurePilotSet backfills a school code per existing set.
-- 2. school_code_reveals: audit log for reveal attempts (IP hashed).
-- 3. redeem_access_code explicitly rejects type 'school' (it is
--    not a role code; without this the else-branch would mint a
--    'child' redemption).
-- 4. Outreach templates v3: emails carry ONE {{SchoolCode}}.
--    NEEDS AARAV RE-APPROVAL (he approved v2 Dec 26; full v3 text
--    in hidden_files/outreach-emails-v3-2026-12-26.md). Nothing
--    sends from this migration; Jan 12 gates unchanged.
-- Parent applies in Supabase SQL editor. Re-running is safe.

alter table public.access_codes
  drop constraint if exists access_codes_type_check;
alter table public.access_codes
  add constraint access_codes_type_check check (type in
    ('stu','tch','adm','tech','sch','fam-par','fam-kid','school'));

drop index if exists public.access_codes_pilot_unique;
create unique index if not exists access_codes_pilot_unique
  on public.access_codes (lower(school_name), type)
  where type in ('stu','tch','adm','tech','school')
    and status in ('active','paid');

create table if not exists public.school_code_reveals (
  id uuid primary key default gen_random_uuid(),
  school_name text,
  success boolean not null,
  ip_hash text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists school_code_reveals_created_idx
  on public.school_code_reveals (created_at desc);
alter table public.school_code_reveals enable row level security;
revoke all on public.school_code_reveals from anon, authenticated;
grant select, insert on public.school_code_reveals to service_role;

-- redeem_access_code: identical to migration 0078 plus the
-- type='school' rejection right after the revoked check.
create or replace function public.redeem_access_code(p_code text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_code text := upper(btrim(coalesce(p_code, '')));
  c public.access_codes%rowtype;
  v_role text;
  v_count int;
  v_already boolean;
  v_school_id uuid;
  v_domain text;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'not-signed-in');
  end if;
  select * into c from public.access_codes where code = v_code for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-recognised');
  end if;
  if c.status = 'revoked' then
    return jsonb_build_object('ok', false, 'reason', 'revoked');
  end if;
  if c.type = 'school' then
    return jsonb_build_object('ok', false, 'reason', 'school-code',
      'school_name', c.school_name);
  end if;
  -- Check-on-redeem expiry: exact 30-day boundary, paid never expires.
  if c.status <> 'paid' and c.expires_at is not null and now() >= c.expires_at then
    update public.access_codes set status = 'expired', updated_at = now()
      where set_id is not distinct from c.set_id
        and (c.set_id is not null or id = c.id) and status = 'active';
    return jsonb_build_object('ok', false, 'reason', 'pilot-expired',
      'school_name', c.school_name, 'expires_at', c.expires_at);
  end if;
  if c.status = 'expired' then
    return jsonb_build_object('ok', false, 'reason', 'pilot-expired',
      'school_name', c.school_name, 'expires_at', c.expires_at);
  end if;

  v_role := case c.type
    when 'stu' then 'student' when 'tch' then 'teacher'
    when 'adm' then 'administration' when 'tech' then 'tech_department'
    when 'sch' then 'student' when 'fam-par' then 'parent'
    else 'child' end;

  select exists(select 1 from public.code_redemptions
    where code_id = c.id and user_id = v_uid) into v_already;

  if not v_already and c.max_redemptions is not null
     and not (c.type = 'tch' and c.status = 'paid') then
    select count(*) into v_count from public.code_redemptions
      where code_id = c.id;
    if v_count >= c.max_redemptions then
      return jsonb_build_object('ok', false,
        'reason', case when c.type = 'sch' then 'code-already-used'
                       else 'seat-cap-reached' end,
        'school_name', c.school_name);
    end if;
  end if;

  -- First activation of ANY pilot code starts the synced 30 days.
  if c.type in ('stu','tch','adm','tech') and c.activated_at is null
     and c.status = 'active' then
    update public.access_codes
      set activated_at = now(),
          expires_at = now() + interval '30 days',
          updated_at = now()
      where set_id = c.set_id and status = 'active';
    select * into c from public.access_codes where id = c.id;
  end if;

  -- Outreach pilot sets pre-date a schools row: create/link it on
  -- first redeem (domain from metadata; never hijack another name's
  -- domain — on conflict reuse that school).
  v_school_id := c.school_id;
  if v_school_id is null and c.type in ('stu','tch','adm','tech') then
    v_domain := lower(nullif(btrim(coalesce(c.metadata->>'domain','')), ''));
    if v_domain is not null and c.school_name is not null then
      insert into public.schools (name, domain, subscription_status,
        pilot_redeemed_at)
      values (c.school_name, v_domain, 'pilot', now())
      on conflict (domain) do update
        set pilot_redeemed_at = coalesce(public.schools.pilot_redeemed_at, now())
      returning id into v_school_id;
      update public.access_codes set school_id = v_school_id,
        updated_at = now() where set_id = c.set_id;
    end if;
  end if;

  insert into public.code_redemptions (code_id, user_id, role)
  values (c.id, v_uid, v_role)
  on conflict (code_id, user_id) do nothing;

  return jsonb_build_object('ok', true, 'type', c.type, 'role', v_role,
    'school_id', v_school_id, 'school_name', c.school_name,
    'expires_at', c.expires_at, 'already_linked', v_already);
end;
$$;
grant execute on function public.redeem_access_code(text) to authenticated;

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

Your school code: {{SchoolCode}}
That''s the only code you need from me. Enter it on our school page and it will show your school''s 4 codes — Administration, Tech Department, Teacher, and Student — so each person can sign up with the right one. Your 30 days don''t start until the first of those codes is activated, so there''s no rush to use it today:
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

Or activate your school''s free 30-day pilot right away at {{SchoolsPartnerURL}} — just enter your school code there: {{SchoolCode}}

It will show your 4 codes (Administration, Tech Department, Teacher, and Student) for everyone to sign up with. The 30 days start when the first code is activated, not when you look at them.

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

Your school code ({{SchoolCode}}) is still active whenever a few teachers at {{SchoolName}} want to give it a test run — enter it at {{SchoolsPartnerURL}} and it will show your 4 codes (Administration, Tech Department, Teacher, and Student). The 30 days start when the first code is activated.

And if a minute is all you have, the teacher demo needs no sign-up: https://studysmart-tau.vercel.app/demo

Thanks again for everything you do for your students!

Sincerely,
Aarav Khanna
8th Grader & Founder, StudySMART',
  now())
on conflict (step) do update
  set subject = excluded.subject,
      body = excluded.body,
      updated_at = excluded.updated_at;

notify pgrst, 'reload schema';
