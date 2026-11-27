import { type Metadata } from 'next';
import { PolicyTable } from '@/components/leave/policy-table';
import { PageHeader } from '@/components/layout/page-header';
import { Card } from '@/components/ui/card';
import { requireRole } from '@/lib/auth/session';
import { loadOrError } from '@/lib/data/load';
import { getPolicyTable } from '@/lib/data/policies';

export const metadata: Metadata = { title: 'Leave policies' };

export default async function PoliciesPage() {
  await requireRole('hr_admin');
  const policies = await loadOrError(() => getPolicyTable(), 'leave policies');

  return (
    <>
      <PageHeader
        title="Leave policies"
        description="Monthly accrual per employee and leave type. Balances update automatically on the 1st."
      />
      <Card>
        <PolicyTable
          rows={policies.data?.rows ?? []}
          leaveTypes={policies.data?.leaveTypes ?? []}
          error={policies.error}
        />
      </Card>
    </>
  );
}
