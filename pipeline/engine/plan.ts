// What the valve does next, as pure functions of what it remembers, what the workflow files say and
// what GitHub answered. No request, no clock and no file is read here.
import {
  CronFieldError,
  IsoInstantSchema,
  cronFiresBetween,
  lastCronFire,
  nextCronFire,
} from '@citizenrun/shared';
import type { EngineJob, EngineReport, EngineRhythm, EngineSwitchFile } from '@citizenrun/shared';
import { z } from 'zod';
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
/** A start without an answer is looked up this long before it counts as refused. */
export const START_UNKNOWN_MS = 5 * MINUTE_MS;
/** How long a workflow may stay on to finish what it began. */
export const FINISH_LIMIT_MS = 3 * DAY_MS;
/** An unfinished run older than this holds nothing up. */
export const FORGOTTEN_MS = 3 * DAY_MS;
/** How long the outcome of a catch-up is remembered. */
export const KEEP_OUTCOME_MS = 7 * DAY_MS;

const TimerSeenSchema = z.strictObject({
  cron: z.string(),
  timezone: z.string().nullable(),
  /** Since when it does not fire. */
  since: IsoInstantSchema,
});

const TurnedOffSchema = z.strictObject({
  file: z.string(),
  since: IsoInstantSchema,
  timers: z.array(TimerSeenSchema),
});
export type TurnedOff = z.infer<typeof TurnedOffSchema>;

const CancelledSchema = z.strictObject({
  run_id: z.int(),
  file: z.string(),
  cron: z.string(),
  at: IsoInstantSchema,
});

export const ITEM_STATES = [
  'waiting',
  'starting',
  'started',
  'done',
  'covered',
  'gone',
  'failed',
] as const;

