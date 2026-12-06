import { AppError } from '@/lib/api/errors';

/**
 * Request bodies with a size cap (TASK-028, OWASP API4, backlog #17). The body is read as a
 * stream and counted as it arrives, so the cap holds even when Content-Length is missing
 * (chunked) or lies; a declared length over the cap is refused before reading anything. Over
 * the cap → 413 PAYLOAD_TOO_LARGE, before any parsing.
 */

export const BODY_LIMITS = {
  /** One leave request, one decision, the test error: a few hundred bytes in practice. */
  small: 16 * 1024,
  /** HR's policy save: up to 1,000 rate changes. */
  policies: 512 * 1024,
  /** The staff CSV (1 MB) plus the form's own overhead. */
  staffImport: 1_000_000 + 64 * 1024,
} as const;

function tooLarge(maxBytes: number): AppError {
  const size =
    maxBytes >= 1024 * 1024
      ? `${Math.round(maxBytes / (1024 * 1024))} MB`
      : `${Math.round(maxBytes / 1024)} KB`;
  return new AppError('PAYLOAD_TOO_LARGE', `The request is too large (the limit is ${size})`);
}

/** The raw body, at most `maxBytes` of it. */
export async function readBytes(
  request: Request,
  maxBytes: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) throw tooLarge(maxBytes);
  if (!request.body) return new Uint8Array(new ArrayBuffer(0));
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      // Stop reading and let go — not cancel(): cancelling can make the body's producer throw
      // where nobody catches it. The unread rest is dropped with the request.
      reader.releaseLock();
      throw tooLarge(maxBytes);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/**
 * A JSON body, at most `maxBytes`. JSON only: a cross-site HTML form can't send
 * application/json without a CORS preflight. Not JSON → 400 with `notJsonMessage`.
 */
export async function readJson(
  request: Request,
  maxBytes: number,
  notJsonMessage = 'Send the request body as JSON',
): Promise<unknown> {
  const contentType = request.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().startsWith('application/json')) {
    throw new AppError('VALIDATION_ERROR', notJsonMessage);
  }
  const bytes = await readBytes(request, maxBytes);
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new AppError('VALIDATION_ERROR', 'Request body is not valid JSON');
  }
}

/** A multipart or URL-encoded form, at most `maxBytes`. */
export async function readForm(
  request: Request,
  maxBytes: number,
  notFormMessage = 'Send the request as a form upload',
): Promise<FormData> {
  const bytes = await readBytes(request, maxBytes);
  try {
    return await new Response(bytes, {
      headers: { 'content-type': request.headers.get('content-type') ?? '' },
    }).formData();
  } catch {
    throw new AppError('VALIDATION_ERROR', notFormMessage);
  }
}
