# Achievement rewards — owner guide

When a business donates a free item, voucher, or code, it becomes a
reward a student can choose after earning an achievement (food,
experience, video games, or more). This guide is for the site owner
only — it is not shown in the app, and there is no public admin page.

## First: apply the migration

Rewards cannot go live until `supabase/migrations/0011_rewards.sql`
is applied in the Supabase SQL editor (project "studysmart"). Until
then the Achievements view honestly says "Rewards aren't ready yet"
and no reward can be claimed. The dashboard login is currently
blocked, so this step is still owed.

## Security rules (do not skip these)

- Codes live ONLY in the `reward_codes` database table. Never put a
  code in the repo, in a chat message, in an email draft, or in the
  app's code — the repo is public and anyone could take the codes.
- Only add codes through the Supabase SQL editor, signed in as the
  project owner. Never paste a code into the Vercel dashboard or
  share the Supabase service_role key with anyone.
- The app itself can never read `reward_codes`: only the
  `claim_reward()` function hands a code out, one code to one
  signed-in student who earned the achievement.

## Adding a reward a business donated

Run this in the Supabase SQL editor, replacing the values in
`<angle brackets>` with the real ones. `quantity_total` must equal
the number of codes you insert — that is how the app knows how many
are left.

```sql
-- 1. Create the offer (no code in this row — codes go in step 2).
insert into public.rewards (brand, category, title, terms, quantity_total)
values (
  '<Business name>',          -- e.g. the shop or company name
  'food',                     -- food | experience | games | other
  '<What the student gets>',  -- e.g. 'Free small ice cream'
  '<How to redeem it>',       -- e.g. 'Show this code at the counter. One per student, no expiry.'
  10                          -- how many codes they gave us
)
returning id;
```

Copy the `id` it returns, then:

```sql
-- 2. Add the codes themselves (one row per code).
insert into public.reward_codes (reward_id, code)
values
  ('<id from step 1>', '<FIRST-CODE>'),
  ('<id from step 1>', '<SECOND-CODE>');
-- ...one row per code, until the count matches quantity_total.
```

## Checking what is left

```sql
-- Codes still unclaimed, per reward:
select r.brand, r.title, count(*) as codes_left
from public.reward_codes c
join public.rewards r on r.id = c.reward_id
where c.claimed_by is null
group by r.brand, r.title;

-- Who claimed what (never share the code column outside this view):
select brand, title, code, claimed_at
from public.reward_claims
order by claimed_at desc;
```

## Turning a reward off

```sql
-- Students can no longer pick it; already-claimed codes still work.
update public.rewards set is_active = false where id = '<reward id>';
```

## How claiming works (so you can answer questions)

- One reward per achievement: a student who earns "First Guide"
  picks exactly one reward for it, and cannot change it later.
- One use per code: once a code is claimed, it can never be claimed
  again, even if two students click at the same moment.
- A student can see their claimed code again in the Achievements
  view ("Your reward" box). Nobody else can see it — not even
  another signed-in student.
- If a business asks how their donation did, the queries above show
  how many codes were claimed; never send them another student's code.
