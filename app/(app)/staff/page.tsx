import { Download } from 'lucide-react';
import { type Metadata } from 'next';
import { PageHeader } from '@/components/layout/page-header';
import { StaffImport } from '@/components/staff/staff-import';
import { Card } from '@/components/ui/card';
import { requireRole } from '@/lib/auth/session';
import { loadOrError } from '@/lib/data/load';
import { countActiveStaff } from '@/lib/data/users';

export const metadata: Metadata = { title: 'Staff' };

export default async function StaffPage() {
  await requireRole('hr_admin');
  const headcount = await loadOrError(() => countActiveStaff(), 'the staff count');

  return (
    <>
      <PageHeader
        title="Staff"
        description={
          headcount.data !== null
            ? `${headcount.data} current staff. Import the staff list to add people, change roles and managers, and mark leavers.`
            : 'Import the staff list to add people, change roles and managers, and mark leavers.'
        }
      />
      <Card className="flex flex-col gap-4 p-4 md:p-6">
        <a
          href="/staff-import-template.csv"
          download
          className="inline-flex min-h-10 items-center gap-2 self-start text-sm font-medium text-primary hover:underline"
        >
          <Download aria-hidden className="size-4" />
          Download the template
        </a>
        <StaffImport />
      </Card>
    </>
  );
}
