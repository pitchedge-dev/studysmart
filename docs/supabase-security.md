# Supabase security — Jan 1 2027 email, what was done (Wave 121)

Rule from Aarav: add what helps, **nothing that makes Muse sign-in harder**.
No CAPTCHA, no enforced MFA/passkeys for users, no email-verification change.

## Done in code
- New-password policy (`lib/passwordPolicy.ts`, sign-up only): ≥8 chars,
  common/leaked-style passwords refused. Sign-in untouched; existing
  accounts (incl. test accounts) unaffected.
- Migration `0114_security_hardening.sql`: enables RLS on any public
  table missing it (audit of migrations: 129/129 tables already have
  RLS; this catches live drift). Service-role server routes bypass RLS;
  auth sign-in untouched.
- Migration `0113_family_events.sql`: RLS + parent-only insert.

## Dashboard-only (needs Supabase access — currently blocked, migrations
0103–0114 unapplied; do these when access returns, ~5 min each)
1. Auth → Passwords: enable **leaked password protection** (HaveIBeenPwned)
   and set minimum length 8 to match the app.
2. Auth → Rate limits: review sign-in/sign-up/email limits; tighten only
   to real traffic (test-account creation during QA must still work).
3. Auth → Security notification emails: ON (password/email/identity change).
4. Advisors → Security Advisor: run, fix anything it flags (RLS, views).
5. Org settings: MFA for the Supabase **dashboard** account itself
   (does not affect app users or Muse's app sign-in), prune org members.
6. Rotate service-role key only if it was ever pasted anywhere; then
   update Vercel env in the same sitting.

## Deliberately NOT enabled (would risk lockout / harder sign-in)
- CAPTCHA on sign-in/sign-up (breaks automated QA + test accounts).
- Enforced user MFA / passkey-only sign-in.
- Network restrictions on the database (Vercel egress IPs rotate).
- Email verification change (current confirm flow already handled in app).
