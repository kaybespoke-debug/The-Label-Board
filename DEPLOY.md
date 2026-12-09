# Deploy — the customer app

The app is one file, `site/layi_dashboard.html`. There is no build step. The
public URL runs the full live Supabase stack (cloud sync, realtime, team auth),
which a local preview does not.

## How it ships today

Netlify is connected to `github.com/kaybespoke-debug/The-Label-Board` and
watches the **`main`** branch. The root `netlify.toml` on `main` publishes the
`site/` folder and serves the app at `/`. Push to `main` and it redeploys.

`site/` holds the app plus its PWA files and nothing else, so nothing internal —
gates, notes, SQL, the other three apps — is ever served to the public.

The admin console, the partner portal and the public website are three separate
Netlify sites from the same repo. See `CLAUDE.md` for which folder and branch
each one uses.

## Before you push

```bash
node verify.js
```

**Sixty gates**, exit 0 means green. Then bump `CACHE` in `site/sw.js` to match
`APP_VERSION`, or installed phones will keep serving the old version.

This file said "Twenty-three gates" until 8 December 2026, when the suite had
been at sixty for weeks. That is the same class of problem as F22 and it is why
there is now a second command:

```bash
node release.js          # every gate and every harness, in one place
node release_status.js   # what is actually RUNNING, per component
```

`verify.js` is the customer app's own gates. `release.js` is all of them,
including the database harnesses and the other three apps. `release_status.js`
answers a different question entirely: not "is the code correct" but "is the
code running", which is the one that has cost this project four releases.

## Before the live features work on a fresh deployment

Run these once — see `SUPABASE_SETUP.md` and `supabase/`:

1. **SQL Editor** → run the migrations in `supabase/migrations/` in filename order.
2. **Deploy the functions.** There are **five**, not two, and this line named
   only two of them until 8 December 2026:

   ```bash
   supabase functions deploy admin-api
   supabase functions deploy auth-recover
   supabase functions deploy team-admin
   ```

   `billing` and `billing-webhook` are **deliberately not deployed**. The app
   asks the `billing` function at runtime whether it is configured and renders
   no checkout button until it says yes, so an undeployed billing function is
   the switched-off state working as designed. See `deploy.manifest.json`.

   **Record each deployment as you make it:**

   ```bash
   node release_status.js --record fn-auth-recover
   ```

   Nothing published by Netlify deploys a function, and nothing in this
   repository can otherwise tell whether a committed function is running. That
   ledger is the only record there is. `auth-recover` was last changed on
   5 October and whether that reached production is still an open question,
   which is finding F23.
3. **Auth → Users → Add user** (your email and password), then insert the matching `profiles` row with that user's UUID.
4. Open the deployed URL and sign in with your **email** — an email, rather than a username, is what triggers the cloud path.

Offline demo mode (username `owner` / `layi2025`) keeps working with no setup at
all, entirely on the device.
