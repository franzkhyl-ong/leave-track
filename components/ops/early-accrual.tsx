'use client';

import { CalendarClock, Eye } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { ResponsiveTable, type Column } from '@/components/ui/responsive-table';
import type { ApiResponse } from '@/lib/api/response';
import type { AccrualPreview, AccrualPreviewRow, AccrualResult } from '@/lib/types/domain';
import { formatNumber } from '@/lib/utils/format';

/**
 * HR's early accrual (TASK-052) — a showcase tool, shown only when DEMO_TOOLS=true. "Preview"
 * lists what next month's accrual would add and writes nothing; "Run it now" runs the real job
 * for that month, once: a second run says it's already done. Shown inside the Monitoring card.
 */

type Notice = { kind: 'success' | 'info' | 'error'; text: string } | null;

const NETWORK_ERROR = 'We couldn’t reach LeaveTrack. Check your connection and try again.';

/** A ledger period (the 1st) as "January 2027", through UTC — never shifted. */
const monthFormatter = new Intl.DateTimeFormat('en-GB', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});
const monthOf = (period: string) => monthFormatter.format(new Date(`${period}T00:00:00Z`));

const days = (value: number) => `${formatNumber(value)} d`;

/** Rows shown in the card: the preview is a check, not a report (code review: 800 staff × 2 types). */
const SHOWN = 50;

const COLUMNS: Column<AccrualPreviewRow>[] = [
  { key: 'name', header: 'Person', cell: (row) => row.name, primary: true },
  { key: 'type', header: 'Leave type', cell: (row) => row.leaveType },
  { key: 'now', header: 'Now', cell: (row) => days(row.now), align: 'right' },
  { key: 'rate', header: 'Rate', cell: (row) => `+${days(row.rate)}`, align: 'right' },
  { key: 'after', header: 'After', cell: (row) => days(row.after), align: 'right' },
];

export function EarlyAccrual() {
  const router = useRouter();
  const [preview, setPreview] = useState<AccrualPreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  async function loadPreview() {
    setLoading(true);
    setNotice(null);
    try {
      const response = await fetch('/api/ops/demo-accrual', { cache: 'no-store' });
      const body = (await response.json()) as ApiResponse<AccrualPreview>;
      if (body.success) setPreview(body.data);
      else setNotice({ kind: 'error', text: body.error.message });
    } catch {
      setNotice({ kind: 'error', text: NETWORK_ERROR });
    } finally {
      setLoading(false);
    }
  }

  async function run() {
    setRunning(true);
    setNotice(null);
    try {
      const response = await fetch('/api/ops/demo-accrual', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      const body = (await response.json()) as ApiResponse<AccrualResult>;
      if (!body.success) {
        setNotice({ kind: 'error', text: body.error.message });
        return;
      }
      const month = monthOf(body.data.period);
      setNotice(
        body.data.accrued
          ? {
              kind: 'success',
              text: `${month} accrued: ${body.data.balancesUpdated} balances updated.`,
            }
          : { kind: 'info', text: `${month} was already accrued — nothing changed.` },
      );
      setPreview(null);
      // Last accrual and every balance shown on this page come from the server.
      router.refresh();
    } catch {
      setNotice({ kind: 'error', text: NETWORK_ERROR });
    } finally {
      setRunning(false);
    }
  }

  return (
    <section
      aria-labelledby="early-accrual-title"
      className="flex flex-col gap-3 border-t border-border pt-4"
    >
      <div className="flex flex-col gap-1">
        <h3 id="early-accrual-title" className="text-sm font-semibold text-fg">
          Demo: next month’s accrual
        </h3>
        <p className="text-sm text-fg-muted">
          Adds next month’s leave to everyone now, at today’s rates. It runs once a month; the
          scheduled run on the 1st then skips that month.
        </p>
      </div>

      <div aria-live="polite" className="empty:hidden">
        {notice ? (
          <Alert
            live={false}
            variant={
              notice.kind === 'success' ? 'success' : notice.kind === 'info' ? 'info' : 'error'
            }
          >
            {notice.text}
          </Alert>
        ) : null}
      </div>

      <div>
        <Button
          variant="secondary"
          leftIcon={<Eye aria-hidden />}
          onClick={() => void loadPreview()}
          isLoading={loading}
          // Not while a run is in flight: a preview read before it lands would offer Run again.
          disabled={running}
        >
          {preview ? 'Refresh preview' : 'Preview next month’s accrual'}
        </Button>
      </div>

      {preview ? (
        <div className="flex flex-col gap-3">
          {preview.claimed ? (
            <Alert variant="info">
              {monthOf(preview.period)} is already accrued. Running it again would change nothing.
            </Alert>
          ) : preview.tooFarBehind ? (
            <Alert variant="error">
              {preview.catchUp.length} months were missed since the last accrual — more than a run
              catches up, so it would add nothing. See “Accrual: check and re-run” in the README.
            </Alert>
          ) : (
            <p className="text-sm text-fg">
              {monthOf(preview.period)}, at the current rates
              {preview.catchUp.length > 0
                ? `, after catching up ${preview.catchUp.map(monthOf).join(', ')}`
                : ''}
              :
            </p>
          )}
          {preview.rows.length === 0 ? (
            <p className="text-sm text-fg-muted">No one accrues: nobody has a leave policy yet.</p>
          ) : (
            <>
              <ResponsiveTable
                caption={`What ${monthOf(preview.period)}’s accrual adds`}
                columns={COLUMNS}
                rows={preview.rows.slice(0, SHOWN)}
                getRowKey={(row) => `${row.userId}:${row.leaveType}`}
              />
              {preview.rows.length > SHOWN || preview.truncated ? (
                <p className="text-sm text-fg-muted">
                  Showing the first {SHOWN} of {preview.truncated ? 'more than ' : ''}
                  {formatNumber(preview.rows.length)} balances. The run adds every one.
                </p>
              ) : null}
            </>
          )}
          {preview.claimed || preview.tooFarBehind ? null : (
            <div>
              <Button
                leftIcon={<CalendarClock aria-hidden />}
                onClick={() => void run()}
                isLoading={running}
                disabled={loading}
              >
                Run {monthOf(preview.period)}’s accrual now
              </Button>
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}
