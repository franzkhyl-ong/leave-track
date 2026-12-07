'use client';

import { Send } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { DateField, Select, Textarea } from '@/components/ui/form-controls';
import { FormField } from '@/components/ui/form-field';
import {
  type Approver,
  type BalanceWarning,
  type LeaveBalanceSummary,
  type LeaveType,
} from '@/lib/types/domain';
import { countLeaveDays } from '@/lib/utils/dates';
import { formatDays } from '@/lib/utils/format';
import {
  leaveRequestSchema,
  type LeaveRequestField,
  type LeaveRequestInput,
} from '@/lib/validation/leave-request';

export type SubmitResult =
  { ok: true; approver: Approver; warning: BalanceWarning | null } | { ok: false; error: string };

export interface LeaveRequestFormProps {
  leaveTypes: LeaveType[];
  balances: LeaveBalanceSummary[];
  /** Sends the request (POST /api/leave-requests — see app/(app)/requests/new). */
  onSubmit: (input: LeaveRequestInput) => Promise<SubmitResult>;
  defaultValues?: Partial<LeaveRequestInput>;
}

type FieldErrors = Partial<Record<LeaveRequestField, string>>;
type FormStatus =
  | { kind: 'idle' }
  | { kind: 'submitting' }
  | { kind: 'success'; approver: Approver; warning: BalanceWarning | null }
  | { kind: 'error'; message: string };

/** A single-day request is a full day, a morning, or an afternoon. */
type DayPortion = 'full' | 'morning' | 'afternoon';

function portionOf(values: LeaveRequestInput): DayPortion {
  if (values.startHalfDay) return 'afternoon';
  if (values.endHalfDay) return 'morning';
  return 'full';
}

const isSingleDay = (values: LeaveRequestInput) =>
  Boolean(values.startDate) && values.startDate === values.endDate;

