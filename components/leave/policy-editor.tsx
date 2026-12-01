'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { PolicyTable } from '@/components/leave/policy-table';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input, Select } from '@/components/ui/form-controls';
import { FormField } from '@/components/ui/form-field';
import type { ApiResponse } from '@/lib/api/response';
import { type LeaveType, type PolicyRow } from '@/lib/types/domain';
import { formatNumber } from '@/lib/utils/format';
import { RATE_MAX, rateSchema, type PolicyChangeInput } from '@/lib/validation/policies';

/**
 * HR edits monthly accrual rates (TASK-022): an Edit dialog per person, or one rate for several
 * people at once. Each change sends the rate shown here, so a rate someone else changed meanwhile
 * is refused (409) rather than silently overwritten. Only types that track a balance are offered —
 * Unpaid stays read-only (AC3). A new rate applies from the next accrual on the 1st.
 */

interface PolicyEditorProps {
  rows: PolicyRow[];
  leaveTypes: LeaveType[];
  error?: string | null;
}

type Notice = { kind: 'success' | 'error'; text: string } | null;

const NETWORK_ERROR = 'We couldn’t reach LeaveTrack. Check your connection and try again.';
const APPLIES = 'Days per month · 0 = no accrual · applies from the next accrual on the 1st';

/** A typed rate, or why it isn't one. Empty means "leave as it is" when there is no rate yet. */
function readRate(value: string): { rate: number } | { error: string } {
  const parsed = rateSchema.safeParse(value.trim() === '' ? Number.NaN : Number(value));
  return parsed.success ? { rate: parsed.data } : { error: parsed.error.issues[0]!.message };
}

async function saveChanges(changes: PolicyChangeInput[]): Promise<Notice & object> {
  try {
    const response = await fetch('/api/policies', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ changes }),
    });
    const body = (await response.json()) as ApiResponse<{ changed: number }>;
    if (!body.success) return { kind: 'error', text: body.error.message };
    const { changed } = body.data;
    return {
      kind: 'success',
      text:
        changed === 0
          ? 'Nothing to change — those rates were already set.'
          : `Saved ${changed} rate ${changed === 1 ? 'change' : 'changes'}. They apply from the next accrual on the 1st.`,
    };
  } catch {
    return { kind: 'error', text: NETWORK_ERROR };
  }
}

