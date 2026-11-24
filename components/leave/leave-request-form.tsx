'use client';

import { Send } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { DateField, Select, Textarea } from '@/components/ui/form-controls';
import { FormField } from '@/components/ui/form-field';
import { type LeaveBalanceSummary, type LeaveType } from '@/lib/types/domain';
import { countWeekdays } from '@/lib/utils/dates';
import { formatDays } from '@/lib/utils/format';
import {
  leaveRequestSchema,
  type LeaveRequestField,
  type LeaveRequestInput,
} from '@/lib/validation/leave-request';

export type SubmitResult = { ok: true } | { ok: false; error: string };

export interface LeaveRequestFormProps {
  leaveTypes: LeaveType[];
  balances: LeaveBalanceSummary[];
  /** Wired on Day 1 (TASK-011) to POST /api/leave-requests. Absent on Day 0. */
  onSubmit?: (input: LeaveRequestInput) => Promise<SubmitResult>;
  defaultValues?: Partial<LeaveRequestInput>;
}

type FieldErrors = Partial<Record<LeaveRequestField, string>>;
type FormStatus =
  | { kind: 'idle' }
  | { kind: 'submitting' }
  | { kind: 'success' }
  | { kind: 'error'; message: string }
  | { kind: 'not-connected' };

export function LeaveRequestForm({
  leaveTypes,
  balances,
  onSubmit,
  defaultValues,
}: LeaveRequestFormProps) {
  const [values, setValues] = useState<LeaveRequestInput>({
    leaveTypeId: defaultValues?.leaveTypeId ?? leaveTypes[0]?.id ?? '',
    startDate: defaultValues?.startDate ?? '',
    endDate: defaultValues?.endDate ?? '',
    reason: defaultValues?.reason ?? '',
  });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [status, setStatus] = useState<FormStatus>({ kind: 'idle' });

  const selectedBalance = balances.find((balance) => balance.leaveType.id === values.leaveTypeId);
  const days =
    values.startDate && values.endDate ? countWeekdays(values.startDate, values.endDate) : 0;
  const remaining =
    selectedBalance && selectedBalance.confirmed !== null
      ? selectedBalance.confirmed - selectedBalance.pending
      : null;
  // US-01 AC3: warn, never block. Untracked types (Unpaid) never warn (US-08 AC2).
  // Only once a valid range is chosen — pending requests can already exceed the balance.
  const exceedsBalance = days > 0 && remaining !== null && days > remaining;

  function update<K extends LeaveRequestField>(field: K, value: LeaveRequestInput[K]) {
    const next = { ...values, [field]: value };
    setValues(next);
    if (status.kind !== 'idle' && status.kind !== 'submitting') setStatus({ kind: 'idle' });
    // Re-validate a field once it has shown an error, and keep the date pair in sync.
    if (errors[field] || (field === 'startDate' && errors.endDate)) {
      setErrors(validate(next));
    }
  }

  function validate(input: LeaveRequestInput): FieldErrors {
    const result = leaveRequestSchema.safeParse(input);
    if (result.success) return {};
    const fieldErrors: FieldErrors = {};
    for (const issue of result.error.issues) {
      const field = issue.path[0] as LeaveRequestField | undefined;
      if (field && !fieldErrors[field]) fieldErrors[field] = issue.message;
    }
    return fieldErrors;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fieldErrors = validate(values);
    setErrors(fieldErrors);
    if (Object.keys(fieldErrors).length > 0) {
      setStatus({ kind: 'idle' });
      return;
    }
    if (!onSubmit) {
      setStatus({ kind: 'not-connected' });
      return;
    }
    setStatus({ kind: 'submitting' });
    const result = await onSubmit(leaveRequestSchema.parse(values));
    setStatus(result.ok ? { kind: 'success' } : { kind: 'error', message: result.error });
  }

  const hasErrors = Object.keys(errors).length > 0;

  return (
    <form noValidate onSubmit={handleSubmit} className="flex flex-col gap-5">
      {hasErrors ? (
        <Alert variant="error" title="Check the highlighted fields">
          Fix the errors below, then submit again.
        </Alert>
      ) : null}

      <FormField id="leaveTypeId" label="Leave type" required error={errors.leaveTypeId}>
        {(control) => (
          <Select
            {...control}
            name="leaveTypeId"
            value={values.leaveTypeId}
            onChange={(event) => update('leaveTypeId', event.target.value)}
          >
            {leaveTypes.map((type) => (
              <option key={type.id} value={type.id}>
                {type.name}
              </option>
            ))}
          </Select>
        )}
      </FormField>

      <div className="grid gap-5 sm:grid-cols-2">
        <FormField id="startDate" label="Start date" required error={errors.startDate}>
          {(control) => (
            <DateField
              {...control}
              name="startDate"
              value={values.startDate}
              onChange={(event) => update('startDate', event.target.value)}
            />
          )}
        </FormField>
        <FormField id="endDate" label="End date" required error={errors.endDate}>
          {(control) => (
            <DateField
              {...control}
              name="endDate"
              min={values.startDate || undefined}
              value={values.endDate}
              onChange={(event) => update('endDate', event.target.value)}
              onBlur={() => setErrors(validate(values))}
            />
          )}
        </FormField>
      </div>

      {days > 0 ? (
        <p className="-mt-2 text-sm text-fg-muted" aria-live="polite">
          {formatDays(days)} of leave (weekdays only)
        </p>
      ) : null}

      {exceedsBalance ? (
        <Alert variant="warning" title="This is more than your remaining balance">
          You have {formatDays(Math.max(remaining ?? 0, 0))} of {selectedBalance?.leaveType.name}{' '}
          left after pending requests. You can still submit — HR can approve an override.
        </Alert>
      ) : null}

      <FormField
        id="reason"
        label="Reason"
        required
        hint="Visible to your manager and HR."
        error={errors.reason}
      >
        {(control) => (
          <Textarea
            {...control}
            name="reason"
            maxLength={500}
            value={values.reason}
            onChange={(event) => update('reason', event.target.value)}
          />
        )}
      </FormField>

      {status.kind === 'not-connected' ? (
        <Alert variant="info" title="Looks good — submission isn’t connected yet">
          This scaffold doesn’t save requests. Submitting is wired up in the next build step.
        </Alert>
      ) : null}
      {status.kind === 'success' ? (
        <Alert variant="success" title="Request submitted">
          Your manager has been notified. You’ll see the decision in My requests.
        </Alert>
      ) : null}
      {status.kind === 'error' ? (
        <Alert variant="error" title="Couldn’t submit your request">
          {status.message}
        </Alert>
      ) : null}

      <div className="flex flex-col-reverse gap-3 pt-1 sm:flex-row sm:justify-end">
        <Button
          type="submit"
          size="lg"
          isLoading={status.kind === 'submitting'}
          leftIcon={<Send aria-hidden />}
          className="sm:min-w-40"
        >
          {status.kind === 'submitting' ? 'Submitting…' : 'Submit request'}
        </Button>
      </div>
    </form>
  );
}
