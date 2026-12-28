// What became of the builds eas.yml asked for, said in two separate steps, because a build that was
// accepted by the build service is not a build that exists:
//   node scripts/release/build-status.ts queued <file>    the answer of `eas build --no-wait --json`
//   node scripts/release/build-status.ts outcome          asks after each build until it has ended
// `queued` reads PROFILE, PLATFORM and COMMIT, writes the ids to GITHUB_OUTPUT as `builds` and exits
// 1 when a wanted build was not accepted. `outcome` reads BUILDS and exits 0 only when every build
// finished. Both write to the run's summary. The service's answer holds names and log addresses, so
// nothing of it is printed but the platform, the id and the state.
import { execFile } from 'node:child_process';
import { appendFileSync, readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

export type QueuedBuild = { platform: 'ios' | 'android'; id: string };
export type Outcome = 'finished' | 'failed' | 'canceled' | 'not known yet';

const POLL_MS = 60_000;
/** How long one run asks; a build that takes longer is asked after again by running the job again. */
const WATCH_MS = 120 * 60_000;
const BUILD_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const NAMES = { ios: 'iOS', android: 'Android' } as const;

type Loose = Record<string, unknown>;

function isLoose(value: unknown): value is Loose {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/** Pure: the accepted builds of an answer, and what is wrong with it. */
export function readQueued(
  answer: string,
  wanted: { profile: string; platform: string; commit: string },
): { builds: QueuedBuild[]; problems: string[] } {
  const parsed = parse(answer);
  const builds: QueuedBuild[] = [];
  const problems: string[] = [];
  for (const entry of Array.isArray(parsed) ? parsed.filter(isLoose) : []) {
    const platform = typeof entry.platform === 'string' ? entry.platform.toLowerCase() : '';
    const id = typeof entry.id === 'string' ? entry.id : '';
    if ((platform !== 'ios' && platform !== 'android') || !BUILD_ID.test(id)) {
      continue;
    }
    builds.push({ platform, id });
    if (entry.buildProfile !== wanted.profile) {
      problems.push(`the ${NAMES[platform]} build has another profile`);
    }
    if (entry.gitCommitHash !== wanted.commit) {
      problems.push(`the ${NAMES[platform]} build has another commit`);
    }
  }
  for (const platform of ['ios', 'android'] as const) {
    const isWanted = wanted.platform === 'all' || wanted.platform === platform;
    if (isWanted && !builds.some((build) => build.platform === platform)) {
      problems.push(`no ${NAMES[platform]} build was accepted`);
    }
  }
  return { builds, problems };
}

/** Pure: `ios:<id>,android:<id>` as the first step wrote it; anything else is left out. */
export function parseBuilds(text: string): QueuedBuild[] {
  return text.split(',').flatMap((part) => {
    const [platform = '', id = ''] = part.split(':');
    return (platform === 'ios' || platform === 'android') && BUILD_ID.test(id)
      ? [{ platform, id }]
      : [];
  });
}

/** Pure: how a build ended, or null while it has not. */
export function endOf(answer: string): Exclude<Outcome, 'not known yet'> | null {
  const parsed = parse(answer);
  switch (isLoose(parsed) ? parsed.status : undefined) {
    case 'FINISHED':
      return 'finished';
    case 'ERRORED':
      return 'failed';
    case 'CANCELED':
      return 'canceled';
    default:
      return null;
  }
}

/** Asks after each build until all have ended or the time is over. */
export async function watchBuilds(
  builds: readonly QueuedBuild[],
  options: {
    view: (id: string) => Promise<string>;
    sleep: (ms: number) => Promise<void>;
    now: () => number;
    watchMs?: number;
  },
): Promise<Map<string, Outcome>> {
  const outcomes = new Map<string, Outcome>(builds.map(({ id }) => [id, 'not known yet']));
  const end = options.now() + (options.watchMs ?? WATCH_MS);
  for (;;) {
    for (const [id, outcome] of outcomes) {
      if (outcome !== 'not known yet') {
        continue;
      }
      try {
        outcomes.set(id, endOf(await options.view(id)) ?? 'not known yet');
      } catch {
        // The service did not answer: the build is asked after again.
      }
    }
    const open = [...outcomes.values()].includes('not known yet');
    if (!open || options.now() + POLL_MS > end) {
      return outcomes;
    }
    await options.sleep(POLL_MS);
  }
}

/** Pure: the summary of the first step. */
export function queuedSummary(builds: readonly QueuedBuild[], problems: readonly string[]): string {
  return [
    '### Asked for, not built yet',
    '',
    'The build service took these builds into its queue. Whether they become an app is said by the next job.',
    '',
    '| Platform | Build id | State |',
    '| --- | --- | --- |',
    ...builds.map(({ platform, id }) => `| ${NAMES[platform]} | \`${id}\` | queued |`),
    '',
    ...problems.map((problem) => `- Problem: ${problem}`),
    '',
  ].join('\n');
}

/** Pure: the summary of the second step. */
export function outcomeSummary(
  builds: readonly QueuedBuild[],
  outcomes: ReadonlyMap<string, Outcome>,
): string {
  return [
    '### What became of the builds',
    '',
    '| Platform | Build id | State |',
    '| --- | --- | --- |',
    ...builds.map(
      ({ platform, id }) =>
        `| ${NAMES[platform]} | \`${id}\` | ${outcomes.get(id) ?? 'not known yet'} |`,
    ),
    '',
  ].join('\n');
}

function append(file: string | undefined, text: string): void {
  if (file !== undefined && file !== '') {
    appendFileSync(file, text);
  }
}

/** The first step; returns the exit code. */
export function reportQueued(answer: string, env: NodeJS.ProcessEnv): number {
  const { builds, problems } = readQueued(answer, {
    profile: env.PROFILE ?? '',
    platform: env.PLATFORM ?? '',
    commit: env.COMMIT ?? '',
  });
  append(env.GITHUB_STEP_SUMMARY, queuedSummary(builds, problems));
  append(
    env.GITHUB_OUTPUT,
    `builds=${builds.map(({ platform, id }) => `${platform}:${id}`).join(',')}\n`,
  );
  for (const { platform, id } of builds) {
    console.log(`build-status: ${platform} ${id} queued`);
  }
  for (const problem of problems) {
    console.log(`build-status: ${problem}`);
  }
  return problems.length === 0 ? 0 : 1;
}

/** The second step; returns the exit code. */
export async function reportOutcome(
  env: NodeJS.ProcessEnv,
  options: Parameters<typeof watchBuilds>[1],
): Promise<number> {
  const builds = parseBuilds(env.BUILDS ?? '');
  const outcomes = await watchBuilds(builds, options);
  append(env.GITHUB_STEP_SUMMARY, outcomeSummary(builds, outcomes));
  for (const { platform, id } of builds) {
    console.log(`build-status: ${platform} ${id} ${outcomes.get(id) ?? 'not known yet'}`);
  }
  const finished = builds.filter(({ id }) => outcomes.get(id) === 'finished');
  return builds.length > 0 && finished.length === builds.length ? 0 : 1;
}

const run = promisify(execFile);

async function main(argv: readonly string[]): Promise<number> {
  const [step, file] = argv;
  if (step === 'queued' && file !== undefined) {
    let answer = '';
    try {
      answer = readFileSync(file, 'utf8');
    } catch {
      // No answer at all reads as no accepted build.
    }
    return reportQueued(answer, process.env);
  }
  if (step === 'outcome') {
    return reportOutcome(process.env, {
      view: async (id) => (await run('eas', ['build:view', id, '--json'])).stdout,
      sleep: (ms) =>
        new Promise((resolve) => {
          setTimeout(resolve, ms);
        }),
      now: () => Date.now(),
    });
  }
  console.error('usage: node scripts/release/build-status.ts queued <file> | outcome');
  return 2;
}

const invoked = process.argv[1];
if (invoked !== undefined && realpathSync(invoked) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
