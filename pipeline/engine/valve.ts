// The valve: makes the workflows with a timer agree with the engine's switch, and runs what was
// missed once it is on again. It reads everything it needs before it changes anything; when
// something cannot be read, it changes nothing and says so.
//   pnpm exec tsx pipeline/engine/valve.ts [--dry-run]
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
import type { EngineLookFile } from '@citizenrun/shared';
import { loadEnv } from '../env.ts';
import { createDataBucket, dataBucketConfig } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { repoRoot } from '../lib/paths.ts';
import { loadWorkflowPauses } from '../ops/schedules.ts';
import { CUT_CHAINS_PREFIX, VALVE_STATE_KEY } from './files.ts';
import { GitHubError, createGitHub } from './github.ts';
import type { GitHub } from './github.ts';
import {
  CutChainSchema,
  ValveStateSchema,
  firstState,
  followSwitch,
  heldOff,
  isOpen,
  lookAgainAt,
  planOff,
  planOn,
  planStarts,
  queueCutChains,
  queueMissed,
  refused,
  replaceStarting,
  reportOf,
  settle,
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

async function recentRuns(github: GitHub, state: ValveState): Promise<Run[]> {
  const runs = new Map<number, Run>();
  const open = state.queue.filter(isOpen);
  for (const file of new Set(open.filter((item) => item.run_id === null).map(({ file }) => file))) {
    const since = Math.min(
      ...open.filter((item) => item.file === file).map((item) => Date.parse(item.queued_at)),
    );
    for (const run of await github.recent(file, new Date(since))) {
      runs.set(run.id, run);
    }
  }
  for (const { run_id: id } of open) {
    if (id !== null) {
      const run = await github.run(id);
      if (run !== null) {
        runs.set(id, run);
      }
    }
  }
  return [...runs.values()];
}

/** One look of the valve. Throws, with nothing changed, when something cannot be read. */
export async function runValve(input: ValveInput): Promise<ValveResult> {
  const { bucket, github, dryRun, say } = input;
  const setting = await bucket.getJson(ENGINE_SWITCH_KEY, EngineSwitchFileSchema);
  if (setting === null) {
    say('There is no switch in the bucket yet. Nothing is changed.');
    await writeLook(input, null, 'no_switch');
    return 'no_switch';
  }
  const kept = await bucket.getJson(VALVE_STATE_KEY, ValveStateSchema);
  const { workflows, problems } = await input.readWorkflows();
  const paused = new Set(await input.readPaused());
  if (workflows.length === 0) {
    throw new Error('no workflow with a timer was found');
  }
  problems.forEach((problem) => {
    say(`Note: ${problem}`);
  });

  const refusals: string[] = [];
  const change = async (what: string, act: () => Promise<unknown>): Promise<boolean> => {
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
      say(`${error.message}. The next look tries again.`);
      refusals.push(what);
      return false;
    }
  };
  const save = async (state: ValveState): Promise<void> => {
    if (!dryRun) {
      await bucket.putJson(VALVE_STATE_KEY, state, ValveStateSchema);
    }
  };

  const now = input.now();
  let state = followSwitch(kept ?? firstState(now), setting, now);
  const states = new Map(await github.states());
  const unfinishedWork = new Set<string>();
  if (!state.on) {
    for (const { file, finishes } of workflows) {
      if (finishes !== null && (await holdsAnything(bucket, finishes))) {
        unfinishedWork.add(file);
      }
    }
  }
  const chains = state.on ? await readCutChains(bucket) : [];
  let world: World = {
    now,
    workflows,
    states,
    unfinished: await github.unfinished(),
    recent: await recentRuns(github, state),
    unfinishedWork,
    paused,
  };
  state = settle(state, world);

  if (!state.on) {
    const plan = planOff(state, world);
    state = plan.state;
    await save(state);
    for (const file of plan.disable) {
      if (await change(`turn off ${file}`, () => github.disable(file))) {
        states.set(file, 'disabled_manually');
      }
    }
    const cancelled = new Set<number>();
    for (const id of plan.cancel) {
      if (await change(`cancel run ${String(id)}, which only waits`, () => github.cancel(id))) {
        cancelled.add(id);
      }
    }
    world = { ...world, unfinished: world.unfinished.filter((run) => !cancelled.has(run.id)) };
  } else {
    const back = new Set(heldOff(state, world));
    for (const file of planOn(state, world)) {
      if (await change(`turn on ${file}`, () => github.enable(file))) {
        states.set(file, 'active');
      } else {
        back.delete(file);
      }
    }
    state = queueCutChains(
      queueMissed(state, world, back),
      chains.map(({ chain }) => chain),
      now,
    );
    await save(state);
    if (!dryRun && chains.length > 0) {
      await bucket.delete(chains.map(({ key }) => key));
    }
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

function startLine(item: Item): string {
  return item.inputs === null
    ? `start ${item.file} for ${item.cron}, missed ${String(item.missed)} times since ${item.missed_since}`
    : `start the next part of ${item.file}`;
}

async function main(): Promise<number> {
  const env = loadEnv();
  const log = createLogger({ service: 'pipeline', level: env.LOG_LEVEL });
  const branch = env.GITHUB_REF_NAME;
  const repository = env.GITHUB_REPOSITORY;
  const token = env.GITHUB_TOKEN;
  const say = (line: string): void => {
    process.stdout.write(`${line}\n`);
  };
  if (repository === undefined || token === undefined) {
    process.stderr.write('the valve needs GITHUB_REPOSITORY and GITHUB_TOKEN\n');
    return 2;
  }
  // The timers run from main; a look from another branch is a trial.
  const dryRun = process.argv.includes('--dry-run') || branch !== 'main';
  const bucket = createDataBucket(dataBucketConfig(env), { dryRun, log });
  const input: ValveInput = {
    bucket,
    github: createGitHub({ repository, token, branch: 'main' }),
    readWorkflows: () => readEngineWorkflows(repoRoot()),
    readPaused: async () =>
      (await loadWorkflowPauses(repoRoot())).paused.map(({ workflow }) => workflow),
    now: () => new Date(),
    dryRun,
    say,
  };
  if (dryRun) {
    say('A trial: nothing is changed.');
  }
  try {
    return (await runValve(input)) === 'partly' ? 1 : 0;
  } catch (error) {
    if (error instanceof GitHubError) {
      await writeLook(input, null, 'github');
    }
    process.stderr.write(
      `::error::${error instanceof Error ? error.message : 'something failed'}. Nothing more is changed.\n`,
    );
    return 1;
  }
}

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