export function LeaveRequestForm({
  leaveTypes,
  balances,
  onSubmit,
  defaultValues,
}: LeaveRequestFormProps) {
  const initialValues: LeaveRequestInput = {
    leaveTypeId: defaultValues?.leaveTypeId ?? leaveTypes[0]?.id ?? '',
    startDate: defaultValues?.startDate ?? '',
    endDate: defaultValues?.endDate ?? '',
    startHalfDay: defaultValues?.startHalfDay ?? false,
    endHalfDay: defaultValues?.endHalfDay ?? false,
    reason: defaultValues?.reason ?? '',
  };
  const [values, setValues] = useState<LeaveRequestInput>(initialValues);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [status, setStatus] = useState<FormStatus>({ kind: 'idle' });

  const selectedBalance = balances.find((balance) => balance.leaveType.id === values.leaveTypeId);
  const days =
    values.startDate && values.endDate
      ? countLeaveDays(values.startDate, values.endDate, values)
      : 0;
  const singleDay = isSingleDay(values);
  const remaining =
    selectedBalance && selectedBalance.confirmed !== null
      ? selectedBalance.confirmed - selectedBalance.pending
      : null;
  // US-01 AC3: warn, never block. Untracked types (Unpaid) never warn (US-08 AC2).
  // Only once a valid range is chosen — pending requests can already exceed the balance.
  const exceedsBalance = days > 0 && remaining !== null && days > remaining;

  function update<K extends LeaveRequestField>(field: K, value: LeaveRequestInput[K]) {
    const next = { ...values, [field]: value };
    // Half-day choices mean different things for one day vs. a range — reset on a switch.
    if (isSingleDay(next) !== isSingleDay(values)) {
      next.startHalfDay = false;
      next.endHalfDay = false;
    }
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

  // On a phone the Submit button is far below the fields: after a failed check, move focus to
  // the first invalid field so it scrolls into view and its error is announced (US-06).
  const formRef = useRef<HTMLFormElement>(null);
  const [focusRequest, setFocusRequest] = useState(0);
  useEffect(() => {
    if (focusRequest === 0) return;
    formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [focusRequest]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fieldErrors = validate(values);
    setErrors(fieldErrors);
    if (Object.keys(fieldErrors).length > 0) {
      setStatus({ kind: 'idle' });
      setFocusRequest((n) => n + 1);
      return;
    }
    setStatus({ kind: 'submitting' });
    const result = await onSubmit(leaveRequestSchema.parse(values));
    if (!result.ok) {
      setStatus({ kind: 'error', message: result.error });
      return;
    }
    // Start the next request blank (keep the leave type). Never re-fill the dates just
    // submitted: a second click would 409 against the request we just created.
    setValues({
      leaveTypeId: values.leaveTypeId,
      startDate: '',
      endDate: '',
      startHalfDay: false,
      endHalfDay: false,
      reason: '',
    });
    setStatus({ kind: 'success', approver: result.approver, warning: result.warning });
  }

  function setPortion(portion: DayPortion) {
    setValues({
      ...values,
      startHalfDay: portion === 'afternoon',
      endHalfDay: portion === 'morning',
    });
    if (status.kind !== 'idle' && status.kind !== 'submitting') setStatus({ kind: 'idle' });
  }

  const hasErrors = Object.keys(errors).length > 0;

  return (
    <form ref={formRef} noValidate onSubmit={handleSubmit} className="flex flex-col gap-5">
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

      {values.startDate && values.endDate && values.endDate >= values.startDate ? (
        singleDay ? (
          <FormField id="dayPortion" label="Duration">
            {(control) => (
              <Select
                {...control}
                name="dayPortion"
                value={portionOf(values)}
                onChange={(event) => setPortion(event.target.value as DayPortion)}
              >
                <option value="full">Full day</option>
                <option value="morning">Morning only</option>
                <option value="afternoon">Afternoon only</option>
              </Select>
            )}
          </FormField>
        ) : (
          <div className="grid gap-5 sm:grid-cols-2">
            <FormField id="startHalfDay" label="First day">
              {(control) => (
                <Select
                  {...control}
                  name="startHalfDay"
                  value={values.startHalfDay ? 'half' : 'full'}
                  onChange={(event) => update('startHalfDay', event.target.value === 'half')}
                >
                  <option value="full">Full day</option>
                  <option value="half">Afternoon only</option>
                </Select>
              )}
            </FormField>
            <FormField id="endHalfDay" label="Last day">
              {(control) => (
                <Select
                  {...control}
                  name="endHalfDay"
                  value={values.endHalfDay ? 'half' : 'full'}
                  onChange={(event) => update('endHalfDay', event.target.value === 'half')}
                >
                  <option value="full">Full day</option>
                  <option value="half">Morning only</option>
                </Select>
              )}
            </FormField>
          </div>
        )
      ) : null}

      {days > 0 ? (
        <p className="-mt-2 text-sm text-fg-muted" aria-live="polite">
          {formatDays(days)} of leave, weekends included
        </p>
      ) : null}

      {exceedsBalance && selectedBalance?.leaveType.credited ? (
        // CTO is refused, not warned (TASK-048 code review): say so before they try.
        <Alert variant="warning" title="This is more CTO than you’ve earned">
          You have {formatDays(Math.max(remaining ?? 0, 0))} of CTO left after pending requests. CTO
          must be earned before it’s taken, so a request for more is refused — and only credits
          still valid on these dates count.
        </Alert>
      ) : exceedsBalance ? (
        <Alert variant="warning" title="This is more than your remaining balance">
          You have {formatDays(Math.max(remaining ?? 0, 0))} of {selectedBalance?.leaveType.name}{' '}
          left after pending requests. You can still submit — your approver will see the shortfall.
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

      {status.kind === 'success' ? (
        <Alert variant="success" title="Request submitted">
          {status.approver.kind === 'manager'
            ? `${status.approver.name} has been notified and will review it.`
            : 'You don’t have a manager assigned, so HR has been notified and will review it.'}
        </Alert>
      ) : null}
      {status.kind === 'success' && status.warning ? (
        <Alert variant="warning" title="Submitted over your balance">
          This request is {formatDays(status.warning.requested)} of {status.warning.leaveTypeName};
          you had {formatDays(Math.max(status.warning.remaining, 0))} left after pending requests.
          Your approver will see this when deciding.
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
