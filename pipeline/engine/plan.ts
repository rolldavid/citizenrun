// What the valve does next, as pure functions of what it remembers, what the workflow files say and
// what GitHub answered. No request, no clock and no file is read here.
import { IsoInstantSchema, lastCronFire, nextCronFire } from '@citizenrun/shared';
import type { EngineJob, EngineReport, EngineRhythm, EngineSwitchFile } from '@citizenrun/shared';
import { z } from 'zod';
import { LATE_MS, NEVER_RAN, dueTimes, guarded, outcomesOf, timersDueBefore } from './due.ts';
import type { Outcomes, TimerId } from './due.ts';
import { CATCH_UPS, STEPS } from './workflows.ts';
import type { EngineWorkflow, Timer } from './workflows.ts';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** At most this many caught-up runs at once, so that regular runs and tests keep their machines. */
export const MAX_AT_ONCE = 3;
/** A step that is not through after this long no longer holds up the next one. */
export const STEP_WAIT_MS = 8 * HOUR_MS;
/** A timer that fires by itself within this time is left to do so. */
export const REGULAR_SOON_MS = 45 * MINUTE_MS;
/** But no longer than this after the engine went on again. */
export const REGULAR_WAIT_MS = 3 * HOUR_MS;
/** How often one missed run is started at most. */
export const MAX_TRIES = 2;
/** How often GitHub may refuse to start it. */
export const MAX_REFUSALS = 4;
/** A failed run is tried again only when no regular run follows within this time. */
export const RETRY_WHEN_ALONE_MS = 8 * DAY_MS;
/** A missed run that found no free place in its group for this long is given up, and shown so. */
export const NO_PLACE_MS = 4 * DAY_MS;
/**
 * After this long without a free place a missed run joins the waiting runs of its group, where the
 * group keeps them all: a group with more work than the day holds never has a free place.
 */
export const JOIN_QUEUE_MS = DAY_MS;
/** A start without an answer is looked up this long before it counts as refused. */
export const START_UNKNOWN_MS = 5 * MINUTE_MS;
/** How long a workflow may stay on to finish what it began. */
export const FINISH_LIMIT_MS = 3 * DAY_MS;
/** It stays on this long after the last run that may still begin something: one round of its own. */
export const LAST_ROUND_MS = 90 * MINUTE_MS;
/** How long a workflow is left as it is when its latest runs cannot be told apart. */
export const UNCLEAR_LIMIT_MS = 3 * HOUR_MS;
/** An unfinished run older than this holds nothing up. */
export const FORGOTTEN_MS = 3 * DAY_MS;
/** How long the outcome of a catch-up is remembered. */
export const KEEP_OUTCOME_MS = 7 * DAY_MS;

// The valve's memory. A file that an earlier valve wrote has to be read by every later one, or what is
// turned off stays off: a field that is added has a default, the tests hold one sample of every form,
// and a field that is not known is kept.
const kept = <S extends z.ZodRawShape>(shape: S): z.ZodObject<S> =>
  // The fields that are not known are kept, but nobody here may count on one: the type is silent.
  z.looseObject(shape);

const TimerSeenSchema = kept({
  cron: z.string(),
  timezone: z.string().nullable(),
  /** Since when it does not fire. */
  since: IsoInstantSchema,
});

const TurnedOffSchema = kept({
  file: z.string(),
  since: IsoInstantSchema,
  timers: z.array(TimerSeenSchema),
});
export type TurnedOff = z.infer<typeof TurnedOffSchema>;

const CancelledSchema = kept({
  run_id: z.int(),
  file: z.string(),
  cron: z.string(),
  at: IsoInstantSchema,
});

const KnownFileSchema = kept({
  file: z.string(),
  timers: z.array(
    kept({
      cron: z.string(),
      timezone: z.string().nullable(),
      /** Null when it is not known. */
      step: z.string().nullable(),
      catch_up: z.string(),
    }),
  ),
});
export type KnownFile = z.infer<typeof KnownFileSchema>;

export const ITEM_STATES = [
  'waiting',
  'starting',
  'started',
  'done',
  'covered',
  'gone',
  'failed',
] as const;

export const ItemSchema = kept({
  file: z.string(),
  cron: z.string(),
  timezone: z.string().nullable(),
  mode: z.enum(CATCH_UPS),
  /** The moment the run is told: the last regular time before the gap, or the missed time itself. */
  missed_since: IsoInstantSchema,
  /** The last time it was missed. */
  until: IsoInstantSchema,
  missed: z.int().min(1),
  queued_at: IsoInstantSchema,
  state: z.enum(ITEM_STATES),
  changed_at: IsoInstantSchema,
  run_id: z.int().nullable(),
  tries: z.int().min(0),
  refusals: z.int().min(0),
  /** Of `each`: how many of its runs failed. */
  failures: z.int().min(0),
  /** The next part of a chain that was cut: what it is started with. Null for a missed timer. */
  inputs: z.record(z.string(), z.string()).nullable(),
});
export type Item = z.infer<typeof ItemSchema>;

