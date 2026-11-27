import { type Metadata } from 'next';
import { AuditFilters } from '@/components/leave/audit-filters';
import { AuditTable, formatRecordCount } from '@/components/leave/audit-table';
import { PageHeader } from '@/components/layout/page-header';
import { Card, CardBody } from '@/components/ui/card';
import { requireRole } from '@/lib/auth/session';
import { getAuditReport } from '@/lib/data/audit';
import { loadOrError } from '@/lib/data/load';
import { listEmployees } from '@/lib/data/users';
import { auditQuerySchema } from '@/lib/validation/audit';

export const metadata: Metadata = { title: 'Audit report' };

interface AuditPageProps {
  searchParams: Promise<{
    userId?: string | string[];
    from?: string | string[];
    to?: string | string[];
  }>;
}

/** An empty form field (`?userId=`) means "no filter". */
const single = (value: string | string[] | undefined) =>
  typeof value === 'string' && value.length > 0 ? value : undefined;

export default async function AuditPage({ searchParams }: AuditPageProps) {
  await requireRole('hr_admin');
  const params = await searchParams;
  const values = {
    userId: single(params.userId),
    from: single(params.from),
    to: single(params.to),
  };
  // Invalid filters (e.g. from after to) are reported, never silently dropped.
  const query = auditQuerySchema.safeParse(values);

  const [report, employees] = await Promise.all([
    query.success
      ? loadOrError(() => getAuditReport(query.data), 'audit report')
      : Promise.resolve({
          data: null,
          error: query.error.issues[0]?.message ?? 'Check the filters',
        }),
    loadOrError(() => listEmployees(), 'employee list'),
  ]);

  return (
    <>
      <PageHeader
        title="Audit report"
        description="Every submission and decision, with who made it and when. Records are retained for at least 3 years."
      />
      <Card className="mb-4">
        <CardBody>
          <AuditFilters employees={employees.data ?? []} values={values} />
        </CardBody>
      </Card>
      <Card>
        <div className="flex items-center justify-between border-b border-border px-4 py-3 md:px-6">
          <h2 className="text-sm font-semibold text-fg">Results</h2>
          <p className="text-sm text-fg-muted" aria-live="polite">
            {report.data ? formatRecordCount(report.data.entries.length, report.data.total) : null}
          </p>
        </div>
        <AuditTable
          entries={report.data?.entries ?? []}
          error={report.error}
          truncated={report.data?.truncated}
          retainedDeleted={report.data?.retainedDeleted}
        />
      </Card>
    </>
  );
}
