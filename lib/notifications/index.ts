import { after } from 'next/server';
import { sendMail, isMailOn } from './mailer';
import { decidedNotice, submittedNotice } from './recipients';
import { requestDecidedEmail, requestSubmittedEmail } from './templates';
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

async function guarded(kind: 'submitted' | 'decided', requestId: string, job: () => Promise<void>) {
  try {
    await job();
  } catch (error) {
    log.warn({ kind, requestId }, 'Notification could not be prepared');
    await captureError(error, { source: 'email', tags: { kind } });
  }
}

/**
 * The whole hook, so nothing it does can fail the request it's about: the action has already
 * committed, and its response must not change (AC3).
 */
async function safely(kind: 'submitted' | 'decided', requestId: string, job: () => Promise<void>) {
  try {
    if (!isMailOn()) return;
    await dispatch(job);
  } catch {
    log.warn({ kind, requestId }, 'Notification could not be scheduled');
  }
}

/** A new request: email its approver(s) — the manager, or HR for people with no manager. */
export async function notifyRequestSubmitted(requestId: string): Promise<void> {
  await safely('submitted', requestId, () =>
    guarded('submitted', requestId, async () => {
      const notice = await submittedNotice(requestId);
      if (!notice) return;
      if (notice.to.length === 0) {
        // Nobody active can review it (e.g. the only HR admin's own request — backlog #26).
        log.warn({ kind: 'submitted', requestId }, 'Nobody to notify about a new request');
        return;
      }
      const content = requestSubmittedEmail(notice, appUrl());
      for (const to of notice.to) await sendMail('submitted', to, content);
    }),
  );
}

/** A decision: email the employee whose request it was. */
export async function notifyRequestDecided(requestId: string): Promise<void> {
  await safely('decided', requestId, () =>
    guarded('decided', requestId, async () => {
      const notice = await decidedNotice(requestId);
      if (!notice) return;
      await sendMail('decided', notice.to, requestDecidedEmail(notice, appUrl()));
    }),
  );
}
