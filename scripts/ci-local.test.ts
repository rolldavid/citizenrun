import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { z } from 'zod';
import { BRAND, JOB_POLICIES } from '@citizenrun/shared';
import {
  ANDROID_API_ORIGIN,
  AWAITING_HANDLER_QUEUES,
  CI_JOBS,
  CI_ONLY_JOBS,
  IMAGE_BUILDS,
  IMAGE_SMOKES,
  MEDIA_TESTS_STEP,
  MIN_FREE_BYTES_FOR_IMAGES,
  NIGHTLY_JOBS,
  NIGHTLY_ONLY_JOBS,
  NO_LOCAL_FORM,
  PIPELINE_TESTS_COMMANDS,
  UsageError,
  availableBytes,
  ciRange,
  descendantsOf,
  freeSpaceFailure,
  gitleaksAssetFor,
  hostedSmokeEnv,
  jobEnv,
  median,
  parseCiLocalArgs,
  readDurations,
  readGitleaksPin,
  runImagesJob,
  selectJobs,
  showLogsAndRemove,
  startChild,
  startCompose,
  stopChild,
  WORKER_CONTAINER,
  adbListsEmulator,
  androidBuildEnv,
  CANDIDATE_FLOWS_LEFT_OUT,
  candidateTagArgs,
  durhamPointArgs,
  logEvents,
  maestroDeviceCommands,
  maestroTestArgs,
  maestroVariableArgs,
  migrationCompatArgs,
  parseQueueRows,
  productQueues,
  pushConfigured,
  runLocalCommands,
  seedFactArgs,
  textScaleSteps,
  workerQueuesFailure,
  workerRunArgs,
  workerStartState,
  workerStopFailure,
} from './ci-local.ts';
import type { QueueRow } from './ci-local.ts';
import { loadEnv } from '../apps/api/src/env.ts';
import { repoRoot } from './lib/repo-root.ts';
import { createFakeCli } from './testing/fake-cli.ts';
import type { FakeCli } from './testing/fake-cli.ts';
import type { RunResult } from './lib/exec.ts';

const ROOT = repoRoot();

const WorkflowStepSchema = z.object({
  if: z.string().optional(),
  uses: z.string().optional(),
  run: z.string().optional(),
  with: z.record(z.string(), z.unknown()).optional(),
});

function workflowJobs(file: string): string[] {
  const workflow = z
    .object({ jobs: z.record(z.string(), z.unknown()) })
    .parse(parse(readFileSync(join(ROOT, '.github/workflows', file), 'utf8')));
  return Object.keys(workflow.jobs);
}

function names(args: readonly string[]): string[] {
  return selectJobs(parseCiLocalArgs(args)).map((job) => job.name);
}

