import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MonitoringCard } from '@/components/ops/monitoring-card';

const refresh = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

/** HR's Monitoring card (TASK-023). The API is a fetch spy. */

const fetchSpy = vi.fn();
function respond(status: number, body: unknown) {
  fetchSpy.mockResolvedValueOnce({ status, json: async () => body });
}

const LAST_RUN = { period: '2026-12-01', ranAt: '2026-12-01T00:07:00.000Z' };

beforeEach(() => {
  refresh.mockReset();
  fetchSpy.mockReset();
  vi.stubGlobal('fetch', fetchSpy);
});

describe('MonitoringCard', () => {
  it('shows reporting on (text, not only colour) and the last accrual', () => {
    render(<MonitoringCard reportingOn lastRun={LAST_RUN} />);
    expect(screen.getByRole('region', { name: 'Monitoring' })).toBeInTheDocument();
    expect(screen.getByText('On')).toBeInTheDocument();
    // The period is a calendar date; the run time is Philippine time (TASK-038): 00:07 UTC is 08:07.
    expect(screen.getByText(/December 2026, ran/)).toHaveTextContent('01 Dec 2026, 08:07 PHT');
    expect(screen.getByRole('button', { name: 'Send a test error' })).toBeEnabled();
  });

  it('when reporting is off, says why and disables the button', () => {
    render(<MonitoringCard reportingOn={false} lastRun={null} />);
    expect(screen.getByText('Off')).toBeInTheDocument();
    expect(screen.getByText(/Error reporting isn’t set up yet/)).toBeInTheDocument();
    expect(screen.queryByText(/SENTRY_DSN/)).toBeNull(); // no developer jargon for HR
    expect(screen.getByText('Not run yet')).toBeInTheDocument();
    const button = screen.getByRole('button', { name: 'Send a test error' });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription('Turn error reporting on first.');
  });

  it('shows the last-run error state', () => {
    render(
      <MonitoringCard
        reportingOn
        lastRun={null}
        error="Couldn’t load the accrual status. Try again in a moment."
      />,
    );
    expect(
      screen.getByText('Couldn’t load the accrual status. Try again in a moment.'),
    ).toBeInTheDocument();
  });

  it('sends a test error and says it went through when the server fails on purpose', async () => {
    respond(500, {
      success: false,
      error: { code: 'INTERNAL', message: 'Something went wrong. Please try again.' },
    });
    const user = userEvent.setup();
    render(<MonitoringCard reportingOn lastRun={LAST_RUN} />);
    await user.click(screen.getByRole('button', { name: 'Send a test error' }));
    expect(await screen.findByText(/Test error sent/)).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledWith('/api/ops/test-error', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
  });

  it('shows the server’s message for anything else, and a network failure', async () => {
    respond(403, {
      success: false,
      error: { code: 'FORBIDDEN', message: 'Only HR can send a test error' },
    });
    const user = userEvent.setup();
    render(<MonitoringCard reportingOn lastRun={LAST_RUN} />);
    const button = screen.getByRole('button', { name: 'Send a test error' });
    await user.click(button);
    expect(await screen.findByText('Only HR can send a test error')).toBeInTheDocument();

    fetchSpy.mockRejectedValueOnce(new TypeError('offline'));
    await user.click(button);
    expect(await screen.findByText(/couldn’t reach LeaveTrack/)).toBeInTheDocument();
    await waitFor(() => expect(button).toBeEnabled());
  });
});

/** TASK-052: the early accrual, a showcase tool inside the card when DEMO_TOOLS is on. */
describe('MonitoringCard — early accrual', () => {
  const PREVIEW = {
    period: '2027-01-01',
    claimed: false,
    catchUp: [],
    rows: [
      { userId: 'u1', name: 'Bea Mendoza', leaveType: 'Vacation', now: 3.75, rate: 1.25, after: 5 },
    ],
  };
  const open = async () => {
    const user = userEvent.setup();
    render(<MonitoringCard reportingOn lastRun={LAST_RUN} demoTools />);
    await user.click(screen.getByRole('button', { name: 'Preview next month’s accrual' }));
    return user;
  };

  it('is not there unless the tool is on (AC1)', () => {
    render(<MonitoringCard reportingOn lastRun={LAST_RUN} />);
    expect(screen.queryByRole('region', { name: 'Demo: next month’s accrual' })).toBeNull();
    expect(screen.queryByRole('button', { name: /accrual/ })).toBeNull();
  });

  it('previews January: each person now, rate and after — and runs nothing yet (AC2)', async () => {
    respond(200, { success: true, data: PREVIEW });
    await open();
    expect(await screen.findByText('January 2027, at the current rates:')).toBeInTheDocument();
    expect(screen.getAllByText('Bea Mendoza').length).toBeGreaterThan(0);
    expect(screen.getAllByText('+1.25 d').length).toBeGreaterThan(0);
    expect(screen.getAllByText('5 d').length).toBeGreaterThan(0);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0]![1]).toMatchObject({ cache: 'no-store' });
    expect(screen.getByRole('button', { name: 'Run January 2027’s accrual now' })).toBeEnabled();
  });

  it('runs it, says how many balances changed, and refreshes the page (AC3)', async () => {
    respond(200, { success: true, data: PREVIEW });
    const user = await open();
    respond(200, {
      success: true,
      data: { period: '2027-01-01', accrued: true, balancesUpdated: 24, caughtUp: [] },
    });
    await user.click(await screen.findByRole('button', { name: 'Run January 2027’s accrual now' }));
    expect(
      await screen.findByText('January 2027 accrued: 24 balances updated.'),
    ).toBeInTheDocument();
    expect(fetchSpy.mock.calls[1]![1]).toMatchObject({ method: 'POST', body: '{}' });
    expect(refresh).toHaveBeenCalled();
  });

  it('a second run says nothing changed (AC3)', async () => {
    respond(200, { success: true, data: PREVIEW });
    const user = await open();
    respond(200, {
      success: true,
      data: { period: '2027-01-01', accrued: false, balancesUpdated: 0, caughtUp: [] },
    });
    await user.click(await screen.findByRole('button', { name: 'Run January 2027’s accrual now' }));
    expect(
      await screen.findByText('January 2027 was already accrued — nothing changed.'),
    ).toBeInTheDocument();
  });

  it('a claimed month says so and offers no run', async () => {
    respond(200, { success: true, data: { ...PREVIEW, claimed: true } });
    await open();
    expect(await screen.findByText(/January 2027 is already accrued/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /accrual now/ })).toBeNull();
  });

  it('has empty and error states', async () => {
    respond(200, { success: true, data: { ...PREVIEW, rows: [] } });
    const user = await open();
    expect(await screen.findByText(/No one accrues/)).toBeInTheDocument();
    respond(403, {
      success: false,
      error: { code: 'FORBIDDEN', message: 'Only HR can run accrual early' },
    });
    await user.click(screen.getByRole('button', { name: 'Refresh preview' }));
    expect(await screen.findByText('Only HR can run accrual early')).toBeInTheDocument();
    fetchSpy.mockRejectedValueOnce(new Error('offline'));
    await user.click(screen.getByRole('button', { name: 'Refresh preview' }));
    await waitFor(() => expect(screen.getByText(/couldn’t reach LeaveTrack/)).toBeInTheDocument());
  });

  it('when a run would refuse, says why and offers no run (code review)', async () => {
    respond(200, {
      success: true,
      data: { ...PREVIEW, tooFarBehind: true, catchUp: Array(13).fill('2026-01-01') },
    });
    await open();
    expect(await screen.findByText(/13 months were missed/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /accrual now/ })).toBeNull();
  });

  it('shows the first 50 balances and says how many there are (code review)', async () => {
    const rows = Array.from({ length: 60 }, (_, i) => ({
      ...PREVIEW.rows[0]!,
      userId: `u${i}`,
      name: `Person ${String(i).padStart(2, '0')}`,
    }));
    respond(200, { success: true, data: { ...PREVIEW, rows, truncated: false } });
    await open();
    expect(
      await screen.findByText('Showing the first 50 of 60 balances. The run adds every one.'),
    ).toBeInTheDocument();
    expect(screen.queryAllByText('Person 55')).toHaveLength(0);
  });

  it('can’t preview while a run is in flight (code review)', async () => {
    respond(200, { success: true, data: PREVIEW });
    const user = await open();
    let finish: (value: unknown) => void = () => undefined;
    fetchSpy.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    await user.click(await screen.findByRole('button', { name: 'Run January 2027’s accrual now' }));
    expect(screen.getByRole('button', { name: 'Refresh preview' })).toBeDisabled();
    finish({
      status: 200,
      json: async () => ({
        success: true,
        data: { period: '2027-01-01', accrued: true, balancesUpdated: 1, caughtUp: [] },
      }),
    });
    expect(
      await screen.findByText('January 2027 accrued: 1 balances updated.'),
    ).toBeInTheDocument();
  });
});
