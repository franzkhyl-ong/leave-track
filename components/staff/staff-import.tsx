'use client';

import { FileUp } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useId, useState, type FormEvent } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { ResponsiveTable, type Column } from '@/components/ui/responsive-table';
import type { ApiResponse } from '@/lib/api/response';
import {
  type PersonRef,
  type RowError,
  type StaffChange,
  type StaffImportPreview,
  type StaffImportResult,
} from '@/lib/types/domain';

/**
 * Upload → preview → confirm (TASK-020). Nothing is written until HR confirms the preview;
 * the confirm sends the preview's fingerprint, so the server applies exactly what was shown.
 */

type ValidPreview = Extract<StaffImportPreview, { valid: true }>;
type State =
  | { status: 'idle' }
  | { status: 'checking' }
  | { status: 'invalid'; fileErrors: string[]; rowErrors: RowError[] }
  | { status: 'preview'; preview: ValidPreview }
  | { status: 'applying'; preview: ValidPreview }
  | { status: 'done'; result: StaffImportResult }
  | { status: 'error'; message: string };

const NETWORK_ERROR = 'We couldn’t reach LeaveTrack. Check your connection and try again.';

async function send<T>(
  form: FormData,
): Promise<{ ok: true; data: T } | { ok: false; message: string }> {
  try {
    const response = await fetch('/api/staff/import', { method: 'POST', body: form });
    const body = (await response.json()) as ApiResponse<T>;
    return body.success
      ? { ok: true, data: body.data }
      : { ok: false, message: body.error.message };
  } catch {
    return { ok: false, message: NETWORK_ERROR };
  }
}

const ERROR_COLUMNS: Column<RowError>[] = [
  { key: 'line', header: 'Row', primary: true, cell: (row) => `Row ${row.line}` },
  { key: 'column', header: 'Column', cell: (row) => row.column ?? '—' },
  { key: 'message', header: 'Problem', cell: (row) => row.message },
];

function People({ title, people }: { title: string; people: (PersonRef | StaffChange)[] }) {
  if (people.length === 0) return null;
  return (
    <details className="rounded-md border border-border p-3">
      <summary className="flex min-h-10 cursor-pointer items-center text-sm font-medium text-fg">
        {title} ({people.length})
      </summary>
      <ul className="mt-2 flex flex-col gap-1.5 text-sm">
        {people.map((person) => (
          <li key={person.email} className="text-fg">
            <span className="font-medium">{person.name}</span>{' '}
            <span className="break-all text-fg-muted">{person.email}</span>
            {'changes' in person && person.changes.length > 0 ? (
              <span className="block text-fg-muted">{person.changes.join(' · ')}</span>
            ) : null}
          </li>
        ))}
      </ul>
    </details>
  );
}