export const ValveStateSchema = kept({
  version: z.literal(1),
  /** The setting in force. */
  on: z.boolean(),
  switch_changed_at: IsoInstantSchema.nullable(),
  since: IsoInstantSchema,
  /** The workflows the valve turned off, and nobody else. */
  turned_off: z.array(TurnedOffSchema),
  cancelled: z.array(CancelledSchema),
  queue: z.array(ItemSchema),
  /** The workflow files as the last look saw them: a timer that changed since is known by them. */
  known: z.array(KnownFileSchema).default([]),
  /** When that was. */
  known_at: IsoInstantSchema.nullable().default(null),
  /** The step the queue is at, and since when. One that is no longer known begins anew. */
  step: kept({ name: z.enum(STEPS), since: IsoInstantSchema })
    .nullable()
    .catch(null),
  /** While the engine is off: when a run of it was last seen that was not finished. */
  busy_at: IsoInstantSchema.nullable().default(null),
  /** When the valve found that what it remembered was gone; null once that no longer matters. */
  memory_lost_at: IsoInstantSchema.nullable().default(null),
  /** When the next full look is due, if the switch does not change before. */
  look_again_at: IsoInstantSchema,
});
export type ValveState = z.infer<typeof ValveStateSchema> & {
  /** Entries of the queue that are not understood: kept as they are, for a valve that knows them. */
  readonly strange?: readonly unknown[];
};

export type Run = {
  readonly id: number;
  readonly file: string;
  readonly event: string;
  readonly createdAt: Date;
  /** False while no job of it has begun. */
  readonly begun: boolean;
  /** Null while the run is not finished. */
  readonly conclusion: string | null;
};

export type World = {
  readonly now: Date;
  readonly workflows: readonly EngineWorkflow[];
  /** GitHub's state of each workflow file: `active`, `disabled_manually` and others. */
  readonly states: ReadonlyMap<string, string>;
  /** Every run that is not finished. */
  readonly unfinished: readonly Run[];
  /**
   * Scheduled and dispatched runs, finished or not, of the workflows the queue is about and of those
   * that are turned off or on now, and every run the state names by its number.
   */
  readonly recent: readonly Run[];
  /** The files whose workflow still has something to finish. */
  readonly unfinishedWork: ReadonlySet<string>;
  /** The files somebody paused on purpose: never turned on here, and not caught up meanwhile. */
  readonly paused: ReadonlySet<string>;
};

const iso = (at: Date): string => at.toISOString();
const ms = (instant: string): number => Date.parse(instant);
export const sameTimer = (a: TimerId, b: TimerId): boolean =>
  a.cron === b.cron && a.timezone === b.timezone;

/** Whether an item of the queue still has something to do. */
export const isOpen = (item: Item): boolean =>
  item.state === 'waiting' || item.state === 'starting' || item.state === 'started';
const isRunning = (item: Item): boolean => item.state === 'starting' || item.state === 'started';

export function firstState(now: Date, memoryLost = false): ValveState {
  return {
    version: 1,
    on: true,
    switch_changed_at: null,
    since: iso(now),
    turned_off: [],
    cancelled: [],
    queue: [],
    known: [],
    known_at: null,
    step: null,
    busy_at: null,
    memory_lost_at: memoryLost ? iso(now) : null,
    look_again_at: iso(now),
  };
}

/** The switch as it was read, in force from now on. A state that does not change keeps its moment. */
export function followSwitch(state: ValveState, setting: EngineSwitchFile, now: Date): ValveState {
  const followed = { ...state, switch_changed_at: setting.changed_at };
  if (setting.on === state.on) {
    return followed;
  }
  return {
    ...followed,
    on: setting.on,
    since: iso(now),
    // The steps begin anew, and what came of the last catch-up is old news; but a time that was
    // caught up a moment ago is not to be taken for a missed one.
    step: null,
    busy_at: null,
    queue: state.queue.filter((item) => isOpen(item) || now.getTime() - ms(item.until) <= LATE_MS),
  };
}

// The next part of a chain has no timer: nothing else runs it, and it has no regular time.
const PART_TIMER: Timer = {
  cron: '',
  timezone: null,
  catchUp: 'once',
  step: 'data',
  looksBack: true,
};
export const isPart = (item: { cron: string }): boolean => item.cron === PART_TIMER.cron;

function timerOf(
  workflows: readonly EngineWorkflow[],
  item: { file: string; cron: string; timezone: string | null },
): { workflow: EngineWorkflow; timer: Timer } | null {
  const workflow = workflows.find((one) => one.file === item.file);
  const timer = isPart(item)
    ? { ...PART_TIMER, step: workflow?.timers[0]?.step ?? PART_TIMER.step }
    : workflow?.timers.find((one) => sameTimer(one, item));
  return workflow === undefined || timer === undefined ? null : { workflow, timer };
}