describe('ci-local', () => {
  it('the ci jobs are exactly the workflow jobs, in order', () => {
    // The plan, shard, unsplit and verdict jobs exist only on GitHub (D-1038).
    expect(workflowJobs('ci.yml').filter((name) => !CI_ONLY_JOBS.includes(name))).toEqual(
      CI_JOBS.map((job) => job.name),
    );
    expect(CI_ONLY_JOBS.filter((name) => !workflowJobs('ci.yml').includes(name))).toEqual([]);
    expect(CI_JOBS.map((job) => job.name)).toEqual([
      'static',
      'unit',
      'integration',
      'web',
      'images',
      'e2e',
      'audit',
      'secrets',
    ]);
    expect(CI_JOBS.every((job) => job.workflow === 'ci')).toBe(true);
  });

  it('the nightly jobs match the workflow', () => {
    const jobs = workflowJobs('nightly.yml');
    expect(jobs).toContain('bucket-smoke');
    // The parts of `verify` exist only on GitHub.
    expect(NIGHTLY_ONLY_JOBS.filter((name) => !jobs.includes(name))).toEqual([]);
    const githubOnly: readonly string[] = [...NO_LOCAL_FORM, ...NIGHTLY_ONLY_JOBS];
    expect(jobs.filter((name) => !githubOnly.includes(name))).toEqual(
      NIGHTLY_JOBS.map((job) => job.name),
    );
    expect(NIGHTLY_JOBS.map((job) => job.name)).toEqual([
      'verify',
      'migration-compat',
      'maestro-android',
      'pipeline-tests',
      'map-glyphs',
    ]);
    expect(NIGHTLY_JOBS.every((job) => job.workflow === 'nightly')).toBe(true);
  });

  it('checks pg_dump 17 before the jobs that dump or restore', () => {
    const needing = [...CI_JOBS, ...NIGHTLY_JOBS]
      .filter((job) => job.needsPgDump17)
      .map((job) => job.name);
    expect(needing).toEqual([
      'integration',
      'images',
      'verify',
      'migration-compat',
      'pipeline-tests',
    ]);
  });

  it('selection follows the flags', () => {
    expect(names([])).toEqual(CI_JOBS.map((job) => job.name));
    expect(names(['--nightly'])).toEqual([
      'verify',
      'migration-compat',
      'maestro-android',
      'pipeline-tests',
      'map-glyphs',
    ]);
    expect(names(['--nightly', '--job', 'verify,migration-compat'])).toEqual([
      'verify',
      'migration-compat',
    ]);
    expect(names(['--job', 'maestro-android'])).toEqual(['maestro-android']);
    expect(names(['--job', 'audit,secrets,images'])).toEqual(['images', 'audit', 'secrets']);
    expect(names(['--job', 'verify'])).toEqual(['verify']);
    expect(names(['--nightly', '--job', 'verify'])).toEqual(['verify']);
    expect(names(['--job', 'unit', '--job', 'static'])).toEqual(['static', 'unit']);
  });

  it('an unknown job is a usage error naming the valid jobs', () => {
    const attempt = (): unknown => selectJobs(parseCiLocalArgs(['--job', 'lint']));
    expect(attempt).toThrow(UsageError);
    expect(attempt).toThrow(
      'unknown job lint; valid jobs: static, unit, integration, web, images, e2e, audit, secrets, verify, migration-compat, maestro-android, pipeline-tests, map-glyphs',
    );
  });

  it('with --nightly only nightly jobs are accepted', () => {
    expect(() => selectJobs(parseCiLocalArgs(['--nightly', '--job', 'unit']))).toThrow(
      'unknown job unit; valid jobs: verify, migration-compat, maestro-android, pipeline-tests, map-glyphs',
    );
  });

  it('bucket-smoke has no local form', () => {
    for (const argv of [
      ['--job', 'bucket-smoke'],
      ['--nightly', '--job', 'bucket-smoke'],
    ]) {
      expect(() => selectJobs(parseCiLocalArgs(argv))).toThrow(
        new UsageError(
          'bucket-smoke has no local form: it runs on GitHub once staging exists (OI-railway, OI-github-actions)',
        ),
      );
    }
  });

  it('the base defaults to main', () => {
    expect(parseCiLocalArgs([]).base).toBe('main');
    expect(parseCiLocalArgs(['--base', 'stage/x']).base).toBe('stage/x');
    expect(ciRange('main')).toBe('main..HEAD');
  });

  it('parses the flags and refuses unknown ones', () => {
    expect(
      parseCiLocalArgs(['--update-snapshots', '--keep-going', '--durations', '--nightly']),
    ).toEqual({
      nightly: true,
      jobs: null,
      base: 'main',
      updateSnapshots: true,
      keepGoing: true,
      durations: true,
    });
    expect(() => parseCiLocalArgs(['--fast'])).toThrow(UsageError);
    expect(() => parseCiLocalArgs(['--job'])).toThrow('--job needs a value');
    expect(() => parseCiLocalArgs(['--base', '--keep-going'])).toThrow('--base needs a value');
  });

  it('the gitleaks asset follows the host', () => {
    expect(gitleaksAssetFor('darwin', 'arm64')).toBe('darwin-arm64');
    expect(gitleaksAssetFor('darwin', 'x64')).toBe('darwin-x64');
    expect(gitleaksAssetFor('linux', 'x64')).toBe('linux-x64');
    expect(() => gitleaksAssetFor('win32', 'x64')).toThrow();
    expect(() => gitleaksAssetFor('linux', 'arm64')).toThrow();
  });

  it('the gitleaks pin is complete', () => {
    const pin = readGitleaksPin(ROOT);
    expect(pin.version).toMatch(/^\d+\.\d+\.\d+$/);
    const prefix = `https://github.com/gitleaks/gitleaks/releases/download/v${pin.version}/`;
    const files = {
      'linux-x64': 'linux_x64',
      'darwin-arm64': 'darwin_arm64',
      'darwin-x64': 'darwin_x64',
    } as const;
    for (const [key, suffix] of Object.entries(files)) {
      const asset = pin.assets[key as keyof typeof files];
      expect(asset.url, key).toBe(`${prefix}gitleaks_${pin.version}_${suffix}.tar.gz`);
      expect(asset.sha256, key).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it('a job that builds images stops first on a nearly full host volume', () => {
    const gib = 1024 ** 3;
    expect(MIN_FREE_BYTES_FOR_IMAGES).toBe(5 * gib);
    expect(freeSpaceFailure(MIN_FREE_BYTES_FOR_IMAGES)).toBeNull();
    expect(freeSpaceFailure(40 * gib)).toBeNull();
    expect(freeSpaceFailure(1.7 * gib)).toBe(
      "only 1.7 GiB free on the host volume; building images needs at least 5.0 GiB, or the Docker engine's store can fail with input/output errors. Free space on the host, then run the job again.",
    );
    expect(freeSpaceFailure(3 * gib, 2 * gib)).toBeNull();
    expect(freeSpaceFailure(0, 1)).toMatch(/^only 0\.0 GiB free/);
  });

  it('reads the free space of the volume that holds the repository', () => {
    const bytes = availableBytes(ROOT);
    expect(Number.isSafeInteger(bytes)).toBe(true);
    expect(bytes).toBeGreaterThan(0);
  });

  it('the median', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([7])).toBe(7);
    expect(() => median([])).toThrow();
  });
});

describe('the nightly local forms', () => {
  let folder: string | null = null;

  afterEach(() => {
    if (folder !== null) {
      rmSync(folder, { recursive: true, force: true });
      folder = null;
    }
  });

  it('migration-compat passes the base', async () => {
    expect(migrationCompatArgs(parseCiLocalArgs(['--base', 'abc']).base)).toEqual([
      'exec',
      'tsx',
      'scripts/migration-compat.ts',
      '--base',
      'abc',
    ]);
    expect(migrationCompatArgs(parseCiLocalArgs([]).base)).toContain('main');
    expect(migrationCompatArgs(parseCiLocalArgs([]).base).slice(-2)).toEqual(['--base', 'main']);

    // The job itself, with a stand-in pnpm on PATH that records its arguments.
    folder = mkdtempSync(join(tmpdir(), 'ci-local-compat-'));
    const record = join(folder, 'args.txt');
    const shim = join(folder, 'pnpm');
    writeFileSync(shim, `#!/bin/sh\nprintf '%s\\n' "$@" > '${record}'\n`);
    chmodSync(shim, 0o755);
    const job = NIGHTLY_JOBS.find((entry) => entry.name === 'migration-compat');
    await job?.run({
      root: ROOT,
      base: 'abc',
      updateSnapshots: false,
      env: { PATH: `${folder}:/usr/bin:/bin`, TZ: 'UTC' },
    });
    expect(readFileSync(record, 'utf8').trim().split('\n')).toEqual([
      'exec',
      'tsx',
      'scripts/migration-compat.ts',
      '--base',
      'abc',
    ]);
  });

  it('runs the pipeline tests nightly', async () => {
    expect(PIPELINE_TESTS_COMMANDS).toEqual([
      ['--filter', '@citizenrun/pipeline', 'run', 'test'],
      ['--filter', '@citizenrun/pipeline', 'run', 'test:integration'],
    ]);
    // The job itself, with a stand-in pnpm on PATH that appends each call's arguments.
    folder = mkdtempSync(join(tmpdir(), 'ci-local-pipeline-'));
    const record = join(folder, 'args.txt');
    const shim = join(folder, 'pnpm');
    writeFileSync(shim, `#!/bin/sh\necho "$*" >> '${record}'\n`);
    chmodSync(shim, 0o755);
    const job = NIGHTLY_JOBS.find((entry) => entry.name === 'pipeline-tests');
    expect(job?.workflow).toBe('nightly');
    await job?.run({
      root: ROOT,
      base: 'main',
      updateSnapshots: false,
      env: { PATH: `${folder}:/usr/bin:/bin`, TZ: 'UTC' },
    });
    expect(readFileSync(record, 'utf8').trim().split('\n')).toEqual([
      '--filter @citizenrun/pipeline run test',
      '--filter @citizenrun/pipeline run test:integration',
    ]);
  });

  it('maestro-android passes the development identifiers', () => {
    const brand = z
      .object({
        variants: z.object({
          development: z.object({ androidPackage: z.string(), scheme: z.string() }),
        }),
      })
      .parse(JSON.parse(readFileSync(join(ROOT, 'brand.json'), 'utf8')));
    const development = brand.variants.development;
    const args = maestroTestArgs({ env: {}, projectId: null, facts: {} });
    expect(args.slice(0, 4)).toEqual([
      'test',
      '--exclude-tags',
      'text-scale',
      'apps/mobile/.maestro',
    ]);
    expect(args).toContain(`APP_ID=${development.androidPackage}`);
    expect(args).toContain(`APP_SCHEME=${development.scheme}`);
    // The candidate flow signs in as the emulator's own helper; the nightly job names the same one.
    expect(args).toContain('HELPER_EMAIL=seed_user_17@example.test');
    expect(readFileSync(join(ROOT, '.github/workflows/nightly.yml'), 'utf8')).toContain(
      'args+=(-e "HELPER_EMAIL=seed_user_17@example.test")',
    );
    expect(BRAND.variants.development.androidPackage).toBe(development.androidPackage);
    // Read from the brand module, never written into the script.
    const source = readFileSync(join(ROOT, 'scripts/ci-local.ts'), 'utf8');
    expect(source).not.toContain(development.androidPackage);
    expect(source).not.toContain(`'${development.scheme}'`);

    expect(
      seedFactArgs({ officeWithDeadline: 'office one', durhamPoint: { lat: 36, lng: -78.9 } }),
    ).toEqual(['-e', 'officeWithDeadline=office one', '-e', 'durhamPoint={"lat":36,"lng":-78.9}']);
    const withFacts = maestroTestArgs({ env: {}, projectId: null, facts: { handle: 'seed' } });
    expect(withFacts.slice(-2)).toEqual(['-e', 'handle=seed']);

    expect(androidBuildEnv({})).toEqual({
      APP_VARIANT: 'development',
      EXPO_PUBLIC_API_ORIGIN: ANDROID_API_ORIGIN,
    });
    expect(ANDROID_API_ORIGIN).toBe('http://10.0.2.2:8080');
    expect(adbListsEmulator('List of devices attached\nemulator-5554\tdevice\n')).toBe(true);
    expect(adbListsEmulator('List of devices attached\nemulator-5554\toffline\n')).toBe(false);
    expect(adbListsEmulator('List of devices attached\nR58M12345\tdevice\n')).toBe(false);
  });

  it("the Android flows map the stack's ports first", () => {
    const flows = maestroTestArgs({ env: {}, projectId: null, facts: {} });
    const commands = maestroDeviceCommands('/sdk/platform-tools/adb', flows).map(
      ({ command, args }) => [command, ...args].join(' '),
    );
    const reverse8080 = commands.indexOf('/sdk/platform-tools/adb reverse tcp:8080 tcp:8080');
    const reverse8090 = commands.indexOf('/sdk/platform-tools/adb reverse tcp:8090 tcp:8090');
    // The object store: the phone uploads straight to it.
    const reverse8333 = commands.indexOf('/sdk/platform-tools/adb reverse tcp:8333 tcp:8333');
    const flowsAt = commands.findIndex((line) => line.startsWith('maestro test '));
    expect(reverse8080).toBeGreaterThanOrEqual(0);
    expect(reverse8090).toBeGreaterThanOrEqual(0);
    expect(flowsAt).toBe(commands.length - 1);
    expect(reverse8080).toBeLessThan(flowsAt);
    expect(reverse8090).toBeLessThan(flowsAt);
    expect(reverse8333).toBeGreaterThanOrEqual(0);
    expect(reverse8333).toBeLessThan(flowsAt);
    expect(commands.at(-1)).toBe(['maestro', ...flows].join(' '));
    // The nightly job's flow script maps the same ports before its flows run.
    const nightly = readFileSync(join(ROOT, '.github/workflows/nightly.yml'), 'utf8');
    const script = nightly.slice(nightly.indexOf('maestro-run.sh" <<EOF'));
    const flowLine = script.indexOf('maestro test --exclude-tags text-scale');
    expect(flowLine).toBeGreaterThan(0);
    for (const line of [
      'adb reverse tcp:8080 tcp:8080',
      'adb reverse tcp:8090 tcp:8090',
      'adb reverse tcp:8333 tcp:8333',
    ]) {
      const at = script.indexOf(line);
      expect(at, line).toBeGreaterThan(0);
      expect(at, line).toBeLessThan(flowLine);
    }
  });

  it("the nightly phone job installs the tools the stack's worker reads videos with", () => {
    const workflow = z
      .object({
        jobs: z.record(
          z.string(),
          z.object({ steps: z.array(z.object({ run: z.string().optional() })).default([]) }),
        ),
      })
      .parse(parse(readFileSync(join(ROOT, '.github/workflows/nightly.yml'), 'utf8')));
    const runs = (workflow.jobs['maestro-android']?.steps ?? []).map((step) => step.run ?? '');
    const installs = runs.findIndex((run) => /apt-get install .*\bffmpeg\b/.test(run));
    expect(installs).toBeGreaterThanOrEqual(0);
    expect(installs).toBeLessThan(runs.findIndex((run) => run.includes('scripts/e2e-stack.ts')));
  });

  it('passes the Durham point to the phone flows', () => {
    const fixture = mkdtempSync(join(tmpdir(), 'seed-facts-'));
    try {
      const file = join(fixture, 'seed-facts.json');
      writeFileSync(
        file,
        JSON.stringify({ durhamPoint: { lat: 35.9876, lng: -78.8765 }, officeNotKnown: 'fixture' }),
      );
      const facts = z.record(z.string(), z.unknown()).parse(JSON.parse(readFileSync(file, 'utf8')));
      const args = maestroTestArgs({ env: {}, projectId: null, facts });
      const pairs = args.flatMap((arg, i) => (args[i - 1] === '-e' ? [arg] : []));
      expect(pairs).toContain('DURHAM_LAT=35.9876');
      expect(pairs).toContain('DURHAM_LNG=-78.8765');
      // The whole fact still reaches the flows as its compact JSON.
      expect(pairs).toContain('durhamPoint={"lat":35.9876,"lng":-78.8765}');
      expect(durhamPointArgs(facts)).toEqual([
        '-e',
        'DURHAM_LAT=35.9876',
        '-e',
        'DURHAM_LNG=-78.8765',
      ]);
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
    // Facts with no point give the flows no coordinates.
    expect(durhamPointArgs({})).toEqual([]);
    expect(durhamPointArgs({ durhamPoint: 'somewhere' })).toEqual([]);
    expect(maestroTestArgs({ env: {}, projectId: null, facts: {} }).join(' ')).not.toContain(
      'DURHAM_',
    );
  });

  it('the nightly flow script passes the Durham point as the local run does', () => {
    const nightly = readFileSync(join(ROOT, '.github/workflows/nightly.yml'), 'utf8');
    const script = nightly.slice(nightly.indexOf('maestro-run.sh" <<EOF'));
    const flowLine = script.indexOf('maestro test --exclude-tags text-scale');
    expect(flowLine).toBeGreaterThan(0);
    // Each coordinate is read from the seed facts' durhamPoint, a number or nothing.
    for (const axis of ['lat', 'lng']) {
      const read = script.indexOf(`(.durhamPoint | objects | .${axis} | numbers) // empty`);
      expect(read, axis).toBeGreaterThan(0);
      expect(read, axis).toBeLessThan(flowLine);
    }
    const passed = script.indexOf('args+=(-e "DURHAM_LAT=\\$lat" -e "DURHAM_LNG=\\$lng")');
    expect(passed).toBeGreaterThan(0);
    expect(passed).toBeLessThan(flowLine);
  });

  it('nightly maestro-android leaves out the candidate flows while no claim is seeded', () => {
    const workflow = z
      .object({
        jobs: z.record(
          z.string(),
          z.object({ steps: z.array(z.object({ run: z.string().optional() })).default([]) }),
        ),
      })
      .parse(parse(readFileSync(join(ROOT, '.github/workflows/nightly.yml'), 'utf8')));
    const writer = workflow.jobs['maestro-android']?.steps.find((step) =>
      (step.run ?? '').includes('maestro-run.sh" <<EOF'),
    );
    const lines = (writer?.run ?? '').split('\n').map((line) => line.trim());
    const flowAt = lines.findIndex(
      (line) =>
        line.startsWith('maestro test ') &&
        line.includes('apps/mobile/.maestro') &&
        !line.includes('--include-tags'),
    );
    expect(flowAt).toBeGreaterThan(0);
    const flowLine = lines[flowAt] ?? '';
    // The substitution runs when the script runs, so the heredoc escapes its dollar sign.
    const substitution = /\\\$\(jq -r '([^']*)' ([^)\s]+)\)/.exec(flowLine);
    expect(substitution).not.toBeNull();
    const [, filter, file] = substitution ?? [];
    expect(file).toBe('apps/mobile/e2e/.stack/seed-facts.json');
    expect(filter).toContain('.claimedPerson == null');
    expect(filter).toContain('"--exclude-tags candidate"');
    expect(filter).toContain('has("claimedPerson")');
    const before = lines[flowAt - 1] ?? '';
    expect(before).toContain('apps/mobile/e2e/.stack/seed-facts.json');
    expect(before).toContain(CANDIDATE_FLOWS_LEFT_OUT);
    expect(before.endsWith('|| true')).toBe(true);
  });

  it('candidateTagArgs leaves out the candidate tag only for a null claimedPerson', () => {
    expect(candidateTagArgs({ claimedPerson: null, unclaimedPerson: null })).toEqual([
      '--exclude-tags',
      'candidate',
    ]);
    expect(candidateTagArgs({ claimedPerson: 'a-slug' })).toEqual([]);
    expect(candidateTagArgs({})).toEqual([]);
    // The local form puts the filter before the flows folder, and runs every flow otherwise.
    const without = maestroTestArgs({ env: {}, projectId: null, facts: { claimedPerson: null } });
    expect(without.slice(0, 6)).toEqual([
      'test',
      '--exclude-tags',
      'text-scale',
      '--exclude-tags',
      'candidate',
      'apps/mobile/.maestro',
    ]);
    const all = maestroTestArgs({ env: {}, projectId: null, facts: { claimedPerson: 'a-slug' } });
    expect(all).not.toContain('candidate');
    expect(CANDIDATE_FLOWS_LEFT_OUT).toBe(
      'candidate.yaml not run: the sample holds no candidacy (OI-local-fetches): seed step 080-candidates wrote no claim',
    );
  });

  /** The nightly maestro-android job's steps, and the lines of the script its emulator step runs. */
  function maestroAndroidWorkflow(): {
    steps: z.infer<typeof WorkflowStepSchema>[];
    emulatorAt: number;
    lines: string[];
  } {
    const workflow = z
      .object({ jobs: z.record(z.string(), z.unknown()) })
      .parse(parse(readFileSync(join(ROOT, '.github/workflows/nightly.yml'), 'utf8')));
    const { steps } = z
      .object({ steps: z.array(WorkflowStepSchema) })
      .parse(workflow.jobs['maestro-android']);
    const emulatorAt = steps.findIndex(
      (step) => step.with?.script === 'bash "$RUNNER_TEMP/maestro-run.sh"',
    );
    const writer = steps.find((step) => (step.run ?? '').includes('maestro-run.sh" <<EOF'));
    return {
      steps,
      emulatorAt,
      lines: (writer?.run ?? '').split('\n').map((line) => line.trim()),
    };
  }

  function lineAt(lines: readonly string[], ...parts: readonly string[]): number {
    return lines.findIndex((line) => parts.every((part) => line.includes(part)));
  }

  it('nightly maestro-android runs the other flows without the text-scale tag', () => {
    const { lines, emulatorAt } = maestroAndroidWorkflow();
    expect(emulatorAt).toBeGreaterThan(0);
    const others = lines.filter(
      (line) =>
        line.startsWith('maestro test ') &&
        line.includes('apps/mobile/.maestro') &&
        !line.includes('--include-tags'),
    );
    // All of them, and after a dropped connection once more those that failed, by a list for the
    // same folder: a flow named by its own path does not find its media files.
    expect(others).toHaveLength(2);
    for (const line of others) {
      expect(line).toContain('--exclude-tags text-scale');
      expect(line).toMatch(/ apps\/mobile\/\.maestro /);
    }
    expect(others[0]).not.toContain('--config');
    expect(others[1]).toContain('--config "\\$again"');
  });

  it('nightly maestro-android raises the font scale before the text-scale flow', () => {
    const { lines } = maestroAndroidWorkflow();
    const others = lineAt(lines, 'maestro test', '--exclude-tags text-scale');
    const raised = lineAt(lines, 'adb shell settings put system font_scale 1.3');
    const folder = lineAt(lines, 'cd "$RUNNER_TEMP/maestro-text-scale"');
    const flow = lineAt(lines, 'maestro test', '--include-tags text-scale');
    expect(others).toBeGreaterThan(0);
    expect(raised).toBeGreaterThan(others);
    expect(folder).toBeGreaterThan(others);
    expect(flow).toBeGreaterThan(raised);
    expect(flow).toBeGreaterThan(folder);
    // It runs from its screenshots' folder, so its flows are named from the checkout's root, and it
    // reads the same values as the other flows.
    // Maestro keeps screenshots in its own folder unless it is given one, not where it runs.
    expect(lines[flow]).toContain('--test-output-dir "$RUNNER_TEMP/maestro-text-scale"');
    expect(lines[flow]).toContain('"$GITHUB_WORKSPACE/apps/mobile/.maestro"');
    expect(lines[flow]).toContain('"\\${args[@]}"');
    expect(lines[others]).toContain('"\\${args[@]}"');
  });

  it('nightly maestro-android uploads the text-scale screenshots', () => {
    const { steps, emulatorAt } = maestroAndroidWorkflow();
    const uploads = steps
      .slice(emulatorAt + 1)
      .filter((step) => step.with?.name === 'maestro-text-scale');
    expect(uploads).toHaveLength(1);
    expect(uploads[0]?.uses).toMatch(/^actions\/upload-artifact@[0-9a-f]{40}$/);
    expect(uploads[0]?.if).toBe('always()');
    expect(uploads[0]?.with?.path).toBe('${{ runner.temp }}/maestro-text-scale');
    expect(uploads[0]?.with?.['retention-days']).toBe(7);
  });

  it('textScaleSteps raises, runs and resets the font scale', () => {
    expect(
      textScaleSteps({ maestroArgs: ['-e', 'APP_ID=x'], flowsDir: '/f', outDir: '/o' }),
    ).toEqual([
      {
        argv: ['adb', 'shell', 'settings', 'put', 'system', 'font_scale', '1.3'],
        cwd: null,
        always: false,
      },
      {
        argv: [
          'maestro',
          'test',
          '--test-output-dir',
          '/o',
          '--include-tags',
          'text-scale',
          '-e',
          'APP_ID=x',
          '/f',
        ],
        cwd: '/o',
        always: false,
      },
      {
        argv: ['adb', 'shell', 'settings', 'put', 'system', 'font_scale', '1.0'],
        cwd: null,
        always: true,
      },
    ]);
  });

  it('the text-scale flow reads the values the other flows read', () => {
    const inputs = { env: {}, projectId: null, facts: { officeWithDeadline: 'office-one' } };
    const variables = maestroVariableArgs(inputs);
    expect(variables[0]).toBe('-e');
    expect(variables).toContain('officeWithDeadline=office-one');
    expect(maestroTestArgs(inputs).slice(-variables.length)).toEqual(variables);
  });

  it('the font scale is put back after a flow that fails', async () => {
    const steps = textScaleSteps({ maestroArgs: [], flowsDir: '/f', outDir: '/o' });
    const ran = async (failing: readonly string[]): Promise<{ ran: string[]; error: unknown }> => {
      const done: string[] = [];
      let error: unknown = null;
      try {
        await runLocalCommands(steps, ({ argv }) => {
          const name = argv[0] === 'maestro' ? 'maestro' : (argv.at(-1) ?? '');
          done.push(name);
          return failing.includes(name) ? Promise.reject(new Error(name)) : Promise.resolve();
        });
      } catch (thrown) {
        error = thrown;
      }
      return { ran: done, error };
    };
    expect(await ran([])).toEqual({ ran: ['1.3', 'maestro', '1.0'], error: null });
    expect(await ran(['maestro'])).toEqual({
      ran: ['1.3', 'maestro', '1.0'],
      error: new Error('maestro'),
    });
    // The first failure is the job's, whatever the reset says after it.
    expect(await ran(['1.3', '1.0'])).toEqual({ ran: ['1.3', '1.0'], error: new Error('1.3') });
  });

  it('push is off without a Firebase file', () => {
    expect(pushConfigured('fixture-project-id', {})).toBe(false);
    expect(pushConfigured('fixture-project-id', { GOOGLE_SERVICES_JSON: '' })).toBe(false);
    expect(pushConfigured(null, { GOOGLE_SERVICES_JSON: '/fixture/google-services.json' })).toBe(
      false,
    );
    expect(
      pushConfigured('fixture-project-id', {
        GOOGLE_SERVICES_JSON: '/fixture/google-services.json',
      }),
    ).toBe(true);
    expect(maestroTestArgs({ env: {}, projectId: BRAND.expo.projectId, facts: {} })).toContain(
      'PUSH_CONFIGURED=false',
    );
    expect(
      maestroTestArgs({
        env: { GOOGLE_SERVICES_JSON: '/fixture/google-services.json' },
        projectId: 'fixture-project-id',
        facts: {},
      }),
    ).toContain('PUSH_CONFIGURED=true');
    // The Firebase file reaches the build only when the shell holds it.
    expect(androidBuildEnv({})).not.toHaveProperty('GOOGLE_SERVICES_JSON');
    expect(androidBuildEnv({ GOOGLE_SERVICES_JSON: '' })).not.toHaveProperty(
      'GOOGLE_SERVICES_JSON',
    );
    expect(
      androidBuildEnv({ GOOGLE_SERVICES_JSON: '/fixture/google-services.json' })
        .GOOGLE_SERVICES_JSON,
    ).toBe('/fixture/google-services.json');
  });
});

describe('the durations figure', () => {
  let fake: FakeCli | null = null;
  let folder: string | null = null;

  afterEach(async () => {
    await fake?.cleanup();
    fake = null;
    if (folder !== null) {
      rmSync(folder, { recursive: true, force: true });
      folder = null;
    }
  });

  function runsFileWith(lines: readonly unknown[]): string {
    folder = mkdtempSync(join(tmpdir(), 'ci-local-test-'));
    const file = join(folder, 'runs.jsonl');
    writeFileSync(file, lines.map((line) => JSON.stringify(line)).join('\n') + '\nnot json\n');
    return file;
  }

  const job = (name: string, result: 'pass' | 'fail', seconds: number) => ({
    job: name,
    result,
    seconds,
  });

  it('reads the local record when gh is not signed in', async () => {
    fake = await createFakeCli({ gh: [{ args: ['auth', 'status'], exitCode: 1 }] });
    const file = runsFileWith([
      {
        at: 'x',
        head: 'h',
        nightly: false,
        jobs: [job('static', 'pass', 100), job('unit', 'pass', 30)],
      },
      {
        at: 'x',
        head: 'h',
        nightly: false,
        jobs: [job('static', 'fail', 999), job('unit', 'pass', 50)],
      },
      {
        at: 'x',
        head: 'h',
        nightly: false,
        jobs: [job('static', 'pass', 300), job('audit', 'pass', 5)],
      },
    ]);
    const report = await readDurations({
      env: fake.env({ PATH: process.env.PATH }),
      runsFile: file,
      machine: 'darwin-arm64, 8 CPUs',
    });
    expect(report).toEqual({
      environment: 'local',
      machine: 'darwin-arm64, 8 CPUs',
      static: { runs: 2, medianSeconds: 200 },
      unit: { runs: 2, medianSeconds: 40 },
      budgetSeconds: 600,
      withinBudget: true,
    });
    expect(fake.calls().map((call) => call.args)).toEqual([['auth', 'status']]);
  });

  it('keeps the last ten passing runs of each job', async () => {
    fake = await createFakeCli({ gh: [{ args: ['auth', 'status'], exitCode: 1 }] });
    const lines = Array.from({ length: 12 }, (_, index) => ({
      at: 'x',
      head: 'h',
      nightly: false,
      jobs: [job('static', 'pass', index + 1), job('unit', 'pass', 700)],
    }));
    const report = await readDurations({
      env: fake.env({ PATH: process.env.PATH }),
      runsFile: runsFileWith(lines),
      machine: 'm',
    });
    expect(report.static).toEqual({ runs: 10, medianSeconds: 7.5 });
    expect(report.unit).toEqual({ runs: 10, medianSeconds: 700 });
    expect(report.withinBudget).toBe(false);
  });

  it('reads GitHub runs when gh is signed in and ci.yml has run on main', async () => {
    const jobs = (staticSeconds: number, unitSeconds: number): string =>
      JSON.stringify({
        jobs: [
          {
            name: 'static',
            startedAt: '2026-11-01T10:00:00Z',
            completedAt: new Date(
              Date.parse('2026-11-01T10:00:00Z') + staticSeconds * 1000,
            ).toISOString(),
          },
          {
            name: 'unit',
            startedAt: '2026-11-01T10:00:00Z',
            completedAt: new Date(
              Date.parse('2026-11-01T10:00:00Z') + unitSeconds * 1000,
            ).toISOString(),
          },
        ],
      });
    fake = await createFakeCli({
      gh: [
        { args: ['auth', 'status'] },
        {
          args: [
            'run',
            'list',
            '--workflow',
            'ci.yml',
            '--branch',
            'main',
            '--status',
            'success',
            '--limit',
            '10',
            '--json',
            'databaseId',
          ],
          stdout: JSON.stringify([{ databaseId: 11 }, { databaseId: 12 }]),
        },
        { args: ['run', 'view', '11', '--json', 'jobs'], stdout: jobs(120, 60) },
        { args: ['run', 'view', '12', '--json', 'jobs'], stdout: jobs(240, 90) },
      ],
    });
    const report = await readDurations({
      env: fake.env({ PATH: process.env.PATH }),
      runsFile: runsFileWith([]),
      machine: 'm',
    });
    expect(report).toEqual({
      environment: 'github',
      machine: 'm',
      static: { runs: 2, medianSeconds: 180 },
      unit: { runs: 2, medianSeconds: 75 },
      budgetSeconds: 600,
      withinBudget: true,
    });
    expect(fake.calls().every((call) => call.matched)).toBe(true);
  });

  it('falls back to the local record when GitHub has no successful run', async () => {
    fake = await createFakeCli({
      gh: [
        { args: ['auth', 'status'] },
        {
          args: ['run', 'list', /.*/, /.*/, /.*/, /.*/, /.*/, /.*/, /.*/, /.*/, /.*/, /.*/],
          stdout: '[]',
        },
      ],
    });
    const report = await readDurations({
      env: fake.env({ PATH: process.env.PATH }),
      runsFile: runsFileWith([]),
      machine: 'm',
    });
    expect(report.environment).toBe('local');
    expect(report.static).toEqual({ runs: 0, medianSeconds: null });
    expect(report.withinBudget).toBe(false);
  });
});

describe('the api smoke clean-up', () => {
  it("prints the container's log to the terminal whatever its exit, then removes it", async () => {
    const calls: { args: readonly string[]; inherit: boolean }[] = [];
    const exec = (
      _command: string,
      args: readonly string[],
      options?: { inherit?: boolean },
    ): Promise<RunResult> => {
      calls.push({ args, inherit: options?.inherit === true });
      return Promise.resolve({ code: args[0] === 'logs' ? 1 : 0, stdout: '', stderr: '' });
    };
    await showLogsAndRemove({ root: ROOT, env: {} }, 'fixture-container', exec);
    expect(calls).toEqual([
      { args: ['logs', 'fixture-container'], inherit: true },
      { args: ['rm', '-f', 'fixture-container'], inherit: false },
    ]);
  });

  it('removes the container when docker logs cannot start', async () => {
    const calls: string[] = [];
    const exec = (_command: string, args: readonly string[]): Promise<RunResult> => {
      calls.push(args.join(' '));
      return args[0] === 'logs'
        ? Promise.reject(new Error('spawn docker ENOENT'))
        : Promise.resolve({ code: 0, stdout: '', stderr: '' });
    };
    await showLogsAndRemove({ root: ROOT, env: {} }, 'fixture-container', exec);
    expect(calls).toEqual(['logs fixture-container', 'rm -f fixture-container']);
  });
});

describe('the hosted start of the api smoke', () => {
  const hosted = hostedSmokeEnv('postgresql://localhost:5432/fixture');

  it('is one the API accepts as staging', () => {
    const env = loadEnv({ defaultWebDistDir: '/none' }, { NODE_ENV: 'production', ...hosted });
    expect(env.APP_ENV).toBe('staging');
  });

  it('is the one ci.yml makes, which must become ready', () => {
    const text = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8');
    const from = text.indexOf('- name: API start as staging makes it');
    const step = text.slice(from, text.indexOf('- name: API logs'));
    expect(from).toBeGreaterThan(-1);
    for (const name of Object.keys(hosted)) {
      expect(step, name).toMatch(new RegExp(`-e ${name}=`));
    }
    expect(step).toContain('-e APP_ENV=staging');
    expect(step).toContain('/readyz');
  });
});

describe('the images job', () => {
  let folder: string | null = null;

  afterEach(() => {
    if (folder !== null) {
      rmSync(folder, { recursive: true, force: true });
      folder = null;
    }
  });

  it('the images job builds the media test target and runs the media tests', async () => {
    expect(IMAGE_BUILDS).toContainEqual([
      'build',
      '-f',
      'docker/worker.Dockerfile',
      '--target',
      'media-test',
      '-t',
      'citizenrun-worker-media-test:local',
      '.',
    ]);
    expect(MEDIA_TESTS_STEP).toEqual(['test:media', '--no-build']);

    // The job itself, with stand-in docker and pnpm on PATH that append each call's arguments,
    // and the three smokes replaced by stand-ins that append their names.
    folder = mkdtempSync(join(tmpdir(), 'ci-local-images-'));
    const record = join(folder, 'calls.txt');
    for (const tool of ['docker', 'pnpm']) {
      const shim = join(folder, tool);
      writeFileSync(shim, `#!/bin/sh\necho "${tool} $*" >> '${record}'\n`);
      chmodSync(shim, 0o755);
    }
    const smokes = IMAGE_SMOKES.map((smoke) => ({
      name: smoke.name,
      run: () => {
        writeFileSync(record, `smoke ${smoke.name}\n`, { flag: 'a' });
        return Promise.resolve();
      },
    }));
    await runImagesJob(
      {
        root: ROOT,
        base: 'main',
        updateSnapshots: false,
        env: { PATH: `${folder}:/usr/bin:/bin`, TZ: 'UTC' },
      },
      { smokes, freeBytes: () => MIN_FREE_BYTES_FOR_IMAGES },
    );
    const calls = readFileSync(record, 'utf8').trim().split('\n');
    const builds = calls.filter((call) => call.startsWith('docker build '));
    expect(builds).toEqual([
      'docker build -f docker/api.Dockerfile -t citizenrun-api:local .',
      'docker build -f docker/worker.Dockerfile -t citizenrun-worker:local .',
      'docker build -f docker/backup.Dockerfile -t citizenrun-backup:local .',
      'docker build -f docker/worker.Dockerfile --target media-test -t citizenrun-worker-media-test:local .',
    ]);
    // Step (1) comes first, and the media tests run after the backup smoke.
    expect(calls.slice(0, 4)).toEqual(builds);
    expect(calls.indexOf('smoke backup')).toBeGreaterThan(calls.indexOf('smoke worker'));
    expect(calls.at(-1)).toBe('pnpm test:media --no-build');
    expect(calls.indexOf('pnpm test:media --no-build')).toBeGreaterThan(
      calls.indexOf('smoke backup'),
    );
  });
});

describe('the worker smoke', () => {
  const line = (event: string, fields: Record<string, unknown> = {}): string =>
    JSON.stringify({
      time: '2026-11-25T10:00:00.000Z',
      level: 'info',
      service: 'worker',
      event,
      ...fields,
    });

  // These are stately but hold no schedule: score.offices sends the first, which sends the second, and
  // an admin starts the last.
  const UNSCHEDULED_STATELY = new Set(['tiles.prewarm', 'places.overlaps', 'rooms.fill']);
  const registryRows = (): QueueRow[] =>
    Object.entries(JOB_POLICIES).map(([name, policy]) => ({
      name,
      policy,
      scheduled: policy === 'stately' && !UNSCHEDULED_STATELY.has(name),
    }));

  it('the images job runs the api, worker and backup smokes in that order', () => {
    expect(IMAGE_SMOKES.map((smoke) => smoke.name)).toEqual(['api', 'worker', 'backup']);
  });

  it('starts the worker image on the compose network against the smoke database', () => {
    const args = workerRunArgs();
    expect(WORKER_CONTAINER).toBe('citizenrun-ci-worker');
    expect(args.slice(0, 6)).toEqual([
      'run',
      '-d',
      '--name',
      'citizenrun-ci-worker',
      '--network',
      'citizenrun_default',
    ]);
    expect(args.at(-1)).toBe('citizenrun-worker:local');
    expect(args).not.toContain('--rm');
    expect(args).not.toContain('-p');
    expect(args).toContain('APP_ENV=ci');
    expect(args).toContain(
      'DATABASE_URL=postgresql://citizenrun:citizenrun@postgres:5432/citizenrun_ci',
    );
    expect(args).toContain('BACKUPS_ENDPOINT=http://seaweedfs:8333');
    expect(args).toContain('DATA_ENDPOINT=http://seaweedfs:8333');
    expect(args).toContain('DATA_BUCKET=data');
    expect(args).toContain('LEGAL_BUCKET=legal');
    expect(args).toContain('LEGAL_ENDPOINT=http://seaweedfs:8333');
  });

  it('reads the JSON log lines and skips any other line', () => {
    const output = [
      line('worker.started', { queueCount: 6 }),
      'node: warning',
      '',
      '{"no":1}',
    ].join('\n');
    const events = logEvents(output);
    expect(events.map((entry) => entry.event)).toEqual(['worker.started']);
    expect(events[0]?.fields.queueCount).toBe(6);
  });

  it('waits for worker.started and fails on a failed boot', () => {
    expect(workerStartState(logEvents(line('env.input_missing')))).toBe('waiting');
    expect(workerStartState(logEvents(line('worker.started')))).toBe('started');
    for (const event of ['env.invalid', 'worker.start_failed', 'worker.crashed']) {
      expect(workerStartState(logEvents(line(event))), event).toBe('failed');
    }
  });

  it('parses the queue rows psql prints', () => {
    expect(parseQueueRows('cost.check|stately|t\nops.dead|standard|f\n\n')).toEqual([
      { name: 'cost.check', policy: 'stately', scheduled: true },
      { name: 'ops.dead', policy: 'standard', scheduled: false },
    ]);
  });

  it('passes the queues only when every registry queue holds its policy and the scheduled ones pile up nothing', () => {
    const rows = registryRows();
    expect(rows.filter((row) => row.scheduled).map((row) => row.name)).toEqual([
      'ops.heartbeat',
      'backup.check',
      'db.connections-check',
      'cost.check',
      'cleanup.retention',
      'db.size-check',
      'field-reports.export',
      'score.offices',
      'notify.deadlines',
      'moderate.sweep',
      'reports.sla',
      'ai.ledger-sync',
      'suggestions.build',
      'affinity.decay',
      'ml.export',
      'models.poll',
      'partitions.ensure',
      'sitemap.build',
      'record-reports.export',
      'record-overrides.export',
      'record-reports.sla',
      'data-ops.ingest',
      'data-ops.digest',
      'data-engine.sync',
      'rooms.sweep-joins',
      'rooms.reconcile',
      'activity.read',
      'keylog.run',
      'zip-shares.load',
      'bundle.keep',
    ]);
    expect(workerQueuesFailure(rows)).toBeNull();
    const clock = { name: '__pgboss__send-it', policy: 'standard', scheduled: false };
    expect(workerQueuesFailure([...rows, clock])).toBeNull();
    expect(productQueues([...rows, clock])).toEqual(rows);
    expect(workerQueuesFailure(rows.filter((row) => row.name !== 'cost.check'))).toBe(
      'worker smoke: queue cost.check was not created',
    );
    expect(
      workerQueuesFailure(
        rows.map((row) => (row.name === 'ops.heartbeat' ? { ...row, policy: 'standard' } : row)),
      ),
    ).toBe('worker smoke: queue ops.heartbeat is standard, not stately');
    expect(
      workerQueuesFailure([...rows, { name: 'x.y', policy: 'standard', scheduled: false }]),
    ).toBe('worker smoke: queue x.y is not in JOB_POLICIES');
    expect(workerQueuesFailure(rows.map((row) => ({ ...row, scheduled: false })))).toBe(
      'worker smoke: no queue holds a schedule',
    );
    expect(
      workerQueuesFailure([{ name: 'a', policy: 'standard', scheduled: true }], { a: 'standard' }),
    ).toBe('worker smoke: scheduled queue a is standard');
    expect(
      workerQueuesFailure([{ name: 'score.issues', policy: 'standard', scheduled: true }], {
        'score.issues': 'standard',
      }),
    ).toBeNull();
  });

  it('lets a name awaiting its handler be missing, and only such a name', () => {
    for (const name of AWAITING_HANDLER_QUEUES) {
      expect(Object.keys(JOB_POLICIES), name).toContain(name);
    }
    const all = registryRows();
    expect(
      workerQueuesFailure(all.filter((row) => !AWAITING_HANDLER_QUEUES.includes(row.name))),
    ).toBeNull();
    const without = all.filter((row) => row.name !== 'cost.check');
    expect(workerQueuesFailure(without, JOB_POLICIES, ['cost.check'])).toBeNull();
    expect(workerQueuesFailure(without, JOB_POLICIES, [])).toBe(
      'worker smoke: queue cost.check was not created',
    );
    // A queue awaiting its handler that exists anyway still holds its policy.
    expect(
      workerQueuesFailure(
        all.map((row) => (row.name === 'cost.check' ? { ...row, policy: 'standard' } : row)),
        JOB_POLICIES,
        ['cost.check'],
      ),
    ).toBe('worker smoke: queue cost.check is standard, not stately');
  });

  it("keeps the awaiting names equal to the worker registry test's AWAITING_HANDLER", () => {
    const source = readFileSync(join(ROOT, 'apps/worker/src/queues.int.test.ts'), 'utf8');
    const list = /const AWAITING_HANDLER: readonly JobName\[\] = \[([^\]]*)\];/.exec(source)?.[1];
    // The package that registers the last awaited handler removes the list (04 section 1.2).
    const names = [...(list ?? '').matchAll(/'([^']+)'/g)].map((match) => match[1]);
    expect(names).toEqual([...AWAITING_HANDLER_QUEUES]);
  });

  it('passes the stop only on exit 0 with worker.stopping for SIGTERM, then worker.stopped', () => {
    const clean = logEvents(
      [
        line('worker.started'),
        line('worker.stopping', { signal: 'SIGTERM' }),
        line('worker.stopped'),
      ].join('\n'),
    );
    expect(workerStopFailure(clean, 0)).toBeNull();
    expect(workerStopFailure(clean, 137)).toBe('worker smoke: the worker exited 137 after SIGTERM');
    expect(
      workerStopFailure(
        logEvents(
          [line('worker.stopping', { signal: 'SIGINT' }), line('worker.stopped')].join('\n'),
        ),
        0,
      ),
    ).toBe('worker smoke: no worker.stopping line with signal SIGTERM');
    expect(
      workerStopFailure(
        logEvents(
          [line('worker.stopped'), line('worker.stopping', { signal: 'SIGTERM' })].join('\n'),
        ),
        0,
      ),
    ).toBe('worker smoke: no worker.stopped line after worker.stopping');
    expect(
      workerStopFailure(
        logEvents(
          [
            line('worker.stopping', { signal: 'SIGTERM' }),
            line('worker.stop_failed'),
            line('worker.stopped'),
          ].join('\n'),
        ),
        0,
      ),
    ).toBe('worker smoke: the worker logged worker.stop_failed');
  });
});

