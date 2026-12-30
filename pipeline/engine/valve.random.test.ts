// Time is what goes wrong with the valve: a run that is made late, a switch that is set twice in ten
// minutes, a machine that is lost between two steps. So this throws random timers, random delays,
// random switching and random losses at it, and changes the workflow files under it; then it asks of
// every due time what became of it. The
// workflow files of this repository go through the same, so a new kind of timer does so too.
import { ENGINE_REPORT_KEY, ENGINE_SWITCH_KEY } from '@citizenrun/shared';
import { EngineReportSchema, EngineSwitchFileSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { repoRoot } from '../lib/paths.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { dueTimes as firesOf } from './due.ts';
import { VALVE_STATE_KEY } from './files.ts';
import { ValveStateSchema } from './plan.ts';
import { FakeGitHub } from './testing.ts';
import type { FakeRun } from './testing.ts';
import { runValve } from './valve.ts';
import { STEPS, readEngineWorkflows } from './workflows.ts';
import type { EngineWorkflow, Timer } from './workflows.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Moments with many yearly, quarterly and monthly timers in the weeks after them. */
const STARTS = [
  '2026-12-20T00:00:00.000Z',
  '2027-10-05T00:00:00.000Z',
  '2027-03-10T00:00:00.000Z',
  '2027-06-25T00:00:00.000Z',
] as const;
/** How long the engine is on at the end, so that everything can be caught up. */
const TAIL = 9 * DAY;

/** From how many minutes to how many. */
type Span = readonly [number, number];

type Random = {
  int(from: number, to: number): number;
  chance(share: number): boolean;
  pick<T>(values: readonly [T, ...T[]]): T;
};

function random(seed: number): Random {
  let state = seed >>> 0;
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
  const int = (from: number, to: number): number => from + Math.floor(next() * (to - from + 1));
  return {
    int,
    chance: (share) => next() < share,
    pick: (values) => values[int(0, values.length - 1)] ?? values[0],
  };
}

function cronOf(dice: Random, day: Date): string {
  const minute = String(dice.int(0, 59));
  const hour = String(dice.int(0, 23));
  const date = String(day.getUTCDate());
  const month = day.getUTCMonth() + 1;
  return dice.pick([
    `${minute} * * * *`,
    `${minute} */6 * * *`,
    `${minute} ${hour} * * *`,
    `${minute} ${hour} * * *`,
    `${minute} ${hour} * * ${String(day.getUTCDay())}`,
    `${minute} ${hour} ${date} * *`,
    `${minute} ${hour} ${date} ${[0, 3, 6, 9].map((add) => ((month - 1 + add) % 12) + 1).join(',')} *`,
    `${minute} ${hour} ${date} ${String(month)} *`,
  ]);
}

function workflowsOf(dice: Random, start: number, days: number): EngineWorkflow[] {
  return Array.from({ length: dice.int(2, 5) }, (_, index) => {
    const timers = new Map<string, Timer>();
    for (let count = dice.int(1, 4); count > 0; count -= 1) {
      const cron = cronOf(dice, new Date(start + dice.int(0, days) * DAY));
      const often = cron.split(' ')[1]?.startsWith('*') === true;
      timers.set(cron, {
        cron,
        timezone: dice.chance(0.15) ? 'America/Chicago' : null,
        catchUp: dice.chance(0.15) ? 'none' : dice.chance(0.2) && !often ? 'each' : 'once',
        step: STEPS[dice.int(0, STEPS.length - 1)] ?? 'data',
        looksBack: dice.chance(0.15),
      });
    }
    const shared = dice.chance(0.3);
    return {
      file: `w${String(index)}.yml`,
      timers: [...timers.values()],
      group: shared ? 'shared' : `w${String(index)}`,
      keepsWaiting: shared || dice.chance(0.6),
      takesCatchUp: true,
      finishes: null,
    };
  });
}

/** What a timer was called, and until when. */
type Name = { file: string; cron: string; timezone: string | null; until: number };
/** The names each timer had before it was called what it is now, by that. */
type Past = Map<string, Name[]>;
const idOf = (file: string, cron: string): string => `${file} ${cron}`;

/** The cron a little earlier or later on the same day. */
function nudged(dice: Random, cron: string): string {
  const [minute = '0', hour = '0', ...rest] = cron.split(' ');
  const next = String((Number(minute) + dice.int(1, 59)) % 60);
  const other = /^\d+$/.test(hour) && dice.chance(0.5) ? String(dice.int(0, 23)) : hour;
  return [next, other, ...rest].join(' ');
}

/** The workflow files after somebody changed one of them, with what each timer was called before. */
function changed(
  dice: Random,
  workflows: readonly EngineWorkflow[],
  past: Past,
  now: number,
): readonly EngineWorkflow[] {
  const old = dice.pick(workflows as [EngineWorkflow, ...EngineWorkflow[]]);
  const name = `${old.file.replace(/(-n\d+)?\.yml$/, '')}-n${String(now / MINUTE)}.yml`;
  const goesTo = (timer: Timer, file: string, cron: string): void => {
    const names = past.get(idOf(old.file, timer.cron)) ?? [];
    const { timezone } = timer;
    past.set(idOf(file, cron), [
      ...names,
      { file: old.file, cron: timer.cron, timezone, until: now },
    ]);
  };
  const move = (file: string, timers: readonly Timer[]): readonly Timer[] => {
    // One at a time: of two that are moved at once nobody could say which is which.
    const at = dice.int(0, timers.length - 1);
    const taken = new Set(timers.map(({ cron }) => cron));
    return timers.map((timer, index) => {
      const cron = index === at ? nudged(dice, timer.cron) : timer.cron;
      if (taken.has(cron)) {
        return timer;
      }
      goesTo(timer, file, cron);
      return { ...timer, cron };
    });
  };
  const rename = (): EngineWorkflow => {
    old.timers.forEach((timer) => {
      goesTo(timer, name, timer.cron);
    });
    return { ...old, file: name };
  };
  const kind = dice.pick(['move', 'move', 'rename', 'split', 'order'] as const);
  const next: readonly EngineWorkflow[] =
    kind === 'move'
      ? [{ ...old, timers: move(old.file, old.timers) }]
      : kind === 'order'
        ? [{ ...old, timers: [...old.timers].reverse() }]
        : kind === 'rename' || old.timers.length < 2
          ? [rename()]
          : (() => {
              const { timers } = rename();
              return [
                { ...old, timers: timers.slice(0, 1) },
                { ...old, file: name, timers: timers.slice(1) },
              ];
            })();
  return workflows.flatMap((one) => (one === old ? next : [one]));
}

class Lost extends Error {}

/** `target`, whose methods sometimes take a minute, and one of which never comes back. */
function fragile<T extends object>(target: T, names: readonly string[], step: () => boolean): T {
  return new Proxy(target, {
    get(object, name) {
      const value: unknown = Reflect.get(object, name, object);
      if (typeof value !== 'function') {
        return value;
      }
      const act = value.bind(object) as (...args: unknown[]) => unknown;
      if (!names.includes(String(name))) {
        return act;
      }
      return async (...args: unknown[]) => {
        if (step()) {
          throw new Lost('before');
        }
        const result = await act(...args);
        if (step()) {
          throw new Lost('after');
        }
        return result;
      };
    },
  });
}

type Scenario = {
  github: FakeGitHub;
  workflows: readonly EngineWorkflow[];
  past: Past;
  start: number;
  /** When the switch was turned on for good. */
  on: number;
  says: string[];
  /** What is not as it should be at the end. */
  left: string[];
};

async function play(seed: number, real: readonly EngineWorkflow[] = []): Promise<Scenario> {
  const dice = random(seed);
  const start = Date.parse(STARTS[seed % STARTS.length] ?? STARTS[0]);
  const flips: number[] = [];
  let at = start + dice.int(60, 2400) * MINUTE;
  for (let pauses = dice.int(1, 3); pauses > 0; pauses -= 1) {
    const off = dice.pick<Span>([
      [2, 50],
      [60, 1800],
      [1440, 17_000],
      [30_000, 58_000],
    ]);
    const on = dice.pick<Span>([
      [2, 50],
      [60, 3000],
    ]);
    flips.push(at, at + dice.int(...off) * MINUTE);
    at = (flips.at(-1) ?? at) + dice.int(...on) * MINUTE;
  }
  const days = Math.ceil(((flips.at(-1) ?? start) - start) / DAY);
  let workflows = real.length > 0 ? real : workflowsOf(dice, start, days);
  // Half of the time the engine goes off just after something was due.
  const timer = dice.pick(workflows.flatMap(({ timers }) => timers) as [Timer, ...Timer[]]);
  const [first = start] = flips;
  const [due] = firesOf(timer, first, first + 2 * DAY);
  if (due !== undefined && dice.chance(0.5)) {
    const later = due - first + dice.int(1, 50) * MINUTE;
    flips.splice(0, flips.length, ...flips.map((flip) => flip + later));
  }
  const on = flips.at(-1) ?? start;
  let end = on + TAIL;
  // The files change around the moments the switch is turned on, or some time in between; not in the
  // hour before it is turned off, for then a run of the old time may still be on its way.
  const edit = random(seed + 3);
  const past: Past = new Map();
  const edits = flips
    .flatMap((flip, index) =>
      edit.chance(0.5)
        ? [flip + (index % 2 === 0 ? edit.int(1, 1440) : edit.int(-200, 400)) * MINUTE]
        : [],
    )
    .filter(
      (moment) =>
        !flips.some((flip, index) => index % 2 === 0 && moment <= flip && moment > flip - HOUR),
    )
    .sort((a, b) => a - b);
  const github = new FakeGitHub(workflows, new Date(start));
  const slow = dice.pick([20, 90, 240] as const);
  // One that runs often is through before the next: otherwise its group would never be free.
  github.minutes = (run) =>
    2 + ((run.id * 7919 + seed) % (/[*,-]/.test(run.cron.split(' ')[1] ?? '') ? 10 : slow));
  const late = random(seed + 1);
  github.late = () => (late.chance(0.7) ? late.int(0, 13) : late.int(0, 44));
  const bucket = createMemoryBucket({ now: () => github.now });
  const set = (value: boolean): Promise<unknown> =>
    bucket.putJson(
      ENGINE_SWITCH_KEY,
      { version: 1, on: value, changed_at: github.now.toISOString() },
      EngineSwitchFileSchema,
    );

  const says: string[] = [];
  let losses = dice.int(0, 3);
  let until = 0;
  const step = (): boolean => {
    until -= 1;
    if (dice.chance(0.05)) {
      github.advance(new Date(github.now.getTime() + MINUTE));
    }
    return until === 0;
  };
  const changing = {
    github: fragile(github, ['enable', 'disable', 'cancel', 'start'], step),
    bucket: fragile(bucket, ['putJson', 'delete'], step),
  };
  /** What the quick look finds out before every run of the valve. */
  const work = async (): Promise<boolean> => {
    const setting = await bucket.getJson(ENGINE_SWITCH_KEY, EngineSwitchFileSchema);
    const state = await bucket.getJson(VALVE_STATE_KEY, ValveStateSchema);
    return (
      state === null ||
      state.switch_changed_at !== setting?.changed_at ||
      github.now.getTime() >= Date.parse(state.look_again_at)
    );
  };

  await set(true);
  let value = true;
  const gone = random(seed + 2);
  let whole = false;
  let look = start;
  /** Two months of a daily job that runs once for each day take longer than the days at the end. */
  const goesOn = async (): Promise<boolean> => {
    const report = await bucket.getJson(ENGINE_REPORT_KEY, EngineReportSchema);
    if (report?.state !== 'catching_up' || end > on + 5 * TAIL) {
      return false;
    }
    end += DAY;
    return true;
  };
  while (github.now.getTime() < end || (await goesOn())) {
    const flip = flips[0] ?? Infinity;
    github.advance(new Date(Math.min(flip, edits[0] ?? Infinity, look, end)));
    if (github.now.getTime() >= (edits[0] ?? Infinity)) {
      edits.shift();
      const before = workflows;
      workflows = changed(edit, workflows, past, github.now.getTime());
      github.workflows = workflows;
      for (const { file } of workflows) {
        github.state.set(file, github.state.get(file) ?? 'active');
      }
      for (const { file } of before.filter(
        (one) => !workflows.some((two) => two.file === one.file),
      )) {
        // GitHub goes on listing a file that is gone, as deleted or as it was.
        github.state.set(file, edit.chance(0.5) ? 'deleted' : (github.state.get(file) ?? 'active'));
      }
      says.push(
        `${github.now.toISOString()} THE FILES ARE ${workflows.map(({ file, timers }) => `${file}: ${timers.map(({ cron }) => cron).join(', ')}`).join('; ')}`,
      );
    }
    if (github.now.getTime() >= flip) {
      flips.shift();
      value = !value;
      await set(value);
      says.push(`${github.now.toISOString()} THE SWITCH IS ${value ? 'ON' : 'OFF'}`);
    }
    if (github.now.getTime() < look) {
      continue;
    }
    look = github.now.getTime() + (15 + (dice.chance(0.2) ? dice.int(1, 25) : 0)) * MINUTE;
    if (whole && gone.chance(0.03)) {
      await bucket.delete([VALVE_STATE_KEY]);
      says.push(`${github.now.toISOString()} THE FIRST PLACE OF THE MEMORY IS EMPTY`);
    }
    if (!(await work())) {
      continue;
    }
    const lost = losses > 0 && dice.chance(0.3);
    until = lost ? dice.int(1, dice.pick([4, 12, 40])) : 0;
    try {
      await runValve({
        ...changing,
        readWorkflows: () => Promise.resolve({ workflows, problems: [] }),
        readPaused: () => Promise.resolve([]),
        now: () => github.now,
        dryRun: false,
        say: (line) => says.push(`${github.now.toISOString()} ${line}`),
      });
      whole = true;
    } catch (error) {
      if (!(error instanceof Lost)) {
        throw error;
      }
      losses -= 1;
      whole = false;
      says.push(`${github.now.toISOString()} THE MACHINE IS LOST ${error.message}`);
    }
  }
  const report = await bucket.getJson(ENGINE_REPORT_KEY, EngineReportSchema);
  const left = [...github.state].flatMap(([file, state]) =>
    state === 'active' || !workflows.some((one) => one.file === file) ? [] : [`still off: ${file}`],
  );
  for (const [what, jobs] of Object.entries(report?.catch_up ?? {})) {
    if (typeof jobs !== 'number') {
      left.push(...jobs.map(({ name }) => `${what} at the end: ${name}.yml`));
    }
  }
  if (report?.state !== 'on' || report.turned_off !== 0 || report.off_elsewhere.length !== 0) {
    left.push('the report does not say that all is on');
  }
  return { github, workflows, past, start, on, says, left };
}

/** What is wrong with the runs a timer got: a time that nothing ran for, or one that ran twice. */
function wrongs(scenario: Scenario, workflow: EngineWorkflow, timer: Timer): string[] {
  const { github, start, on } = scenario;
  const end = github.now.getTime();
  const past = scenario.past.get(idOf(workflow.file, timer.cron)) ?? [];
  const names = [
    ...past,
    { file: workflow.file, cron: timer.cron, timezone: timer.timezone, until: Infinity },
  ];
  const mine = github.runs.filter((run) =>
    names.some(({ file, cron }) => run.file === file && run.cron === cron),
  );
  /** The times it was due, each under the name it had then. */
  const dueTimes = (_timer: Timer, after: number, until: number): number[] =>
    names.flatMap((name, index) =>
      firesOf(
        name,
        Math.max(after, names[index - 1]?.until ?? -Infinity),
        Math.min(until, name.until),
      ),
    );
  const did = (run: FakeRun): boolean => run.conclusion === 'success' || run.conclusion === null;
  const regular = new Map(
    mine.filter((run) => run.event === 'schedule').map((run) => [run.due?.getTime() ?? 0, run]),
  );
  const ran = (at: number): boolean => {
    const run = regular.get(at);
    return run !== undefined && did(run);
  };
  // In a group without a queue GitHub itself lets a newer run take the place of a waiting one.
  const settled = (at: number): boolean =>
    ran(at) || (regular.get(at)?.replacedBy ?? null) !== null;
  const caughtUp = mine.filter((run) => run.event === 'workflow_dispatch' && did(run));
  // What a missed job has to wait for: the runs of its own group, and what is caught up of the same
  // step or an earlier one.
  const goesFirst = (run: FakeRun): boolean => {
    const other = scenario.workflows.find(({ file }) => file === run.file);
    const step = other?.timers.find(({ cron }) => cron === run.cron)?.step;
    return (
      other?.group === workflow.group ||
      (run.event === 'workflow_dispatch' &&
        step !== undefined &&
        STEPS.indexOf(step) <= STEPS.indexOf(timer.step))
    );
  };
  // Whether such runs followed each other from the moment the engine came on until then, so that it
  // could not have been started earlier.
  const busyUntil = (at: number): boolean => {
    let free = on;
    for (const run of github.runs.filter((one) => goesFirst(one) && did(one))) {
      const from = run.createdAt.getTime();
      if (from > at) {
        break;
      }
      if (from > free + 3 * HOUR) {
        return false;
      }
      free = Math.max(free, run.endedAt?.getTime() ?? end);
    }
    return at <= free + 3 * HOUR;
  };
  // A run that GitHub had still to make when the file changed may never come, with or without a switch.
  const due = dueTimes(timer, start, end - 2 * DAY).filter(
    (time) => !past.some(({ until }) => time <= until && time > until - 45 * MINUTE),
  );
  // A workflow that was still on because the machine was lost, and then got another name: what ran
  // under the old one is not known any more. One run too many is better than one that is missing.
  const renamed = past.length > 0 && scenario.says.some((line) => line.includes('IS LOST'));
  const found: string[] = [];
  const say = (what: string, at: number): void => {
    found.push(`${what}: ${workflow.file} ${timer.cron} at ${new Date(at).toISOString()}`);
  };

  if (timer.catchUp === 'none') {
    caughtUp.forEach((run) => {
      say('caught up all the same', run.createdAt.getTime());
    });
    return found;
  }
  for (const at of due) {
    const own = caughtUp.filter((run) => Date.parse(run.inputs.missed_since ?? '') === at);
    if (timer.catchUp === 'each') {
      if (own.length === 0 && !settled(at)) {
        say('never ran', at);
      } else if (!renamed && own.length + (ran(at) ? 1 : 0) > 1) {
        say('ran twice', at);
      }
      continue;
    }
    const newer = due.some(
      (other) =>
        other > at &&
        settled(other) &&
        (other <= on + 2 * DAY || other - at <= 2 * DAY || busyUntil(other)),
    );
    const later = caughtUp.some((run) => run.createdAt.getTime() >= at);
    if (!settled(at) && !later && (timer.looksBack || !newer)) {
      say('never ran', at);
    }
  }
  if (timer.catchUp === 'once') {
    caughtUp.forEach((run, index) => {
      const at = run.createdAt.getTime();
      const from = Math.max(caughtUp[index - 1]?.createdAt.getTime() ?? 0, start - 400 * DAY);
      // A time that came while the look was about to start the run is not held against it.
      const before = dueTimes(timer, from, at - 5 * MINUTE);
      const times = timer.looksBack ? before : before.slice(-1);
      // When GitHub replaced one of two runs made close together, nobody can tell which one: then the
      // time is caught up, for a run too many is better than one that is missing.
      const unclear = (time: number): boolean =>
        github.runs.some(
          (one) =>
            names.some(({ file }) => file === one.file) &&
            one.replacedBy !== null &&
            Math.abs(one.createdAt.getTime() - time) < HOUR,
        );
      // A new time a few hours before the change may count: the valve looks seldom while it is off.
      const early = past.some(({ until }) => firesOf(timer, until - 4 * HOUR, until).length > 0);
      if (
        !early &&
        !renamed &&
        times.every((time) => time > start && ran(time) && !unclear(time))
      ) {
        say('ran twice', at);
      }
    });
  }
  return found;
}

/** What happened to the workflows something is wrong with, to be read when the test fails. */
function story({ github, workflows, says }: Scenario, found: readonly string[]): string {
  const stem = (file: string): string => file.replace(/(-n\d+)*\.yml$/, '');
  const files = workflows
    .filter(({ file }) => found.some((wrong) => wrong.includes(file)))
    .map((one) => ({ ...one, file: stem(one.file) }));
  const runs = github.runs.map((run) => {
    const due = run.due === null ? 'caught up' : `due ${run.due.toISOString()}`;
    return `${run.createdAt.toISOString()} RUN ${run.file} ${run.cron}, ${due}: ${run.conclusion ?? 'open'}`;
  });
  return [
    ...files.map((workflow) => JSON.stringify(workflow)),
    ...[...says, ...runs]
      .filter((line) => / THE /.test(line) || files.some(({ file }) => line.includes(file)))
      .sort(),
  ].join('\n');
}

const FIRST = 1;
const SEEDS = 20;
/** Each part of the repository's workflows is played from every start. */
const PARTS = 5;
const REAL_SEEDS = PARTS * STARTS.length;

function check(scenario: Scenario): void {
  const found = [
    ...scenario.left,
    ...scenario.workflows.flatMap((workflow) =>
      workflow.timers.flatMap((timer) => wrongs(scenario, workflow, timer)),
    ),
  ];
  expect(found, story(scenario, found)).toEqual([]);
  expect(
    scenario.github.runs.filter((run) => run.replacedBy?.event === 'workflow_dispatch'),
  ).toEqual([]);
}

describe('every due time has run or was replaced by a newer one, and none ran twice', () => {
  it.each(Array.from({ length: SEEDS }, (_, index) => FIRST + index))(
    'with random timers (%i)',
    async (seed) => {
      check(await play(seed));
    },
    60_000,
  );

  it.each(Array.from({ length: REAL_SEEDS }, (_, index) => FIRST + index))(
    'with the workflows of this repository (%i)',
    async (seed) => {
      const { workflows } = await readEngineWorkflows(repoRoot());
      // A part of them each time, all of them in the end.
      const part = workflows.filter((_, index) => (index + seed) % PARTS === 0);
      expect(part.length).toBeGreaterThan(0);
      check(await play(seed, part));
    },
    60_000,
  );
});