export function StaffImport() {
  const router = useRouter();
  const fileId = useId();
  const [file, setFile] = useState<File | null>(null);
  const [state, setState] = useState<State>({ status: 'idle' });

  async function preview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file) return;
    setState({ status: 'checking' });
    const form = new FormData();
    form.set('file', file);
    form.set('mode', 'preview');
    const result = await send<StaffImportPreview>(form);
    if (!result.ok) setState({ status: 'error', message: result.message });
    else if (result.data.valid) setState({ status: 'preview', preview: result.data });
    else setState({ status: 'invalid', ...result.data });
  }

  async function apply(previewed: ValidPreview) {
    if (!file) return;
    setState({ status: 'applying', preview: previewed });
    const form = new FormData();
    form.set('file', file);
    form.set('mode', 'apply');
    form.set('fingerprint', previewed.fingerprint);
    const result = await send<StaffImportResult>(form);
    if (!result.ok) {
      setState({ status: 'error', message: result.message });
      return;
    }
    setState({ status: 'done', result: result.data });
    router.refresh();
  }

  const shown = state.status === 'preview' || state.status === 'applying' ? state.preview : null;
  const changes = shown
    ? shown.added.length + shown.updated.length + shown.reactivated.length + shown.leaving.length
    : 0;

  return (
    <div className="flex flex-col gap-5">
      <form onSubmit={preview} className="flex flex-col gap-4">
        <FormField
          id={fileId}
          label="Staff list (CSV)"
          hint="The whole staff list, with the columns name, email, role, manager_email. Anyone not in it is marked as a leaver."
        >
          {(control) => (
            <input
              {...control}
              type="file"
              name="file"
              accept=".csv,text/csv"
              onChange={(event) => {
                setFile(event.target.files?.[0] ?? null);
                setState({ status: 'idle' });
              }}
              className="block min-h-11 w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-base text-fg file:mr-3 file:min-h-10 file:rounded-md file:border-0 file:bg-surface-muted file:px-3 file:text-sm file:font-medium file:text-fg"
            />
          )}
        </FormField>
        <Button
          type="submit"
          leftIcon={<FileUp aria-hidden />}
          disabled={!file}
          isLoading={state.status === 'checking'}
          className="self-start"
        >
          {state.status === 'checking' ? 'Checking…' : 'Preview changes'}
        </Button>
      </form>

      <div aria-live="polite" className="flex flex-col gap-4">
        {state.status === 'error' ? (
          <Alert variant="error" title="Couldn’t import">
            {state.message}
          </Alert>
        ) : null}

        {state.status === 'invalid' ? (
          <>
            <Alert variant="error" title="This file can’t be imported — nothing was changed">
              {state.fileErrors.length > 0 ? (
                <ul className="list-disc pl-5">
                  {state.fileErrors.map((message) => (
                    <li key={message}>{message}</li>
                  ))}
                </ul>
              ) : (
                'Fix the rows below and preview it again.'
              )}
            </Alert>
            {state.rowErrors.length > 0 ? (
              <ResponsiveTable
                caption={`Problems in the file (${state.rowErrors.length})`}
                columns={ERROR_COLUMNS}
                rows={state.rowErrors}
                getRowKey={(row) => `${row.line}-${row.column}-${row.message}`}
              />
            ) : null}
          </>
        ) : null}

        {shown ? (
          <>
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              {(
                [
                  ['Added', shown.added.length],
                  ['Updated', shown.updated.length],
                  ['Returning', shown.reactivated.length],
                  ['Leaving', shown.leaving.length],
                  ['Unchanged', shown.unchanged],
                ] as const
              ).map(([label, count]) => (
                <div key={label} className="rounded-md bg-surface-muted p-3">
                  <dt className="text-sm text-fg-muted">{label}</dt>
                  <dd className="text-2xl font-semibold text-fg tabular-nums">{count}</dd>
                </div>
              ))}
            </dl>
            {shown.leaving.length > 0 ? (
              <Alert variant="warning" title={`${shown.leaving.length} will be marked as leavers`}>
                Their sign-in stops straight away. Their requests and history are kept.
              </Alert>
            ) : null}
            <People title="Leaving" people={shown.leaving} />
            <People title="Added" people={shown.added} />
            <People title="Updated" people={shown.updated} />
            <People title="Returning" people={shown.reactivated} />
            {changes === 0 ? (
              <Alert variant="info">
                Nothing to change — the staff list already matches this file.
              </Alert>
            ) : (
              <Button
                onClick={() => void apply(shown)}
                isLoading={state.status === 'applying'}
                className="self-start"
              >
                {state.status === 'applying' ? 'Importing…' : 'Import staff list'}
              </Button>
            )}
          </>
        ) : null}

        {state.status === 'done' ? (
          <Alert variant="success" title="Staff list imported">
            {state.result.added} added · {state.result.updated} updated · {state.result.reactivated}{' '}
            returning · {state.result.deactivated} leaving.
          </Alert>
        ) : null}
      </div>
    </div>
  );
}
