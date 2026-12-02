// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Sending (TASK-025, AC3): off without settings, one message per recipient, after the response,
 * and a failure never throws, never logs an address, and is reported. nodemailer is a fake;
 * lib/env caches, so each case re-imports after stubbing env.
 */

const sendMail = vi.fn();
const createTransport = vi.fn(() => ({ sendMail }));
vi.mock('nodemailer', () => ({ default: { createTransport } }));
const captureError = vi.fn();
vi.mock('@/lib/monitoring/sentry', () => ({ captureError }));
const warn = vi.fn();
const info = vi.fn();
vi.mock('@/lib/logger', () => ({ logger: { child: () => ({ warn, info }) } }));

const submittedNotice = vi.fn();
const decidedNotice = vi.fn();
vi.mock('@/lib/notifications/recipients', () => ({ submittedNotice, decidedNotice }));

const SMTP = { SMTP_USER: 'leavetrack.demo@gmail.com', SMTP_PASSWORD: 'app-password-16ch' };
const REQUEST = {
  requesterName: 'Bea Cruz',
  leaveType: 'Vacation',
  startDate: '2026-12-03',
  endDate: '2026-12-05',
  days: 3,
  reason: 'Family visit',
};
const ANDREA = { id: 'u-andrea', name: 'Andrea Lim', email: 'andrea@example.com' };
const HR2 = { id: 'u-hr2', name: 'Isabel Reyes', email: 'isabel@example.com' };

async function load(env: Record<string, string> = {}) {
  for (const name of [
    'SMTP_USER',
    'SMTP_PASSWORD',
    'SMTP_HOST',
    'SMTP_PORT',
    'MAIL_FROM',
    'APP_URL',
    'VERCEL_PROJECT_PRODUCTION_URL',
  ]) {
    vi.stubEnv(name, '');
  }
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  vi.resetModules();
  return import('@/lib/notifications');
}

