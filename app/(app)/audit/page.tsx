import { type Metadata } from 'next';
import { AuditFilters } from '@/components/leave/audit-filters';
import { AuditTable } from '@/components/leave/audit-table';
import { PageHeader } from '@/components/layout/page-header';
import { Card, CardBody } from '@/components/ui/card';
import { requireRole } from '@/lib/auth/session';
import { getAuditEntries, getUsers } from '@/lib/mock';

export const metadata: Metadata = { title: 'Audit report' };

interface AuditPageProps {
  searchParams: Promise<{
    userId?: string | string[];
    from?: string | string[];
    to?: string | string[];
  }>;
}

const single = (value: string | string[] | undefined) =>
  typeof value === 'string' && value.length > 0 ? value : undefined;
const isoDate = (value: string | undefined) =>
  value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : undefined;

export default async function AuditPage({ searchParams }: AuditPageProps) {
  await requireRole('hr_admin');
  const params = await searchParams;
  const filters = {
    userId: single(params.userId),
    from: isoDate(single(params.from)),
    to: isoDate(single(params.to)),
  };
  // Day 1 (TASK-015): GET /api/audit/:userId — excludes soft-deleted rows, never purges.
  const entries = getAuditEntries(filters);
  const employees = getUsers()
    .map((user) => ({ id: user.id, name: user.name }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return (
    <>
      <PageHeader
        title="Audit report"
        description="Every submission and decision, with who made it and when. Records are retained for at least 3 years."
      />
      <Card className="mb-4">
        <CardBody>
          <AuditFilters employees={employees} values={filters} />
        </CardBody>
      </Card>
      <Card>
        <div className="flex items-center justify-between border-b border-border px-4 py-3 md:px-6">
          <h2 className="text-sm font-semibold text-fg">Results</h2>
          <p className="text-sm text-fg-muted" aria-live="polite">
            {entries.length} {entries.length === 1 ? 'record' : 'records'}
          </p>
        </div>
        <AuditTable entries={entries} />
      </Card>
    </>
  );
}
