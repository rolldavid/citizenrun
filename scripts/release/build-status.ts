// The two steps of eas.yml that talk to the build service, apart from each other, because a build
// that was accepted is not a build that exists:
//   node scripts/release/build-status.ts order      asks for the planned builds
//   node scripts/release/build-status.ts outcome    asks after each build until it has ended
// `order` reads PROFILE, PLATFORM, COMMIT and GITHUB_RUN_ID. Every build it asks for carries the
// number of the run, and it first looks up what the run asked for before, so a run that is repeated
// asks only for what is missing. It writes the ids to GITHUB_OUTPUT as `builds`, also when only some
// were accepted, and exits 1 then. `outcome` reads PLATFORM and BUILDS and exits 0 only when every
// wanted build finished. Both write to the run's summary.
// The run's log is public. Of the service's answers only the platform, the id and the state are
// printed; of the tool's own messages only lines that speak of an error, without links and @names.
import { execFile } from 'node:child_process';
import { appendFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';

export type QueuedBuild = { platform: 'ios' | 'android'; id: string };
/** What one call of the build tool gave back. */
export type EasAnswer = { ok: boolean; stdout: string; stderr: string };
export type Eas = (args: readonly string[]) => Promise<EasAnswer>;
export type Outcome = 'finished' | 'failed' | 'canceled' | 'not known yet';

const POLL_MS = 60_000;
/** How long one run asks; a build that takes longer is asked after again by running the job again. */
const WATCH_MS = 120 * 60_000;
const BUILD_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** The most builds the service lists at once. */
const LIST_LIMIT = '50';
const ERROR_LINE =
  /error|fail|invalid|missing|cannot|can't|could not|unable|denied|must|limit|quota/i;
const ERROR_LINES = 12;
const PLATFORMS = ['ios', 'android'] as const;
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

/** The builds a run wants, and the text that marks them as its own. */
type Wanted = { profile: string; platform: string; commit: string; mark: string };

function wantedPlatforms(platform: string): readonly QueuedBuild['platform'][] {
  return PLATFORMS.filter((name) => platform === 'all' || platform === name);
}

/** The run's own builds in an answer, one for each platform; of any state, a failed one too. */
function ownBuilds(answer: string, wanted: Wanted): QueuedBuild[] {
  const parsed = parse(answer);
  const entries = Array.isArray(parsed) ? parsed.filter(isLoose) : [];
  return wantedPlatforms(wanted.platform).flatMap((platform) => {
    const own = entries.find(
      (entry) =>
        typeof entry.platform === 'string' &&
        entry.platform.toLowerCase() === platform &&
        typeof entry.id === 'string' &&
        BUILD_ID.test(entry.id) &&
        entry.buildProfile === wanted.profile &&
        entry.gitCommitHash === wanted.commit &&
        entry.message === wanted.mark,
    );
    return own === undefined ? [] : [{ platform, id: String(own.id) }];
  });
}

/** Pure: the lines of the tool's messages that speak of an error, without links and names. */
export function errorLines(text: string): string[] {
  return stripVTControlCharacters(text)
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => ERROR_LINE.test(line))
    .slice(-ERROR_LINES)
    .map((line) =>
      line.replace(/\w+:\/\/\S+/g, '[link]').replace(/[\w.+-]*@[\w./-]*\w/g, '[name]'),
    );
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
  missing: readonly QueuedBuild['platform'][],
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
    ...missing.map((platform) => `| ${NAMES[platform]} | - | not accepted |`),
    '',
  ].join('\n');
}

function append(file: string | undefined, text: string): void {
  if (file !== undefined && file !== '') {
    appendFileSync(file, text);
  }
}

