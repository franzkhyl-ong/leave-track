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
}

/** Plain GET form — filters live in the URL so reports are shareable and work without JS. */
export function AuditFilters({ employees, values }: AuditFiltersProps) {
  const hasFilters = Boolean(values.userId || values.from || values.to);
  return (
    <form
      method="get"
      action="/audit"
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
      <FormField id="audit-from" label="From" hint="Philippine time; this day is included">
        {(control) => <DateField {...control} name="from" defaultValue={values.from ?? ''} />}
      </FormField>
      <FormField id="audit-to" label="To" hint="Philippine time; this day is included">
        {(control) => <DateField {...control} name="to" defaultValue={values.to ?? ''} />}
      </FormField>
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
          <ButtonLink href="/audit" variant="ghost" size="lg">
            Clear
          </ButtonLink>
        ) : null}
      </div>
    </form>
  );
}
