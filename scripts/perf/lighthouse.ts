// The public pages' paint and layout-shift measurement (TEST-perf-lighthouse, BUD-public-lcp,
// BUD-public-cls, D-165):
//   pnpm perf:lighthouse --base-url <url> --paths </office/slug,...> --environment <local|staging|ci>
//     --out <file> [--cls-out <file>] [--runs <n>]
// Without --cls-out, --out holds one combined record; with it, --out holds BUD-public-lcp's record
// and --cls-out BUD-public-cls's.
// Each run spawns the pinned Lighthouse CLI with D-165's mobile preset and error reporting off
// (D-599). A run is repeated, at most three times in all, only when Lighthouse could not record the
// trace or nothing names the largest paint's element; the first usable result counts, and the
// record keeps every failed attempt. CHROME_PATH passes through unchanged. The record holds
// metrics, element selectors and labels, image addresses without their query, and for a failed
// attempt the end of Lighthouse's error output with directories removed; nothing of the environment
// is printed.
import { spawn, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { cpus, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { repoRoot } from '../lib/repo-root.ts';
import {
  ERROR_OUTPUT_KEEP,
  FAILURE_REASON_MAX,
  UsageError,
  buildRecord,
  cdnInputFor,
  failureReason,
  isTraceError,
  lighthouseCliArgs,
  parseLighthouseArgs,
  readRunMetrics,
  runWithAttempts,
  splitRecord,
  tracePathOf,
} from './lighthouse-record.ts';
import type {
  AttemptOutcome,
  LighthouseArgs,
  LighthouseRecord,
  RunResult,
} from './lighthouse-record.ts';

const USAGE =
  'usage: pnpm perf:lighthouse --base-url <url> --paths </office/slug,...> --environment <local|staging|ci> --out <file> [--cls-out <file>] [--runs <n>]';
const READY_TIMEOUT_MS = 10_000;
const RUN_TIMEOUT_MS = 180_000;
const GIT_SHA = /^[0-9a-f]{40}$/;

function reasonOf(text: string): string {
  return text.slice(0, FAILURE_REASON_MAX);
}

type Failed = Extract<AttemptOutcome, { kind: 'failed' }>;

function failed(reason: string, repeat = false): Failed {
  return { kind: 'failed', reason, repeat };
}

/** Runs Lighthouse once; resolves to null when it exited 0, otherwise to the failure. */
function runLighthouse(url: string, outputPath: string): Promise<Failed | null> {
  return new Promise((resolvePromise) => {
    const child = spawn(
      'pnpm',
      [
        'exec',
        'lighthouse',
        ...lighthouseCliArgs(url, outputPath, { noSandbox: process.getuid?.() === 0 }),
      ],
      {
        cwd: repoRoot(),
        env: process.env,
        stdio: ['ignore', 'ignore', 'pipe'],
        timeout: RUN_TIMEOUT_MS,
        killSignal: 'SIGKILL',
      },
    );
    // The child's error output is kept only for a failed run's reason, and only its end.
    let errorOutput = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      errorOutput = (errorOutput + chunk).slice(-ERROR_OUTPUT_KEEP);
    });
    child.on('error', (error) => {
      resolvePromise(failed(reasonOf(`could not start lighthouse: ${error.name}`)));
    });
    child.on('close', (code, signal) => {
      if (code === 0) {
        resolvePromise(null);
      } else if (signal !== null) {
        resolvePromise(
          failed(
            failureReason(
              `stopped by ${signal} (timeout ${String(RUN_TIMEOUT_MS)} ms)`,
              errorOutput,
            ),
          ),
        );
      } else {
        resolvePromise(
          failed(
            failureReason(`exit code ${String(code)}`, errorOutput),
            isTraceError(code, errorOutput),
          ),
        );
      }
    });
  });
}

