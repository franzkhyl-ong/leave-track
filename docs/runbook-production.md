# Runbook — putting LeaveTrack online (free tiers)

A step-by-step guide for deploying LeaveTrack for a presentation, written for someone who has
never used Supabase or Vercel. It follows ADR-LeaveTrack-E004: **Supabase Free** (database and
sign-in codes) and **Vercel Hobby** (the app), both in **Singapore**, with **your Gmail** sending
the sign-in codes. No domain and no payment method are needed.

Allow about an hour. Do the steps in order — later steps use values from earlier ones.

> **Keep secrets out of chats and files.** Passwords, keys and tokens go from one website straight
> into another (or into a password manager). Never paste them into a chat, an issue, a commit or a
> screenshot. If one leaks, rotate it (each step says where).

Dashboards change their layout from time to time. If a button isn't where this says, look for the
same words nearby; the settings themselves don't change.

## What you need

- A **GitHub** account (you have one — the repo lives there).
- A **Google account** with **2-Step Verification** turned on (for the Gmail app password).
- About an hour, and a password manager (or a notes app you trust) to hold a few secrets.

You will create these values on the way — note each one in your password manager as you go:

| Value                       | Created in | Goes to                        |
| --------------------------- | ---------- | ------------------------------ |
| Database password           | Step 1     | `SUPABASE_DB_URL` (step 2)     |
| Project ref                 | Step 1     | Vercel (in URLs)               |
| App role password           | Step 4     | Supabase SQL, Vercel           |
| Gmail app password          | Step 6     | Supabase SMTP settings         |
| Anon key, project URL       | Step 8     | Vercel                         |
| Cron secret                 | Step 8     | Vercel                         |
| Sentry DSN                  | Step 10    | Vercel                         |
| Gmail app password (again)  | Step 11    | Vercel (`SMTP_PASSWORD`)       |
| Client-key secret           | Step 12    | Vercel (`CLIENT_KEY_SECRET`)   |

## 1. Create the Supabase project

1. Go to <https://supabase.com> → **Start your project** → **Continue with GitHub**.
2. Create an **organization** when asked (any name, plan **Free**).
3. **New project**:
   - **Name:** `leave-track`
   - **Database password:** press **Generate a password**, copy it into your password manager.
   - **Region:** **Southeast Asia (Singapore)** — closest to the Philippines.
   - **Data access** (if shown):
     - **Enable Data API:** **off** — that's Supabase's auto-generated REST API; the app never uses
       it (it talks to the database from the server). Sign-in codes come from Supabase Auth, which
       is separate and unaffected.
     - **Grant API access to new tables automatically:** **off** — the migrations grant access
       explicitly, only to the app's own role.
     - **Enable RLS on new tables automatically:** **on** — a safety net; every migration already
       turns RLS on.
     (Already created with other choices? Nothing breaks — every table has RLS with no policies,
     so the API returns nothing. You can switch the Data API off later in **Project Settings →
     Data API**.)
   - Create the project and wait until it's ready (a minute or two).
4. Note the **project ref**: the code in the address bar after `/project/`
   (`supabase.com/dashboard/project/<project-ref>`). It's also under **Project Settings → General →
   Project ID**. It isn't secret.

✅ You should see the project's dashboard, with an empty **Table Editor**.

## 2. Let GitHub apply the database migrations

The repo's CI applies every migration to the database after each merge to `main` (the
`Apply migrations (Supabase)` job). It needs **one** value: the database's address with its
password in it. GitHub's servers only speak IPv4, and on the free plan the database's direct
address is IPv6-only — so CI uses Supabase's **Session pooler**, which works over IPv4.

1. Supabase → **Connect** (top of the project dashboard) → **Session pooler** (port **5432** —
   not the Transaction pooler, which is for the app). Copy the connection string. It looks like
   `postgresql://postgres.<project-ref>:[YOUR-PASSWORD]@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres`.
2. Replace `[YOUR-PASSWORD]` (brackets included) with the **database password** from step 1.
   If that password has characters other than letters and digits, set a simpler one first:
   **Project Settings → Database → Reset database password**, using `openssl rand -hex 24`.
3. GitHub: open the repo → **Settings → Secrets and variables → Actions** → **Secrets** tab →
   **New repository secret**: `SUPABASE_DB_URL` = the full string from 2.2.
4. Merge to `main` (or **Actions → CI** → the latest run on `main` → **Re-run all jobs**).
5. Open the **Apply migrations (Supabase)** job. **Pending migrations (dry run)** lists every
   migration file; **Push migrations** applies them. The log shows the host and port, never the
   password.