const lastFire = (timer: TimerId, at: Date): Date | null =>
  guarded(() => lastCronFire(timer.cron, at, timer.timezone), null);
const nextFire = (timer: TimerId, at: Date): Date | null =>
  guarded(() => nextCronFire(timer.cron, at, timer.timezone), null);

// ------------------------------------------------------------------------------------------- Off

/** A time that was due and did not run: noted, to be caught up later. */
export type Noted = TimerId & { readonly file: string; readonly at: string };

export type TurnOffPlan = {
  readonly state: ValveState;
  readonly disable: readonly string[];
  readonly cancel: readonly number[];
  readonly noted: readonly Noted[];
};

/**
 * The workflows that finish what the engine began, and stay on for it: while there is something to
 * finish, and while a run may still begin something, until one round after the last of them.
 */
function neededStill(state: ValveState, world: World): ReadonlySet<string> {
  if (state.on || world.now.getTime() - ms(state.since) >= FINISH_LIMIT_MS) {
    return new Set();
  }
  const lastRound =
    state.busy_at !== null && world.now.getTime() - ms(state.busy_at) < LAST_ROUND_MS;
  return new Set(
    world.workflows
      .filter(
        ({ file, finishes }) => finishes !== null && (lastRound || world.unfinishedWork.has(file)),
      )
      .map(({ file }) => file),
  );
}

const forgotten = (run: Run, now: Date): boolean =>
  now.getTime() - run.createdAt.getTime() >= FORGOTTEN_MS;

/**
 * While the engine is off: every covered workflow that is on is turned off, except one that finishes
 * what the engine began, and every run that only waits is cancelled. The state names a workflow
 * before it is turned off, so that a fault in between can never leave one off that nobody remembers.
 */
export function planOff(before: ValveState, world: World): TurnOffPlan {
  const now = iso(world.now);
  const covered = new Map(world.workflows.map((workflow) => [workflow.file, workflow]));
  const busy = world.unfinished.some(
    (run) => covered.get(run.file)?.finishes === null && !forgotten(run, world.now),
  );
  const state = busy ? { ...before, busy_at: now } : before;
  const needed = neededStill(state, world);
  const noted: Noted[] = [];

  // A time that was due a moment ago may have no run yet, and gets none once the workflow is off.
  const patient = world.now.getTime() - ms(state.since) < UNCLEAR_LIMIT_MS;
  const missing = new Map<string, number>();
  const unclear = new Set<string>();
  for (const workflow of world.workflows) {
    const { file } = workflow;
    if (world.states.get(file) !== 'active' || needed.has(file)) {
      continue;
    }
    const outcome = outcomesOf(workflow, world.recent);
    for (const timer of workflow.timers.filter(({ catchUp }) => catchUp !== 'none')) {
      const held = Math.max(
        0,
        ...state.queue
          .filter((item) => item.file === file && sameTimer(item, timer))
          .map((item) => ms(item.until)),
      );
      const late = world.now.getTime() - LATE_MS;
      for (const at of dueTimes(timer, Math.max(late, held), world.now.getTime())) {
        const what = outcome.of(timer, at);
        if (what === 'unknown' && patient) {
          unclear.add(file);
        } else if ((what === 'none' || what === 'unknown') && !missing.has(keyOf(file, timer))) {
          missing.set(keyOf(file, timer), at);
        }
      }
    }
  }

  const disable = world.workflows
    .map(({ file }) => file)
    .filter(
      (file) => world.states.get(file) === 'active' && !needed.has(file) && !unclear.has(file),
    );
  const left = state.turned_off.map((entry) => ({ ...entry }));
  for (const file of disable) {
    if (left.some((entry) => entry.file === file)) {
      continue;
    }
    left.push({ file, since: now, timers: [] });
  }
  const turnedOff = left.map((entry) => {
    const timers = covered.get(entry.file)?.timers;
    if (timers === undefined || entry.timers.length > 0) {
      return entry;
    }
    const sinceOf = ({ cron, timezone }: Timer): string => {
      const at = missing.get(keyOf(entry.file, { cron, timezone }));
      if (at === undefined) {
        return entry.since;
      }
      noted.push({ file: entry.file, cron, timezone, at: iso(new Date(at)) });
      return iso(new Date(at - 1));
    };
    return {
      ...entry,
      timers: timers.map((timer) => ({
        cron: timer.cron,
        timezone: timer.timezone,
        since: sinceOf(timer),
      })),
    };
  });

  const own = new Set(state.queue.filter(isRunning).map((item) => item.run_id));
  const cancelled = [...state.cancelled];
  const cancel: number[] = [];
  for (const run of world.unfinished) {
    const workflow = covered.get(run.file);
    if (run.begun || workflow === undefined || needed.has(run.file) || unclear.has(run.file)) {
      continue;
    }
    if (own.has(run.id)) {
      cancel.push(run.id);
      continue;
    }
    if (run.event !== 'schedule') {
      continue; // Started by a person or by another job: nobody could start it again as it was.
    }
    // A run that may belong to either of two timers could be noted for the wrong one: it runs.
    const [timer, another] = timersDueBefore(workflow, run.createdAt);
    if (timer === undefined || another !== undefined) {
      continue;
    }
    cancel.push(run.id);
    if (!cancelled.some((entry) => entry.run_id === run.id)) {
      const { cron, timezone } = timer;
      const at = iso(lastFire(timer, run.createdAt) ?? run.createdAt);
      cancelled.push({ run_id: run.id, file: run.file, cron, at });
      noted.push({ file: run.file, cron, timezone, at });
    }
  }
  return { state: { ...state, turned_off: turnedOff, cancelled }, disable, cancel, noted };
}

