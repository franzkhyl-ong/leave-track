// @vitest-environment node
import { createServer, type Server, type Socket } from 'node:net';
import postgres from 'postgres';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ZodError } from 'zod';
import { AppError } from '@/lib/api/errors';
import {
  asDatabaseUnavailable,
  DatabaseUnavailableError,
  isDatabaseKnownDown,
  isDatabaseUnavailable,
  KNOWN_DOWN_MS,
  resetDatabaseAvailability,
  UNAVAILABLE_MESSAGE,
} from '@/lib/db/availability';
import { getDb } from '@/lib/db/client';

/**
 * What counts as "the database can't be reached" (TASK-030, #18, #30) — checked against the
 * errors the real driver throws: a closed port, a server that never answers, and a stand-in for
 * Supabase's pooler answering for a paused project exactly as production did (2026-12-06).
 */

/** A server that speaks just enough Postgres to refuse the startup with one error. */
function fakePooler(fields: Record<string, string>): Promise<Server> {
  const body = Buffer.concat([
    ...Object.entries(fields).map(([type, value]) => Buffer.from(`${type}${value}\0`)),
    Buffer.from([0]),
  ]);
  const length = Buffer.alloc(4);
  length.writeInt32BE(body.length + 4);
  const reply = Buffer.concat([Buffer.from('E'), length, body]);
  return listen((socket) => socket.once('data', () => socket.end(reply)));
}

const sockets = new Set<Socket>();

function listen(onConnection: (socket: Socket) => void): Promise<Server> {
  return new Promise((resolve) => {
    const server = createServer((socket) => {
      sockets.add(socket);
      onConnection(socket);
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

const portOf = (server: Server) => (server.address() as { port: number }).port;

/** The error the driver throws for one query against `host:port`. */
async function driverError(host: string, port: number): Promise<unknown> {
  const sql = postgres({
    host,
    port,
    user: 'leavetrack_app.testprojectref',
    database: 'postgres',
    connect_timeout: 1,
    max: 1,
    onnotice: () => undefined,
  });
  try {
    await sql`select 1`;
    throw new Error('expected the query to fail');
  } catch (error) {
    return error;
  } finally {
    await sql.end({ timeout: 0 });
  }
}

let closedPort: number;
const servers: Server[] = [];

beforeAll(async () => {
  // A port that was just free: nothing listens there.
  const probe = await listen(() => undefined);
  closedPort = portOf(probe);
  await new Promise((resolve) => probe.close(resolve));
});

afterEach(() => {
  resetDatabaseAvailability();
  vi.useRealTimers();
});

afterAll(async () => {
  for (const socket of sockets) socket.destroy();
  await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))));
});

describe('the real driver’s errors', () => {
  it('a closed port (ECONNREFUSED) is an outage — by address and by name', async () => {
    expect(isDatabaseUnavailable(await driverError('127.0.0.1', closedPort))).toBe(true);
    // "localhost" may try ::1 and 127.0.0.1, and throw both together (AggregateError).
    expect(isDatabaseUnavailable(await driverError('localhost', closedPort))).toBe(true);
  });

  it('a server that never answers times out (CONNECT_TIMEOUT) — an outage', async () => {
    const silent = await listen(() => undefined);
    servers.push(silent);
    const error = await driverError('127.0.0.1', portOf(silent));
    expect(error).toMatchObject({ code: 'CONNECT_TIMEOUT' });
    expect(isDatabaseUnavailable(error)).toBe(true);
  });

  it('a paused Supabase project (the pooler’s XX000 "tenant/user … not found") is an outage', async () => {
    const pooler = await fakePooler({
      S: 'FATAL',
      C: 'XX000',
      M: '(ENOTFOUND) tenant/user leavetrack_app.testprojectref not found',
    });
    servers.push(pooler);
    const error = await driverError('127.0.0.1', portOf(pooler));
    expect(error).toMatchObject({ code: 'XX000', severity_local: 'FATAL' });
    expect(isDatabaseUnavailable(error)).toBe(true);
  });

  it('a wrong password (28P01) is not an outage — it stays a 500 someone must fix', async () => {
    const pooler = await fakePooler({
      S: 'FATAL',
      V: 'FATAL',
      C: '28P01',
      M: 'password authentication failed for user "leavetrack_app"',
    });
    servers.push(pooler);
    const error = await driverError('127.0.0.1', portOf(pooler));
    expect(error).toMatchObject({ code: '28P01' });
    expect(isDatabaseUnavailable(error)).toBe(false);
  });
});

describe('isDatabaseUnavailable', () => {
  const pg = (code: string, message = 'x') =>
    Object.assign(new Error(message), { code, severity: 'ERROR' });

  it.each([
    'ECONNREFUSED',
    'ENOTFOUND',
    'EAI_AGAIN',
    'EHOSTUNREACH',
    'ENETUNREACH',
    'CONNECT_TIMEOUT',
    '08001',
    '08004',
    '57P03',
    '53300',
  ])('%s (no connection) is an outage', (code) => {
    expect(isDatabaseUnavailable(pg(code))).toBe(true);
  });

  // Lost mid-query: maybe one blip on a healthy database, maybe after a write committed — a 500,
  // never "try again" (code review). A real outage shows on the next connection attempt.
  it.each([
    'ECONNRESET',
    'ETIMEDOUT',
    'CONNECTION_CLOSED',
    'CONNECTION_ENDED',
    'CONNECTION_DESTROYED',
    '08000',
    '08003',
    '08006',
    '08007',
    '57P01',
    '57P02',
  ])('%s (a connection lost mid-query) is not', (code) => {
    expect(isDatabaseUnavailable(pg(code))).toBe(false);
    expect(asDatabaseUnavailable(pg(code))).toBeNull();
    expect(isDatabaseKnownDown()).toBe(false);
  });

  it.each([
    ['a protocol violation (08P01) — a bug, not an outage', pg('08P01')],
    ['a syntax error', pg('42601')],
    ['a unique violation', pg('23505')],
    ['a missing table', pg('42P01', 'relation "leave_balances" does not exist')],
    ['permission denied', pg('42501')],
    ['an XX000 that isn’t the pooler’s', pg('XX000', 'could not read block 7')],
    ['a plain error', new Error('connection terminated')],
    ['validation', new ZodError([])],
    ['an unconfigured database', new AppError('SERVICE_UNAVAILABLE', 'Database is not configured')],
    ['a thrown string', 'ECONNREFUSED'],
    ['nothing', undefined],
  ])('%s is not', (_, error) => {
    expect(isDatabaseUnavailable(error)).toBe(false);
  });

  it('looks inside an AggregateError — Node throws one when every address of a name fails', () => {
    const refused = Object.assign(new Error('connect ECONNREFUSED ::1:6543'), {
      code: 'ECONNREFUSED',
    });
    expect(isDatabaseUnavailable(new AggregateError([refused, refused]))).toBe(true);
    expect(isDatabaseUnavailable(new AggregateError([new Error('a'), pg('42601')]))).toBe(false);
  });

  it('never looks into a cause: a failed fetch carries network codes too', () => {
    const fetchFailed = new TypeError('fetch failed', {
      cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }),
    });
    expect(isDatabaseUnavailable(fetchFailed)).toBe(false);
  });
});