export function PolicyEditor({ rows, leaveTypes, error = null }: PolicyEditorProps) {
  const router = useRouter();
  const tracked = leaveTypes.filter((type) => type.tracksBalance);
  const [notice, setNotice] = useState<Notice>(null);
  const [saving, setSaving] = useState(false);

  // One person's dialog.
  const [editing, setEditing] = useState<PolicyRow | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  // Several people at once.
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [bulkType, setBulkType] = useState(tracked[0]?.id ?? '');
  const [bulkRate, setBulkRate] = useState('');
  const [bulkError, setBulkError] = useState<string | null>(null);

  async function submit(changes: PolicyChangeInput[]) {
    setSaving(true);
    const result = await saveChanges(changes);
    setSaving(false);
    setNotice(result);
    if (result.kind === 'success') {
      setEditing(null);
      setSelected(new Set());
      setBulkRate('');
      router.refresh();
    }
  }

  function openEditor(row: PolicyRow) {
    setEditing(row);
    setFieldErrors({});
    setNotice(null);
    setValues(
      Object.fromEntries(
        tracked.map((type) => {
          const rate = row.accruals[type.id];
          return [type.id, rate === null || rate === undefined ? '' : String(rate)];
        }),
      ),
    );
  }

  function saveOne() {
    if (!editing) return;
    const errors: Record<string, string> = {};
    const changes: PolicyChangeInput[] = [];
    for (const type of tracked) {
      const current = editing.accruals[type.id] ?? null;
      const typed = values[type.id] ?? '';
      if (typed.trim() === '' && current === null) continue; // never had one, still none
      const read = readRate(typed);
      if ('error' in read) {
        errors[type.id] = typed.trim() === '' ? 'Enter a rate (0 for no accrual)' : read.error;
        continue;
      }
      changes.push({
        userId: editing.user.id,
        leaveTypeId: type.id,
        rate: read.rate,
        expected: current,
      });
    }
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;
    if (changes.length === 0) {
      setEditing(null);
      return;
    }
    void submit(changes);
  }

  function saveBulk() {
    const read = readRate(bulkRate);
    if ('error' in read) {
      setBulkError(read.error);
      return;
    }
    setBulkError(null);
    void submit(
      rows
        .filter((row) => selected.has(row.user.id))
        .map((row) => ({
          userId: row.user.id,
          leaveTypeId: bulkType,
          rate: read.rate,
          expected: row.accruals[bulkType] ?? null,
        })),
    );
  }

  const toggle = (userId: string) =>
    setSelected((now) => {
      const next = new Set(now);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });

  return (
    <div className="flex flex-col">
      <div aria-live="polite" className="px-4 pt-4 empty:hidden md:px-6">
        {notice ? (
          <Alert live={false} variant={notice.kind === 'success' ? 'success' : 'error'}>
            {notice.text}
          </Alert>
        ) : null}
      </div>

      {selected.size > 0 ? (
        <form
          aria-label="Set one rate for the selected people"
          onSubmit={(event) => {
            event.preventDefault();
            saveBulk();
          }}
          className="m-4 flex flex-col gap-3 rounded-md border border-border bg-surface-muted p-3 sm:flex-row sm:flex-wrap sm:items-end md:mx-6"
        >
          <p className="text-sm font-medium text-fg sm:self-center">{selected.size} selected</p>
          <FormField id="bulk-type" label="Leave type" className="sm:w-40">
            {(control) => (
              <Select {...control} value={bulkType} onChange={(e) => setBulkType(e.target.value)}>
                {tracked.map((type) => (
                  <option key={type.id} value={type.id}>
                    {type.name}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
          <FormField
            id="bulk-rate"
            label="Days per month"
            error={bulkError ?? undefined}
            className="sm:w-40"
          >
            {(control) => (
              <Input
                {...control}
                type="number"
                inputMode="decimal"
                min={0}
                max={RATE_MAX}
                step={0.01}
                value={bulkRate}
                onChange={(e) => setBulkRate(e.target.value)}
              />
            )}
          </FormField>
          <Button type="submit" isLoading={saving}>
            Set rate for {selected.size}
          </Button>
          <Button type="button" variant="ghost" onClick={() => setSelected(new Set())}>
            Clear
          </Button>
        </form>
      ) : null}

      <PolicyTable
        rows={rows}
        leaveTypes={leaveTypes}
        error={error}
        selection={{ selected, onToggle: toggle }}
        onEdit={openEditor}
      />

      <Dialog
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing ? `${editing.user.name}’s monthly accrual` : ''}
        description="A new rate applies from the next accrual on the 1st. Balances already accrued don’t change."
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button onClick={saveOne} isLoading={saving}>
              Save
            </Button>
          </>
        }
      >
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            saveOne();
          }}
          className="flex flex-col gap-4"
        >
          {tracked.map((type) => {
            const current = editing?.accruals[type.id] ?? null;
            return (
              <FormField
                key={type.id}
                id={`rate-${type.id}`}
                label={`${type.name} (days per month)`}
                hint={`${APPLIES}. Now: ${current === null ? 'no policy' : `${formatNumber(current)} d`}.`}
                error={fieldErrors[type.id]}
              >
                {(control) => (
                  <Input
                    {...control}
                    type="number"
                    inputMode="decimal"
                    min={0}
                    max={RATE_MAX}
                    step={0.01}
                    value={values[type.id] ?? ''}
                    onChange={(e) => setValues((now) => ({ ...now, [type.id]: e.target.value }))}
                  />
                )}
              </FormField>
            );
          })}
          {/* Enter in a field saves. */}
          <button type="submit" hidden />
        </form>
      </Dialog>
    </div>
  );
}
