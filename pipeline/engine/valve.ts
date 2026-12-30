// The valve: makes the workflows with a timer agree with the engine's switch, and runs what was
// missed once it is on again. It reads everything it needs before it changes anything; when
// something cannot be read, it changes nothing and says so.
//   pnpm exec tsx pipeline/engine/valve.ts [--dry-run] [--as-if=off|on]
// With --dry-run it only says what it would do; with --as-if it says what it would do if the switch
// were set to that now, which is always a trial.
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  ENGINE_LOOK_KEY,
  ENGINE_REPORT_KEY,
  ENGINE_SWITCH_KEY,
  EngineLookFileSchema,
  EngineReportSchema,
  EngineSwitchFileSchema,
  createLogger,
} from '@citizenrun/shared';
import type { EngineLookFile, EngineSwitchFile } from '@citizenrun/shared';
import { loadEnv } from '../env.ts';
import { createDataBucket, dataBucketConfig } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { repoRoot } from '../lib/paths.ts';
import { loadWorkflowPauses } from '../ops/schedules.ts';
import { LATE_MS } from './due.ts';
import { CUT_CHAINS_PREFIX } from './files.ts';
import { GitHubError, createGitHub } from './github.ts';
import type { GitHub } from './github.ts';
import { MemoryError, recall, remember } from './memory.ts';
import { followFiles, goneFiles } from './moved.ts';
import {
  CutChainSchema,
  firstState,
  followSwitch,
  heldOff,
  isOpen,
  lookAgainAt,
  offElsewhere,
  planOff,
  planOn,
  planStarts,
  queueCutChains,
  queueMissed,
  refused,
  released,
  replaceStarting,
  reportOf,
  settle,
  strangeJobs,
} from './plan.ts';
import type { CutChain, Item, Run, ValveState, World } from './plan.ts';
import { readEngineWorkflows } from './workflows.ts';
import type { ReadWorkflows } from './workflows.ts';

export type ValveInput = {
  readonly bucket: DataBucket;
  readonly github: GitHub;
  readonly readWorkflows: () => Promise<ReadWorkflows>;
  /** The files somebody paused on purpose. */
  readonly readPaused: () => Promise<readonly string[]>;
  readonly now: () => Date;
  readonly dryRun: boolean;
  /** Of a trial: what it takes the switch to be. */
  readonly asIf?: 'off' | 'on' | null;
  readonly say: (line: string) => void;
};

/** `partly`: some of the changes did not go through; the next look goes on with them. */
export type ValveResult = 'done' | 'no_switch' | 'partly';

async function writeLook(
  input: ValveInput,
  on: boolean | null,
  problem: EngineLookFile['problem'],
): Promise<void> {
  if (!input.dryRun) {
    await input.bucket.putJson(
      ENGINE_LOOK_KEY,
      { version: 1, looked_at: input.now().toISOString(), switch_on: on, problem },
      EngineLookFileSchema,
    );
  }
}

async function readCutChains(bucket: DataBucket): Promise<{ key: string; chain: CutChain }[]> {
  const chains: { key: string; chain: CutChain }[] = [];
  for await (const { key } of bucket.list(CUT_CHAINS_PREFIX)) {
    const chain = await bucket.getJson(key, CutChainSchema);
    if (chain !== null) {
      chains.push({ key, chain });
    }
  }
  return chains;
}

async function holdsAnything(bucket: DataBucket, prefix: string): Promise<boolean> {
  for await (const object of bucket.list(prefix)) {
    return object.key !== '';
  }
  return false;
}

const isStarting = (item: Item): boolean => item.state === 'starting';

