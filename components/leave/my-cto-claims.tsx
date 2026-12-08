'use client';

import { Ban, Check, Clock, FilePlus, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { postCto } from '@/components/leave/cto-post';
import { Alert } from '@/components/ui/alert';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { DateField, Input, Textarea } from '@/components/ui/form-controls';
import { FormField } from '@/components/ui/form-field';
import { type CtoClaim, type CtoClaimOutcome, type ISODate } from '@/lib/types/domain';
import { formatDate } from '@/lib/utils/dates';
import { formatDays } from '@/lib/utils/format';
import { CTO_MAX_DAYS, ctoClaimSchema } from '@/lib/validation/cto';

/**
 * Your CTO claims (TASK-047): claim a day you worked extra, see what happened to each claim, and
 * withdraw one still pending. Your manager (or HR, if you have none) decides it in Approvals; an
 * approved claim becomes a credit in the list above. Data arrives via props.
 */

const STATUS: Record<
  CtoClaim['status'],
  { label: string; variant: BadgeProps['variant']; icon: typeof Check }
> = {
  pending: { label: 'Pending', variant: 'warning', icon: Clock },
  approved: { label: 'Credited', variant: 'success', icon: Check },
  rejected: { label: 'Rejected', variant: 'danger', icon: X },
  cancelled: { label: 'Cancelled', variant: 'neutral', icon: Ban },
};

type Field = 'days' | 'workedOn' | 'reason';

interface MyCtoClaimsProps {
  claims: CtoClaim[];
  /** Manila's today, from the server: the latest day that can be claimed. */
  today: ISODate;
  error?: string | null;
}

export function MyCtoClaims({ claims, today, error = null }: MyCtoClaimsProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [values, setValues] = useState({ days: '1', workedOn: '', reason: '' });
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<string | null>(null);

  function close() {
    if (busy) return;
    setOpen(false);
    setValues({ days: '1', workedOn: '', reason: '' });
    setErrors({});
    setFormError(null);
  }

  async function submit() {
    if (busy) return;
    const typedDays = values.days.trim() === '' ? Number.NaN : Number(values.days);
    const parsed = ctoClaimSchema.safeParse({ ...values, days: typedDays });
    if (!parsed.success) {
      const next: Partial<Record<Field, string>> = {};
      for (const issue of parsed.error.issues) next[issue.path[0] as Field] ??= issue.message;
      setErrors(next);
      return;
    }
    setErrors({});
    setBusy(true);
    setFormError(null);
    const result = await postCto<CtoClaim>('/api/cto-claims', parsed.data);
    setBusy(false);
    if (!result.ok) {
      setFormError(result.error);
      return;
    }
    setNotice(
      `Claim sent: ${formatDays(result.data.days)} for ${formatDate(result.data.workedOn)}. It’s waiting for a decision.`,
    );
    setOpen(false);
    setValues({ days: '1', workedOn: '', reason: '' });
    router.refresh();
  }

  async function cancel(claim: CtoClaim) {
    if (cancelling) return;
    setCancelling(claim.id);
    const result = await postCto<CtoClaimOutcome>(`/api/cto-claims/${claim.id}/cancel`, {});
    setCancelling(null);
    setNotice(result.ok ? `Claim for ${formatDate(claim.workedOn)} cancelled.` : result.error);
    // Also on a refusal (it was decided meanwhile): show its real status (code review).
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-fg-muted">
          Worked extra and not credited yet? Claim it — your reviewer decides.
        </p>
        <Button
          variant="secondary"
          leftIcon={<FilePlus aria-hidden />}
          onClick={() => setOpen(true)}
        >
          Claim CTO
        </Button>
      </div>
      <div aria-live="polite" className="empty:hidden">
        {notice ? (
          <Alert live={false} variant="info">
            {notice}
          </Alert>
        ) : null}
      </div>

      {error ? (
        <Alert variant="error" title="Couldn’t load your CTO claims">
          {error}
        </Alert>
      ) : claims.length === 0 ? (
        <p className="text-sm text-fg-muted">No CTO claims yet.</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
          {claims.map((claim) => {
            const { label, variant, icon: Icon } = STATUS[claim.status];
            return (
              <li key={claim.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-fg">
                    {formatDays(claim.days)} for {formatDate(claim.workedOn)}
                  </p>
                  <p className="text-sm text-fg-muted">“{claim.reason}”</p>
                  {claim.status === 'rejected' && claim.decisionReason ? (
                    <p className="text-sm text-fg-muted">
                      Rejected by {claim.decider?.name ?? 'your reviewer'}: “{claim.decisionReason}”
                    </p>
                  ) : null}
                </div>
                <Badge variant={variant}>
                  <Icon aria-hidden />
                  {label}
                </Badge>
                {claim.status === 'pending' ? (
                  <Button
                    variant="ghost"
                    isLoading={cancelling === claim.id}
                    disabled={cancelling !== null && cancelling !== claim.id}
                    aria-label={`Cancel the claim for ${formatDate(claim.workedOn)}`}
                    onClick={() => void cancel(claim)}
                  >
                    Cancel
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      <Dialog
        open={open}
        onClose={close}
        title="Claim CTO"
        description="For a day you worked extra — overtime, a rest day or a holiday. Once approved, the credit can be used for 3 months after that day."
        footer={
          <>
            <Button variant="secondary" disabled={busy} onClick={close}>
              Cancel
            </Button>
            <Button isLoading={busy} onClick={() => void submit()}>
              Send claim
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
          {formError ? <Alert variant="error">{formError}</Alert> : null}
          <FormField
            id="claim-worked-on"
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
            id="claim-days"
            label="Days to claim"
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
            id="claim-reason"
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
          <button type="submit" hidden />
        </form>
      </Dialog>
    </div>
  );
}
