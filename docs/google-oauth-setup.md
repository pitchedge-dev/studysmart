# Google sign-in — exact parent setup (Wave 38, Dec 11 2026)

Google sign-in is **not connected yet** and the app says so honestly
("Continue with Google — not connected yet", button disabled on both
Sign In and Sign Up). Code cannot connect it: a parent/admin must do
the steps below once. Until then email sign-in is the working path.
Nothing here is faked — flipping the flag without the Supabase steps
makes the button attempt a real OAuth flow that Supabase rejects,
and the modal then says "That sign-in isn't connected yet".

## 1. Google Cloud (parent's Google account)

1. Go to <https://console.cloud.google.com> → create/select a project.
2. **APIs & Services → OAuth consent screen**: External, app name
   "StudySMART", support email = parent's email. Add test users if
   the app stays in Testing, or Publish it.
3. **APIs & Services → Credentials → Create credentials → OAuth
   client ID → Web application**.
4. **Authorized redirect URI** (exact, one line):
   `https://<PROJECT-REF>.supabase.co/auth/v1/callback`
   where `<PROJECT-REF>` is the subdomain of the app's
   `NEXT_PUBLIC_SUPABASE_URL` (Supabase dashboard → Project Settings
   → API → Project URL).
5. Copy the **Client ID** and **Client secret**.

## 2. Supabase dashboard (StudySMART project)

1. **Authentication → Sign In / Providers → Google**: enable it,
   paste the Client ID + Client secret from step 1, save.
2. **Authentication → URL Configuration**:
   - **Site URL**: the production origin, e.g.
     `https://studysmart-tau.vercel.app`
   - **Redirect URLs**: add the production origin and every preview
     origin you test on, e.g.
     `https://studysmart-tau.vercel.app`,
     `https://*-<vercel-scope>.vercel.app` (wildcard), and
     `http://localhost:3000` for local dev.
   The app sends `redirectTo: window.location.origin`
   (`components/AuthModal.tsx` handleOAuthSignIn), so the exact
   origin the user started on must be allow-listed or Supabase
   falls back to the Site URL.

## 3. Vercel env flag (only after steps 1–2)

Project → Settings → Environment Variables, Production **and**
Preview:

```
NEXT_PUBLIC_OAUTH_GOOGLE_ENABLED=true
```

(exact string `true` — `lib/authProviders.ts` treats anything else
as not connected). Redeploy. The Google button becomes live.

Apple / Microsoft are the same shape with
`NEXT_PUBLIC_OAUTH_APPLE_ENABLED` / `NEXT_PUBLIC_OAUTH_MICROSOFT_ENABLED`
(Supabase provider id for Microsoft is `azure`).

## What already works once connected

- `signInWithOAuth({ provider: "google", redirectTo: origin })`.
- Profile repair (`lib/profileRepair.ts`) takes the Google
  `full_name`/`name` as display name and `avatar_url`/`picture` as
  avatar; username derives from metadata/email prefix; the name
  filter still applies.
- School-domain detection then routes by approved membership role
  (student → Study Hub, teacher/admin/tech → their portal); a
  Google account with no membership gets the normal onboarding /
  code-entry path — OAuth alone never grants a staff role.
