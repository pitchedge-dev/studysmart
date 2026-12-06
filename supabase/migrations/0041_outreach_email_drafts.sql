-- StudySMART — Outreach email drafts for re-issued role codes
-- (Wave 9 Item 3, Dec 6 2026).
-- Apply in the Supabase SQL editor after 0040. NOT applied live by the
-- agent — the parent applies it.
--
-- WHY A NEW TABLE: when a school admin regenerates the four shared
-- role codes (POST /api/school-admin/regenerate-role-codes), the new
-- codes must go out with the same 4-code format as the stored
-- pilot-activation / Stripe-welcome templates (outreach_templates
-- steps 4–5, migration 0040) — but nothing may be SENT until the
-- mail sender is configured (RESEND_API_KEY + OUTREACH_FROM_EMAIL)
-- and the demo video exists. The re-issue therefore produces a
-- STORED DRAFT, and no existing table can hold one:
--   - outreach_send_log is for sent/queued DRIP emails only (its
--     step CHECK is 1–3, and its school_id references
--     outreach_schools, not schools);
--   - school_audit_logs must NEVER hold codes (its rows are the
--     audit trail, and the regenerate route documents that codes
--     are never written there).
-- So: outreach_email_drafts, one row per draft. The draft body
-- holds the four codes by design — that is the point of the email —
-- so this table is service-role-only, exactly like
-- school_role_codes (migration 0037): no RLS policies for
-- authenticated users, and only service_role is granted. The
-- regenerate route reads/writes it with getSupabaseServiceRole.
--
-- STATUS: 'draft' until the founder/admin sends it by hand (or a
-- future sender step marks it 'sent'); 'discarded' retires a draft
-- that must never go out. The route stores best-effort: if this
-- migration has not been applied yet, the draft insert fails and
-- the route still returns the rendered draft in its response with
-- draftStored=false, so the codes are never lost.
--
-- GRANTs are included (past bug, migrations 0012/0013: tables
-- without GRANTs fail every app read/write with 42501).

create table if not exists public.outreach_email_drafts (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools (id) on delete cascade,
  template_step int not null check (template_step in (4, 5)),
  recipient_email text not null,
  subject text not null,
  body text not null,
  status text not null default 'draft'
    check (status in ('draft', 'sent', 'discarded')),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null
);

create index if not exists outreach_email_drafts_school_id_idx
  on public.outreach_email_drafts (school_id);

alter table public.outreach_email_drafts enable row level security;

-- No policies: service-role-only by design (see header). Drafts
-- hold live role codes and must never be listable by a client.
grant select, insert, update, delete on public.outreach_email_drafts to service_role;
