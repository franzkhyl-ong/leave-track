'use client';

import { Check, Gift, UserX, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { postCto } from '@/components/leave/cto-post';
import { Alert } from '@/components/ui/alert';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/form-controls';
import { FormField } from '@/components/ui/form-field';
import { type CtoClaim, type CtoClaimOutcome } from '@/lib/types/domain';
import { formatDate } from '@/lib/utils/dates';
import { formatDays } from '@/lib/utils/format';
import { REJECTION_REASON_MAX } from '@/lib/validation/decision';

/**
 * CTO claims waiting for this approver (TASK-047), on Approvals → Pending: kept apart from leave
 * requests by their own heading, a gift icon and the words "CTO claim". Approve credits the days;
 * reject needs a reason. The list is the approver's scope, loaded by the page.
 */
export function CtoClaimQueue({
  claims,
  error = null,
}: {
  claims: CtoClaim[];
  error?: string | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<CtoClaim | null>(null);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | undefined>();
  const [sendError, setSendError] = useState<string | null>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);

  /** Sends a decision; resolves to whether it went through. */
  async function decide(
    claim: CtoClaim,
    body: { decision: 'approve' } | { decision: 'reject'; reason: string },
  ): Promise<string | null> {
    if (busy) return null;
    setBusy(claim.id);
    const result = await postCto<CtoClaimOutcome>(`/api/cto-claims/${claim.id}/decision`, body);
    setBusy(null);
    const who = `${claim.claimant.name}’s CTO claim for ${formatDate(claim.workedOn)}`;
    setNotice(
      result.ok
        ? result.data.status === 'approved'
          ? `Approved ${who}: ${formatDays(claim.days)} credited.`
          : `Rejected ${who}.`
        : result.error,
    );
    // Also on a refusal: the claim may have been decided, cancelled or moved meanwhile, and a
    // stale card would keep offering the same buttons (code review).
    router.refresh();
    return result.ok ? null : result.error;
  }

  if (error) {
    return (
      <Alert variant="error" title="Couldn’t load CTO claims">
        {error}
      </Alert>
    );
  }
  if (claims.length === 0 && !notice) return null;
  return (
    <section aria-labelledby="cto-claim-queue-heading" className="mb-6 max-w-3xl">
      <h3 id="cto-claim-queue-heading" className="mb-3 text-base font-semibold text-fg">
        CTO claims <span className="text-fg-muted">({claims.length})</span>
      </h3>
      <div aria-live="polite" className="mb-3 empty:hidden">
        {notice ? (
          <Alert live={false} variant="info">
            {notice}
          </Alert>
        ) : null}
      </div>
      <ul className="flex flex-col gap-4">
        {claims.map((claim) => (
          <li key={claim.id}>
            <Card className="p-4 md:p-5">
              <article aria-labelledby={`claim-${claim.id}-title`}>
                <div className="flex items-start gap-3">
                  <Avatar name={claim.claimant.name} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                      <h4 id={`claim-${claim.id}-title`} className="font-semibold text-fg">
                        {claim.claimant.name}
                      </h4>
                      <span className="flex flex-wrap items-center gap-1.5">
                        {claim.claimant.left ? (
                          <Badge>
                            <UserX aria-hidden />
                            Left
                          </Badge>
                        ) : null}
                        <Badge variant="info">
                          <Gift aria-hidden />
                          CTO claim
                        </Badge>
                      </span>
                    </div>
                    <p className="mt-1 text-sm text-fg">
                      {formatDays(claim.days)} for work on {formatDate(claim.workedOn)}
                    </p>
                  </div>
                </div>
                <p className="mt-3 rounded-md bg-surface-muted px-3 py-2 text-sm text-fg">
                  <span className="sr-only">Reason: </span>“{claim.reason}”
                </p>
                <div className="mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-t border-border pt-3">
                  <span className="text-xs text-fg-muted">
                    Claimed {formatDate(claim.createdAt)}
                  </span>
                  <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto">
                    <Button
                      variant="secondary"
                      leftIcon={<X aria-hidden />}
                      disabled={busy !== null}
                      onClick={() => {
                        setReason('');
                        setReasonError(undefined);
                        setSendError(null);
                        setRejecting(claim);
                      }}
                    >
                      Reject
                    </Button>
                    <Button
                      leftIcon={<Check aria-hidden />}
                      disabled={busy !== null && busy !== claim.id}
                      isLoading={busy === claim.id}
                      onClick={() => void decide(claim, { decision: 'approve' })}
                    >
                      Approve
                    </Button>
                  </div>
                </div>
              </article>
            </Card>
          </li>
        ))}
      </ul>
      <Dialog
        open={rejecting !== null}
        onClose={() => setRejecting(null)}
        initialFocusRef={reasonRef}
        title={
          rejecting ? `Reject ${rejecting.claimant.name}’s CTO claim?` : 'Reject this CTO claim?'
        }
        description="No CTO is credited. Your reason is shown to them."
        footer={
          <>
            <Button variant="secondary" disabled={busy !== null} onClick={() => setRejecting(null)}>
              Keep it
            </Button>
            <Button
              variant="danger"
              isLoading={rejecting !== null && busy === rejecting.id}
              onClick={() => {
                const text = reason.trim();
                if (!text) return setReasonError('Add a reason so they know why');
                const claim = rejecting!;
                // Close only once it went through, so a failed send keeps the typed reason.
                void decide(claim, { decision: 'reject', reason: text }).then((failure) => {
                  if (failure) setSendError(failure);
                  else setRejecting(null);
                });
              }}
            >
              Reject claim
            </Button>
          </>
        }
      >
        {sendError ? (
          <Alert variant="error" className="mb-3">
            {sendError}
          </Alert>
        ) : null}
        <FormField id="claim-reject-reason" label="Reason" required error={reasonError}>
          {(control) => (
            <Textarea
              {...control}
              ref={reasonRef}
              rows={3}
              maxLength={REJECTION_REASON_MAX}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          )}
        </FormField>
      </Dialog>
    </section>
  );
}