describe('the known-down window', () => {
  const refused = () => Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });

  it('an outage becomes one safe 503 error and marks the database down for 10 s', () => {
    vi.useFakeTimers({ now: 0 });
    const cause = Object.assign(new Error('(ENOTFOUND) tenant/user leavetrack_app.ref not found'), {
      code: 'XX000',
    });
    const outage = asDatabaseUnavailable(cause);
    expect(outage).toBeInstanceOf(DatabaseUnavailableError);
    expect(outage).toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
      status: 503,
      retryAfterSeconds: 30,
    });
    expect(outage!.message).toBe(UNAVAILABLE_MESSAGE);
    expect(outage!.message).not.toMatch(/tenant|leavetrack_app|ref/);
    expect(outage!.cause).toBe(cause);
    expect(isDatabaseKnownDown()).toBe(true);
    vi.setSystemTime(KNOWN_DOWN_MS - 1);
    expect(isDatabaseKnownDown()).toBe(true);
    vi.setSystemTime(KNOWN_DOWN_MS);
    expect(isDatabaseKnownDown()).toBe(false); // the next request tries for real
  });

  it('anything else is left alone, and marks nothing', () => {
    expect(asDatabaseUnavailable(new Error('boom'))).toBeNull();
    expect(isDatabaseKnownDown()).toBe(false);
  });

  it('a fast failure never extends the window — steady traffic can’t keep the app "down"', () => {
    vi.useFakeTimers({ now: 0 });
    asDatabaseUnavailable(refused());
    vi.setSystemTime(KNOWN_DOWN_MS - 1);
    const fast = new DatabaseUnavailableError();
    expect(asDatabaseUnavailable(fast)).toBe(fast);
    vi.setSystemTime(KNOWN_DOWN_MS);
    expect(isDatabaseKnownDown()).toBe(false);
  });

  it('a connection attempt gives up after 3 s (#30)', async () => {
    vi.stubEnv('DATABASE_URL', 'postgres://leavetrack_app:x@127.0.0.1:1/postgres');
    vi.resetModules();
    const { getDb: freshGetDb } = await import('@/lib/db/client');
    const holder = globalThis as unknown as { __leaveTrackSql?: unknown };
    const before = holder.__leaveTrackSql;
    delete holder.__leaveTrackSql;
    try {
      expect(freshGetDb().options.connect_timeout).toBe(3); // the client connects lazily
    } finally {
      holder.__leaveTrackSql = before;
      vi.unstubAllEnvs();
    }
  });

  it('getDb() fails at once while the database is known down', () => {
    asDatabaseUnavailable(refused());
    expect(() => getDb()).toThrow(DatabaseUnavailableError);
  });
});
