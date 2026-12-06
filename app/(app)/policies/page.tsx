import { type Metadata } from 'next';
import { PolicyEditor } from '@/components/leave/policy-editor';
import { PolicyHistory } from '@/components/leave/policy-history';
import { PageHeader } from '@/components/layout/page-header';
import { Card } from '@/components/ui/card';
import { requireRole } from '@/lib/auth/session';
import { loadOrError } from '@/lib/data/load';
import { getPolicyChanges, getPolicyTable } from '@/lib/data/policies';

export const metadata: Metadata = { title: 'Leave policies' };

export default async function PoliciesPage() {
  await requireRole('hr_admin');
  const [policies, changes] = await Promise.all([
    loadOrError(() => getPolicyTable(), 'the leave policies'),
    loadOrError(() => getPolicyChanges(), 'the recent policy changes'),
  ]);

  return (
    <>
      <PageHeader
        title="Leave policies"
        description="Monthly accrual per employee and leave type. A change applies from the next accrual on the 1st; balances already accrued don’t change. Unpaid leave has no monthly rate — it never uses a balance."
      />
      <Card>
        <PolicyEditor
          rows={policies.data?.rows ?? []}
          leaveTypes={policies.data?.leaveTypes ?? []}
          error={policies.error}
        />
      </Card>
      <section aria-labelledby="policy-history" className="mt-6">
        <h2 id="policy-history" className="mb-3 text-lg font-semibold text-fg">
          Recent changes
        </h2>
        <Card>
          <PolicyHistory changes={changes.data ?? []} error={changes.error} />
        </Card>
      </section>
    </>
  );
}