/** The runs that what is remembered is about, and those of the workflows that are turned off now. */
async function recentRuns(
  github: GitHub,
  state: ValveState,
  turningOff: readonly string[],
  /** The files that GitHub knows and that are there. */
  asked: ReadonlySet<string>,
  now: Date,
): Promise<Run[]> {
  // A run is made some time after it was due, and what was due before it tells whose it is.
  const since = new Map<string, number>();
  const from = (file: string, at: number): void => {
    since.set(file, Math.min(since.get(file) ?? Infinity, at - LATE_MS));
  };
  const open = state.queue.filter(isOpen);
  open
    .filter((item) => item.run_id === null)
    .forEach((item) => {
      from(item.file, Date.parse(item.queued_at));
    });
  turningOff.forEach((file) => {
    from(file, now.getTime() - LATE_MS);
  });
  if (state.on) {
    for (const { file, timers } of state.turned_off) {
      from(file, Math.min(now.getTime(), ...timers.map((timer) => Date.parse(timer.since))));
    }
  }
  const runs = new Map<number, Run>();
  const starting = new Set(open.filter(isStarting).map(({ file }) => file));
  for (const [file, at] of since) {
    if (!asked.has(file) && !starting.has(file)) {
      continue;
    }
    for (const run of await github.recent(file, new Date(at))) {
      runs.set(run.id, run);
    }
  }
  const named = [
    ...open.flatMap(({ run_id: id }) => (id === null ? [] : [id])),
    ...(state.on ? state.cancelled.map(({ run_id: id }) => id) : []),
  ];
  for (const id of named) {
    const run = await github.run(id);
    if (run !== null) {
      runs.set(id, run);
    }
  }
  return [...runs.values()];
}

