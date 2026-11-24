// @vitest-environment node
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildSeedSql } from './support/seed-sql';

const SEED_PATH = fileURLToPath(new URL('../supabase/seed.sql', import.meta.url));

describe('supabase/seed.sql', () => {
  it('is in sync with lib/mock/fixtures.ts', () => {
    const expected = buildSeedSql();
    if (process.env.UPDATE_SEED === '1') {
      writeFileSync(SEED_PATH, expected);
    }
    // On failure run `npm run db:seed:generate` and commit the result.
    expect(readFileSync(SEED_PATH, 'utf8')).toBe(expected);
  });

  it('is idempotent — every insert ends with ON CONFLICT DO NOTHING', () => {
    const sql = readFileSync(SEED_PATH, 'utf8');
    const inserts = sql.match(/insert into/gi) ?? [];
    const guarded = sql.match(/on conflict \([a-z_]+\) do nothing;/gi) ?? [];
    expect(inserts.length).toBeGreaterThan(0);
    expect(guarded.length).toBe(inserts.length);
  });
});
