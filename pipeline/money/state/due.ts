// The filing-deadline trigger of the state money runs (PIPE-wf-money; D-945): `money-state-due
// --days <n>` reads `data/funding/states/<scope>/report-dates.yaml` of every reviewed state or
// local scope (PIPE-money-state step 1) and prints `states=` and the JSON array, ascending, of those
// with a report due from n days before the run's date to the run's date, both included. It reads
// local files only, writes nothing and makes no request; a scope with no file has no deadline runs.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { StateReportDatesSchema } from '../../lib/data-files.ts';
import type { StateReportDates } from '../../lib/data-files.ts';
import { parseDataFile } from '../../lib/data-files-yaml.ts';
import { repoRoot as defaultRepoRoot } from '../../lib/paths.ts';
import type { RunContext } from '../../lib/runner.ts';
import { DataFileError } from '../../lib/yaml.ts';
import { STATE_ADAPTERS } from './adapters.ts';
import { MONEY_STATE_SCOPE_PATTERN } from './local.ts';
import { reviewedStates } from './run.ts';
import type { StateAdapterEntry } from './types.ts';

/** The file under each state's folder of `data/funding/states/` that holds its due dates. */
export const STATE_REPORT_DATES_FILE = 'report-dates.yaml';

const DAY_MS = 24 * 60 * 60 * 1000;

function dayNumber(date: string): number {
  return Math.floor(Date.parse(`${date}T00:00:00.000Z`) / DAY_MS);
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Pure: the reviewed states, ascending and distinct, whose report-dates file holds a date d with
 * `today - days <= d <= today`. A state with no file, or one not reviewed, is never listed.
 */
export function dueStates(input: {
  today: string;
  days: number;
  files: ReadonlyMap<string, StateReportDates>;
  reviewed: readonly string[];
}): string[] {
  if (!Number.isSafeInteger(input.days) || input.days < 0) {
    throw new RangeError('days is a whole number of days, 0 or more');
  }
  const to = dayNumber(input.today);
  if (Number.isNaN(to)) {
    throw new RangeError('today is a YYYY-MM-DD date');
  }
  const from = to - input.days;
  return [...new Set(input.reviewed)]
    .filter((state) => {
      const file = input.files.get(state);
      return (
        file !== undefined &&
        file.dates.some((entry) => {
          const day = dayNumber(entry.date);
          return day >= from && day <= to;
        })
      );
    })
    .sort(byteOrder);
}

/**
 * Each scope's `report-dates.yaml` under `<repoRoot>/data/funding/states/`, by scope; a scope with
 * no file is absent. A file that fails StateReportDatesSchema, or names another scope than its
 * folder's, throws DataFileError naming the file.
 */
export function loadStateReportDates(
  repoRoot: string,
  states: readonly string[],
): Map<string, StateReportDates> {
  const out = new Map<string, StateReportDates>();
  for (const state of states) {
    if (!MONEY_STATE_SCOPE_PATTERN.test(state)) {
      throw new RangeError('not a state or local money scope');
    }
    const code = state;
    const label = `data/funding/states/${code}/${STATE_REPORT_DATES_FILE}`;
    const path = join(repoRoot, 'data', 'funding', 'states', code, STATE_REPORT_DATES_FILE);
    if (!existsSync(path)) {
      continue;
    }
    const file = parseDataFile(readFileSync(path, 'utf8'), path, StateReportDatesSchema);
    if (file.state !== code) {
      throw new DataFileError([`${label}: state: not the folder's state`]);
    }
    out.set(code, file);
  }
  return out;
}

export type MoneyStateDueDeps = {
  readonly repoRoot: string;
  readonly adapters: readonly StateAdapterEntry[];
};

/** The due states of the run's date: the reviewed states (PIPE-money-state) with a due date in range. */
export function runMoneyStateDue(
  ctx: RunContext,
  days: number,
  deps?: Partial<MoneyStateDueDeps>,
): string[] {
  const resolved: MoneyStateDueDeps = {
    repoRoot: deps?.repoRoot ?? defaultRepoRoot(),
    adapters: deps?.adapters ?? STATE_ADAPTERS,
  };
  const reviewed = reviewedStates(resolved);
  const files = loadStateReportDates(resolved.repoRoot, reviewed);
  const states = dueStates({ today: ctx.today, days, files, reviewed });
  ctx.log.info('money_state_due', {
    days,
    reviewed: reviewed.length,
    withDates: files.size,
    due: states.length,
    states,
  });
  return states;
}

/**
 * The command: exactly one line, `states=` and the JSON array, written with `write` (standard
 * output, never the logger); exit 0.
 */
export function moneyStateDueCommand(
  ctx: RunContext,
  args: { days: number },
  deps?: Partial<MoneyStateDueDeps>,
  write: (line: string) => void = (line) => {
    process.stdout.write(line);
  },
): Promise<number> {
  const states = runMoneyStateDue(ctx, args.days, deps);
  write(`states=${JSON.stringify(states)}\n`);
  return Promise.resolve(0);
}
