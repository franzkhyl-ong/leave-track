# ADR-LeaveTrack-E006 — Email notifications (free-tier showcase)

**Status:** Accepted (2026-12-02, TASK-025)

## Context

The PRD says a manager "is notified" of a new request (US-01 AC1) and an employee of a decision
(US-03); the BRD names the pain: "Managers report being blindsided by approvals they never saw."
Until now "notified" meant the in-app queue, My requests and the audit log (backlog #31) — the
architecture had no mail service. The showcase has no domain (ADR-E004); its sign-in codes already
go out through Gmail SMTP, and every demo person is a plus-address of one Gmail inbox.

## Decision

1. **The app sends email itself, over SMTP with nodemailer** (10.6.2): Gmail with an app password
   in production (`SMTP_USER`, `SMTP_PASSWORD`, server-only, Vercel Production only), Supabase's
   Mailpit locally. No settings → nothing is sent (local dev, CI, previews).
2. **Two emails.** A new request → its approver: the requester's manager, or, for people with no
   manager, every HR admin except the requester. A decision → the requester, with the decision,
   the decider and any reason. Both link back to the app (`APP_URL`, else Vercel's production
   domain). Recipients are resolved in SQL with the queues' own rules (AGENTS.md rule 1); leavers
   are never emailed (rule 7).
3. **After the commit, after the response.** Route handlers call the hook only once the data
   function has returned (the transaction, and its audit row, have committed); the hook schedules
   the email with `after()`. It never throws: a failure is logged (user id and SMTP code only —
   never an address) and reported to Sentry (ADR-E005). The action and its response are never
   affected (AC3).
4. **No retries, no outbox.** A failed email is lost; the request or decision is not, and the
   in-app queue and My requests always show it.
5. **No action buttons.** Emails link to the app; decisions are made there, behind sign-in. All
   user-written text is HTML-escaped; subjects are one line. Inline styles (email clients ignore
   stylesheets) are the one place colours are written outside the Tideline tokens.

## Consequences

- Demo: submit as Bea → Andrea's email arrives in your Gmail; decide → Bea's arrives.
- Gmail limits sending to a few hundred a day, and the app password belongs to one Google account.
- **A real launch would change:** a domain and an email provider with SPF/DKIM (#50); a database
  outbox with retries (#55); per-person preferences (#56); a digest for HR in a large org.

## Amendment 1 — CTO emails (TASK-049, 2026-12-08)

Compensatory time off (EPIC-5) gets three more emails under the same rules (decisions 3–5 unchanged):

- **A CTO claim** → its reviewer, chosen exactly as for a leave request (one shared query,
  `reviewersOf`), linking to Approvals.
- **A claim's decision** → the claimant: who decided, and the credit's use-by day (read from the
  database's `expires_on`) when approved, or the reason when not.
- **CTO credited directly** by a manager or HR → the person credited: the days, the day worked, the
  use-by day and who credited it. A credit made by approving a claim sends nothing more — its
  decision email already says it.

Each lookup runs after the commit and re-checks the state (a claim no longer pending sends no
"new claim" email; a cancelled one no decision). Withdrawing a claim sends nothing, as for leave.
Never a leaver. Five emails in all; the Gmail daily cap still fits the showcase.