/** Whether a process is running: listed by `ps` and not a zombie. */
function isRunning(pid: number): boolean {
  try {
    return !execFileSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' })
      .trim()
      .startsWith('Z');
  } catch {
    return false;
  }
}

async function pidWrittenTo(file: string): Promise<number> {
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    const text = existsSync(file) ? readFileSync(file, 'utf8').trim() : '';
    if (/^\d+$/.test(text)) {
      return Number(text);
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('the child wrote no pid');
}

describe('a long-running child of a job', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('finds every process under it, at any depth', () => {
    const listing = [
      '    1     0',
      '   10     1',
      '   11    10',
      '   12    11',
      '   13    10',
      '   20     1',
      '',
    ].join('\n');
    expect(descendantsOf(listing, 10)).toEqual([11, 13, 12]);
    expect(descendantsOf(listing, 12)).toEqual([]);
    expect(descendantsOf('', 10)).toEqual([]);
  });

  it('stopping it stops the processes it started too', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ci-local-child-'));
    dirs.push(dir);
    const pidFile = join(dir, 'grandchild.pid');
    const ctx = { root: ROOT, base: 'HEAD', updateSnapshots: false, env: process.env };
    // A wrapper that does not pass SIGTERM on to what it started, as pnpm's does not.
    const started = startChild(
      ctx,
      'sh',
      ['-c', 'sleep 30 & echo $! > "$0"; wait', pidFile],
      'ignore',
    );
    const grandchild = await pidWrittenTo(pidFile);
    expect(isRunning(grandchild)).toBe(true);
    await stopChild(started);
    expect(isRunning(grandchild)).toBe(false);
  });
});

