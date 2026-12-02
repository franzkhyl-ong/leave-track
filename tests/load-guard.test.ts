// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { adminUrl, assertLocal } from './load/setup.mjs';

/**
 * The load test (TASK-024) only ever touches a database on this machine — it rebuilds the one it
 * uses, so pointing it anywhere else must fail before it connects.
 */

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('load test database guard', () => {
  it.each([
    'postgres://postgres:postgres@localhost:55432/postgres',
    'postgres://postgres:postgres@127.0.0.1:55432/postgres',
    'postgres://postgres:postgres@[::1]:55432/postgres',
  ])('accepts %s', (url) => {
    expect(() => assertLocal(url)).not.toThrow();
  });

  it.each([
    'postgresql://leavetrack_app.ref:pw@aws-1-ap-southeast-1.pooler.supabase.com:6543/postgres',
    'postgres://postgres:pw@db.example.com:5432/postgres',
    'postgres://postgres:pw@192.168.1.8:5432/postgres',
    'postgres://postgres:pw@localhost.example.com:5432/postgres',
    'postgres://postgres:pw@0.0.0.0:5432/postgres',
  ])('refuses %s', (url) => {
    expect(() => assertLocal(url)).toThrow(/only runs against a local database/);
  });

  it('refuses a remote TEST_DATABASE_URL before connecting', () => {
    vi.stubEnv('TEST_DATABASE_URL', 'postgres://postgres:pw@db.example.com:5432/postgres');
    expect(() => adminUrl()).toThrow(/only runs against a local database/);
  });
});