beforeEach(() => {
  for (const spy of [
    sendMail,
    createTransport,
    captureError,
    warn,
    info,
    submittedNotice,
    decidedNotice,
  ]) {
    spy.mockClear();
  }
  sendMail.mockReset().mockResolvedValue({ messageId: 'x' });
  submittedNotice.mockReset().mockResolvedValue({ request: REQUEST, to: [ANDREA] });
  decidedNotice.mockReset().mockResolvedValue({
    request: REQUEST,
    status: 'rejected',
    deciderName: 'Andrea Lim',
    decisionReason: 'Team cover needed',
    to: { id: 'u-bea', name: 'Bea Cruz', email: 'bea@example.com' },
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('notifications', () => {
  it('send nothing — not even a lookup — without SMTP settings', async () => {
    const { notifyRequestSubmitted, notifyRequestDecided } = await load();
    await notifyRequestSubmitted('r1');
    await notifyRequestDecided('r1');
    expect(submittedNotice).not.toHaveBeenCalled();
    expect(createTransport).not.toHaveBeenCalled();
  });

  it('stays off, and says why once, when there is no sender address (SMTP 553 otherwise)', async () => {
    const { notifyRequestSubmitted } = await load({ SMTP_USER: 'leavetrack', SMTP_PASSWORD: 'x' });
    await notifyRequestSubmitted('r1');
    await notifyRequestSubmitted('r2');
    expect(submittedNotice).not.toHaveBeenCalled();
    expect(sendMail).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0]![0]).toMatch(/set MAIL_FROM/);
  });

  it('uses MAIL_FROM when the login isn’t an address', async () => {
    const { notifyRequestSubmitted } = await load({
      SMTP_USER: 'apikey',
      SMTP_PASSWORD: 'x',
      MAIL_FROM: 'LeaveTrack <noreply@example.org>',
    });
    await notifyRequestSubmitted('r1');
    expect(sendMail.mock.calls[0]![0].from).toBe('LeaveTrack <noreply@example.org>');
  });

  it('AC2: emails the approver over Gmail TLS, with a timeout, from LeaveTrack', async () => {
    const { notifyRequestSubmitted } = await load({
      ...SMTP,
      VERCEL_PROJECT_PRODUCTION_URL: 'leave-track-plum.vercel.app',
    });
    await notifyRequestSubmitted('r1');
    expect(submittedNotice).toHaveBeenCalledWith('r1');
    expect(createTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        host: 'smtp.gmail.com',
        port: 465,
        secure: true,
        auth: { user: SMTP.SMTP_USER, pass: SMTP.SMTP_PASSWORD },
        connectionTimeout: 10_000,
        socketTimeout: 10_000,
      }),
    );
    expect(sendMail).toHaveBeenCalledOnce();
    const [message] = sendMail.mock.calls[0]!;
    expect(message).toMatchObject({
      from: `LeaveTrack <${SMTP.SMTP_USER}>`,
      to: { name: 'Andrea Lim', address: 'andrea@example.com' },
      subject: expect.stringMatching(/^Leave request from Bea Cruz/),
    });
    expect(message.text).toContain('https://leave-track-plum.vercel.app/approvals');
  });

  it('requires STARTTLS on other ports, except a server on this machine (Mailpit)', async () => {
    let notifications = await load({ ...SMTP, SMTP_HOST: 'smtp.example.org', SMTP_PORT: '587' });
    await notifications.notifyRequestSubmitted('r1');
    expect(createTransport).toHaveBeenLastCalledWith(
      expect.objectContaining({ port: 587, secure: false, requireTLS: true }),
    );
    notifications = await load({ ...SMTP, SMTP_HOST: '127.0.0.1', SMTP_PORT: '54325' });
    await notifications.notifyRequestSubmitted('r1');
    expect(createTransport).toHaveBeenLastCalledWith(
      expect.objectContaining({ port: 54325, secure: false, requireTLS: false }),
    );
  });

  it('says so when nobody can review a request, and sends nothing', async () => {
    submittedNotice.mockResolvedValue({ request: REQUEST, to: [] });
    const { notifyRequestSubmitted } = await load(SMTP);
    await notifyRequestSubmitted('r1');
    expect(sendMail).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      { kind: 'submitted', requestId: 'r1' },
      'Nobody to notify about a new request',
    );
  });

  it('AC2: one email per HR admin when the requester has no manager', async () => {
    submittedNotice.mockResolvedValue({ request: REQUEST, to: [ANDREA, HR2] });
    const { notifyRequestSubmitted } = await load(SMTP);
    await notifyRequestSubmitted('r1');
    expect(sendMail.mock.calls.map(([m]) => m.to.address)).toEqual([
      'andrea@example.com',
      'isabel@example.com',
    ]);
  });

  it('AC1: emails the employee the decision and the reason', async () => {
    const { notifyRequestDecided } = await load({ ...SMTP, APP_URL: 'http://localhost:3000/' });
    await notifyRequestDecided('r1');
    const [message] = sendMail.mock.calls[0]!;
    expect(message.to).toEqual({ name: 'Bea Cruz', address: 'bea@example.com' });
    expect(message.subject).toMatch(/^Your leave request was not approved/);
    expect(message.text).toContain('Reason: Team cover needed');
    expect(message.text).toContain('http://localhost:3000/requests');
  });

  it('sends nothing when there is nobody to tell (a leaver, a deleted request)', async () => {
    submittedNotice.mockResolvedValue(null);
    decidedNotice.mockResolvedValue(null);
    const { notifyRequestSubmitted, notifyRequestDecided } = await load(SMTP);
    await notifyRequestSubmitted('r1');
    await notifyRequestDecided('r1');
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('AC3: a failed send never throws, keeps going, never logs an address, and is reported', async () => {
    submittedNotice.mockResolvedValue({ request: REQUEST, to: [ANDREA, HR2] });
    sendMail.mockRejectedValueOnce(
      Object.assign(new Error('550 5.1.1 andrea@example.com: no such user'), { responseCode: 550 }),
    );
    const { notifyRequestSubmitted } = await load(SMTP);
    await expect(notifyRequestSubmitted('r1')).resolves.toBeUndefined();
    expect(sendMail).toHaveBeenCalledTimes(2); // the second admin still gets theirs
    expect(warn).toHaveBeenCalledWith(
      { kind: 'submitted', userId: 'u-andrea', code: 'SMTP 550' },
      'Email failed',
    );
    expect(JSON.stringify([warn.mock.calls, info.mock.calls])).not.toMatch(/@example\.com|@gmail/);
    expect(captureError).toHaveBeenCalledOnce();
    expect(String(captureError.mock.calls[0]![0])).not.toContain('@');
  });

  it('AC3: a failed lookup never throws either', async () => {
    submittedNotice.mockRejectedValue(new Error('connection terminated'));
    const { notifyRequestSubmitted } = await load(SMTP);
    await expect(notifyRequestSubmitted('r1')).resolves.toBeUndefined();
    expect(sendMail).not.toHaveBeenCalled();
    expect(captureError).toHaveBeenCalledOnce();
  });

  it('within a request, sends after the response — never while the user waits', async () => {
    const after = vi.fn();
    vi.doMock('next/server', () => ({ after }));
    try {
      const { notifyRequestDecided } = await load(SMTP);
      await notifyRequestDecided('r1');
      expect(decidedNotice).not.toHaveBeenCalled(); // nothing yet
      expect(after).toHaveBeenCalledOnce();
      await (after.mock.calls[0]![0] as () => Promise<void>)();
      expect(sendMail).toHaveBeenCalledOnce();
    } finally {
      vi.doUnmock('next/server');
    }
  });
});
