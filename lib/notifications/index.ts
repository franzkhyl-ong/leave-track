import { after } from 'next/server';
import { sendMail, isMailOn, type EmailKind } from './mailer';
import {
  ctoClaimDecidedNotice,
  ctoClaimSubmittedNotice,
  ctoCreditedNotice,
  decidedNotice,
  submittedNotice,
} from './recipients';
import {
  ctoClaimDecidedEmail,
  ctoClaimSubmittedEmail,
  ctoCreditedEmail,
  requestDecidedEmail,
  requestSubmittedEmail,
} from './templates';
import { getEnv } from '@/lib/env';
import { logger } from '@/lib/logger';
import { captureError } from '@/lib/monitoring/sentry';

/**
 * Notification hooks (TASK-025, PRD US-01 AC1 / US-03, backlog #31). Route handlers call these
 * after the request or decision has committed. They return at once: within a request the email
 * goes out after the response (`after()`), so it can never slow, block or roll back the action
 * (AC3). A failure is logged and reported; there is no retry — the in-app queue and My requests
 * always show the truth (ADR-LeaveTrack-E006).
 */

const log = logger.child({ module: 'email' });

/** Where email links point: APP_URL, else Vercel's production domain, else local dev. */
export function appUrl(): string {
  const env = getEnv();
  const url =
    env.APP_URL ??
    (env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}`
      : 'http://localhost:3000');
  return url.replace(/\/+$/, '');
}

/** After the response when there is one; otherwise (tests, scripts) now. */
async function dispatch(job: () => Promise<void>): Promise<void> {
  try {
    after(job);
    return;
  } catch {
    // No request scope.
  }
  await job();
}

/** What the email is about, for the log: `{ requestId }`, `{ claimId }` or `{ creditId }`. */
type Subject = Record<string, string>;

async function guarded(kind: EmailKind, about: Subject, job: () => Promise<void>) {
  try {
    await job();
  } catch (error) {
    log.warn({ kind, ...about }, 'Notification could not be prepared');
    await captureError(error, { source: 'email', tags: { kind } });
  }
}

/**
 * The whole hook, so nothing it does can fail the request it's about: the action has already
 * committed, and its response must not change (AC3).
 */
async function safely(kind: EmailKind, about: Subject, job: () => Promise<void>) {
  try {
    if (!isMailOn()) return;
    await dispatch(() => guarded(kind, about, job));
  } catch {
    log.warn({ kind, ...about }, 'Notification could not be scheduled');
  }
}

/** A new request: email its approver(s) — the manager, or HR for people with no manager. */
export async function notifyRequestSubmitted(requestId: string): Promise<void> {
  await safely('submitted', { requestId }, async () => {
    const notice = await submittedNotice(requestId);
    if (!notice) return;
    if (notice.to.length === 0) {
      // Nobody active can review it (e.g. the only HR admin's own request — backlog #26).
      log.warn({ kind: 'submitted', requestId }, 'Nobody to notify about a new request');
      return;
    }
    const content = requestSubmittedEmail(notice, appUrl());
    for (const to of notice.to) await sendMail('submitted', to, content);
  });
}

/** A decision: email the employee whose request it was. */
export async function notifyRequestDecided(requestId: string): Promise<void> {
  await safely('decided', { requestId }, async () => {
    const notice = await decidedNotice(requestId);
    if (!notice) return;
    await sendMail('decided', notice.to, requestDecidedEmail(notice, appUrl()));
  });
}

/** A new CTO claim (TASK-049): email its reviewer(s), as for a leave request. */
export async function notifyCtoClaimSubmitted(claimId: string): Promise<void> {
  await safely('cto_claim_submitted', { claimId }, async () => {
    const notice = await ctoClaimSubmittedNotice(claimId);
    if (!notice) return;
    if (notice.to.length === 0) {
      log.warn({ kind: 'cto_claim_submitted', claimId }, 'Nobody to notify about a new CTO claim');
      return;
    }
    const content = ctoClaimSubmittedEmail(notice, appUrl());
    for (const to of notice.to) await sendMail('cto_claim_submitted', to, content);
  });
}

/** A CTO claim's decision (TASK-049): email the claimant. */
export async function notifyCtoClaimDecided(claimId: string): Promise<void> {
  await safely('cto_claim_decided', { claimId }, async () => {
    const notice = await ctoClaimDecidedNotice(claimId);
    if (!notice) return;
    await sendMail('cto_claim_decided', notice.to, ctoClaimDecidedEmail(notice, appUrl()));
  });
}

/** CTO credited directly by a manager or HR (TASK-049): email the person credited. */
export async function notifyCtoCredited(creditId: string): Promise<void> {
  await safely('cto_credited', { creditId }, async () => {
    const notice = await ctoCreditedNotice(creditId);
    if (!notice) return;
    await sendMail('cto_credited', notice.to, ctoCreditedEmail(notice, appUrl()));
  });
}
