// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@/lib/api/errors';
import { DatabaseUnavailableError, resetDatabaseAvailability } from '@/lib/db/availability';
import { latestAccrualAt } from '@/lib/data/leave-balances';
import { loadOrError } from '@/lib/data/load';
import { logger } from '@/lib/logger';
import { type LeaveBalanceSummary } from '@/lib/types/domain';

const captureError = vi.hoisted(() => vi.fn());
vi.mock('@/lib/monitoring/sentry', () => ({ captureError }));

beforeEach(() => {
  resetDatabaseAvailability();
  captureError.mockReset().mockResolvedValue(undefined);
});

describe('loadOrError (page reads → component error prop)', () => {
  it('passes data through', async () => {
    expect(await loadOrError(async () => [1, 2], 'your balance')).toEqual({
      data: [1, 2],
      error: null,
    });
  });

  it('explains a missing database without logging it as a failure', async () => {
    const log = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
    const result = await loadOrError(async () => {
      throw new AppError('SERVICE_UNAVAILABLE', 'Database is not configured');
    }, 'your balance');
    expect(result).toEqual({
      data: null,
      error: 'The database isn’t configured, so your balance can’t be shown.',
    });
    expect(log).not.toHaveBeenCalled();
    expect(captureError).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it('says LeaveTrack is temporarily unavailable during an outage, and reports it (#30)', async () => {
    const log = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
    const refused = Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
    for (const failure of [refused, new DatabaseUnavailableError()]) {
      const result = await loadOrError(async () => {
        throw failure;
      }, 'the audit report');
      expect(result).toEqual({
        data: null,
        error:
          'LeaveTrack is temporarily unavailable, so the audit report can’t be shown. Try again in a moment.',
      });
    }
    expect(captureError).toHaveBeenCalledTimes(2); // Sentry sends one (tests/monitoring.test.ts)
    expect(captureError).toHaveBeenCalledWith(expect.any(DatabaseUnavailableError), {
      source: 'page-load',
      tags: { what: 'audit report' },
    });
    log.mockRestore();
  });

  it('logs and reports anything else, and shows a generic message (no internals leak)', async () => {
    const log = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
    const failure = new Error('relation "leave_balances" does not exist');
    const result = await loadOrError(async () => {
      throw failure;
    }, 'your requests');
    expect(captureError).toHaveBeenCalledWith(failure, {
      source: 'page-load',
      tags: { what: 'requests' },
    });
    expect(result).toEqual({
      data: null,
      error: 'Couldn’t load your requests. Try again in a moment.',
    });
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
  });

  it('reads right for organisation-wide data — no "your" (#35)', async () => {
    const log = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
    const failed = await loadOrError(async () => {
      throw new Error('boom');
    }, 'the audit report');
    expect(failed.error).toBe('Couldn’t load the audit report. Try again in a moment.');
    const unconfigured = await loadOrError(async () => {
      throw new AppError('SERVICE_UNAVAILABLE', 'Database is not configured');
    }, 'the leave policies');
    expect(unconfigured.error).toBe(
      'The database isn’t configured, so the leave policies can’t be shown.',
    );
    // Logs and Sentry keep the short label.
    expect(captureError).toHaveBeenCalledWith(expect.any(Error), {
      source: 'page-load',
      tags: { what: 'audit report' },
    });
    log.mockRestore();
  });
});

describe('latestAccrualAt', () => {
  const summary = (asOf: string | null): LeaveBalanceSummary => ({
    leaveType: { id: 'x', name: 'X', tracksBalance: asOf !== null },
    confirmed: asOf === null ? null : 1,
    pending: 0,
    asOf,
  });

  it('picks the newest as-of date and ignores untracked types', () => {
    expect(
      latestAccrualAt([
        summary('2026-10-01T02:00:00.000Z'),
        summary(null),
        summary('2026-11-01T02:00:00.000Z'),
      ]),
    ).toBe('2026-11-01T02:00:00.000Z');
  });

  it('is null when no accrual has run', () => {
    expect(latestAccrualAt([summary(null)])).toBeNull();
    expect(latestAccrualAt([])).toBeNull();
  });
});