/** One look of the valve. Throws, with nothing changed, when something cannot be read. */
export async function runValve(input: ValveInput): Promise<ValveResult> {
  const { bucket, github, dryRun, say } = input;
  const asIf = input.asIf ?? null;
  if (asIf !== null && !dryRun) {
    throw new Error('the switch is only taken for something else in a trial');
  }
  const setting: EngineSwitchFile | null =
    asIf === null
      ? await bucket.getJson(ENGINE_SWITCH_KEY, EngineSwitchFileSchema)
      : { version: 1, on: asIf === 'on', changed_at: input.now().toISOString() };
  if (setting === null) {
    say('There is no switch in the bucket yet. Nothing is changed.');
    await writeLook(input, null, 'no_switch');
    return 'no_switch';
  }
  const { state: kept, fromBefore } = await recall(bucket);
  if (fromBefore) {
    say('What the valve remembers is gone or cannot be read: its second copy is taken.');
  }
  const { workflows, problems } = await input.readWorkflows();
  const paused = new Set(await input.readPaused());
  if (workflows.length === 0) {
    throw new Error('no workflow with a timer was found');
  }
  problems.forEach((problem) => {
    say(`Note: ${problem}`);
  });

  const refusals: string[] = [];
  const change = async (
    what: string,
    act: () => Promise<unknown>,
    mayBeGone = false,
  ): Promise<boolean> => {
    say(`${dryRun ? 'Would' : 'Will'} ${what}.`);
    if (dryRun) {
      return true;
    }
    try {
      await act();
      return true;
    } catch (error) {
      if (!(error instanceof GitHubError)) {
        throw error;
      }
      if (mayBeGone && (error.status === 404 || error.status === 422)) {
        say(`${error.message}. Its file is gone.`);
        return false;
      }
      say(`${error.message}. The next look tries again.`);
      refusals.push(what);
      return false;
    }
  };
  let last = kept;
  const save = async (state: ValveState): Promise<void> => {
    if (!dryRun) {
      await remember(bucket, state, last);
      last = state;
    }
  };

  const now = input.now();
  // Without a memory this is the first look, unless there is a report: then the memory is gone.
  const memoryLost = kept === null && (await bucket.getBytes(ENGINE_REPORT_KEY)) !== null;
  if (memoryLost) {
    say('What the valve remembered is gone. It turns on nothing it does not know it turned off.');
  }
  let state = followSwitch(kept ?? firstState(now, memoryLost), setting, now);
  strangeJobs(state, now).forEach(({ name }) => {
    say(`Note: something noted for ${name} is not understood. It is kept as it is, and not run.`);
  });
  // The next part of a chain is noted under the name its file had then.
  const gone = goneFiles(state, workflows);
  const chains = state.on || gone.length > 0 ? await readCutChains(bucket) : [];
  state = queueCutChains(
    state,
    chains.map(({ chain }) => chain),
    now,
  );
  state = followFiles(state, workflows, now);
  const states = new Map(await github.states());
  // Read before the folders: what a run left there before it ended is seen in one of the two.
  const unfinished = await github.unfinished();
  const unfinishedWork = new Set<string>();
  if (!state.on) {
    for (const { file, finishes } of workflows) {
      if (finishes !== null && (await holdsAnything(bucket, finishes))) {
        unfinishedWork.add(file);
      }
    }
  }
  const turningOff = state.on
    ? []
    : workflows.map(({ file }) => file).filter((file) => states.get(file) === 'active');
  let world: World = {
    now,
    workflows,
    states,
    unfinished,
    recent: await recentRuns(
      github,
      state,
      turningOff,
      new Set(workflows.map(({ file }) => file).filter((file) => states.has(file))),
      now,
    ),
    unfinishedWork,
    paused,
  };
  state = settle(state, world);
  const forgetChains = async (): Promise<void> => {
    if (!dryRun && chains.length > 0) {
      await bucket.delete(chains.map(({ key }) => key));
    }
  };

  if (!state.on) {
    const plan = planOff(state, world);
    state = plan.state;
    for (const { file, cron, at } of plan.noted) {
      say(`${dryRun ? 'Would note' : 'Noted'} as missed: ${file} for ${cron}, due at ${at}.`);
    }
    // Written before the first is off: one that is off and that nobody remembers stays off.
    await save(state);
    await forgetChains();
    for (const file of plan.disable) {
      if (await change(`turn off ${file}`, () => github.disable(file))) {
        states.set(file, 'disabled_manually');
      }
    }
    const cancelled = new Set<number>();
    for (const id of plan.cancel) {
      const file = unfinished.find((run) => run.id === id)?.file ?? '';
      const what = `cancel run ${String(id)} of ${file}, which only waits`;
      if (await change(what, () => github.cancel(id))) {
        cancelled.add(id);
        state = released(state, id, now);
      }
    }
    world = { ...world, unfinished: world.unfinished.filter((run) => !cancelled.has(run.id)) };
  } else {
    for (const file of planOn(state, world)) {
      const covered = workflows.some((workflow) => workflow.file === file);
      const before = refusals.length;
      if (await change(`turn on ${file}`, () => github.enable(file), !covered)) {
        states.set(file, 'active');
      } else if (refusals.length === before) {
        states.set(file, 'deleted');
      }
    }
    // What GitHub still has turned off stays with the valve, and what is due by now is missed.
    world = { ...world, now: input.now() };
    const back = heldOff(state, world).filter((file) => states.get(file) !== 'disabled_manually');
    const before = new Set(state.queue);
    state = queueMissed(state, world, new Set(back));
    for (const item of state.queue.filter((one) => !before.has(one) && one.inputs === null)) {
      say(
        `${dryRun ? 'Would note' : 'Noted'} as missed: ${item.file} for ${item.cron}, ` +
          `${times(item.missed)}, last due at ${item.until}.`,
      );
    }
    await save(state);
    await forgetChains();
    const plan = planStarts(state, world);
    state = plan.state;
    if (plan.start.length > 0) {
      // Written before the first start: a run that nobody remembers would be started twice.
      await save(state);
    }
    for (const item of plan.start) {
      const runs: number[] = [];
      const started = await change(startLine(item), async () => {
        const run = await github.start(item.file, startInputs(item));
        if (run !== null) {
          runs.push(run);
        }
      });
      const [run] = runs;
      if (!started) {
        state = replaceStarting(state, refused(item, input.now()));
      } else if (run !== undefined) {
        state = replaceStarting(state, { ...item, state: 'started', run_id: run });
      }
      await save(state);
    }
  }

  const partly = refusals.length > 0;
  const elsewhere = offElsewhere(state, world);
  if (state.on && elsewhere.length === 0) {
    state = { ...state, memory_lost_at: null };
  }
  elsewhere.forEach((file) => {
    say(`Off on GitHub, but not by this switch: ${file}.`);
  });
  state = { ...state, look_again_at: (partly ? now : lookAgainAt(state, world)).toISOString() };
  await save(state);
  const report = reportOf(state, world);
  if (!dryRun) {
    await bucket.putJson(ENGINE_REPORT_KEY, report, EngineReportSchema);
  }
  await writeLook(input, setting.on, partly ? 'partly' : null);
  say(
    `The engine is ${setting.on ? 'on' : 'off'}. Turned off: ${String(report.turned_off)}. ` +
      `Still finishing: ${String(report.finishing.length)}. To catch up: ` +
      `${String(report.catch_up.waiting.length)} waiting, ${String(report.catch_up.running.length)} running, ` +
      `${String(report.catch_up.done)} done, ${String(report.catch_up.failed.length)} failed.`,
  );
  return partly ? 'partly' : 'done';
}

