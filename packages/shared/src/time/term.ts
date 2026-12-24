import { daysUntil } from './days-until.ts';

/**
 * Whether a term whose last day is `termEnd` is over: from the day after it, by the calendar of the
 * office's own zone (the fallback zone when null). It says nothing of who holds the office since.
 */
export function termHasRun(termEnd: string, zone: string | null, now: Date): boolean {
  return daysUntil(termEnd, zone, now) < 0;
}
