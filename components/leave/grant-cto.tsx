'use client';

import { Gift } from 'lucide-react';
import { useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { DateField, Input, Select, Textarea } from '@/components/ui/form-controls';
import { FormField } from '@/components/ui/form-field';
import type { ApiResponse } from '@/lib/api/response';
import { type CtoGrantee, type CtoGrantOutcome, type ISODate } from '@/lib/types/domain';
import { formatDate } from '@/lib/utils/dates';
import { formatDays } from '@/lib/utils/format';
import { CTO_MAX_DAYS, ctoGrantSchema } from '@/lib/validation/cto';

// A lost response may still have credited: say to check before retrying (code review).
const NETWORK_ERROR =
  'We couldn’t reach LeaveTrack, so we can’t tell whether the credit was saved. Check their CTO credits before trying again.';
const UNREADABLE_RESPONSE = 'Something went wrong. Please try again.';

export type GrantResponse = { ok: true; outcome: CtoGrantOutcome } | { ok: false; error: string };

/** Sends POST /api/cto-credits (TASK-046) and maps the envelope. */
export async function postGrant(body: unknown): Promise<GrantResponse> {
  let response: Response;
  try {
    response = await fetch('/api/cto-credits', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    return { ok: false, error: NETWORK_ERROR };
  }
  let envelope: ApiResponse<CtoGrantOutcome>;
  try {
    envelope = (await response.json()) as ApiResponse<CtoGrantOutcome>;
  } catch {
    return { ok: false, error: UNREADABLE_RESPONSE };
  }
  if (envelope.success) return { ok: true, outcome: envelope.data };
  if (envelope.error.code === 'UNAUTHORIZED') {
    return { ok: false, error: 'Your session has ended. Sign in again, then try again.' };
  }
  return { ok: false, error: envelope.error.message };
}

type Field = 'userId' | 'days' | 'workedOn' | 'reason';

interface GrantCtoProps {
  /** The people this manager or HR admin reviews — scoped in SQL by the page. */
  grantees: CtoGrantee[];
  /** Manila's today, from the server: the latest day that can be credited. */
  today: ISODate;
  /** The list of people couldn't be loaded: say so, instead of hiding the action. */
  error?: string | null;
}

/**
 * "Credit CTO" (TASK-046): a manager credits a direct report who worked extra — overtime, a rest
 * day, a holiday — and HR does the same for people with no manager. Hours stay in the company
 * timesheet; this records the days owed. The server re-checks everything, including who.
 */
export function GrantCto({ grantees, today, error: loadError = null }: GrantCtoProps) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [values, setValues] = useState({ userId: '', days: '1', workedOn: '', reason: '' });
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  function reset() {
    setValues({ userId: '', days: '1', workedOn: '', reason: '' });
    setErrors({});
    setError(null);
  }

  /** Cancel, Escape and the backdrop all close the same way — never while sending. */
  function close() {
    if (busy) return;
    setOpen(false);
    reset();
  }

  async function submit() {
    // Enter in a field while a credit is being sent would send a second, permanent one.
    if (busy) return;
    // An empty or unreadable number field ("1,5") is no number, not 0 (code review).
    const typedDays = values.days.trim() === '' ? Number.NaN : Number(values.days);
    const parsed = ctoGrantSchema.safeParse({ ...values, days: typedDays });
    if (!parsed.success) {
      const next: Partial<Record<Field, string>> = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path[0] as Field;
        next[field] ??= issue.message;
      }
      setErrors(next);
      return;
    }
    setErrors({});
    setBusy(true);
    setError(null);
    const result = await postGrant(parsed.data);
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    const { name, days, expiresOn } = result.outcome;
    setDone(
      `Credited ${formatDays(days)} of CTO to ${name}, usable until ${formatDate(expiresOn)}.`,
    );
    setOpen(false);
    reset();
  }

  if (loadError) {
    return <p className="text-sm text-fg-muted">Crediting CTO is unavailable right now.</p>;
  }
  if (grantees.length === 0) return null;
  return (
    <>
      <Button
        variant="secondary"
        leftIcon={<Gift aria-hidden />}
        onClick={() => {
          setDone(null);
          setOpen(true);
        }}
      >
        Credit CTO
      </Button>
      {/* Outside the dialog, so the result is read after it closes. */}
      {/* Capped width: a long sentence mustn't widen the page header and squeeze the title. */}
      <div aria-live="polite" className="w-full max-w-sm basis-full empty:hidden">
        {done ? (
          <Alert live={false} variant="success" className="mt-3">
            {done}
          </Alert>
        ) : null}
      </div>
      <Dialog
        open={open}
        onClose={close}
        title="Credit CTO"
        description="For extra work — overtime, a rest day or a holiday. Each credit can be used for 3 months after the day worked."
        footer={
          <>
            <Button variant="secondary" disabled={busy} onClick={close}>
              Cancel
            </Button>
            <Button isLoading={busy} onClick={submit}>
              Credit
            </Button>
          </>
        }
      >
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
          className="flex flex-col gap-4"
        >
          {error ? <Alert variant="error">{error}</Alert> : null}
          <FormField id="cto-user" label="Who worked extra" required error={errors.userId}>
            {(control) => (
              <Select
                {...control}
                value={values.userId}
                onChange={(e) => setValues((now) => ({ ...now, userId: e.target.value }))}
              >
                <option value="">Choose a person</option>
                {grantees.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.name}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
          <FormField
            id="cto-worked-on"
            label="Day worked"
            hint="Today or up to 3 months ago"
            required
            error={errors.workedOn}
          >
            {(control) => (
              <DateField
                {...control}
                max={today}
                value={values.workedOn}
                onChange={(e) => setValues((now) => ({ ...now, workedOn: e.target.value }))}
              />
            )}
          </FormField>
          <FormField
            id="cto-days"
            label="Days to credit"
            hint="Half days count: 0.5, 1, 1.5…"
            required
            error={errors.days}
          >
            {(control) => (
              <Input
                {...control}
                type="number"
                inputMode="decimal"
                min={0.5}
                max={CTO_MAX_DAYS}
                step={0.5}
                value={values.days}
                onChange={(e) => setValues((now) => ({ ...now, days: e.target.value }))}
              />
            )}
          </FormField>
          <FormField
            id="cto-reason"
            label="What was the extra work?"
            required
            error={errors.reason}
          >
            {(control) => (
              <Textarea
                {...control}
                rows={3}
                maxLength={500}
                value={values.reason}
                onChange={(e) => setValues((now) => ({ ...now, reason: e.target.value }))}
              />
            )}
          </FormField>
          {/* Enter in a field credits. */}
          <button type="submit" hidden />
        </form>
      </Dialog>
    </>
  );
}