/** What a caught-up run is started with. */
export function startInputs(item: Item): Record<string, string> {
  return item.inputs ?? { catch_up: item.cron, missed_since: item.missed_since };
}

const times = (count: number): string => (count === 1 ? 'once' : `${String(count)} times`);

function startLine(item: Item): string {
  return item.inputs === null
    ? `start ${item.file} for ${item.cron}, missed ${times(item.missed)} since ${item.missed_since}`
    : `start the next part of ${item.file}`;
}

/** What the command line asks for; null when it is not understood. */
export function trialOf(
  args: readonly string[],
  branch: string | undefined,
): { readonly dryRun: boolean; readonly asIf: 'off' | 'on' | null } | null {
  const said = args.filter((arg) => arg.startsWith('--as-if=')).map((arg) => arg.slice(8));
  const [asIf = null] = said;
  if (
    said.length > 1 ||
    (asIf !== null && asIf !== 'off' && asIf !== 'on') ||
    args.some((arg) => arg !== '--dry-run' && !arg.startsWith('--as-if='))
  ) {
    return null;
  }
  // The timers run from main; a look from another branch is a trial.
  return { dryRun: args.includes('--dry-run') || asIf !== null || branch !== 'main', asIf };
}

/** Runs the valve as its command does, and gives the exit code. */
export async function runCommand(input: {
  readonly args: readonly string[];
  readonly branch: string | undefined;
  /** The rest of what a look needs, for a trial or for the real thing. */
  readonly parts: (dryRun: boolean) => Omit<ValveInput, 'dryRun' | 'asIf'>;
  readonly complain: (line: string) => void;
}): Promise<number> {
  const trial = trialOf(input.args, input.branch);
  if (trial === null) {
    input.complain('usage: valve.ts [--dry-run] [--as-if=off|on]');
    return 2;
  }
  const look: ValveInput = { ...input.parts(trial.dryRun), ...trial };
  if (trial.dryRun) {
    const setting = trial.asIf === null ? '' : `, as if the engine were turned ${trial.asIf} now`;
    look.say(`A trial${setting}: nothing is changed.`);
  }
  try {
    return (await runValve(look)) === 'partly' ? 1 : 0;
  } catch (error) {
    const message = error instanceof Error ? error.message : 'something failed';
    input.complain(`::error::${message}. Nothing more is changed.`);
    const problem =
      error instanceof GitHubError ? 'github' : error instanceof MemoryError ? 'memory' : 'failed';
    try {
      await writeLook(look, null, problem);
    } catch {
      input.complain('::error::That could not be written down either.');
    }
    return 1;
  }
}

async function main(): Promise<number> {
  const env = loadEnv();
  const log = createLogger({ service: 'pipeline', level: env.LOG_LEVEL });
  const repository = env.GITHUB_REPOSITORY;
  const token = env.GITHUB_TOKEN;
  if (repository === undefined || token === undefined) {
    process.stderr.write('the valve needs GITHUB_REPOSITORY and GITHUB_TOKEN\n');
    return 2;
  }
  return runCommand({
    args: process.argv.slice(2),
    branch: env.GITHUB_REF_NAME,
    parts: (dryRun) => ({
      bucket: createDataBucket(dataBucketConfig(env), { dryRun, log }),
      github: createGitHub({ repository, token, branch: 'main' }),
      readWorkflows: () => readEngineWorkflows(repoRoot()),
      readPaused: async () =>
        (await loadWorkflowPauses(repoRoot())).paused.map(({ workflow }) => workflow),
      now: () => new Date(),
      say: (line) => {
        process.stdout.write(`${line}\n`);
      },
    }),
    complain: (line) => {
      process.stderr.write(`${line}\n`);
    },
  });
}

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
