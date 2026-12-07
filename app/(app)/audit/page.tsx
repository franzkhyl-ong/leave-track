import { Download } from 'lucide-react';
import { type Metadata } from 'next';
import { AuditFilters } from '@/components/leave/audit-filters';
import { AuditTabs } from '@/components/leave/audit-tabs';
import { AuditTable, formatRecordCount } from '@/components/leave/audit-table';
import { PageHeader } from '@/components/layout/page-header';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardBody } from '@/components/ui/card';
import { Pager } from '@/components/ui/pager';
import { requireRole } from '@/lib/auth/session';
import { getAuditReport } from '@/lib/data/audit';
import { loadOrError } from '@/lib/data/load';
import { listEmployees } from '@/lib/data/users';
import { auditQuerySchema } from '@/lib/validation/audit';
import { CURSOR_ERROR, decodeCursor } from '@/lib/validation/pagination';

export const metadata: Metadata = { title: 'Audit report' };

interface AuditPageProps {
  searchParams: Promise<{
    userId?: string | string[];
    from?: string | string[];
    to?: string | string[];
    cursor?: string | string[];
  }>;
}

/** An empty form field (`?userId=`) means "no filter". */
const single = (value: string | string[] | undefined) =>
  typeof value === 'string' && value.length > 0 ? value : undefined;

/** The report's URL with its filters, and optionally a page cursor. */
function reportHref(values: Record<string, string | undefined>, cursor?: string): string {
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries({ ...values, cursor })) {
    if (value) search.set(name, value);
  }
  const text = search.toString();
  return text ? `/audit?${text}` : '/audit';
}

/** The same filters as CSV (TASK-037) — never the page cursor: the file is the whole report. */
function exportHref(values: Record<string, string | undefined>): string {
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(values)) {
    if (value) search.set(name, value);
  }
  const text = search.toString();
  return text ? `/api/audit/export?${text}` : '/api/audit/export';
}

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
  const cursorText = single(params.cursor);
  const cursor = cursorText === undefined ? undefined : decodeCursor(cursorText);

  const [report, employees] = await Promise.all([
    !query.success
      ? Promise.resolve({
          data: null,
          error: query.error.issues[0]?.message ?? 'Check the filters',
        })
      : cursor === null
        ? Promise.resolve({ data: null, error: CURSOR_ERROR })
        : loadOrError(() => getAuditReport(query.data, { cursor }), 'the audit report'),
    loadOrError(() => listEmployees(), 'the employee list'),
  ]);

  return (
    <>
      <PageHeader
        title="Audit report"
        description="Every submission and decision, with who made it and when. Records are retained for at least 3 years."
      />
      <AuditTabs active="/audit" />
      <Card className="mb-4">
        <CardBody>
          <AuditFilters employees={employees.data ?? []} values={values} />
        </CardBody>
      </Card>
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border px-4 py-3 md:px-6">
          <h2 className="text-sm font-semibold text-fg">Results</h2>
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm text-fg-muted" aria-live="polite">
              {report.data
                ? formatRecordCount(
                    report.data.first,
                    report.data.entries.length,
                    report.data.total,
                  )
                : null}
            </p>
            {query.success ? (
              // A plain link, not next/link: an API download must not be prefetched or routed.
              <a
                href={exportHref(values)}
                download
                className={buttonVariants({ variant: 'secondary' })}
              >
                <Download aria-hidden />
                Download CSV
                <span className="sr-only"> of these results, every page</span>
              </a>
            ) : null}
          </div>
        </div>
        <AuditTable
          entries={report.data?.entries ?? []}
          error={report.error}
          retainedDeleted={report.data?.retainedDeleted}
        />
        <Pager
          of="records"
          newestHref={cursorText === undefined ? null : reportHref(values)}
          olderHref={report.data?.nextCursor ? reportHref(values, report.data.nextCursor) : null}
          className="border-t border-border"
        />
      </Card>
    </>
  );
}
