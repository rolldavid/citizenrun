// `money-window --days <n>` (PIPE-wf-money): the daily trigger's test. Reads the elections of the
// `us-house` and `us-senate` offices from the earlier stages' outputs and says whether one falls
// from today to n days ahead, both included. It writes nothing to the bucket.
import type { RunContext } from '../lib/runner.ts';
import { loadFederalElections } from './inputs.ts';
import type { FederalElection } from './types.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
const FEDERAL: ReadonlySet<string> = new Set(['us-house', 'us-senate']);

export type MoneyWindow = { near: boolean; nextElection: string | null };

function dayNumber(date: string): number {
  return Math.floor(Date.parse(`${date}T00:00:00.000Z`) / DAY_MS);
}

/**
 * Pure: `near` when a `us-house` or `us-senate` election date `d` has `today <= d <= today + days`;
 * `nextElection` is the earliest such date, else null.
 */
export function moneyWindowOf(
  elections: readonly Pick<FederalElection, 'officeType' | 'date'>[],
  today: string,
  days: number,
): MoneyWindow {
  const from = dayNumber(today);
  const to = from + days;
  let next: string | null = null;
  for (const election of elections) {
    if (!FEDERAL.has(election.officeType)) {
      continue;
    }
    const day = dayNumber(election.date);
    if (Number.isNaN(day) || day < from || day > to) {
      continue;
    }
    if (next === null || election.date < next) {
      next = election.date;
    }
  }
  return { near: next !== null, nextElection: next };
}

/** Reads the federal elections and applies `moneyWindowOf` to the run's date. */
export async function runMoneyWindow(
  ctx: RunContext,
  days: number,
  load: (ctx: RunContext) => Promise<readonly FederalElection[]> = (c) => loadFederalElections(c),
): Promise<MoneyWindow> {
  const elections = await load(ctx);
  const window = moneyWindowOf(elections, ctx.today, days);
  ctx.log.info('money.window', {
    days,
    elections: elections.length,
    near: window.near,
    nextElection: window.nextElection,
  });
  return window;
}

/**
 * The command: exactly one line, `near=true` or `near=false`, written with `write` (standard
 * output, never the logger); exit 0.
 */
export async function moneyWindowCommand(
  ctx: RunContext,
  days: number,
  write: (line: string) => void = (line) => {
    process.stdout.write(line);
  },
  load?: (ctx: RunContext) => Promise<readonly FederalElection[]>,
): Promise<number> {
  const window = await runMoneyWindow(ctx, days, load);
  write(`near=${String(window.near)}\n`);
  return 0;
}
