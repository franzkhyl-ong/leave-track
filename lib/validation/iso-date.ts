import { z } from 'zod';

/** Postgres `date` starts at year 1; zod's ISO date also accepts year 0000. */
const EARLIEST_DATE = '0001-01-01';

/**
 * A `YYYY-MM-DD` calendar date that Postgres can store. `z.iso.date()` alone lets `0000-01-01`
 * through, and the `::date` cast then fails as a 500 instead of a 400.
 */
export function isoDate(message: string) {
  return z.iso.date({ error: message }).refine((value) => value >= EARLIEST_DATE, { message });
}
