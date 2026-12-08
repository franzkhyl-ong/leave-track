import { describe, expect, it } from 'vitest';
import {
  type CtoClaimDecidedNotice,
  type CtoCreditedNotice,
  type DecidedNotice,
  type SubmittedNotice,
} from '@/lib/notifications/recipients';
import {
  ctoClaimDecidedEmail,
  ctoClaimSubmittedEmail,
  ctoCreditedEmail,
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

/** CTO's three emails (TASK-049): a claim, its decision, and a credit granted directly. */
const CTO = { name: 'Bea Cruz', days: 1, workedOn: '2026-12-05', reason: 'Weekend release' };
const BEA = { id: 'u-bea', name: 'Bea Cruz', email: 'bea@example.com' };
const claimDecided = (over: Partial<CtoClaimDecidedNotice> = {}): CtoClaimDecidedNotice => ({
  claim: CTO,
  status: 'approved',
  deciderName: 'Andrea Lim',
  decisionReason: null,
  expiresOn: '2027-03-05',
  to: BEA,
  ...over,
});
const CREDITED: CtoCreditedNotice = {
  credit: { ...CTO, days: 0.5 },
  grantedByName: 'Andrea Lim',
  expiresOn: '2027-03-05',
  to: BEA,
};

describe('TASK-049 — CTO emails', () => {
  it('AC1: the reviewer’s email says who claimed what, and links to Approvals', () => {
    const email = ctoClaimSubmittedEmail(
      { claim: CTO, to: [{ id: 'u-andrea', name: 'Andrea Lim', email: 'andrea@example.com' }] },
      APP,
    );
    expect(email.subject).toBe('CTO claim from Bea Cruz: 1 day, worked 5 Dec 2026');
    expect(email.text).toContain('Bea Cruz has claimed CTO');
    expect(email.text).toContain('Note: Weekend release');
    expect(email.html).toContain(`href="${APP}/approvals"`);
  });

  it('AC2: approved → by whom and the use-by day; links to Balance', () => {
    const email = ctoClaimDecidedEmail(claimDecided(), APP);
    expect(email.subject).toBe('Your CTO claim was approved: 1 day, worked 5 Dec 2026');
    expect(email.text).toContain('Decision: Approved by Andrea Lim');
    expect(email.text).toContain('Use by: 5 Mar 2027');
    expect(email.text).not.toContain('Reason');
    expect(email.html).toContain(`href="${APP}/balance"`);
  });

  it('AC2: not approved → the reason, and no use-by day', () => {
    const email = ctoClaimDecidedEmail(
      claimDecided({ status: 'rejected', decisionReason: 'Normal shift', expiresOn: null }),
      APP,
    );
    expect(email.subject).toBe('Your CTO claim was not approved: 1 day, worked 5 Dec 2026');
    expect(email.text).toContain('Decision: Not approved by Andrea Lim');
    expect(email.text).toContain('Reason: Normal shift');
    expect(email.text).not.toContain('Use by');
  });

  it('AC3: a credit says how much, for which day, use by when, and who credited it', () => {
    const email = ctoCreditedEmail(CREDITED, APP);
    expect(email.subject).toBe('You were credited 0.5 days of CTO, use by 5 Mar 2027');
    expect(email.text).toContain('CTO: 0.5 days, worked 5 Dec 2026');
    expect(email.text).toContain('Credited by: Andrea Lim');
    expect(email.text).toContain('Note: Weekend release');
    expect(email.html).toContain(`href="${APP}/balance"`);
  });

  it('escapes what people typed and keeps subjects on one line', () => {
    const name = '<b>Bea</b>\nCruz';
    const reason = '<script>alert(1)</script>';
    const emails = [
      ctoClaimSubmittedEmail({ claim: { ...CTO, name, reason }, to: [] }, APP),
      ctoClaimDecidedEmail(
        claimDecided({
          claim: { ...CTO, name, reason },
          status: 'rejected',
          decisionReason: reason,
          expiresOn: null,
          deciderName: name,
        }),
        APP,
      ),
      ctoCreditedEmail({ ...CREDITED, credit: { ...CTO, reason }, grantedByName: name }, APP),
    ];
    for (const email of emails) {
      expect(email.html).not.toContain('<script>');
      expect(email.html).not.toContain('<b>Bea');
      expect(email.html).toContain('&lt;script&gt;');
      expect(email.subject).not.toMatch(/\n/);
      expect(email.text).not.toContain('bea@example.com');
    }
  });
});