const keyOf = (file: string, timer: TimerId): string =>
  `${file} ${timer.cron} ${timer.timezone ?? ''}`;

/** The state after a caught-up run that only waited was cancelled: its item waits again. */
export function released(state: ValveState, run: number, now: Date): ValveState {
  return {
    ...state,
    queue: state.queue.map((item) =>
      item.run_id === run && isRunning(item) ? waitingAgain(item, now) : item,
    ),
  };
}

const waitingAgain = (item: Item, now: Date): Item => ({
  ...item,
  state: 'waiting',
  run_id: null,
  changed_at: iso(now),
  tries: Math.max(0, item.tries - 1),
});

// -------------------------------------------------------------------------------------- On again

/**
 * What the valve turned off and may turn on. A paused workflow stays with the valve until its pause
 * ends.
 */
export function heldOff(state: ValveState, world: World): readonly string[] {
  return state.turned_off.map(({ file }) => file).filter((file) => !world.paused.has(file));
}

/**
 * The workflows to turn on again: those the valve turned off and GitHub still has turned off. One of
 * which two timers were due a moment ago waits a little: a late run could not be told from the other.
 */
export function planOn(state: ValveState, world: World): readonly string[] {
  const patient = world.now.getTime() - ms(state.since) < UNCLEAR_LIMIT_MS;
  return heldOff(state, world).filter((file) => {
    const workflow = world.workflows.find((one) => one.file === file);
    const due = workflow === undefined ? [] : timersDueBefore(workflow, world.now);
    return world.states.get(file) === 'disabled_manually' && !(patient && due.length > 1);
  });
}

/** Covered workflows that are off on GitHub, but neither by this switch nor paused on purpose. */
export function offElsewhere(state: ValveState, world: World): readonly string[] {
  if (!state.on) {
    return [];
  }
  const own = new Set(state.turned_off.map(({ file }) => file));
  return world.workflows
    .map(({ file }) => file)
    .filter((file) => (world.states.get(file) ?? 'active') !== 'active')
    .filter((file) => !own.has(file) && !world.paused.has(file));
}

/** The queue with one more item; what waits for the same timer is one item, unless each time counts. */
export function merge(queue: readonly Item[], added: Item): Item[] {
  if (added.mode === 'each') {
    return [...queue, added]; // The times between two gaps ran.
  }
  const at = queue.findIndex(
    (item) => item.state === 'waiting' && item.file === added.file && sameTimer(item, added),
  );
  const old = queue[at];
  if (old === undefined) {
    return [...queue, added];
  }
  const first = ms(old.missed_since) <= ms(added.missed_since) ? old : added;
  const last = ms(old.until) >= ms(added.until) ? old : added;
  return queue.with(at, {
    ...added,
    missed_since: first.missed_since,
    until: last.until,
    missed: old.missed + added.missed,
  });
}

/** A missed timer that waits for its run: `times` are the times it was missed, in order. */
export function itemOf(
  file: string,
  { cron, timezone }: TimerId,
  mode: Item['mode'],
  times: readonly number[],
  now: string,
): Item {
  const first = new Date(times[0] ?? 0);
  const before =
    mode === 'each' ? null : lastFire({ cron, timezone }, new Date(first.getTime() - 1));
  return {
    file,
    cron,
    timezone,
    mode,
    missed_since: iso(before ?? first),
    until: iso(new Date(times.at(-1) ?? 0)),
    missed: times.length,
    queued_at: now,
    state: 'waiting',
    changed_at: now,
    run_id: null,
    tries: 0,
    refusals: 0,
    failures: 0,
    inputs: null,
  };
}

/** Whether a run that was to be cancelled did nothing. One that ran after all did its work itself. */
function neverRan(world: World, id: number): boolean {
  const run = world.recent.find((one) => one.id === id);
  return run === undefined || (run.conclusion !== null && NEVER_RAN.has(run.conclusion));
}

