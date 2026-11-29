import { AppError } from '@/lib/api/errors';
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

export const POST = withErrorHandling(async (request) => {
  const session = await requireApiSession();
  if (session.role !== 'hr_admin') {
    throw new AppError('FORBIDDEN', 'Only HR can import staff');
  }

  // Refuse an oversized upload before reading it (Vercel's own cap is 4.5 MB, #17).
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (declared > MAX_FILE_BYTES + 64_000) {
    throw new AppError('VALIDATION_ERROR', 'The file is over 1 MB');
  }
  const form = await request.formData().catch(() => {
    throw new AppError('VALIDATION_ERROR', 'Send the file as a form upload');
  });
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
