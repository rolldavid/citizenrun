// Runs the media:worker test project inside the worker image's media-test target, on the
// production ffmpeg and ONNX runtime (D-150, D-279):
//   pnpm test:media [--no-build]
// In CI the container reaches the job's service containers on the host network; elsewhere it
// joins the compose network, because Docker Desktop's host network does not reach the services.
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { run } from './lib/exec.ts';
import { repoRoot } from './lib/repo-root.ts';

export const MEDIA_TEST_IMAGE = 'citizenrun-worker-media-test:local';

export type TestMediaArgs = { build: boolean };

const USAGE = 'usage: pnpm test:media [--no-build]';

/** Accepts only --no-build; anything else throws Error naming it. */
export function parseTestMediaArgs(argv: readonly string[]): TestMediaArgs {
  let build = true;
  for (const arg of argv) {
    if (arg !== '--no-build') {
      throw new Error(`unknown argument ${arg}; ${USAGE}`);
    }
    build = false;
  }
  return { build };
}

/** The commands in order, each an argument array. */
export function mediaTestCommands(
  args: TestMediaArgs,
  ci: boolean,
): readonly (readonly string[])[] {
  const commands: (readonly string[])[] = [];
  if (args.build) {
    commands.push([
      'docker',
      'build',
      '-f',
      'docker/worker.Dockerfile',
      '--target',
      'media-test',
      '-t',
      MEDIA_TEST_IMAGE,
      '.',
    ]);
  }
  if (ci) {
    commands.push(['docker', 'run', '--rm', '--network', 'host', MEDIA_TEST_IMAGE]);
    return commands;
  }
  commands.push(['docker', 'compose', 'up', '-d', '--wait']);
  commands.push([
    'docker',
    'run',
    '--rm',
    '--network',
    'citizenrun_default',
    '-e',
    'TEST_DATABASE_URL=postgres://citizenrun:citizenrun@postgres:5432/postgres',
    '-e',
    'TEST_S3_ENDPOINT=http://seaweedfs:8333',
    MEDIA_TEST_IMAGE,
  ]);
  return commands;
}

/** Runs the commands in order and stops at the first non-zero exit, returning that code. */
export async function main(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
): Promise<number> {
  let args: TestMediaArgs;
  try {
    args = parseTestMediaArgs(argv);
  } catch (error) {
    console.error(error instanceof Error ? error.message : USAGE);
    return 2;
  }
  const ci = env.CI === 'true' || env.CI === '1';
  const root = repoRoot();
  for (const [command, ...rest] of mediaTestCommands(args, ci)) {
    if (command === undefined) {
      continue;
    }
    const result = await run(command, rest, { cwd: root, env, inherit: true });
    if (result.code !== 0) {
      return result.code;
    }
  }
  return 0;
}

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  process.exit(await main(process.argv.slice(2), process.env));
}
