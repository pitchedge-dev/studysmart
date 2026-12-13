# Google sign-in — exact parent setup (updated Wave 50, Dec 12 2026)

Google sign-in is **not connected yet** and the app says so honestly
("Continue with Google — not connected yet", button disabled on both
Sign In and Sign Up). Code cannot connect it: a parent/admin must do
the four steps below once, in order. Until then email sign-in is the
working path. Nothing here is faked — flipping the flag in step 3
without steps 1–2 makes the button attempt a real OAuth flow that
Supabase rejects, and the modal then says "That sign-in isn't
connected yet".

You need: a Google account (parent's) and access to the StudySMART
Supabase project and Vercel project dashboards. No paid plan is
required at any step.

## 1. Google Cloud — create the OAuth client (parent's Google account)

1. Go to <https://console.cloud.google.com> and create or select a
   project (any name, e.g. "StudySMART").
2. **APIs & Services → OAuth consent screen**:
   - User type: **External**. App name: `StudySMART`. User support
     email and developer contact email: the parent's email.
   - Scopes: leave the defaults (email / profile / openid) — do not
     add extra scopes.
   - If the app stays in **Testing**, only email addresses you add
     under **Test users** can sign in. Add your own address for the
     test in step 4, then click **Publish app** when real students
     should be able to use it.
3. **APIs & Services → Credentials → Create credentials → OAuth
   client ID → Application type: Web application**. Name:
   `StudySMART web`.
4. **Authorized JavaScript origins**: leave blank (Supabase runs the
   flow server-side; the app never calls Google directly).
5. **Authorized redirect URIs** — add exactly this one line:

   ```
   https://<PROJECT-REF>.supabase.co/auth/v1/callback
   ```

   `<PROJECT-REF>` is the subdomain of the app's Supabase URL:
   Supabase dashboard → StudySMART project → **Project Settings →
   API → Project URL** (it looks like
   `https://abcdefghijklmnopqrst.supabase.co`, so the ref is
   `abcdefghijklmnopqrst`). This must match character-for-character
   or Google shows `redirect_uri_mismatch`.
6. Click **Create** and copy the **Client ID** and **Client secret**.
   Treat the secret like a password: it goes only into Supabase in
   step 2 — never into the app, Vercel, a document, or chat.

## 2. Supabase — enable the Google provider + redirect URLs

In the Supabase dashboard, StudySMART project:

1. **Authentication → Sign In / Providers → Google**: turn it on,
   paste the **Client ID** and **Client secret** from step 1, and
   save. (Leave "Skip nonce checks" off.)
2. **Authentication → URL Configuration**:
   - **Site URL**:
     ```
     https://studysmart-tau.vercel.app
     ```
   - **Redirect URLs** — add all three lines (the `/**` lets the app
     return with a pending code in the query string; the app sends
     `redirectTo: window.location.origin`, so the exact origin the
     student started on must be allow-listed or Supabase falls back
     to the Site URL):
     ```
     https://studysmart-tau.vercel.app/**
     https://*-<VERCEL-SCOPE>.vercel.app/**
     http://localhost:3000/**
     ```
     Replace `<VERCEL-SCOPE>` with the scope segment of a real
     preview URL (open any Vercel preview deployment; its address
     looks like `studysmart-<hash>-<VERCEL-SCOPE>.vercel.app`). If
     StudySMART later moves to a custom domain, add
     `https://<custom-domain>/**` and make it the Site URL.

## 3. Vercel — turn the button on, then redeploy

Only after steps 1–2 are saved:

1. Vercel → StudySMART project → **Settings → Environment
   Variables** → add, for **Production and Preview** (Development
   too if you test locally against the same Supabase project):

   ```
   NEXT_PUBLIC_OAUTH_GOOGLE_ENABLED=true
   ```

   The value must be exactly `true` — `lib/authProviders.ts` treats
   anything else (`1`, `True`, empty) as not connected. This flag is
   public by design (it only tells the UI the provider is wired);
   the Google client secret never goes in Vercel.
2. **Redeploy** (Deployments → ⋯ on the latest production deployment
   → Redeploy), because `NEXT_PUBLIC_*` values are baked in at build
   time. The Google button becomes live on the new deployment;
   older deployments keep the disabled button.

Apple / Microsoft are the same shape with
`NEXT_PUBLIC_OAUTH_APPLE_ENABLED` / `NEXT_PUBLIC_OAUTH_MICROSOFT_ENABLED`
(Supabase provider id for Microsoft is `azure`).

## 4. Test it (2 minutes)

1. Open `https://studysmart-tau.vercel.app` in a private/incognito
   window → **Sign in**. The button should now read "Continue with
   Google" (no "not connected yet").
2. Click it, pick a Google account (a test user from step 1 if the
   consent screen is still in Testing), and approve.
3. You should land back on StudySMART signed in. Check **Your
   Account**: display name and photo come from the Google profile.
4. QR check: sign out, open a `/connect?code=…` link (or scan a
   family/school QR), then sign in with Google — the code applies
   automatically on return and you land in the right portal. The
   code is held in sessionStorage (`studysmart-pending-connect-code`)
   plus localStorage across the Google redirect and cleared once
   redeemed.
5. If something fails, the modal says so plainly. The usual causes:
   `redirect_uri_mismatch` → step 1.5 doesn't match the Supabase
   callback exactly; landing on the production site from a preview
   → the preview line in step 2.2 is missing/wrong; "That sign-in
   isn't connected yet" → step 2.1 wasn't saved, or the deployment
   predates the flag (redeploy, step 3.2).

## What already works once connected

- `signInWithOAuth({ provider: "google", redirectTo: origin })`
  (`components/AuthModal.tsx` `handleOAuthSignIn`), with any pending
  connect/family/Scholar/school code saved to sessionStorage before
  the redirect and auto-redeemed on return
  (`applyAllPendingCodes`); email sign-in redeems it the same way.
- Profile sync (`lib/profileRepair.ts` `ensureProfile`, run on every
  sign-in): a new profile takes the Google `full_name`/`name` as
  display name and `avatar_url`/`picture` as avatar; an existing
  profile with no photo or a blank display name gets those backfilled
  — a name/photo already on the profile is never overwritten. The
  email address lives on the Supabase auth record (profiles has no
  email column), which Google sign-in populates itself. Username
  derives from metadata/email prefix; the name filter still applies.
- School-domain detection then routes by approved membership role
  (student → Study Hub, teacher/admin/tech → their portal); a
  Google account with no membership gets the normal onboarding /
  code-entry path — OAuth alone never grants a staff role. Tech
  admins manage the domain allowlist + role auto-mapping in the Tech
  portal (`/tech-portal` → `/school-admin/tech`, SSO section).