function gitSha(): string | null {
  const fromEnv = process.env.GIT_SHA;
  if (fromEnv !== undefined && GIT_SHA.test(fromEnv)) {
    return fromEnv;
  }
  const result = spawnSync('git', ['rev-parse', 'HEAD'], {
    cwd: repoRoot(),
    encoding: 'utf8',
    timeout: READY_TIMEOUT_MS,
  });
  const sha = result.stdout.trim();
  return result.status === 0 && GIT_SHA.test(sha) ? sha : null;
}

async function isReady(baseUrl: string): Promise<boolean> {
  try {
    const response = await fetch(`${baseUrl}/readyz`, {
      signal: AbortSignal.timeout(READY_TIMEOUT_MS),
    });
    return response.status === 200;
  } catch {
    return false;
  }
}

function formatLine(page: LighthouseRecord['pages'][number], runs: number): string {
  const lcp =
    page.medianLcpMs === null
      ? 'lcp - ms -'
      : `lcp ${String(Math.round(page.medianLcpMs))} ms ${page.lcpUnderTarget === true ? 'under' : 'over'}`;
  const cls =
    page.medianCls === null
      ? 'cls - -'
      : `cls ${page.medianCls.toFixed(3)} ${page.clsUnderTarget === true ? 'under' : 'over'}`;
  const { medianShare } = cdnInputFor(page);
  const share = `share ${medianShare === null ? '-' : String(medianShare)}`;
  return `${page.path}  ${lcp}  ${cls}  ${share}  runs ${String(page.runs.length)}/${String(runs)}`;
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
}

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, 'utf8'));
}

/** One attempt at a run, in a directory of its own that is removed after it: a trace is large. */
async function attemptRun(url: string, tmp: string): Promise<AttemptOutcome> {
  const dir = await mkdtemp(join(tmp, 'attempt-'));
  try {
    const outputPath = join(dir, 'report.json');
    const failure = await runLighthouse(url, outputPath);
    if (failure !== null) {
      return failure;
    }
    // A run whose trace was not saved still counts when the report names the element.
    const trace = await readJson(tracePathOf(outputPath)).catch(() => null);
    return { kind: 'metrics', metrics: readRunMetrics(await readJson(outputPath), trace) };
  } catch (error) {
    return failed(
      reasonOf(error instanceof Error ? error.message : 'the report could not be read'),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function measure(args: LighthouseArgs, tmp: string): Promise<LighthouseRecord> {
  const results: { path: string; runs: RunResult[] }[] = [];
  for (const path of args.paths) {
    const runs: RunResult[] = [];
    for (let run = 1; run <= args.runs; run += 1) {
      runs.push(await runWithAttempts(() => attemptRun(args.baseUrl + path, tmp)));
    }
    results.push({ path, runs });
  }
  return buildRecord({
    args,
    date: new Date().toISOString(),
    gitSha: gitSha(),
    hostPlatform: `${process.platform}/${process.arch}`,
    hostCpu: cpus()[0]?.model ?? null,
    results,
  });
}

async function main(argv: readonly string[]): Promise<number> {
  let args: LighthouseArgs;
  try {
    args = parseLighthouseArgs(argv);
  } catch (error) {
    if (error instanceof UsageError) {
      process.stderr.write(`${USAGE}\n${error.message}\n`);
      return 2;
    }
    throw error;
  }
  if (!(await isReady(args.baseUrl))) {
    process.stderr.write(`not ready: ${args.baseUrl}/readyz\n`);
    return 2;
  }
  const tmp = await mkdtemp(join(tmpdir(), 'lighthouse-'));
  try {
    const record = await measure(args, tmp);
    if (args.clsOut === null) {
      await writeJson(args.out, record);
    } else {
      const { lcp, cls } = splitRecord(record);
      await writeJson(args.out, lcp);
      await writeJson(args.clsOut, cls);
    }
    for (const page of record.pages) {
      process.stdout.write(`${formatLine(page, args.runs)}\n`);
      for (const { run, attempt, reason } of page.failedAttempts) {
        process.stdout.write(`  run ${String(run)} attempt ${String(attempt)} failed: ${reason}\n`);
      }
    }
    return record.complete ? 0 : 1;
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

process.exitCode = await main(process.argv.slice(2));
