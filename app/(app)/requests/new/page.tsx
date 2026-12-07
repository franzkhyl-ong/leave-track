import { type Metadata } from 'next';
import { LeaveTypeTag } from '@/components/leave/leave-type-tag';
import { PageHeader } from '@/components/layout/page-header';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { requireSession } from '@/lib/auth/session';
import { Alert } from '@/components/ui/alert';
import { getBalanceSummaries } from '@/lib/data/leave-balances';
import { loadOrError } from '@/lib/data/load';
import { formatDays } from '@/lib/utils/format';
import { SubmitRequest } from './submit-request';

export const metadata: Metadata = { title: 'Request leave' };

export default async function NewRequestPage() {
  const { user } = await requireSession();
  const loaded = await loadOrError(() => getBalanceSummaries(user.id), 'your balance');
  const header = (
    <PageHeader
      title="Request leave"
      description="Your manager will be notified when you submit."
    />
  );

  // The form needs the leave types and balances; without them it can't submit either.
  if (!loaded.data) {
    return (
      <>
        {header}
        <Alert variant="error" title="You can’t request leave right now" className="max-w-form">
          {loaded.error}
        </Alert>
      </>
    );
  }

  // CTO can't be requested until "earn before use" (TASK-048): not offered, not listed here.
  const balances = loaded.data.filter((balance) => !balance.leaveType.credited);
  const leaveTypes = balances.map((balance) => balance.leaveType);

  return (
    <>
      {header}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start">
        <Card className="max-w-form lg:order-1">
          <CardBody>
            <SubmitRequest leaveTypes={leaveTypes} balances={balances} />
          </CardBody>
        </Card>

        <Card className="lg:order-2">
          <CardHeader as="h2" title="Available to request" description="After pending requests" />
          <CardBody className="pt-3 md:pt-4">
            <dl className="divide-y divide-border">
              {balances.map((balance) => (
                <div
                  key={balance.leaveType.id}
                  className="flex items-center justify-between gap-4 py-2.5 first:pt-0 last:pb-0"
                >
                  <dt>
                    <LeaveTypeTag name={balance.leaveType.name} />
                  </dt>
                  <dd className="text-right text-sm text-fg tabular-nums">
                    {balance.confirmed === null ? (
                      'Not tracked'
                    ) : (
                      <AvailableDays remaining={balance.confirmed - balance.pending} />
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          </CardBody>
        </Card>
      </div>
    </>
  );
}

/** Pending requests may already exceed the balance (US-01 AC3) — never show a negative figure. */
function AvailableDays({ remaining }: { remaining: number }) {
  if (remaining >= 0) return formatDays(remaining);
  return (
    <>
      {formatDays(0)}
      <span className="block text-xs text-pending">
        Pending requests exceed balance by {formatDays(-remaining)}
      </span>
    </>
  );
}