const ItemSchema = z.strictObject({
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

export const ValveStateSchema = z.strictObject({
  version: z.literal(1),
  /** The setting in force. */
  on: z.boolean(),
  switch_changed_at: IsoInstantSchema.nullable(),
  since: IsoInstantSchema,
  /** The workflows the valve turned off, and nobody else. */
  turned_off: z.array(TurnedOffSchema),
  cancelled: z.array(CancelledSchema),
  queue: z.array(ItemSchema),
  /** The step the queue is at, and since when. */
  step: z.strictObject({ name: z.enum(STEPS), since: IsoInstantSchema }).nullable(),
  /** When the next full look is due, if the switch does not change before. */
  look_again_at: IsoInstantSchema,
});
export type ValveState = z.infer<typeof ValveStateSchema>;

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
  /** Scheduled and dispatched runs, finished or not, of the workflows the queue is about. */
  readonly recent: readonly Run[];
  /** The files whose workflow still has something to finish. */
  readonly unfinishedWork: ReadonlySet<string>;
  /** The files somebody paused on purpose: never turned on here, and not caught up meanwhile. */
  readonly paused: ReadonlySet<string>;
};

const iso = (at: Date): string => at.toISOString();
const ms = (instant: string): number => Date.parse(instant);
const sameTimer = (
  a: { cron: string; timezone: string | null },
  b: { cron: string; timezone: string | null },
): boolean => a.cron === b.cron && a.timezone === b.timezone;

/** Whether an item of the queue still has something to do. */
export const isOpen = (item: Item): boolean =>
  item.state === 'waiting' || item.state === 'starting' || item.state === 'started';
const isRunning = (item: Item): boolean => item.state === 'starting' || item.state === 'started';

export function firstState(now: Date): ValveState {
  return {
    version: 1,
    on: true,
    switch_changed_at: null,
    since: iso(now),
    turned_off: [],
    cancelled: [],
    queue: [],
    step: null,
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
    // What came of the last catch-up is old news once the engine is turned off again.
    queue: setting.on ? state.queue : state.queue.filter(isOpen),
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
const isPart = (item: { cron: string }): boolean => item.cron === PART_TIMER.cron;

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

/**
 * The timer a scheduled run belongs to. GitHub does not say it, so it is the one that fired last
 * before the run was made.
 */
export function timerOfRun(workflow: EngineWorkflow, createdAt: Date): Timer | null {
  let found: { timer: Timer; at: number } | null = null;
  for (const timer of workflow.timers) {
    const at = lastFire(timer, createdAt)?.getTime();
    if (at !== undefined && (found === null || at > found.at)) {
      found = { timer, at };
    }
  }
  return found?.timer ?? null;
}

// A cron GitHub takes and this code does not is never caught up; reading the files reports it.
function guarded<T>(read: () => T, otherwise: T): T {
  try {
    return read();
  } catch (error) {
    if (error instanceof CronFieldError) {
      return otherwise;
    }
    throw error;
  }
}

const lastFire = (timer: { cron: string; timezone: string | null }, at: Date): Date | null =>
  guarded(() => lastCronFire(timer.cron, at, timer.timezone), null);
const nextFire = (timer: { cron: string; timezone: string | null }, at: Date): Date | null =>
  guarded(() => nextCronFire(timer.cron, at, timer.timezone), null);

// ------------------------------------------------------------------------------------------- Off

export type TurnOffPlan = {
  readonly state: ValveState;
  readonly disable: readonly string[];
  readonly cancel: readonly number[];
};

/**
 * While the engine is off: every covered workflow that is on is turned off, except one that finishes
 * what it began, and every run that only waits is cancelled. The state names a workflow before it is
 * turned off, so that a fault in between can never leave one off that nobody remembers.
 */
export function planOff(state: ValveState, world: World): TurnOffPlan {
  const now = iso(world.now);
  const covered = new Map(world.workflows.map((workflow) => [workflow.file, workflow]));
  const finishing = (file: string): boolean =>
    world.unfinishedWork.has(file) && world.now.getTime() - ms(state.since) < FINISH_LIMIT_MS;

  const disable = world.workflows
    .filter(({ file }) => world.states.get(file) === 'active' && !finishing(file))
    .map(({ file }) => file);
  const left = state.turned_off.map((entry) => ({ ...entry }));
  for (const file of disable) {
    if (left.some((entry) => entry.file === file)) {
      continue;
    }
    const timers = covered.get(file)?.timers ?? [];
    // The same timers under another name: the file was renamed, and what it missed goes with it.
    const before = left.findIndex(
      (entry) =>
        !covered.has(entry.file) &&
        entry.timers.some((old) => timers.some((timer) => sameTimer(old, timer))),
    );
    const renamed = before < 0 ? undefined : left.splice(before, 1)[0];
    left.push({ file, since: renamed?.since ?? now, timers: renamed?.timers ?? [] });
  }
  const turnedOff = left.map((entry) => {
    const timers = covered.get(entry.file)?.timers;
    if (timers === undefined) {
      return entry;
    }
    const first = entry.timers.length === 0;
    const moved = timers.length === entry.timers.length;
    return {
      ...entry,
      timers: timers.map((timer, index) => ({
        cron: timer.cron,
        timezone: timer.timezone,
        since:
          entry.timers.find((old) => sameTimer(old, timer))?.since ??
          // A timer that got another time keeps its gap; a new one has none before today.
          (moved ? entry.timers[index]?.since : undefined) ??
          (first ? entry.since : now),
      })),
    };
  });

  const files = new Set([...covered.keys()].filter((file) => !finishing(file)));
  const own = new Set(state.queue.filter(isRunning).map((item) => item.run_id));
  const waiting = world.unfinished.filter((run) => !run.begun && files.has(run.file));
  const cancelled = [...state.cancelled];
  const cancel: number[] = [];
  for (const run of waiting) {
    if (own.has(run.id)) {
      cancel.push(run.id);
      continue;
    }
    if (run.event !== 'schedule') {
      continue; // Started by a person or by another job: nobody could start it again as it was.
    }
    cancel.push(run.id);
    const workflow = covered.get(run.file);
    const timer = workflow === undefined ? null : timerOfRun(workflow, run.createdAt);
    if (timer !== null && !cancelled.some((entry) => entry.run_id === run.id)) {
      cancelled.push({
        run_id: run.id,
        file: run.file,
        cron: timer.cron,
        at: iso(lastFire(timer, run.createdAt) ?? run.createdAt),
      });
    }
  }
  const queue = state.queue.map((item) =>
    item.run_id !== null && isRunning(item) && cancel.includes(item.run_id)
      ? { ...item, state: 'waiting' as const, run_id: null, changed_at: now, tries: item.tries - 1 }
      : item,
  );
  return { state: { ...state, turned_off: turnedOff, cancelled, queue }, disable, cancel };
}

// -------------------------------------------------------------------------------------- On again

/**
 * What the valve turned off and may turn on. A paused workflow stays with the valve until its pause
 * ends.
 */
export function heldOff(state: ValveState, world: World): readonly string[] {
  return state.turned_off.map(({ file }) => file).filter((file) => !world.paused.has(file));
}

/** The workflows to turn on again: those the valve turned off and GitHub still has turned off. */
export function planOn(state: ValveState, world: World): readonly string[] {
  return heldOff(state, world).filter((file) => world.states.get(file) === 'disabled_manually');
}

function merge(queue: readonly Item[], added: Item): Item[] {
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
  return queue.with(at, {
    ...added,
    missed_since: first.missed_since,
    missed: old.missed + added.missed,
  });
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
      if (seen === undefined || timer.catchUp === 'none') {
        continue;
      }
      const lost = state.cancelled
        .filter((run) => run.file === entry.file && run.cron === timer.cron)
        .map((run) => ms(run.at))
        // A run made after the workflow went off cannot be: it is in the count below.
        .filter((at) => at <= ms(seen.since))
        .sort((a, b) => a - b);
      const fires = guarded(
        () => cronFiresBetween(timer.cron, new Date(seen.since), world.now, timer.timezone),
        { count: 0, first: null, last: null },
      );
      const missed = fires.count + new Set(lost).size;
      const first = lost[0] ?? fires.first?.getTime();
      const last = fires.last?.getTime() ?? lost.at(-1);
      if (missed === 0 || first === undefined || last === undefined) {
        continue;
      }
      const before = lastFire(timer, new Date(first - 1));
      queue = merge(queue, {
        file: entry.file,
        cron: timer.cron,
        timezone: timer.timezone,
        mode: timer.catchUp,
        missed_since: iso(timer.catchUp === 'each' || before === null ? new Date(first) : before),
        until: iso(new Date(last)),
        missed,
        queued_at: now,
        state: 'waiting',
        changed_at: now,
        run_id: null,
        tries: 0,
        refusals: 0,
        failures: 0,
        inputs: null,
      });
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
    if (queue.some((item) => isOpen(item) && JSON.stringify(item.inputs) === inputs)) {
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
const NEVER_RAN = new Set(['cancelled', 'stale', 'startup_failure']);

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
      return run === undefined || run.conclusion === null
        ? item
        : finished(item, run.conclusion, world.now);
    }
    if (item.state !== 'waiting') {
      return item;
    }
    const found = timerOf(world.workflows, item);
    if (found === null) {
      return { ...item, state: 'gone', changed_at: now };
    }
    const regular =
      state.on &&
      item.mode === 'once' &&
      !found.timer.looksBack &&
      world.recent.some((run) => {
        if (run.file !== item.file || run.event !== 'schedule') {
          return false;
        }
        const timer = timerOfRun(found.workflow, run.createdAt);
        const fired = timer === null ? null : lastFire(timer, run.createdAt);
        return (
          timer !== null &&
          fired !== null &&
          sameTimer(timer, item) &&
          fired.getTime() > ms(item.queued_at)
        );
      });
    return regular ? { ...item, state: 'covered', changed_at: now } : item;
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

/**
 * What is started now: step by step, one run at a time for each concurrency group, and none where
 * another run waits, because in some groups the second waiting run replaces the first.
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
  const patience = Math.floor((world.now.getTime() - ms(step.since)) / STEP_WAIT_MS);
  const allowed = new Set(steps.slice(0, 1 + patience));

  // A run that stands there for days is one GitHub forgot, not one to wait for.
  const forgotten = world.now.getTime() - FORGOTTEN_MS;
  const busy = new Set(
    open.filter(isRunning).map((item) => known(item)?.workflow.group ?? item.file),
  );
  for (const workflow of world.workflows) {
    const runs = world.unfinished.filter(
      (run) => run.file === workflow.file && run.createdAt.getTime() > forgotten,
    );
    if (runs.some((run) => !workflow.keepsWaiting || !run.begun)) {
      busy.add(workflow.group);
    }
  }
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
    if (found !== null && world.now.getTime() - ms(item.changed_at) > NO_PLACE_MS) {
      queue[queue.indexOf(item)] = { ...item, state: 'failed', changed_at: now };
      continue;
    }
    if (room <= 0 || found === null || !allowed.has(stepIndex(found.timer.step))) {
      continue;
    }
    if (busy.has(found.workflow.group) || !found.workflow.takesCatchUp) {
      if (!found.workflow.takesCatchUp) {
        queue[queue.indexOf(item)] = { ...item, state: 'failed', changed_at: now };
      }
      continue;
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
    const starting: Item = {
      ...item,
      state: 'starting',
      changed_at: now,
      tries: item.tries + 1,
      run_id: null,
    };
    queue[queue.indexOf(item)] = starting;
    start.push(starting);
    busy.add(found.workflow.group);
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
export function rhythmOf(
  timer: { cron: string; timezone: string | null },
  now: Date,
): EngineRhythm {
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
  return finishingFiles(state, world).length > 0 ? world.now : new Date(now + 3 * HOUR_MS);
}

function finishingFiles(state: ValveState, world: World): readonly string[] {
  if (state.on) {
    return [];
  }
  const covered = new Set(world.workflows.map(({ file }) => file));
  const running = world.unfinished
    .filter((run) => world.now.getTime() - run.createdAt.getTime() < FORGOTTEN_MS)
    .map((run) => run.file)
    .filter((file) => covered.has(file));
  const collecting = [...world.unfinishedWork].filter(
    (file) => world.states.get(file) === 'active',
  );
  return [...new Set([...running, ...collecting])].sort();
}

/** The report the admin shows. `world` holds what GitHub said before this look's own changes. */
export function reportOf(state: ValveState, world: World): EngineReport {
  const job = (item: Item): EngineJob => ({
    name: nameOf(item.file),
    every: isPart(item) ? null : rhythmOf(item, world.now),
  });
  const jobs = (states: readonly Item['state'][]): EngineJob[] =>
    state.queue.filter((item) => states.includes(item.state)).map(job);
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
    catch_up: {
      total: state.queue.filter((item) => item.state !== 'gone').length,
      done: jobs(['done', 'covered']).length,
      waiting: jobs(['waiting']),
      running: jobs(['starting', 'started']),
      failed: jobs(['failed']),
    },
  };
}
