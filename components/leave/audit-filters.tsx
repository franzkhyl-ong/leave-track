import { Search } from 'lucide-react';
import { Button, ButtonLink } from '@/components/ui/button';
import { DateField, Select } from '@/components/ui/form-controls';
import { FormField } from '@/components/ui/form-field';
import { type User } from '@/lib/types/domain';

export interface AuditFilterValues {
  userId?: string;
  from?: string;
  to?: string;
}

interface AuditFiltersProps {
  employees: (Pick<User, 'id' | 'name'> & { left?: boolean })[];
  values: AuditFilterValues;
  /** Which report the filters apply to: the decisions (default) or the CTO record (TASK-048). */
  action?: '/audit' | '/audit/cto';
}

/** The date note under the row, shared by From and To (TASK-038's Philippine days). */
const DATES_NOTE_ID = 'audit-dates-note';

/**
 * Plain GET form — filters live in the URL so reports are shareable and work without JS. The date
 * note sits under the whole row rather than under each date, so every control lines up on desktop;
 * both dates still point to it for screen readers.
 */
export function AuditFilters({ employees, values, action = '/audit' }: AuditFiltersProps) {
  const hasFilters = Boolean(values.userId || values.from || values.to);
  return (
    <form
      method="get"
      action={action}
      role="search"
      aria-label="Filter audit report"
      className="grid gap-4 sm:grid-cols-2 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto] xl:items-end"
    >
      <FormField id="audit-user" label="Employee" className="sm:col-span-2 xl:col-span-1">
        {(control) => (
          <Select {...control} name="userId" defaultValue={values.userId ?? ''}>
            <option value="">All employees</option>
            {employees.map((employee) => (
              <option key={employee.id} value={employee.id}>
                {employee.left ? `${employee.name} (left)` : employee.name}
              </option>
            ))}
          </Select>
        )}
      </FormField>
      <FormField id="audit-from" label="From" describedBy={DATES_NOTE_ID}>
        {(control) => <DateField {...control} name="from" defaultValue={values.from ?? ''} />}
      </FormField>
      <FormField id="audit-to" label="To" describedBy={DATES_NOTE_ID}>
        {(control) => <DateField {...control} name="to" defaultValue={values.to ?? ''} />}
      </FormField>
      {/* Right after the dates on phones (and for screen readers); under the whole row on desktop.
          `-mt-2` pulls it 8px into the form's `gap-4`, so it sits with the dates — change both
          together. */}
      <p
        id={DATES_NOTE_ID}
        className="-mt-2 text-sm text-fg-muted sm:col-span-2 xl:order-last xl:col-span-4 xl:mt-0"
      >
        Dates are Philippine time, and both the From and To days are included.
      </p>
      <div className="flex gap-2 sm:col-span-2 xl:col-span-1">
        <Button
          type="submit"
          size="lg"
          leftIcon={<Search aria-hidden />}
          className="flex-1 xl:flex-none"
        >
          Run report
        </Button>
        {hasFilters ? (
          <ButtonLink href={action} variant="ghost" size="lg">
            Clear
          </ButtonLink>
        ) : null}
      </div>
    </form>
  );
}
