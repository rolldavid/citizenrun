// What a job that looks at the calendar asks when it catches up: how far back it has to look, and
// whether a day or an hour it waits for lay in the time the engine was off. `since` is the last time
// the job did run (MISSED_SINCE); null on a regular run, where every answer is the usual one.
import { cronFiresBetween, lastCronFire } from '@citizenrun/shared';

const DAY_MS = 86_400_000;

const day = (at: Date): string => at.toISOString().slice(0, 10);
const dayNumber = (at: Date): number => Math.floor(at.getTime() / DAY_MS);

/** Whether a time of the cron lay in the gap. */
export function firedInGap(cron: string, since: Date | null, now: Date): boolean {
  return since !== null && cronFiresBetween(cron, since, now).count > 0;
}

/** The days to look back: `usual`, and the days of the gap on top, at most `most`. */
export function daysBack(usual: number, since: Date | null, now: Date, most = 366): number {
  const gap = since === null ? 0 : Math.max(0, dayNumber(now) - dayNumber(since) - 1);
  return Math.min(usual + gap, most);
}

/** The day to look back to: `usual` days ago, or the day the job last ran when that is earlier. */
export function dayBack(usual: number, since: Date | null, now: Date): string {
  const regular = new Date(now.getTime() - usual * DAY_MS);
  return day(since !== null && since < regular ? since : regular);
}

/** Today and the days of the gap, latest first, at most a week: for what goes by the weekday. */
export function weekOfGap(since: Date | null, now: Date): Date[] {
  const back = since === null ? 0 : Math.max(0, dayNumber(now) - dayNumber(since) - 1);
  return Array.from(
    { length: Math.min(back + 1, 7) },
    (_, index) => new Date(now.getTime() - index * DAY_MS),
  );
}

/** The weekday of today, Monday 1 to Sunday 7; `wanted` when such a day lay in the gap. */
export function weekday(wanted: number, since: Date | null, now: Date): number {
  const days = weekOfGap(since, now).map((at) => at.getUTCDay() || 7);
  return days.includes(wanted) ? wanted : (days[0] ?? wanted);
}

/** The day of the month; the lowest one on which the cron fired in the gap. */
export function dayOfMonth(cron: string, since: Date | null, now: Date): number {
  let lowest = now.getUTCDate();
  let from = since;
  while (from !== null) {
    const { first } = cronFiresBetween(cron, from, now);
    lowest = Math.min(lowest, first?.getUTCDate() ?? lowest);
    from = first;
  }
  return lowest;
}

/** The day the cron last fired, today included; null when it never did in the last years. */
export function lastDay(cron: string, now: Date): string | null {
  const last = lastCronFire(cron, now);
  return last === null ? null : day(last);
}