/** The first step; returns the exit code. */
export async function orderBuilds(env: NodeJS.ProcessEnv, eas: Eas): Promise<number> {
  const run = env.GITHUB_RUN_ID ?? '';
  const wanted: Wanted = {
    profile: env.PROFILE ?? '',
    platform: env.PLATFORM ?? '',
    commit: env.COMMIT ?? '',
    mark: `run ${run}`,
  };
  const problems: string[] = [];
  const passOn = ({ ok, stderr }: EasAnswer): void => {
    for (const line of ok ? [] : errorLines(stderr)) {
      console.log(`build-status: the build tool says: ${line}`);
    }
  };
  /** What the service holds of this run, or null when it does not say. */
  const look = async (): Promise<QueuedBuild[] | null> => {
    const filters = ['--build-profile', wanted.profile, '--git-commit-hash', wanted.commit];
    const answer = await eas([
      'build:list',
      ...filters,
      '--limit',
      LIST_LIMIT,
      '--json',
      '--non-interactive',
    ]);
    passOn(answer);
    return answer.ok && Array.isArray(parse(answer.stdout))
      ? ownBuilds(answer.stdout, wanted)
      : null;
  };
  const platforms = wantedPlatforms(wanted.platform);
  const missingFrom = (builds: readonly QueuedBuild[]): QueuedBuild['platform'][] =>
    platforms.filter((name) => !builds.some((build) => build.platform === name));

  let builds: QueuedBuild[] = [];
  const before = /^\d+$/.test(run) ? await look() : null;
  if (before === null) {
    // Without this answer a repeated run could ask for a build a second time.
    problems.push(
      'the service did not say what this run asked for before, so nothing was asked for',
    );
  } else {
    builds = before;
    const missing = missingFrom(before);
    if (missing.length > 0) {
      const answer = await eas([
        'build',
        '--profile',
        wanted.profile,
        '--platform',
        missing.length > 1 ? 'all' : (missing[0] ?? ''),
        '--message',
        wanted.mark,
        '--non-interactive',
        '--no-wait',
        '--json',
      ]);
      passOn(answer);
      // With one platform accepted and the other not, the tool ends without an answer.
      const taken = [...ownBuilds(answer.stdout, wanted), ...((await look()) ?? [])];
      builds = platforms.flatMap(
        (name) => [...before, ...taken].find((build) => build.platform === name) ?? [],
      );
    }
    problems.push(...missingFrom(builds).map((name) => `no ${NAMES[name]} build was accepted`));
  }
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
  return problems.length === 0 && builds.length > 0 ? 0 : 1;
}

/** The second step; returns the exit code. */
export async function reportOutcome(
  env: NodeJS.ProcessEnv,
  options: Parameters<typeof watchBuilds>[1],
): Promise<number> {
  const builds = parseBuilds(env.BUILDS ?? '');
  const missing = wantedPlatforms(env.PLATFORM ?? '').filter(
    (name) => !builds.some((build) => build.platform === name),
  );
  const outcomes = await watchBuilds(builds, options);
  append(env.GITHUB_STEP_SUMMARY, outcomeSummary(builds, outcomes, missing));
  for (const { platform, id } of builds) {
    console.log(`build-status: ${platform} ${id} ${outcomes.get(id) ?? 'not known yet'}`);
  }
  const finished = builds.filter(({ id }) => outcomes.get(id) === 'finished');
  const isWhole = builds.length > 0 && missing.length === 0;
  return isWhole && finished.length === builds.length ? 0 : 1;
}

/** Calls the build tool, which finds its token in the environment. */
const callEas: Eas = (args) =>
  new Promise((resolve) => {
    execFile('eas', args, { maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
      resolve({
        ok: error === null,
        stdout,
        stderr: stderr === '' ? (error?.message ?? '') : stderr,
      });
    });
  });

async function main(argv: readonly string[]): Promise<number> {
  if (argv.length === 1 && argv[0] === 'order') {
    return orderBuilds(process.env, callEas);
  }
  if (argv.length === 1 && argv[0] === 'outcome') {
    return reportOutcome(process.env, {
      view: async (id) => (await callEas(['build:view', id, '--json'])).stdout,
      sleep: (ms) =>
        new Promise((resolve) => {
          setTimeout(resolve, ms);
        }),
      now: () => Date.now(),
    });
  }
  console.error('usage: node scripts/release/build-status.ts order | outcome');
  return 2;
}

const invoked = process.argv[1];
if (invoked !== undefined && realpathSync(invoked) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
