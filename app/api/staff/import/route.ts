import { AppError } from '@/lib/api/errors';
import { BODY_LIMITS, readForm } from '@/lib/api/body';
import { withErrorHandling } from '@/lib/api/handler';
import { ok } from '@/lib/api/response';
import { requireApiSession } from '@/lib/auth/session';
import {
  applyStaffImport,
  MAX_FILE_BYTES,
  previewStaffImport,
  type StaffImportPreview,
  type StaffImportResult,
} from '@/lib/data/staff-import';
import { staffImportSchema } from '@/lib/validation/staff-import';

/**
 * POST /api/staff/import — the staff list as CSV (TASK-020). HR only.
 * multipart/form-data: `file` (CSV, ≤ 1 MB), `mode` = preview | apply, and for apply the
 * `fingerprint` the preview returned.
 * 200 preview → StaffImportPreview (valid, or every row and file error) · apply → counts.
 * 400 no file / too big / bad mode, or a file that is no longer valid · 401 no session ·
 * 403 not HR · 409 staff changed since the preview.
 */
const NO_STORE = { headers: { 'Cache-Control': 'private, no-store' } };
const FORM_FIELDS = new Set(['file', 'mode', 'fingerprint']);

export const POST = withErrorHandling(async (request) => {
  const session = await requireApiSession();
  if (session.role !== 'hr_admin') {
    throw new AppError('FORBIDDEN', 'Only HR can import staff');
  }

  // At most the 1 MB file plus the form's overhead, counted as it arrives (TASK-028, #17).
  const form = await readForm(request, BODY_LIMITS.staffImport, 'Send the file as a form upload');
  // Only the fields this form has (TASK-028, OWASP API3).
  const unknown = [...new Set(form.keys())].filter((name) => !FORM_FIELDS.has(name));
  if (unknown.length > 0) {
    throw new AppError('VALIDATION_ERROR', `Unknown field: ${unknown.join(', ')}`);
  }
  const file = form.get('file');
  if (!(file instanceof File) || file.size === 0) {
    throw new AppError('VALIDATION_ERROR', 'Choose a CSV file to import');
  }
  if (file.size > MAX_FILE_BYTES) throw new AppError('VALIDATION_ERROR', 'The file is over 1 MB');

  const input = staffImportSchema.parse({
    mode: form.get('mode') ?? undefined,
    fingerprint: form.get('fingerprint') ?? undefined,
  });
  const text = await file.text();

  if (input.mode === 'preview') {
    return ok<StaffImportPreview>(await previewStaffImport(text, session.user.id), NO_STORE);
  }
  return ok<StaffImportResult>(
    await applyStaffImport(text, input.fingerprint, session.user.id),
    NO_STORE,
  );
});
