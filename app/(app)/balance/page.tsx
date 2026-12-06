import { CalendarPlus, Info } from 'lucide-react';
import { type Metadata } from 'next';
import { BalanceGrid } from '@/components/leave/balance-grid';
import { PageHeader } from '@/components/layout/page-header';
import { ButtonLink } from '@/components/ui/button';
import { Card, CardBody } from '@/components/ui/card';
import { requireSession } from '@/lib/auth/session';
import { getBalanceSummaries, latestAccrualAt } from '@/lib/data/leave-balances';
import { loadOrError } from '@/lib/data/load';
import { formatDate } from '@/lib/utils/dates';

export const metadata: Metadata = { title: 'Balance' };

export default async function BalancePage() {
  const { user } = await requireSession();
  const balances = await loadOrError(() => getBalanceSummaries(user.id), 'your balance');
  const accruedAt = balances.data ? latestAccrualAt(balances.data) : null;

  return (
    <>
      <PageHeader
        title="My balance"
        description={
          accruedAt
            ? `Updated with the monthly accrual on ${formatDate(accruedAt)}.`
            : 'Balances update with the monthly accrual on the 1st.'
        }
        actions={
          <ButtonLink href="/requests/new" leftIcon={<CalendarPlus aria-hidden />}>
            Request leave
          </ButtonLink>
        }
      />
      <h2 className="sr-only">Balance by leave type</h2>
      <BalanceGrid balances={balances.data ?? []} error={balances.error} />

      <Card className="mt-6">
        <CardBody className="flex gap-3">
          <Info aria-hidden className="mt-0.5 size-5 shrink-0 text-info" />
          <div className="text-sm text-fg">
            <h2 className="font-semibold">How balances work</h2>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-fg-muted">
              <li>
                Balances grow automatically on the 1st of each month, based on your leave policy.
              </li>
              <li>Pending requests are shown separately and only deducted once approved.</li>
              <li>
                Vacation, Sick and Unpaid are tracked independently — using one never affects
                another.
              </li>
            </ul>
          </div>
        </CardBody>
      </Card>
    </>
  );
}