/** The due times of a timer that did not run while its workflow was off, in order. */
function missedTimes(
  state: ValveState,
  world: World,
  workflow: EngineWorkflow,
  timer: Timer,
  since: string,
): number[] {
  const outcome = outcomesOf(workflow, world.recent);
  const lost = state.cancelled
    .filter((noted) => noted.file === workflow.file && noted.cron === timer.cron)
    .filter(({ run_id }) => neverRan(world, run_id))
    .map(({ at }) => ms(at));
  const from = Math.min(ms(since), ...lost.map((at) => at - 1));
  const due = dueTimes(timer, from, world.now.getTime());
  const made = due.filter((at) => outcome.of(timer, at) === 'made');
  const missed = [
    ...new Set([
      ...lost,
      ...due.filter((at) => at > ms(since) && outcome.of(timer, at) !== 'made'),
    ]),
  ].sort((a, b) => a - b);
  // A later run did the work of an earlier one, unless the job looks back a fixed time.
  const done = timer.catchUp === 'once' && !timer.looksBack ? (made.at(-1) ?? 0) : 0;
  return missed.filter((at) => at > done);
}

/** Times that follow each other without one in between that did run. */
function inRows(timer: Timer, times: readonly number[]): number[][] {
  const rows: number[][] = [];
  for (const at of times) {
    const row = rows.at(-1);
    const last = row?.at(-1);
    if (
      row !== undefined &&
      last !== undefined &&
      nextFire(timer, new Date(last))?.getTime() === at
    ) {
      row.push(at);
    } else {
      rows.push([at]);
    }
  }
  return rows;
}

/** Queues what `files` missed until now and forgets that the valve had turned them off. */
export function queueMissed(
  state: ValveState,
  world: World,
  files: ReadonlySet<string>,
): ValveState {
  const now = iso(world.now);
  let queue: Item[] = [...state.queue];
  for (const entry of state.turned_off.filter(({ file }) => files.has(file))) {
    const workflow = world.workflows.find(({ file }) => file === entry.file);
    for (const timer of workflow?.timers ?? []) {
      const seen = entry.timers.find((one) => sameTimer(one, timer));
      if (workflow === undefined || seen === undefined || timer.catchUp === 'none') {
        continue;
      }
      const times = missedTimes(state, world, workflow, timer, seen.since);
      for (const row of timer.catchUp === 'each' ? inRows(timer, times) : [times]) {
        if (row.length > 0) {
          queue = merge(queue, itemOf(entry.file, timer, timer.catchUp, row, now));
        }
      }
    }
    // A run that was cancelled for a timer that is nowhere any more: nobody can make up for it.
    for (const { run_id: id, cron, at } of state.cancelled.filter(
      (noted) =>
        noted.file === entry.file &&
        workflow?.timers.some((timer) => timer.cron === noted.cron) !== true,
    )) {
      if (neverRan(world, id)) {
        const lost = itemOf(entry.file, { cron, timezone: null }, 'once', [ms(at)], now);
        queue.push({ ...lost, state: 'failed' });
      }
    }
  }
  return {
    ...state,
    turned_off: state.turned_off.filter(({ file }) => !files.has(file)),
    cancelled: state.cancelled.filter(({ file }) => !files.has(file)),
    queue,
  };
}

/** A chain whose next part could not start, because its workflow was off. */
export const CutChainSchema = z.strictObject({
  version: z.literal(1),
  file: z.string(),
  inputs: z.record(z.string(), z.string()),
  at: IsoInstantSchema,
});
export type CutChain = z.infer<typeof CutChainSchema>;

/** Queues the next part of each chain that was cut, each once. */
export function queueCutChains(
  state: ValveState,
  chains: readonly CutChain[],
  now: Date,
): ValveState {
  const queue = [...state.queue];
  for (const chain of chains) {
    const inputs = JSON.stringify(chain.inputs);
    const same = (item: Item): boolean =>
      item.file === chain.file && JSON.stringify(item.inputs) === inputs;
    if (queue.some((item) => isOpen(item) && same(item))) {
      continue;
    }
    queue.push({
      file: chain.file,
      cron: PART_TIMER.cron,
      timezone: null,
      mode: 'once',
      missed_since: chain.at,
      until: chain.at,
      missed: 1,
      queued_at: iso(now),
      state: 'waiting',
      changed_at: iso(now),
      run_id: null,
      tries: 0,
      refusals: 0,
      failures: 0,
      inputs: chain.inputs,
    });
  }
  return { ...state, queue };
}

// ------------------------------------------------------------------------------------- Catching up

const GOOD = new Set(['success', 'neutral', 'skipped']);

function finished(item: Item, conclusion: string, now: Date): Item {
  const at = iso(now);
  const good = GOOD.has(conclusion);
  if (!good && item.tries < MAX_TRIES) {
    const next = nextFire(item, now);
    const alone = next === null || next.getTime() - now.getTime() > RETRY_WHEN_ALONE_MS;
    if (NEVER_RAN.has(conclusion) || alone) {
      return { ...item, state: 'waiting', run_id: null, changed_at: at };
    }
  }
  const failures = item.failures + (good ? 0 : 1);
  if (item.mode === 'each') {
    const next = nextFire(item, new Date(item.missed_since));
    if (next !== null && next.getTime() <= ms(item.until)) {
      return {
        ...item,
        state: 'waiting',
        missed_since: iso(next),
        run_id: null,
        changed_at: at,
        tries: 0,
        refusals: 0,
        failures,
      };
    }
  }
  return { ...item, state: failures === 0 ? 'done' : 'failed', failures, changed_at: at };
}

