/**
 * When a pending request needs attention (TASK-042, TASK-043): one definition for the approval
 * cards' badges and the manager dashboard's counts, so they can't disagree. Day counts are
 * Philippine days computed by the server (`waitingDays`, `startsInDays`), never the browser's
 * clock. No server-only imports: the approval card is a client component.
 */

/** Waiting this many days or more is flagged. */
export const WAITING_FLAG_DAYS = 3;
/** Starting within this many days — tomorrow, today, or already started — is flagged. */
export const SOON_START_DAYS = 1;

export const isWaiting = (waitingDays: number) => waitingDays >= WAITING_FLAG_DAYS;
export const startsSoon = (startsInDays: number) => startsInDays <= SOON_START_DAYS;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The cards' badge words; `null` where nothing applies. */
export function urgencyLabels({
  waitingDays,
  startsInDays,
}: {
  waitingDays?: number;
  startsInDays?: number;
}): { waiting: string | null; starts: string | null } {
  const waiting =
    waitingDays !== undefined && isWaiting(waitingDays)
      ? `Waiting ${plural(waitingDays, 'day')}`
      : null;
  const starts =
    startsInDays === undefined || !startsSoon(startsInDays)
      ? null
      : startsInDays === 1
        ? 'Starts tomorrow'
        : startsInDays === 0
          ? 'Starts today'
          : `Started ${plural(-startsInDays, 'day')} ago`;
  return { waiting, starts };
}
