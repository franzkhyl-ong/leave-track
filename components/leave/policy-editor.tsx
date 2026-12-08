'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { perYear, PolicyTable } from '@/components/leave/policy-table';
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
type SaveResult = { kind: 'success' | 'error'; text: string; conflict: boolean };

const NETWORK_ERROR = 'We couldn’t reach LeaveTrack. Check your connection and try again.';
const APPLIES = 'Days per month · 0 = no accrual · applies from the next accrual on the 1st';
const CONFLICT_HINT = 'The rates shown are now the latest — check yours and save again.';

/** A typed rate, or why it isn't one. */
function readRate(value: string): { rate: number } | { error: string } {
  const parsed = rateSchema.safeParse(value.trim() === '' ? Number.NaN : Number(value));
  return parsed.success ? { rate: parsed.data } : { error: parsed.error.issues[0]!.message };
}

/** Same rate to the cent (`null` = no rate). */
const sameRate = (a: number | null, b: number | null) =>
  a === null || b === null ? a === b : Math.round(a * 100) === Math.round(b * 100);

async function saveChanges(changes: PolicyChangeInput[]): Promise<SaveResult> {
  try {
    const response = await fetch('/api/policies', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ changes }),
    });
    const body = (await response.json()) as ApiResponse<{ changed: number }>;
    if (!body.success) {
      return { kind: 'error', text: body.error.message, conflict: body.error.code === 'CONFLICT' };
    }
    const { changed } = body.data;
    return {
      kind: 'success',
      conflict: false,
      text:
        changed === 0
          ? 'Nothing to change — those rates were already set.'
          : `Saved ${changed} rate ${changed === 1 ? 'change' : 'changes'}. They apply from the next accrual on the 1st.`,
    };
  } catch {
    return { kind: 'error', text: NETWORK_ERROR, conflict: false };
  }
}

export function PolicyEditor({ rows, leaveTypes, error = null }: PolicyEditorProps) {
  const router = useRouter();
  const tracked = leaveTypes.filter((type) => type.tracksBalance);
  const [notice, setNotice] = useState<Notice>(null);
  const [saving, setSaving] = useState(false);

  // One person's dialog. The row is read from the latest props, so after a refresh the "Now"
  // rates — and the `expected` rates a retry sends — are the current ones.
  const [editingId, setEditingId] = useState<string | null>(null);
  const editing = rows.find((row) => row.user.id === editingId) ?? null;
  const [values, setValues] = useState<Record<string, string>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [dialogError, setDialogError] = useState<string | null>(null);

  // Several people at once — only people still on the (refreshed) list count.
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const selectedRows = rows.filter((row) => selected.has(row.user.id));
  const [bulkType, setBulkType] = useState(tracked[0]?.id ?? '');
  const [bulkRate, setBulkRate] = useState('');
  const bulkTyped = readRate(bulkRate);
  const [bulkError, setBulkError] = useState<string | null>(null);

  async function submit(changes: PolicyChangeInput[], showError: (text: string) => void) {
    setSaving(true);
    const result = await saveChanges(changes);
    setSaving(false);
    if (result.kind === 'success') {
      setNotice(result);
      setEditingId(null);
      setSelected(new Set());
      setBulkRate('');
      router.refresh();
      return;
    }
    // A rate changed meanwhile: fetch the latest, so the next save compares against it.
    if (result.conflict) router.refresh();
    showError(result.conflict ? `${result.text} ${CONFLICT_HINT}` : result.text);
  }

  function openEditor(row: PolicyRow) {
    setEditingId(row.user.id);
    setFieldErrors({});
    setDialogError(null);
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
      // Only what changed: an untouched type can't trip over someone else's edit to it.
      if (sameRate(read.rate, current)) continue;
      changes.push({
        userId: editing.user.id,
        leaveTypeId: type.id,
        rate: read.rate,
        expected: current,
      });
    }
    setFieldErrors(errors);
    setDialogError(null);
    if (Object.keys(errors).length > 0) return;
    if (changes.length === 0) {
      setEditingId(null);
      return;
    }
    void submit(changes, setDialogError);
  }

  function saveBulk() {
    const read = readRate(bulkRate);
    if ('error' in read) {
      setBulkError(read.error);
      return;
    }
    setBulkError(null);
    if (selectedRows.length === 0) return;
    void submit(
      selectedRows.map((row) => ({
        userId: row.user.id,
        leaveTypeId: bulkType,
        rate: read.rate,
        expected: row.accruals[bulkType] ?? null,
      })),
      (text) => setNotice({ kind: 'error', text }),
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

      {selectedRows.length > 0 ? (
        <form
          aria-label="Set one rate for the selected people"
          onSubmit={(event) => {
            event.preventDefault();
            saveBulk();
          }}
          className="m-4 flex flex-col gap-3 rounded-md border border-border bg-surface-muted p-3 sm:flex-row sm:flex-wrap sm:items-start md:mx-6"
        >
          {/* Lined up with the inputs, below the fields' labels, so a hint or an error under a
              field grows the bar downwards instead of moving the controls (TASK-051). The offsets
              assume FormField's 20 px label and 6 px gap (inputs start 26 px down), a 44 px input
              (h-11) and 40 px buttons (h-10): change those and these must follow. The two fields
              shrink rather than wrap (640–767 px), so everything stays on one line. */}
          <p className="text-sm font-medium text-fg sm:mt-9.5">{selectedRows.length} selected</p>
          <FormField
            id="bulk-type"
            label="Leave type"
            className="sm:max-w-40 sm:min-w-28 sm:flex-1"
          >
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
            // The typed rate a year, as in the single edit (TASK-042); nothing while invalid.
            hint={'rate' in bulkTyped ? perYear(bulkTyped.rate) : undefined}
            error={bulkError ?? undefined}
            className="sm:max-w-40 sm:min-w-28 sm:flex-1"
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
                onChange={(e) => {
                  setBulkRate(e.target.value);
                  // An edited rate is re-checked on save: no stale error beside its yearly figure.
                  setBulkError(null);
                }}
              />
            )}
          </FormField>
          <Button type="submit" isLoading={saving} className="sm:mt-7">
            Set rate for {selectedRows.length}
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={() => setSelected(new Set())}
            className="sm:mt-7"
          >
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
        onClose={() => setEditingId(null)}
        title={editing ? `${editing.user.name}’s monthly accrual` : ''}
        description="A new rate applies from the next accrual on the 1st. Balances already accrued don’t change."
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditingId(null)}>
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
          {/* Inside the dialog: the page behind a modal is inert, so a notice there is unseen. */}
          <div aria-live="polite" className="empty:hidden">
            {dialogError ? (
              <Alert live={false} variant="error">
                {dialogError}
              </Alert>
            ) : null}
          </div>
          {tracked.map((type) => {
            const current = editing?.accruals[type.id] ?? null;
            // The typed rate's yearly equivalent, as HR types (TASK-042); nothing while invalid.
            const typed = readRate(values[type.id] ?? '');
            return (
              <FormField
                key={type.id}
                id={`rate-${type.id}`}
                label={`${type.name} (days per month)`}
                hint={`${APPLIES}. Now: ${current === null ? 'no policy' : `${formatNumber(current)} d`}.${'rate' in typed ? ` This rate ${perYear(typed.rate)}.` : ''}`}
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