/** What came of the due times of an item's workflow since it was queued. */
function outcomeFor(item: Item, workflow: EngineWorkflow, world: World): Outcomes {
  const on = world.states.get(item.file) === 'active';
  const sure = (at: number): boolean =>
    on && at > ms(item.queued_at) && at <= world.now.getTime() - LATE_MS;
  return outcomesOf(workflow, world.recent, sure);
}

/** The item after GitHub's own runs did some of its work, or all of it. */
function withoutRegular(
  item: Item,
  { workflow, timer }: { workflow: EngineWorkflow; timer: Timer },
  world: World,
): Item {
  const outcome = outcomeFor(item, workflow, world);
  const covered: Item = { ...item, state: 'covered', changed_at: iso(world.now) };
  if (item.mode === 'once' && !timer.looksBack) {
    // The last missed time itself, when its run was only late, or any later one.
    return outcome.madeSince(timer, ms(item.until)) ? covered : item;
  }
  let { missed, until } = item;
  while (missed > 0 && outcome.of(timer, ms(until)) === 'made') {
    missed -= 1;
    until = iso(lastFire(timer, new Date(ms(until) - 1)) ?? new Date(0));
    if (item.mode === 'each' && ms(until) < ms(item.missed_since)) {
      missed = 0;
    }
  }
  return missed === 0 ? covered : missed === item.missed ? item : { ...item, missed, until };
}

/** Brings the queue up to date with the runs GitHub shows. */
export function settle(state: ValveState, world: World): ValveState {
  const now = iso(world.now);
  const taken = new Set(state.queue.flatMap((item) => (item.run_id === null ? [] : [item.run_id])));
  const queue = state.queue.map((item): Item => {
    if (item.state === 'starting') {
      const run = world.recent
        .filter(
          (one) =>
            one.file === item.file &&
            one.event === 'workflow_dispatch' &&
            !taken.has(one.id) &&
            one.createdAt.getTime() >= ms(item.changed_at) - MINUTE_MS,
        )
        .sort((a, b) => a.id - b.id)[0];
      if (run !== undefined) {
        taken.add(run.id);
        const started: Item = { ...item, state: 'started', run_id: run.id };
        return run.conclusion === null ? started : finished(started, run.conclusion, world.now);
      }
      return world.now.getTime() - ms(item.changed_at) > START_UNKNOWN_MS
        ? refused(item, world.now)
        : item;
    }
    if (item.state === 'started') {
      const run = world.recent.find((one) => one.id === item.run_id);
      if (run !== undefined && run.conclusion === null) {
        return item;
      }
      // A run that is gone was deleted. One that was cancelled while the engine is off was
      // cancelled by the valve, which did not come to write it down.
      const conclusion = run?.conclusion ?? 'cancelled';
      return !state.on && NEVER_RAN.has(conclusion)
        ? waitingAgain(item, world.now)
        : finished(item, conclusion, world.now);
    }
    if (item.state !== 'waiting') {
      return item;
    }
    const found = timerOf(world.workflows, item);
    if (found === null) {
      // Its timer is nowhere any more. That is said once the engine is on; until then it may return.
      return state.on ? { ...item, state: 'failed', changed_at: now } : item;
    }
    return isPart(item) ? item : withoutRegular(item, found, world);
  });
  const old = world.now.getTime() - KEEP_OUTCOME_MS;
  return {
    ...state,
    queue: queue.some(isOpen) ? queue : queue.filter((item) => ms(item.changed_at) > old),
  };
}

/** The item after GitHub did not start it. */
export function refused(item: Item, now: Date): Item {
  const refusals = item.refusals + 1;
  return {
    ...item,
    state: refusals >= MAX_REFUSALS ? 'failed' : 'waiting',
    run_id: null,
    refusals,
    tries: Math.max(0, item.tries - 1),
    changed_at: iso(now),
  };
}

export type StartPlan = {
  /** The state in which every item to start is marked `starting`. */
  readonly state: ValveState;
  readonly start: readonly Item[];
};

const stepIndex = (step: Timer['step']): number => STEPS.indexOf(step);

/** Whether GitHub may still make, or may have made, its own run for what the item would run. */
function mayStillCome(
  item: Item,
  { workflow, timer }: { workflow: EngineWorkflow; timer: Timer },
  world: World,
): boolean {
  const now = world.now.getTime();
  const outcome = outcomeFor(item, workflow, world);
  const patient = now - ms(item.queued_at) < REGULAR_WAIT_MS;
  return dueTimes(timer, ms(item.until) - 1, now)
    .filter((at) => at === ms(item.until) || (item.mode === 'once' && !timer.looksBack))
    .some((at) => {
      const what = outcome.of(timer, at);
      const late = now - at <= LATE_MS;
      return (what === 'none' && late) || (what === 'unknown' && (late || patient));
    });
}

