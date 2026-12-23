/** Attempts before a failing backup stops retrying by itself and waits
 * for someone to press "Retry". */
export const MAX_BACKUP_ATTEMPTS = 10;

const FIRST_DELAY_MS = 60_000; // about 1 minute
const MAX_DELAY_MS = 12 * 60 * 60 * 1000; // capped at 12 hours

/**
 * Delay before the next automatic retry, given how many attempts have
 * already failed (1 = the first failure): roughly 1 min, 3 min, 9 min,
 * 27 min, 1 h 21 min, 4 h, then 12 h between each remaining attempt.
 * With MAX_BACKUP_ATTEMPTS = 10 a persistent outage is retried for about
 * two days before the row waits for a manual "Retry".
 */
export function backoffDelayMs(failedAttempts: number): number {
  const exponent = Math.max(0, Math.floor(failedAttempts) - 1);
  return Math.min(MAX_DELAY_MS, FIRST_DELAY_MS * Math.pow(3, exponent));
}
