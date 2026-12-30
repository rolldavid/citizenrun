// Answers a step of a workflow that looks back a fixed time or asks what day it is, so that it also
// covers the time the engine was off (missed.ts). Prints one line.
//   pnpm -s run engine:look-back days 2 [most]       the days to look back, usually 2
//   pnpm -s run engine:look-back since 1             the day to look back to, usually yesterday
//   pnpm -s run engine:look-back weekday 1           today's weekday; 1 when a Monday was missed
//   pnpm -s run engine:look-back day-of-month '<cron>'
//   pnpm -s run engine:look-back fired '<cron>'      true when that time was missed
//   pnpm -s run engine:look-back last '<cron>'       the day that time last was
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { missedSince } from '../env.ts';
import { dayBack, dayOfMonth, daysBack, firedInGap, lastDay, weekday } from './missed.ts';

/** The answer; null when the question is not understood. */
export function lookBack(args: readonly string[], since: Date | null, now: Date): string | null {
  const [question, what, most] = args;
  if (question === undefined || what === undefined || args.length > (question === 'days' ? 3 : 2)) {
    return null;
  }
  const number = /^\d{1,3}$/.test(what) ? Number(what) : null;
  switch (question) {
    case 'days':
      return number === null || (most !== undefined && !/^\d{1,3}$/.test(most))
        ? null
        : String(daysBack(number, since, now, most === undefined ? undefined : Number(most)));
    case 'since':
      return number === null ? null : dayBack(number, since, now);
    case 'weekday':
      return number === null || number < 1 || number > 7
        ? null
        : String(weekday(number, since, now));
    case 'day-of-month':
      return String(dayOfMonth(what, since, now));
    case 'fired':
      return String(firedInGap(what, since, now));
    case 'last':
      return lastDay(what, now);
    default:
      return null;
  }
}

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  const answer = lookBack(process.argv.slice(2), missedSince(), new Date());
  if (answer === null) {
    process.stderr.write('this question is not understood; see pipeline/engine/look-back.ts\n');
    process.exitCode = 2;
  } else {
    process.stdout.write(`${answer}\n`);
  }
}
