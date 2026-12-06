// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readBytes, readForm, readJson } from '@/lib/api/body';
import { AppError } from '@/lib/api/errors';

/** TASK-028 AC4 — request bodies are read with a size cap, counted as they arrive (#17). */

/** A body of `count` chunks, served one at a time as the reader asks — like a slow upload. */
function streamOf(chunks: number[], chunkBytes = 1024, pulled = { count: 0 }) {
  let sent = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent < chunks.length) {
        sent += 1;
        pulled.count = sent;
        controller.enqueue(new Uint8Array(chunkBytes).fill(0x20));
      } else {
        controller.close();
      }
    },
  });
}

function request(body: BodyInit | null, headers: Record<string, string> = {}) {
  return new Request('http://localhost/api/x', {
    method: 'POST',
    body,
    headers,
    // Node needs this to send a stream body.
    ...(body instanceof ReadableStream ? { duplex: 'half' } : {}),
  } as RequestInit);
}

async function failure(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(AppError);
  return error as AppError;
}

describe('readBytes', () => {
  it('refuses a declared length over the cap before reading anything', async () => {
    const error = await failure(
      readBytes(request('{}', { 'content-length': '999999' }), 16 * 1024),
    );
    expect(error.code).toBe('PAYLOAD_TOO_LARGE');
    expect(error.status).toBe(413);
    expect(error.message).toBe('The request is too large (the limit is 16 KB)');
  });

  it('stops a body with no length (chunked) once it passes the cap — reading no further', async () => {
    const pulled = { count: 0 };
    const error = await failure(
      readBytes(request(streamOf(Array(1000).fill(0), 1024, pulled)), 16 * 1024),
    );
    expect(error.code).toBe('PAYLOAD_TOO_LARGE');
    // 17 chunks cross the 16 KB cap; the stream may queue a couple ahead, never the 1,000.
    expect(pulled.count).toBeGreaterThanOrEqual(17);
    expect(pulled.count).toBeLessThan(25);
  });

  it('stops a body whose Content-Length lies', async () => {
    const error = await failure(
      readBytes(request(streamOf(Array(40).fill(0)), { 'content-length': '10' }), 16 * 1024),
    );
    expect(error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('reads a body under the cap whole', async () => {
    const bytes = await readBytes(request(streamOf([0, 0, 0])), 16 * 1024);
    expect(bytes.byteLength).toBe(3 * 1024);
  });
});

describe('readJson', () => {
  it('parses JSON under the cap', async () => {
    const body = await readJson(
      request('{"a":1}', { 'content-type': 'application/json; charset=utf-8' }),
      1024,
    );
    expect(body).toEqual({ a: 1 });
  });

  it.each([
    ['not JSON at all', 'hello', 'Request body is not valid JSON'],
    ['invalid UTF-8', new Uint8Array([0x7b, 0xff, 0xfe, 0x7d]), 'Request body is not valid JSON'],
  ])('refuses %s with 400', async (_, body, message) => {
    const error = await failure(
      readJson(request(body, { 'content-type': 'application/json' }), 1024),
    );
    expect(error.code).toBe('VALIDATION_ERROR');
    expect(error.message).toBe(message);
  });

  it('refuses a body that isn’t declared as JSON (a cross-site form can’t send JSON)', async () => {
    const error = await failure(
      readJson(
        request('a=1', { 'content-type': 'application/x-www-form-urlencoded' }),
        1024,
        'Send JSON',
      ),
    );
    expect(error.message).toBe('Send JSON');
  });

  it('checks the size before parsing', async () => {
    const big = JSON.stringify({ reason: 'x'.repeat(20_000) });
    const error = await failure(
      readJson(request(big, { 'content-type': 'application/json' }), 16 * 1024),
    );
    expect(error.code).toBe('PAYLOAD_TOO_LARGE');
  });
});

describe('readForm', () => {
  it('reads a form under the cap, and refuses one over it', async () => {
    const form = new FormData();
    form.set('mode', 'preview');
    const ok = await readForm(
      new Request('http://localhost/api/x', { method: 'POST', body: form }),
      4096,
    );
    expect(ok.get('mode')).toBe('preview');

    const big = new FormData();
    big.set('file', new Blob(['x'.repeat(10_000)]), 'staff.csv');
    const error = await failure(
      readForm(new Request('http://localhost/api/x', { method: 'POST', body: big }), 4096),
    );
    expect(error.code).toBe('PAYLOAD_TOO_LARGE');
    expect(error.message).toBe('The request is too large (the limit is 4 KB)');
  });
});
