// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@/lib/api/errors';
import type * as StaffImport from '@/lib/data/staff-import';
import { USER_IDS } from '@/lib/mock/fixtures';

/**
 * POST /api/staff/import (TASK-020) at the HTTP boundary: session, the HR check (AC4), the
 * upload limits and envelopes. The import itself is tests/db/staff-import.db.test.ts; here the
 * data layer is a spy, so "nothing ran" means "never called".
 */

const cookieJar = vi.hoisted(() => ({ role: undefined as string | undefined }));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'lt_session' && cookieJar.role ? { name, value: cookieJar.role } : undefined,
  }),
}));
vi.mock('@/lib/data/sessions', async () => ({
  findSession: (await import('./support/fake-sessions')).findSessionByRole,
}));

const previewStaffImport = vi.hoisted(() => vi.fn());
const applyStaffImport = vi.hoisted(() => vi.fn());
vi.mock('@/lib/data/staff-import', async (importOriginal) => ({
  ...(await importOriginal<typeof StaffImport>()),
  previewStaffImport,
  applyStaffImport,
}));

const { POST } = await import('@/app/api/staff/import/route');

const CSV = 'name,email,role,manager_email\nHana,hana@example.com,hr_admin,\n';
const FINGERPRINT = 'a'.repeat(64);
const PREVIEW = {
  valid: true,
  added: [],
  updated: [],
  reactivated: [],
  leaving: [],
  unchanged: 1,
  fingerprint: FINGERPRINT,
};

function post(fields: Record<string, string | Blob>) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  const request = new NextRequest('http://localhost:3000/api/staff/import', {
    method: 'POST',
    body: form,
  });
  return POST(request, { params: Promise.resolve({}) });
}
const csvFile = (text = CSV) => new File([text], 'staff.csv', { type: 'text/csv' });

beforeEach(() => {
  cookieJar.role = 'hr_admin';
  previewStaffImport.mockReset().mockResolvedValue(PREVIEW);
  applyStaffImport
    .mockReset()
    .mockResolvedValue({ added: 1, updated: 0, reactivated: 0, deactivated: 0 });
});

describe('POST /api/staff/import', () => {
  it('returns 401 without a session and reads nothing', async () => {
    cookieJar.role = undefined;
    expect((await post({ file: csvFile(), mode: 'preview' })).status).toBe(401);
    expect(previewStaffImport).not.toHaveBeenCalled();
  });

  it.each(['employee', 'manager'])(
    'returns 403 for a %s and imports nothing (TASK-020 AC4)',
    async (role) => {
      cookieJar.role = role;
      const attempts: Record<string, string | Blob>[] = [
        { file: csvFile(), mode: 'preview' },
        { file: csvFile(), mode: 'apply', fingerprint: FINGERPRINT },
      ];
      for (const fields of attempts) {
        const response = await post(fields);
        expect(response.status).toBe(403);
        expect(await response.json()).toEqual({
          success: false,
          error: { code: 'FORBIDDEN', message: 'Only HR can import staff' },
        });
      }
      expect(previewStaffImport).not.toHaveBeenCalled();
      expect(applyStaffImport).not.toHaveBeenCalled();
    },
  );

  it('previews the file as the signed-in HR admin, uncached', async () => {
    const response = await post({ file: csvFile(), mode: 'preview' });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual({ success: true, data: PREVIEW });
    expect(previewStaffImport).toHaveBeenCalledWith(CSV, USER_IDS.priya);
    expect(applyStaffImport).not.toHaveBeenCalled();
  });

  it('applies with the preview’s fingerprint', async () => {
    const response = await post({ file: csvFile(), mode: 'apply', fingerprint: FINGERPRINT });
    expect(response.status).toBe(200);
    expect((await response.json()).data).toEqual({
      added: 1,
      updated: 0,
      reactivated: 0,
      deactivated: 0,
    });
    expect(applyStaffImport).toHaveBeenCalledWith(CSV, FINGERPRINT, USER_IDS.priya);
  });

  it.each([
    ['no file', { mode: 'preview' }, /Choose a CSV file/],
    ['an empty file', { file: csvFile(''), mode: 'preview' }, /Choose a CSV file/],
    ['a file over 1 MB', { file: csvFile('x'.repeat(1_000_001)), mode: 'preview' }, /over 1 MB/],
    ['an unknown mode', { file: csvFile(), mode: 'delete-everyone' }, /preview or apply/],
    ['apply without a preview', { file: csvFile(), mode: 'apply' }, /Preview the file before/],
    [
      'an unknown field (TASK-028)',
      { file: csvFile(), mode: 'preview', importedBy: 'someone-else' },
      /^Unknown field: importedBy$/,
    ],
  ])('returns 400 for %s and imports nothing', async (_, fields, message) => {
    const response = await post(fields as Record<string, string | Blob>);
    expect(response.status).toBe(400);
    expect((await response.json()).error.message).toMatch(message);
    expect(previewStaffImport).not.toHaveBeenCalled();
    expect(applyStaffImport).not.toHaveBeenCalled();
  });

  it('refuses an upload far over the cap with 413, before reading the form (TASK-028)', async () => {
    const response = await post({ file: csvFile('x'.repeat(2_000_000)), mode: 'preview' });
    expect(response.status).toBe(413);
    expect((await response.json()).error.code).toBe('PAYLOAD_TOO_LARGE');
    expect(previewStaffImport).not.toHaveBeenCalled();
  });

  it('passes on a stale preview as 409', async () => {
    applyStaffImport.mockRejectedValue(
      new AppError('CONFLICT', 'Staff changed since the preview — preview the file again'),
    );
    const response = await post({ file: csvFile(), mode: 'apply', fingerprint: FINGERPRINT });
    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe('CONFLICT');
  });
});