/**
 * What is started now: step by step, one run at a time for each concurrency group, and none where
 * another run waits, because in some groups the second waiting run replaces the first. In the others
 * it joins the waiting ones after a while.
 */
export function planStarts(state: ValveState, world: World): StartPlan {
  const now = iso(world.now);
  if (!state.on) {
    return { state, start: [] };
  }
  const known = (item: Item) => timerOf(world.workflows, item);
  const open = state.queue.filter(isOpen);
  const steps = [...new Set(open.map((item) => stepIndex(known(item)?.timer.step ?? 'data')))].sort(
    (a, b) => a - b,
  );
  const lowest = STEPS[steps[0] ?? -1];
  if (lowest === undefined) {
    return { state: { ...state, step: null }, start: [] };
  }
  const step = state.step?.name === lowest ? state.step : { name: lowest, since: now };
  /** Since when an item could have started, had its group been free. */
  const turnOf = (item: Item, timer: Timer, group: string): number =>
    Math.max(
      ms(item.changed_at),
      ms(state.since),
      ms(step.since) + Math.max(0, steps.indexOf(stepIndex(timer.step))) * STEP_WAIT_MS,
      // While the group works off what was missed, it only takes its time.
      ...state.queue
        .filter((one) => one !== item)
        .filter((one) => known(one)?.workflow.group === group)
        .map((one) => ms(one.changed_at)),
    );
  const patience = Math.floor((world.now.getTime() - ms(step.since)) / STEP_WAIT_MS);
  const allowed = new Set(steps.slice(0, 1 + patience));

  // A run that stands there for days is one GitHub forgot, not one to wait for.
  const own = new Set(
    open.filter(isRunning).map((item) => known(item)?.workflow.group ?? item.file),
  );
  const busy = new Set(own);
  const replaces = new Set(
    world.workflows.filter((one) => !one.keepsWaiting).map(({ group }) => group),
  );
  for (const workflow of world.workflows) {
    const runs = world.unfinished.filter(
      (run) => run.file === workflow.file && !forgotten(run, world.now),
    );
    if (runs.some((run) => !workflow.keepsWaiting || !run.begun)) {
      busy.add(workflow.group);
    }
  }
  const held = new Set(heldOff(state, world));
  let room = MAX_AT_ONCE - open.filter(isRunning).length;
  const start: Item[] = [];
  const queue = [...state.queue];
  const inOrder = open
    .filter((item) => item.state === 'waiting')
    .map((item) => ({ item, found: known(item) }))
    .sort(
      (a, b) => stepIndex(a.found?.timer.step ?? 'data') - stepIndex(b.found?.timer.step ?? 'data'),
    );
  for (const { item, found } of inOrder) {
    if (room <= 0 || found === null || !allowed.has(stepIndex(found.timer.step))) {
      continue;
    }
    const turn = turnOf(item, found.timer, found.workflow.group);
    if (world.now.getTime() - turn > NO_PLACE_MS) {
      queue[queue.indexOf(item)] = { ...item, state: 'failed', changed_at: now };
      continue;
    }
    const { group } = found.workflow;
    const joins =
      !own.has(group) && !replaces.has(group) && world.now.getTime() - turn > JOIN_QUEUE_MS;
    if ((busy.has(group) && !joins) || !found.workflow.takesCatchUp) {
      if (!found.workflow.takesCatchUp) {
        queue[queue.indexOf(item)] = { ...item, state: 'failed', changed_at: now };
      }
      continue;
    }
    if (world.states.get(item.file) === 'disabled_manually' && held.has(item.file)) {
      continue; // The valve itself has still to turn it on.
    }
    if (!world.states.has(item.file)) {
      continue; // A file that GitHub has still to take notice of.
    }
    if (world.states.get(item.file) !== 'active' || world.paused.has(item.file)) {
      // Somebody turned it off or paused it since: it stays off, and so does what it missed.
      queue[queue.indexOf(item)] = { ...item, state: 'gone', changed_at: now };
      continue;
    }
    const next = nextFire(item, world.now);
    if (
      item.mode === 'once' &&
      !found.timer.looksBack &&
      next !== null &&
      next.getTime() - world.now.getTime() <= REGULAR_SOON_MS &&
      world.now.getTime() - ms(item.queued_at) < REGULAR_WAIT_MS
    ) {
      continue;
    }
    if (!isPart(item) && mayStillCome(item, found, world)) {
      continue;
    }
    const starting: Item = {
      ...item,
      state: 'starting',
      changed_at: now,
      tries: item.tries + 1,
      run_id: null,
    };
    queue[queue.indexOf(item)] = starting;
    start.push(starting);
    own.add(group);
    busy.add(group);
    room -= 1;
  }
  return { state: { ...state, queue, step }, start };
}

