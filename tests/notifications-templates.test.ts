import { describe, expect, it } from 'vitest';
import { type DecidedNotice, type SubmittedNotice } from '@/lib/notifications/recipients';
import {
  escapeHtml,
  requestDecidedEmail,
  requestSubmittedEmail,
} from '@/lib/notifications/templates';

/** The two notification emails (TASK-025 AC1, AC2): words, links, and what they never contain. */

const APP = 'https://leave-track-plum.vercel.app';
const REQUEST = {
  requesterName: 'Bea Cruz',
  leaveType: 'Vacation',
  startDate: '2026-12-03',
  endDate: '2026-12-05',
  days: 3,
  reason: 'Family visit',
};
const SUBMITTED: SubmittedNotice = {
  request: REQUEST,
  to: [{ id: 'u-andrea', name: 'Andrea Lim', email: 'andrea@example.com' }],
};
const decided = (over: Partial<DecidedNotice> = {}): DecidedNotice => ({
  request: REQUEST,
  status: 'approved',
  deciderName: 'Andrea Lim',
  decisionReason: null,
  to: { id: 'u-bea', name: 'Bea Cruz', email: 'bea@example.com' },
  ...over,
});

describe('AC2 — the approver’s email', () => {
  it('says who asked, for what and when, and links to Approvals', () => {
    const email = requestSubmittedEmail(SUBMITTED, APP);
    expect(email.subject).toBe(
      'Leave request from Bea Cruz: Vacation, 3 Dec – 5 Dec 2026 (3 days)',
    );
    expect(email.text).toContain('Bea Cruz has asked for leave');
    expect(email.text).toContain('Dates: 3 Dec – 5 Dec 2026 (3 days)');
    expect(email.text).toContain('Note: Family visit');
    expect(email.text).toContain(`Review it in LeaveTrack: ${APP}/approvals`);
    expect(email.html).toContain(`href="${APP}/approvals"`);
  });

  it('handles one day and half days', () => {
    const email = requestSubmittedEmail(
      { ...SUBMITTED, request: { ...REQUEST, endDate: '2026-12-03', days: 0.5 } },
      APP,
    );
    expect(email.subject).toContain('3 Dec 2026 (0.5 days)');
  });
});

describe('AC1 — the employee’s email', () => {
  it('says approved, by whom, and links to My requests', () => {
    const email = requestDecidedEmail(decided(), APP);
    expect(email.subject).toBe(
      'Your leave request was approved: Vacation, 3 Dec – 5 Dec 2026 (3 days)',
    );
    expect(email.text).toContain('Decision: Approved by Andrea Lim');
    expect(email.text).not.toContain('Reason:');
    expect(email.text).toContain(`See it in LeaveTrack: ${APP}/requests`);
  });

  it('says not approved, with the reason', () => {
    const email = requestDecidedEmail(
      decided({ status: 'rejected', decisionReason: 'Team cover needed that week' }),
      APP,
    );
    expect(email.subject).toMatch(/^Your leave request was not approved/);
    expect(email.text).toContain('Decision: Not approved by Andrea Lim');
    expect(email.text).toContain('Reason: Team cover needed that week');
    expect(email.html).toContain('Team cover needed that week');
  });
});

describe('what the emails never contain', () => {
  it('escapes anything a person typed, in the HTML', () => {
    const email = requestSubmittedEmail(
      {
        ...SUBMITTED,
        request: {
          ...REQUEST,
          requesterName: 'Bea <b>Cruz</b>',
          reason: '<script>alert(1)</script> & "more"',
        },
      },
      APP,
    );
    expect(email.html).not.toContain('<script>');
    expect(email.html).not.toContain('<b>Cruz');
    expect(email.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;more&quot;');
    expect(escapeHtml(`'`)).toBe('&#39;');
  });

  it('keeps subjects on one line, whatever the name holds', () => {
    const email = requestSubmittedEmail(
      { ...SUBMITTED, request: { ...REQUEST, requesterName: 'Bea\r\nBcc: someone@example.com' } },
      APP,
    );
    expect(email.subject).not.toMatch(/[\r\n]/);
    expect(email.subject.length).toBeLessThanOrEqual(150);
  });

  it('has no ids, balances or addresses', () => {
    for (const email of [
      requestSubmittedEmail(SUBMITTED, APP),
      requestDecidedEmail(decided(), APP),
    ]) {
      const all = `${email.subject}\n${email.text}\n${email.html}`;
      expect(all).not.toMatch(/u-andrea|u-bea|@example\.com|balance/i);
    }
  });
});
