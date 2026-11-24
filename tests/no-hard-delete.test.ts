// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * BR-04 / TASK-010 AC4: no hard-delete path exists in application code.
 * The database also rejects DELETE/TRUNCATE (tests/db/schema.db.test.ts); this
 * guards against code that would attempt it. Migrations define the guards, and
 * tests deliberately attempt deletes, so both are excluded.
 */
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SCAN_DIRS = ['app', 'components', 'lib', 'supabase', 'scripts'];
const EXCLUDED = [`supabase${sep}migrations`];
const PATTERN = /\b(delete\s+from|truncate(\s+table)?)\s+(public\.)?(leave_requests|audit_log)\b/i;

function sourceFiles(dir: string): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return [];
  }
  return entries.flatMap((name) => {
    const path = join(dir, name);
    const rel = relative(ROOT, path);
    if (EXCLUDED.some((excluded) => rel.startsWith(excluded))) return [];
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx|sql)$/.test(name) ? [path] : [];
  });
}

describe('no hard-delete path (BR-04)', () => {
  it('application code never deletes or truncates leave_requests or audit_log', () => {
    const files = SCAN_DIRS.flatMap((dir) => sourceFiles(join(ROOT, dir)));
    expect(files.length).toBeGreaterThan(0);
    const offenders = files
      .filter((file) => PATTERN.test(readFileSync(file, 'utf8')))
      .map((file) => relative(ROOT, file));
    expect(offenders).toEqual([]);
  });
});
