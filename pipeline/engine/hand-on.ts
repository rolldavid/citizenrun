// Starts the next part of a chain of runs. While the engine is off GitHub refuses to start it: then
// a note is left in the data bucket, and the valve starts that part when the engine is on again. A
// workflow that somebody else turned off is no reason for a note: nobody would come back to it.
//   pnpm run engine:hand-on <workflow file> <input>=<value> ...
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createLogger } from '@citizenrun/shared';
import { loadEnv } from '../env.ts';
import { createDataBucket, dataBucketConfig } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { CUT_CHAINS_PREFIX, VALVE_STATE_KEY } from './files.ts';
import { GitHubError, createGitHub } from './github.ts';
import type { GitHub } from './github.ts';
import { CutChainSchema, ValveStateSchema } from './plan.ts';

/** Starts `file` with `inputs`, or leaves the note. Throws when GitHub refuses for another reason. */
export async function handOn(input: {
  readonly github: Pick<GitHub, 'start' | 'states'>;
  readonly bucket: Pick<DataBucket, 'getJson' | 'putJson'>;
  readonly file: string;
  readonly inputs: Readonly<Record<string, string>>;
  readonly now: Date;
}): Promise<'started' | 'noted'> {
  try {
    await input.github.start(input.file, input.inputs);
    return 'started';
  } catch (error) {
    if (!(error instanceof GitHubError)) {
      throw error;
    }
    const remembered = await input.bucket.getJson(VALVE_STATE_KEY, ValveStateSchema);
    const byTheValve = remembered?.turned_off.some(({ file }) => file === input.file) === true;
    if (!byTheValve || (await input.github.states()).get(input.file) !== 'disabled_manually') {
      throw error;
    }
    await input.bucket.putJson(
      `${CUT_CHAINS_PREFIX}${input.file}.json`,
      {
        version: 1,
        file: input.file,
        inputs: { ...input.inputs },
        at: input.now.toISOString(),
      },
      CutChainSchema,
    );
    return 'noted';
  }
}

async function main(args: readonly string[]): Promise<number> {
  const [file, ...pairs] = args;
  const inputs = Object.fromEntries(
    pairs.map((pair) => {
      const at = pair.indexOf('=');
      return [pair.slice(0, at), pair.slice(at + 1)];
    }),
  );
  const env = loadEnv();
  if (
    file === undefined ||
    pairs.some((pair) => pair.indexOf('=') < 1) ||
    env.GITHUB_REPOSITORY === undefined ||
    env.GITHUB_TOKEN === undefined
  ) {
    process.stderr.write(
      'usage: hand-on.ts <workflow file> <input>=<value> ..., in a job with a token\n',
    );
    return 2;
  }
  const log = createLogger({ service: 'pipeline', level: env.LOG_LEVEL });
  const result = await handOn({
    github: createGitHub({
      repository: env.GITHUB_REPOSITORY,
      token: env.GITHUB_TOKEN,
      branch: env.GITHUB_REF_NAME ?? 'main',
    }),
    bucket: createDataBucket(dataBucketConfig(env), { dryRun: false, log }),
    file,
    inputs,
    now: new Date(),
  });
  process.stdout.write(
    result === 'started'
      ? `Started the next part of ${file}.\n`
      : `${file} is turned off. Its next part is noted and starts when the engine is on again.\n`,
  );
  return 0;
}

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