/** Puts `item` in the place of the queue's entry for the same timer that is starting. */
export function replaceStarting(state: ValveState, item: Item): ValveState {
  return {
    ...state,
    queue: state.queue.map((one) =>
      one.state === 'starting' && one.file === item.file && sameTimer(one, item) ? item : one,
    ),
  };
}

// ----------------------------------------------------------------------------- What it says of it

const RHYTHMS: readonly (readonly [EngineRhythm, number])[] = [
  ['hour', 3 * HOUR_MS],
  ['day', DAY_MS],
  ['week', 7 * DAY_MS],
  ['month', 31 * DAY_MS],
  ['quarter', 92 * DAY_MS],
  ['year', 366 * DAY_MS],
];

/** How often a timer fires, in one word: by the longest pause between two of its next fires. */
export function rhythmOf(timer: TimerId, now: Date): EngineRhythm {
  let longest = 0;
  let from = nextFire(timer, now);
  for (let count = 0; count < 25 && from !== null; count += 1) {
    const next = nextFire(timer, from);
    if (next === null) {
      return 'other';
    }
    longest = Math.max(longest, next.getTime() - from.getTime());
    if (longest > DAY_MS && count >= 12) {
      break;
    }
    from = next;
  }
  return from === null ? 'other' : (RHYTHMS.find(([, limit]) => longest <= limit)?.[0] ?? 'other');
}

const nameOf = (file: string): string => file.replace(/^pipeline-/, '').replace(/\.ya?ml$/, '');

/** When the next full look is due: at the next one while anything moves, seldom otherwise. */
export function lookAgainAt(state: ValveState, world: World): Date {
  const now = world.now.getTime();
  if (state.queue.some(isOpen) || (state.on && heldOff(state, world).length > 0)) {
    return world.now;
  }
  if (state.on) {
    return new Date(now + DAY_MS);
  }
  const on = world.workflows.some(({ file }) => world.states.get(file) === 'active');
  return on || finishingFiles(state, world).length > 0 ? world.now : new Date(now + 3 * HOUR_MS);
}

function finishingFiles(state: ValveState, world: World): readonly string[] {
  if (state.on) {
    return [];
  }
  const covered = new Set(world.workflows.map(({ file }) => file));
  const running = world.unfinished
    .filter((run) => !forgotten(run, world.now))
    .map((run) => run.file)
    .filter((file) => covered.has(file));
  // On for what it collects, or because a run that was due may still be made.
  const own = new Set(state.turned_off.map(({ file }) => file));
  const keptOn = [...covered].filter(
    (file) => world.states.get(file) === 'active' && !own.has(file),
  );
  return [...new Set([...running, ...keptOn])].sort();
}

const StrangeSchema = z.looseObject({
  file: z.string().min(1).catch('an unknown job'),
  cron: z.string().catch(PART_TIMER.cron),
  timezone: z.string().nullable().catch(null),
  state: z.string().catch(''),
});

/** The jobs of the entries that are not understood, except of those that say they are through. */
export function strangeJobs(state: ValveState, now: Date): EngineJob[] {
  return (state.strange ?? [])
    .map((entry) => StrangeSchema.parse(typeof entry === 'object' && entry !== null ? entry : {}))
    .filter((entry) => !['done', 'covered', 'gone'].includes(entry.state))
    .map((entry) => ({
      name: nameOf(entry.file).slice(0, 100),
      every: isPart(entry) ? null : rhythmOf(entry, now),
    }));
}

/** The report the admin shows. `world` holds what GitHub said before this look's own changes. */
export function reportOf(state: ValveState, world: World): EngineReport {
  const job = (item: Item): EngineJob => ({
    name: nameOf(item.file),
    every: isPart(item) ? null : rhythmOf(item, world.now),
  });
  // What was settled before the switch was set last belongs to the time before.
  const queue = state.queue.filter(
    (item) => isOpen(item) || ms(item.changed_at) >= ms(state.since),
  );
  const jobs = (states: readonly Item['state'][]): EngineJob[] =>
    queue.filter((item) => states.includes(item.state)).map(job);
  const strange = strangeJobs(state, world.now);
  return {
    version: 1,
    reported_at: iso(world.now),
    state: !state.on
      ? 'off'
      : state.queue.some(isOpen) || heldOff(state, world).length > 0
        ? 'catching_up'
        : 'on',
    switch_changed_at: state.switch_changed_at,
    since: state.since,
    turned_off: state.turned_off.length,
    finishing: finishingFiles(state, world).map((file) => ({ name: nameOf(file), every: null })),
    off_elsewhere: offElsewhere(state, world).map((file) => ({ name: nameOf(file), every: null })),
    memory_lost_at: state.memory_lost_at,
    catch_up: {
      total: queue.filter((item) => item.state !== 'gone').length + strange.length,
      done: jobs(['done', 'covered']).length,
      waiting: jobs(['waiting']),
      running: jobs(['starting', 'started']),
      failed: [...jobs(['failed']), ...strange],
    },
  };
}
