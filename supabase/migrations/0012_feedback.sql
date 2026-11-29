-- StudySMART — user feedback + AI triage queue.
-- Apply in the Supabase SQL editor after 0011.
--
-- Feedback used to live in localStorage ONLY ("Saved on this device
-- only — nothing is sent anywhere"), so no one — not the student, not
-- Muse — could ever read it. This table is the first step that lets a
-- suggestion reach the server, get triaged by the AI, and be reviewed.
--
-- FLOW (nothing auto-implements, ever):
--   1. A student submits feedback -> POST /api/feedback inserts a row
--      with status 'pending' and no triage verdict.
--   2. The triage AI (POST /api/feedback/triage, chat-category chain)
--      judges the suggestion — logical? serious or joking? fits the
--      site's purpose? beneficial? — and writes its verdict through
--      set_feedback_triage() below. A row whose triage never ran stays
--      visible as "awaiting triage" instead of being silently dropped.
--   3. Muse reviews the queue (GET /api/feedback, or the in-app
--      Suggestions board) and changes status by SQL — see
--      docs/feedback-owner-guide.md. Only a person can move a
--      suggestion to approved / declined / implemented; the AI only
--      ever writes its triage verdict.
--
-- RLS: anyone (signed in or not) may SEND feedback and READ the
-- public queue — the board shows what was suggested and what happened
-- to it. Nobody may update or delete rows through the API: status
-- changes happen in the SQL editor only, and triage verdicts go
-- through the SECURITY DEFINER function below, which can only ever
-- touch the triage columns — it can never change status, text, or
-- rating. user_id is stored when the student is signed in (so Muse
-- can follow up) but is NEVER returned by the public list.
-- Every statement is preceded by DROP ... IF EXISTS / IF NOT EXISTS
-- so re-running this migration is safe.

-- ---------------------------------------------------------------------------
-- feedback: one row per submitted suggestion / rating.
-- ---------------------------------------------------------------------------
create table if not exists public.feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete set null,
  rating integer not null check (rating between 1 and 5),
  text text not null default '' check (char_length(text) <= 2000),
  topic text check (topic is null or char_length(topic) <= 200),
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'declined', 'implemented')),
  triage_verdict text
    check (triage_verdict is null or triage_verdict in ('worth_doing', 'not_worth_doing', 'needs_more_info')),
  triage_reasoning text,
  triage_implementation text,
  triage_serious boolean,
  triage_fits_purpose boolean,
  triaged_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.feedback enable row level security;

create index if not exists feedback_created_at_idx
  on public.feedback (created_at desc);
create index if not exists feedback_status_idx
  on public.feedback (status);

-- Anyone (signed in or not) can send feedback. Signed-in students
-- may attach their own user id; anonymous feedback stores NULL.
drop policy if exists "Anyone can send feedback" on public.feedback;
create policy "Anyone can send feedback"
  on public.feedback for insert
  with check (user_id is null or user_id = auth.uid());

-- Anyone can read the public queue — this is what the in-app
-- Suggestions board and GET /api/feedback show.
drop policy if exists "Anyone can read feedback" on public.feedback;
create policy "Anyone can read feedback"
  on public.feedback for select
  using (true);

-- No update policy and no delete policy: rows can never be changed
-- or removed through the API. Status changes happen in the Supabase
-- SQL editor (docs/feedback-owner-guide.md); triage verdicts go
-- through set_feedback_triage() below.

-- ---------------------------------------------------------------------------
-- set_feedback_triage: the ONLY way a triage verdict reaches a row.
-- SECURITY DEFINER so the API route can write triage columns through
-- the anon key without an update policy (which would let any client
-- rewrite any column). The function validates the verdict, touches
-- ONLY the triage columns + triaged_at, and can never change status,
-- text, rating, or topic. Returns false when the row does not exist.
-- ---------------------------------------------------------------------------
create or replace function public.set_feedback_triage(
  p_feedback_id uuid,
  p_verdict text,
  p_reasoning text,
  p_implementation text,
  p_serious boolean,
  p_fits_purpose boolean
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_verdict not in ('worth_doing', 'not_worth_doing', 'needs_more_info') then
    raise exception 'invalid triage verdict: %', p_verdict;
  end if;
  update public.feedback
    set triage_verdict = p_verdict,
        triage_reasoning = nullif(trim(coalesce(p_reasoning, '')), ''),
        triage_implementation = nullif(trim(coalesce(p_implementation, '')), ''),
        triage_serious = p_serious,
        triage_fits_purpose = p_fits_purpose,
        triaged_at = now()
    where id = p_feedback_id;
  return found;
end;
$$;
