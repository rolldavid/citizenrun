// Which due time a scheduled run belongs to. GitHub makes such a run some minutes after its time and
// does not say for which timer it is, so this is worked out from what was due before each run. What
// cannot be told apart is `unknown`, never a guess.
import { CronFieldError, cronFireTimes } from '@citizenrun/shared';
import type { EngineWorkflow, Timer } from './workflows.ts';

/** GitHub makes a scheduled run at most this long after its time. */
export const LATE_MS = 45 * 60_000;

/** A cron GitHub takes and this code does not is never caught up; reading the files reports it. */
export function guarded<T>(read: () => T, otherwise: T): T {
  try {
    return read();
  } catch (error) {
    if (error instanceof CronFieldError) {
      return otherwise;
    }
    throw error;
  }
}

export type TimerId = { readonly cron: string; readonly timezone: string | null };

/** The times a timer was due after `after` and up to `until`, in order. */
export const dueTimes = (timer: TimerId, after: number, until: number): number[] =>
  guarded(
    () =>
      [...cronFireTimes(timer.cron, new Date(after), new Date(until), timer.timezone)].map((at) =>
        at.getTime(),
      ),
    [],
  );

export type ScheduledRun = {
  readonly id: number;
  readonly file: string;
  readonly event: string;
  readonly createdAt: Date;
  readonly conclusion: string | null;
};

/** The conclusions of a run that did none of its work. */
export const NEVER_RAN: ReadonlySet<string> = new Set(['cancelled', 'stale', 'startup_failure']);

/**
 * What came of a due time: a run of it was made (`made`), one was made and never ran (`cancelled`),
 * there is none (`none`), or there is one that may as well belong to another due time (`unknown`).
 */
export type Outcome = 'made' | 'cancelled' | 'none' | 'unknown';

/** The timers of a workflow that were due in the time in which a run made at `at` may be late. */
export function timersDueBefore(workflow: EngineWorkflow, at: Date): readonly Timer[] {
  return workflow.timers.filter(
    (timer) => dueTimes(timer, at.getTime() - LATE_MS, at.getTime()).length > 0,
  );
}

export type Outcomes = {
  /** What came of one due time of a timer. */
  of(timer: TimerId, at: number): Outcome;
  /** Whether a run was made for the timer's time at `from` or for a later one. */
  madeSince(timer: TimerId, from: number): boolean;
};

type Time = { readonly timer: TimerId; readonly at: number; outcome: Outcome; runs: Set<Open> };
type Open = { readonly ran: boolean; times: Set<Time> };

const idOf = (timer: TimerId): string => `${timer.cron} ${timer.timezone ?? ''}`;

/**
 * Finds what came of the due times of `workflow` from its scheduled runs. `sure` names the times
 * that must have a run by now, because the workflow was on all the while.
 */
export function outcomesOf(
  workflow: EngineWorkflow,
  runs: readonly ScheduledRun[],
  sure: (at: number) => boolean = () => false,
): Outcomes {
  const mine = runs.filter((run) => run.file === workflow.file && run.event === 'schedule');
  const made = mine.map((run) => run.createdAt.getTime());
  const times: Time[] =
    made.length === 0
      ? []
      : workflow.timers.flatMap((timer) =>
          dueTimes(timer, Math.min(...made) - LATE_MS, Math.max(...made)).map((at): Time => ({
            timer,
            at,
            outcome: 'none',
            runs: new Set(),
          })),
        );
  const open = new Set<Open>();
  for (const run of mine) {
    const at = run.createdAt.getTime();
    const one: Open = {
      ran: run.conclusion === null || !NEVER_RAN.has(run.conclusion),
      times: new Set(times.filter((time) => time.at > at - LATE_MS && time.at <= at)),
    };
    one.times.forEach((time) => time.runs.add(one));
    open.add(one);
  }

  const decided = new Set<Time>();
  const give = (run: Open, time: Time): void => {
    time.outcome = run.ran ? 'made' : 'cancelled';
    decided.add(time);
    open.delete(run);
    time.runs.forEach((other) => other.times.delete(time));
    run.times.forEach((other) => other.runs.delete(run));
  };
  // A run that can only be one time is that one, and so is the only run a certain time can have.
  for (let before = -1; before !== decided.size;) {
    before = decided.size;
    for (const run of open) {
      const [only] = run.times;
      if (run.times.size === 1 && only !== undefined) {
        give(run, only);
      }
    }
    for (const time of times) {
      const [only] = time.runs;
      if (!decided.has(time) && time.runs.size === 1 && only !== undefined && sure(time.at)) {
        give(only, time);
      }
    }
  }

  // As many runs as times among those that hang together: then each of these times has one. A
  // certain time has one in any case, whichever it is.
  const seen = new Set<Open>();
  for (const first of open) {
    const group = new Set(seen.has(first) ? [] : [first]);
    const together = new Set<Time>();
    for (const run of group) {
      seen.add(run);
      run.times.forEach((time) => {
        together.add(time);
        time.runs.forEach((other) => group.add(other));
      });
    }
    const all = [...group];
    const each = all.length >= together.size && all.every(({ ran }) => ran);
    together.forEach((time) => {
      const certain = sure(time.at) && [...time.runs].every(({ ran }) => ran);
      time.outcome = each || certain ? 'made' : 'unknown';
    });
  }

  const outcomes = new Map(times.map((time) => [`${idOf(time.timer)} ${String(time.at)}`, time]));
  return {
    of: (timer, at) => outcomes.get(`${idOf(timer)} ${String(at)}`)?.outcome ?? 'none',
    madeSince: (timer, from) => {
      const id = idOf(timer);
      const fits = (time: Time): boolean => idOf(time.timer) === id && time.at >= from;
      return (
        times.some((time) => time.outcome === 'made' && fits(time)) ||
        // Which of its times such a run is for is open, but not that it is one of them.
        [...open].some((run) => run.ran && run.times.size > 0 && [...run.times].every(fits))
      );
    },
  };
}