describe("the jobs' environment", () => {
  const TEST_SERVER = 'postgres://citizenrun:citizenrun@127.0.0.1:55432/postgres';

  it('runs every job in UTC', () => {
    expect(jobEnv({ TZ: 'America/Los_Angeles' }).TZ).toBe('UTC');
  });

  it("points the pipeline's scratch server at the test server when only that one is named", () => {
    expect(jobEnv({ TEST_DATABASE_URL: TEST_SERVER }).PIPELINE_SCRATCH_URL).toBe(TEST_SERVER);
    expect(
      jobEnv({ TEST_DATABASE_URL: TEST_SERVER, PIPELINE_SCRATCH_URL: '' }).PIPELINE_SCRATCH_URL,
    ).toBe(TEST_SERVER);
  });

  it('keeps a scratch server the shell names, and adds none without a test server', () => {
    const scratch = 'postgresql://citizenrun:citizenrun@127.0.0.1:55433/postgres';
    expect(
      jobEnv({ TEST_DATABASE_URL: TEST_SERVER, PIPELINE_SCRATCH_URL: scratch })
        .PIPELINE_SCRATCH_URL,
    ).toBe(scratch);
    expect(jobEnv({})).not.toHaveProperty('PIPELINE_SCRATCH_URL');
    expect(jobEnv({ TEST_DATABASE_URL: '' })).not.toHaveProperty('PIPELINE_SCRATCH_URL');
  });
});

describe('starting the compose stack', () => {
  /** Answers one exit code per start; null is a start that could not run at all. */
  function starts(codes: readonly (number | null)[]): {
    up: () => Promise<{ code: number }>;
    count: () => number;
  } {
    let count = 0;
    return {
      up: () => {
        const code = codes[count] ?? null;
        count += 1;
        return code === null ? Promise.reject(new Error('no docker')) : Promise.resolve({ code });
      },
      count: () => count,
    };
  }

  it('starts it once when the first start works', async () => {
    const compose = starts([0]);
    expect(await startCompose(compose.up)).toBe(true);
    expect(compose.count()).toBe(1);
  });

  it('starts it a second time when another run removed the init container', async () => {
    const compose = starts([1, 0]);
    expect(await startCompose(compose.up)).toBe(true);
    expect(compose.count()).toBe(2);
  });

  it('fails when the second start fails too', async () => {
    for (const codes of [
      [1, 1],
      [null, null],
    ]) {
      const compose = starts(codes);
      expect(await startCompose(compose.up)).toBe(false);
      expect(compose.count()).toBe(2);
    }
  });
});