✅ Supabase → **Table Editor** now shows `users`, `leave_requests`, `audit_log` and the other
tables, all empty. (The demo seed never runs here — that's on purpose.) If the job shows a yellow
**"Migrations not applied"** warning instead, the `SUPABASE_DB_URL` secret is missing or misnamed.

## 3. (Nothing to do) Why the app has its own database login

The migrations created a role called `leavetrack_app`. The app signs in as it instead of the
database owner, so even a bug in the app can't delete records or switch off the safety rules
(TASK-021, ADR-LeaveTrack-E004). It has no password yet — that's the next step.

## 4. Give the app role a password

1. On your computer, in a terminal, create a password (letters and digits only, so it's safe in a
   URL):

   ```bash
   openssl rand -hex 24
   ```

   Copy it into your password manager as **App role password**.

2. Supabase → **SQL Editor** → **New query**, paste this, replace the placeholder, **Run**:

   ```sql
   alter role leavetrack_app with login password 'PASTE-THE-APP-ROLE-PASSWORD';
   ```

3. Clear the editor afterwards (don't save the query with the password in it). If you saved it
   by mistake, run the step again with a new password — and update `DATABASE_URL` (step 8).

✅ "Success. No rows returned."

## 5. Create the first two HR admins

Nobody can sign in to an empty database, so the first two HR admins are created by hand. They
must match the first two people in `docs/demo/demo-staff.csv`.

1. Decide your Gmail address, e.g. `jane.doe@gmail.com`. Gmail delivers `jane.doe+anything@gmail.com`
   to the same inbox, so every demo person can use **your** inbox.
2. SQL Editor → **New query** → replace `yourname` with the part of your Gmail before the `@`
   (twice) → **Run**:

   ```sql
   insert into users (name, email, role) values
     ('Isabel Reyes', 'yourname+isabel@gmail.com', 'hr_admin'),
     ('Marco Santos', 'yourname+marco@gmail.com', 'hr_admin');
   insert into leave_policies (user_id, leave_type_id, accrual_per_month)
   select u.id, t.id, case t.name when 'Vacation' then 1.25 else 0.83 end
   from users u join leave_types t on t.tracks_balance
   where u.role = 'hr_admin'
   on conflict (user_id, leave_type_id) do nothing;
   ```

   Emails must be lower-case.

✅ **Table Editor → users** shows the two HR admins.

## 6. Let Gmail send the sign-in codes

1. Go to <https://myaccount.google.com> → **Security** → make sure **2-Step Verification** is on.
2. Search the account settings for **App passwords** → create one named `LeaveTrack Supabase`.
3. Copy the 16-character password (ignore the spaces) into your password manager.
   To revoke it later: same page → delete it.

## 7. Set up sign-in in Supabase

Supabase → **Authentication**:

1. **Sign In / Providers**
   - **Allow new users to sign up:** **on** (the app only asks for codes for people already on its
     staff list; Supabase creates its own record on their first sign-in).
   - **Email** provider: **on**. **Confirm email:** off.
   - **Email OTP length:** `6`. **Email OTP expiration:** `600` seconds (10 minutes).
2. **Emails → SMTP Settings** → **Enable custom SMTP**:
   - **Sender email:** your Gmail address · **Sender name:** `LeaveTrack`
   - **Host:** `smtp.gmail.com` · **Port:** `465`
   - **Username:** your Gmail address · **Password:** the app password from step 6
3. **Emails → Templates** — in **both** **Confirm signup** and **Magic Link**:
   - **Subject:** `Your LeaveTrack sign-in code`
   - **Body:** the contents of `supabase/templates/otp.html` (it shows `{{ .Token }}`, the code —
     never a link).
4. **Rate Limits**: raise **emails sent per hour** to about `60` and **token verifications** to
   about `100` — every code is requested from the app's server, so these limits are shared by all
   demo users.
5. **URL Configuration → Site URL:** leave it for now; set it to your Vercel address after step 8.

## 8. Put the app on Vercel

1. Go to <https://vercel.com> → **Sign Up** → **Hobby** → **Continue with GitHub**.
2. **Add New → Project** → import the `leave-track` repository (allow Vercel to see it if asked).
3. Leave every setting as detected (Next.js, root `./`) and **don't add environment variables on
   this screen** — they would also go to preview deployments. **Skip "Optional Integrations →
   Supabase"**: it would add the database owner's connection string and the service-role key to
   every environment. Press **Create Project** (older screens say **Deploy**). The first deploy
   builds fine and shows "Sign-in isn't configured" — expected.
4. Node.js: `package.json` asks for Node 24 (`engines`), and Vercel follows it — nothing to do.
   To set it anyway: **Settings → Build and Deployment → Node.js Version:** `24.x`.
5. **Settings → Environment Variables** (`vercel.com/<team>/<project>/settings/environment-variables`
   — not the "Environments" page) — add each one with **only "Production"**
   ticked (preview deployments must never reach the real database). Switch on **Sensitive** for
   `DATABASE_URL`, `CRON_SECRET` and `SUPABASE_ANON_KEY`, so their values can't be read back from
   the dashboard:

   | Name                | Value                                                                                            |
   | ------------------- | ------------------------------------------------------------------------------------------------ |
   | `APP_ENV`           | `production`                                                                                     |
   | `DATABASE_URL`      | see below                                                                                        |
   | `SUPABASE_URL`      | `https://<project-ref>.supabase.co`                                                              |
   | `SUPABASE_ANON_KEY` | Supabase → **Project Settings → API Keys** → the **anon** / **publishable** key                  |
   | `CRON_SECRET`       | a new value from `openssl rand -hex 32` (save it in your password manager)                      |
   | `LOG_LEVEL`         | `info`                                                                                           |

   **`DATABASE_URL`**: Supabase → **Connect** (top of the dashboard) → **Transaction pooler**
   (port **6543**). Copy that string, then change two things:
   - the user `postgres.<project-ref>` → **`leavetrack_app.<project-ref>`** (keep the `.` and the
     ref — without it you get "tenant or user not found");
   - `[YOUR-PASSWORD]` → the **app role password** from step 4.

   It looks like
   `postgresql://leavetrack_app.<project-ref>:<app-role-password>@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres`.

6. **Deployments** → the latest one → **⋯ → Redeploy** (environment variables apply to new
   deployments only).
7. Copy your address (e.g. `https://leave-track-xyz.vercel.app`) into Supabase → **Authentication →
   URL Configuration → Site URL**.

## 9. Check it works

1. Open `https://<your-app>.vercel.app/api/health` (with `/api/` — `/health` is not a page and
   sends you to sign in).
   ✅ `"database": "ok"` and `"environment": "production"`.
2. Open the app → sign in with `yourname+isabel@gmail.com` → **Email me a code**.
   ✅ A "Your LeaveTrack sign-in code" email arrives in your Gmail within a minute; the code signs
   you in as Isabel Reyes, HR admin.
3. Make your copy of the demo staff list (`jane.doe` = your Gmail name; the file stays out of
   the repo, so your address is never committed):

   ```bash
   sed 's/yourname/jane.doe/g' docs/demo/demo-staff.csv > ~/Downloads/demo-staff.csv
   ```

   **Staff** → upload `~/Downloads/demo-staff.csv` → **Preview changes**.
   ✅ 10 added, 2 unchanged → **Import staff list**.
4. Vercel → **Project → Settings → Cron Jobs** → `/api/jobs/accrual` → **Run**. Then **Logs**.
   ✅ "Accrual completed" (or, if it already ran this month, "Accrual skipped: month already
   accrued"). It runs on its own every day at about 08:05 Philippine time (00:05 UTC, give or take
   an hour on the free plan).
5. The same page lists `/api/jobs/prune` (TASK-031) → **Run**. ✅ Logs: "Prune job: old rows
   deleted" with the counts (zeros on a new project). It runs on its own every day at about 02:00
   Philippine time (18:00 UTC) and deletes old sessions and sign-in attempts — never a record.

That's TASK-021's checklist: migrations through CI, the health check, two HR admins, the crons.

## 10. Turn on monitoring (Sentry, free)

TASK-023, ADR-LeaveTrack-E005. About 10 minutes. You get an email when the server hits an
unexpected error, when a daily job (accrual or prune) fails, or when accrual doesn't run at all.

1. Go to <https://sentry.io/signup/> → sign up (GitHub or Google is fine). Plan: the free
   **Developer** plan (if a trial of a paid plan starts, it falls back to Developer on its own).
2. **Create project** → platform **Node.js** → alert frequency: **Alert me on every new issue** →
   name it `leave-track` → **Create Project**. Skip the "install the SDK" page — LeaveTrack doesn't
   use the SDK.
3. **Settings → Projects → leave-track → Client Keys (DSN)** → copy the **DSN** (it looks like
   `https://<key>@o<number>.ingest.<region>.sentry.io/<number>`).
4. Vercel → **Settings → Environment Variables** → add `SENTRY_DSN` = the DSN, environment
   **Production** only (not Preview), **Sensitive** on → **Save**. Then **Deployments → ⋯ →
   Redeploy**.
5. Sign in as HR (Isabel) → **Home**. The **Monitoring** card says **Error reporting: On**.
   ✅ Press **Send a test error** → within a minute, Sentry → **Issues** shows
   `MonitoringTestError` with `[email]` and `[token]` in its message, and an email arrives.
6. Run the accrual once (step 9.4, or the `curl` in the README's "Accrual: check and re-run").
   ✅ Sentry → **Crons** shows `accrual-job` with a green check-in. Sentry created it on its own.
   Its settings (daily at 00:05 UTC, a 60-minute margin, alert on the first failure) come from
   the app and are re-sent on every run — don't edit them in Sentry; they'd be overwritten.
   It's the free plan's one cron monitor. The daily prune job (step 9.5) has none on purpose: a
   failed prune still reaches Sentry as an issue, and a missed one is harmless.
7. **Browser errors** (TASK-032) need nothing more: they come through the app, which forwards
   them with the same DSN. ✅ To see one: open the live site, open the browser's console
   (desktop: right-click → Inspect → Console) and run
   `setTimeout(() => { throw new Error('browser check') })`. Within a minute Sentry → **Issues**
   shows `Error: browser check` tagged `source: browser`, with the page's path and the browser
   (e.g. `Chrome desktop`). Vercel → **Logs** shows "Browser error reported".
8. Sentry → **Settings → Account → Notifications**: alerts go to your sign-up email; change it there
   if you want them elsewhere.

## 11. Turn on email notifications (Gmail)

TASK-025, ADR-LeaveTrack-E006. About 5 minutes. LeaveTrack emails the approver when a request is
submitted, and the employee when it's decided — from your Gmail, so the demo staff's emails all
arrive in your inbox.

1. **A Gmail app password.** Reuse the one from step 6 (in your password manager), or make a new one
   at <https://myaccount.google.com/apppasswords> named `LeaveTrack notifications`. It's 16 letters;
   copy it without spaces.
2. Vercel → **Settings → Environment Variables** → add, environment **Production** only, **Sensitive**
   on:

   | Name            | Value                                  |
   | --------------- | -------------------------------------- |
   | `SMTP_USER`     | your Gmail address                     |
   | `SMTP_PASSWORD` | the app password                       |

   (`SMTP_HOST`/`SMTP_PORT` default to Gmail; email links use your Vercel production domain.)
   Then **Deployments → ⋯ → Redeploy**.
3. Sign in as Bea (`yourname+bea@gmail.com`) → **Request leave** → submit.
   ✅ Within a minute, "Leave request from Bea Cruz: …" arrives in your Gmail, addressed to
   `yourname+andrea@gmail.com`.
4. Sign in as Andrea → **Approvals** → approve it.
   ✅ "Your leave request was approved: …" arrives, addressed to Bea.

Nothing arrives? Vercel → **Logs**, search `Email` — "Email failed" shows an SMTP code (e.g. `SMTP
535` = wrong app password), and Sentry has the issue.

## 12. Add the client-key secret (abuse limits)

TASK-027. About 2 minutes. Sign-in limits count per network, stored only as a keyed hash of the
address; this is the key.

1. In your terminal: `openssl rand -hex 32` — copy the 64 characters it prints (keep them in your
   password manager; don't paste them anywhere else).
2. Vercel → **Settings → Environment Variables** → add `CLIENT_KEY_SECRET` = that value, environment
   **Production** only, **Sensitive** on → **Save** → **Deployments → ⋯ → Redeploy**.
3. ✅ Sign in as usual — nothing looks different. (Without it, the limits still work and the hashes
   are keyed with `CRON_SECRET` instead; Vercel → Logs shows "CLIENT_KEY_SECRET is not set". Its own
   secret is better: one secret, one purpose.)

## 13. Turn on the showcase tools (optional, for demos)

The early accrual on HR's Home → Monitoring (TASK-052) is off unless you switch it on. It's a demo
tool: it adds next month's leave to everyone now, once, and the scheduled run on the 1st then skips
that month. Leave it off in a real deployment.

1. Vercel → your project → **Settings → Environment Variables** → **Add**:
   - **Key:** `DEMO_TOOLS` · **Value:** `true` · **Environment:** Production only.
   - Not a secret: it holds no password or key.
2. **Deployments** → the latest Production deployment → **⋯ → Redeploy**. Settings only take effect
   on a new deployment.
3. Check: sign in as an HR admin → Home → Monitoring shows **Demo: next month's accrual**. Press
   **Preview** as often as you like (it writes nothing). Press **Run** only when you mean it.
4. To switch it off: delete the variable and redeploy.

## Before you present

- **Supabase Free pauses a project after about a week without activity.** The day before, open the
  dashboard; if it says **Paused**, press **Restore** (it takes a few minutes).
- Sign in once as each persona you'll show (HR: Isabel; manager: Andrea; employee: Bea) so you know
  the codes arrive. Codes expire after 10 minutes; each address can ask for 3 codes per 15 minutes.
- Gmail sends a few hundred emails a day — plenty for a demo.
- **If the project was paused,** the daily accrual failed meanwhile (Sentry emailed you). After
  restoring, re-run it (README, "Accrual: check and re-run"): the missed months are caught up.
- To show monitoring: **Home → Monitoring → Send a test error**, then the Sentry issue and the
  email. Mark the issue **Resolved** in Sentry beforehand, so a fresh email arrives live.

## Troubleshooting

| You see                                             | Likely cause                                         | Fix                                                                                |
| --------------------------------------------------- | ---------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `/api/health` → `"database": "not_configured"`      | `DATABASE_URL` missing in Production                 | Step 8.5, then redeploy                                                            |
| `/api/health` → 503 "Database unreachable"          | Wrong host, port or password; or the project paused  | Re-copy the Transaction pooler string (port 6543); check the role password; Restore |
| Every page: "LeaveTrack is temporarily unavailable" | The app can't reach the database — usually a paused project (TASK-030) | Supabase → **Restore**; the site recovers by itself within seconds of the database coming back. If it isn't paused, see the next rows |
| Logs: `tenant or user not found`                    | The project is **paused** (if it worked before); or the username isn't exactly `leavetrack_app.<project-ref>` | Check for a missing ref, a space after the dot, or the ref pasted twice (the log shows the username it got) |
| Sign-in page: "Sign-in is unavailable right now"    | The app can't reach the database                     | Vercel → **Logs**, look for "Code request failed": its message names the problem    |
| Table Editor looks empty                            | No table picked, or the dashboard viewer             | Pick a table in the left panel; or SQL Editor: `select name, email, role from users;` |
| Logs: `password authentication failed`              | App role password differs from step 4                | Run step 4 again with a new password and update `DATABASE_URL`                     |
| Logs: `permission denied for table …`               | A grant is missing for the app role                  | Report it — a migration needs a grant (the CI tests should have caught it)         |
| Sign-in page: "Sign-in isn't configured"            | `SUPABASE_URL` or `SUPABASE_ANON_KEY` missing        | Step 8.5, then redeploy                                                            |
| No code email                                       | SMTP settings, Gmail app password, or rate limit     | Step 7.2; Supabase → **Logs → Auth** shows the error                               |
| Email arrives with a link, not a code               | Template not replaced                                | Step 7.3, in **both** templates                                                    |
| Cron log: 503 "Accrual job is not configured"       | `CRON_SECRET` missing in Production                  | Step 8.5, then redeploy                                                            |
| Cron log: 503 "Prune job is not configured"         | `CRON_SECRET` missing in Production                  | Step 8.5, then redeploy (both jobs use the same secret)                            |
| Monitoring card says "Off"                          | `SENTRY_DSN` missing, mistyped, or not redeployed    | Step 10.3–10.4; Logs show "SENTRY_DSN is not a valid DSN" for a typo               |
| Test error sent, nothing in Sentry                  | Wrong project's DSN, or the issue already exists     | Check the DSN; an existing issue only gets a new event — open it, or resolve it first |
| CI: `Apply migrations` says "skipping"              | The `SUPABASE_DB_URL` secret is missing or misnamed  | Step 2.3 — the name is exact                                                       |
| CI: `password authentication failed` in db push     | `[YOUR-PASSWORD]` not replaced, or a special character | Step 2.2 — reset to a letters-and-digits password                                |
| CI: `IPv6 is not supported`                         | A direct (`db.<ref>.supabase.co`) URL was used       | Step 2.1 — use the **Session pooler** string                                       |
