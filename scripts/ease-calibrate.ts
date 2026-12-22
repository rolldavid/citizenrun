// Turns a downloaded ease_calibration model and its metrics into new published Ease weights and
// a changelog entry in the methodology document (L-ease-calibration).
//
//   pnpm exec tsx scripts/ease-calibrate.ts --model <model.json> --metrics <metrics.json> \
//     --weights <ease-weights.json> --changelog <methodology.md> [--publish]
//
// Without --publish it writes nothing inside the code repository; with --publish it writes only
// the published weights file and the git-tracked methodology document, so the weights and their
// changelog entry are always one change.

import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  clampedWeightKeys,
  EASE_CALIBRATION_MODEL,
  EASE_WEIGHT_KEYS,
  EaseCalibrationError,
  easeWeightsFromModel,
  EaseWeightsSchema,
  LinearModelFileSchema,
} from '@citizenrun/shared';
import type {
  EaseCalibrationErrorReason,
  EaseWeightKey,
  EaseWeights,
  LinearModelFile,
} from '@citizenrun/shared';
import { repoRoot } from './lib/repo-root.ts';

export type CalibrateArgs = {
  model: string;
  metrics: string;
  weights: string;
  changelog: string;
  publish: boolean;
};

/** A command line the script does not accept; exit 2. */
export class CalibrateUsageError extends Error {
  readonly reason: string;

  constructor(reason: string) {
    super(`ease-calibrate: ${reason}`);
    this.name = 'CalibrateUsageError';
    this.reason = reason;
  }
}

export type CalibrateRefusalReason =
  | 'model_invalid'
  | 'metrics_invalid'
  | 'version_mismatch'
  | 'weights_invalid'
  | 'already_applied'
  | 'clamped_mismatch'
  | 'changelog_missing'
  | 'changelog_untracked'
  | EaseCalibrationErrorReason;

/** Inputs that are not a consistent, sign-fixed calibration; nothing is written; exit 1. */
export class CalibrateRefusal extends Error {
  readonly reason: CalibrateRefusalReason;

  constructor(reason: CalibrateRefusalReason) {
    super(`ease-calibrate: ${reason}`);
    this.name = 'CalibrateRefusal';
    this.reason = reason;
  }
}

/** The facts of an ease_calibration metrics.json the publication reads (ML-metrics, ML-train-ease). */
export type EaseMetrics = {
  version: string;
  gitSha: string;
  exportId: string;
  rows: number;
  logloss: number;
  launchLogloss: number;
  clamped: string[];
};

export type EaseCalibration = {
  previous: EaseWeights;
  next: EaseWeights;
  modelVersion: string;
  metrics: EaseMetrics;
  clamped: EaseWeightKey[];
  better: boolean;
};

export type CalibrateIo = {
  /** The file's text; null when it does not exist. */
  readText(path: string): Promise<string | null>;
  /** Writes through a temporary file in the same folder and a rename. */
  writeAtomic(path: string, text: string): Promise<void>;
  /** True when git tracks the file at path. */
  isTracked(path: string): Promise<boolean>;
};

/** The section of the methodology document the entries go under (L-ease-calibration). */
export const CHANGELOG_HEADING = '## Ease weights changelog';

/** The two files a publication writes, relative to the repository root. */
const PUBLISHED_WEIGHTS = join('packages', 'shared', 'src', 'scoring', 'ease-weights.json');
const PUBLISHED_CHANGELOG = join('docs', 'methodology.md');

const PATH_FLAGS = ['--model', '--metrics', '--weights', '--changelog'] as const;
type PathFlag = (typeof PATH_FLAGS)[number];
const PUBLISH_FLAG = '--publish';

const MODEL_VERSION = /^[0-9]{8}-[0-9a-f]{7}$/;
const GIT_SHA = /^[0-9a-f]{40}$/;
/** Log losses are printed and written with six decimals. */
const LOSS_DECIMALS = 6;

function isPathFlag(value: string): value is PathFlag {
  return (PATH_FLAGS as readonly string[]).includes(value);
}

/** The path with its folder resolved through resolveFolder; a folder that does not exist is no_such_folder. */
function throughFolder(path: string, resolveFolder: (dir: string) => string): string {
  let folder: string;
  try {
    folder = resolveFolder(dirname(path));
  } catch {
    throw new CalibrateUsageError('no_such_folder');
  }
  return join(folder, basename(path));
}

/** Parses the command line and checks where it may write (L-ease-calibration). */
export function parseCalibrateArgs(
  argv: readonly string[],
  repoRootPath: string,
  resolveFolder: (dir: string) => string = (dir) => realpathSync(dir),
): CalibrateArgs {
  const paths = new Map<PathFlag, string>();
  let publish = false;
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index] ?? '';
    if (flag === PUBLISH_FLAG) {
      if (publish) {
        throw new CalibrateUsageError('repeated_flag');
      }
      publish = true;
      continue;
    }
    if (!isPathFlag(flag)) {
      throw new CalibrateUsageError('unknown_flag');
    }
    if (paths.has(flag)) {
      throw new CalibrateUsageError('repeated_flag');
    }
    const value = argv[index + 1];
    if (value === undefined || value === '' || value.startsWith('--')) {
      throw new CalibrateUsageError('missing_flag');
    }
    paths.set(flag, value);
    index += 1;
  }
  const pathOf = (flag: PathFlag): string => {
    const value = paths.get(flag);
    if (value === undefined) {
      throw new CalibrateUsageError('missing_flag');
    }
    return resolve(value);
  };
  const model = pathOf('--model');
  const metrics = pathOf('--metrics');
  const weightsGiven = pathOf('--weights');
  const changelogGiven = pathOf('--changelog');
  const weights = throughFolder(weightsGiven, resolveFolder);
  const changelog = throughFolder(changelogGiven, resolveFolder);
  let root: string;
  try {
    root = resolveFolder(resolve(repoRootPath));
  } catch {
    throw new CalibrateUsageError('no_such_folder');
  }
  const inside = (path: string): boolean => path === root || path.startsWith(root + sep);
  if (publish) {
    if (weights !== join(root, PUBLISHED_WEIGHTS)) {
      throw new CalibrateUsageError('not_the_weights_file');
    }
    if (changelog !== join(root, PUBLISHED_CHANGELOG)) {
      throw new CalibrateUsageError('not_the_methodology');
    }
  } else if (inside(weights) || inside(changelog)) {
    throw new CalibrateUsageError('publish_required');
  }
  return { model, metrics, weights, changelog, publish };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

/** The ease_calibration metrics the publication reads; null unless every fact is present and consistent (ML-metrics, ML-train-ease). */
export function parseEaseMetrics(value: unknown): EaseMetrics | null {
  if (!isRecord(value)) {
    return null;
  }
  const { format, name, version, git_sha: gitSha } = value;
  const exported = value['export'];
  const rows = value['rows'];
  const evaluation = value['eval'];
  const gate = value['gate'];
  if (
    format !== 'metrics-v1' ||
    name !== EASE_CALIBRATION_MODEL ||
    typeof version !== 'string' ||
    !MODEL_VERSION.test(version) ||
    typeof gitSha !== 'string' ||
    !GIT_SHA.test(gitSha) ||
    !isRecord(exported) ||
    !isRecord(rows) ||
    !isRecord(evaluation) ||
    !isRecord(gate)
  ) {
    return null;
  }
  const exportId = exported['export_id'];
  const train = rows['train'];
  const logloss = evaluation['logloss'];
  const launchLogloss = evaluation['launch_logloss'];
  const clamped = gate['clamped'];
  if (
    typeof exportId !== 'string' ||
    exportId === '' ||
    !isCount(train) ||
    rows['valid'] !== 0 ||
    !isFiniteNumber(logloss) ||
    !isFiniteNumber(launchLogloss) ||
    gate['rows'] !== train ||
    !Array.isArray(clamped)
  ) {
    return null;
  }
  const keys: readonly string[] = EASE_WEIGHT_KEYS;
  const names: string[] = [];
  for (const item of clamped) {
    if (typeof item !== 'string' || !keys.includes(item) || names.includes(item)) {
      return null;
    }
    names.push(item);
  }
  return { version, gitSha, exportId, rows: train, logloss, launchLogloss, clamped: names };
}

function parseJson(text: string, reason: CalibrateRefusalReason): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new CalibrateRefusal(reason);
  }
}

/** Checks the model, its metrics and the current weights, and works out the new weights (L-ease-calibration). */
export function planCalibration(
  modelText: string,
  metricsText: string,
  weightsText: string,
): EaseCalibration {
  const parsedModel = LinearModelFileSchema.safeParse(parseJson(modelText, 'model_invalid'));
  if (!parsedModel.success) {
    throw new CalibrateRefusal('model_invalid');
  }
  const model: LinearModelFile = parsedModel.data;
  const metrics = parseEaseMetrics(parseJson(metricsText, 'metrics_invalid'));
  if (metrics === null) {
    throw new CalibrateRefusal('metrics_invalid');
  }
  if (metrics.version !== model.version) {
    throw new CalibrateRefusal('version_mismatch');
  }
  const parsedWeights = EaseWeightsSchema.safeParse(parseJson(weightsText, 'weights_invalid'));
  if (!parsedWeights.success) {
    throw new CalibrateRefusal('weights_invalid');
  }
  const previous = parsedWeights.data;
  if (previous.version === `calibrated-${model.version}`) {
    throw new CalibrateRefusal('already_applied');
  }
  let next: EaseWeights;
  try {
    next = easeWeightsFromModel(model, previous);
  } catch (error) {
    if (error instanceof EaseCalibrationError) {
      throw new CalibrateRefusal(error.reason);
    }
    throw error;
  }
  const clamped = clampedWeightKeys(next);
  if (
    clamped.length !== metrics.clamped.length ||
    clamped.some((key, index) => metrics.clamped[index] !== key)
  ) {
    throw new CalibrateRefusal('clamped_mismatch');
  }
  return {
    previous,
    next,
    modelVersion: model.version,
    metrics,
    clamped,
    better: metrics.logloss < metrics.launchLogloss,
  };
}

/** The committed file's format: two-space indent, keys in order, a trailing newline. */
export function formatWeights(weights: EaseWeights): string {
  return `${JSON.stringify(weights, null, 2)}\n`;
}

/** One changelog entry: the date, the version, where the fit came from, both log losses, the clamped weights and each weight before and after. */
export function changelogEntry(c: EaseCalibration, date: string): string {
  const { metrics, previous, next } = c;
  const lines = [
    `### ${date}: Ease weights ${next.version}`,
    '',
    `Fitted on ${String(metrics.rows)} decided elections from training export ${metrics.exportId}, at commit ${metrics.gitSha}; model version ${c.modelVersion}.`,
    `Log loss on those elections: ${metrics.logloss.toFixed(LOSS_DECIMALS)} with these weights, ${metrics.launchLogloss.toFixed(LOSS_DECIMALS)} with the weights they replace (${previous.version}).`,
    `Clamped at 0: ${c.clamped.length === 0 ? 'none' : c.clamped.join(', ')}.`,
    '',
    '| Weight | Before | After |',
    '| --- | --- | --- |',
    `| intercept | ${String(previous.intercept)} | ${String(next.intercept)} |`,
    ...EASE_WEIGHT_KEYS.map(
      (key) => `| ${key} | ${String(previous.weights[key])} | ${String(next.weights[key])} |`,
    ),
  ];
  return `${lines.join('\n')}\n`;
}

/** The document with the entry added at the end of the changelog section, which is created at the end when absent; entries stay oldest first. */
export function appendChangelog(doc: string, entry: string): string {
  const normalised = `${doc.replace(/\n+$/, '')}\n`;
  const lines = normalised.slice(0, -1).split('\n');
  const heading = lines.indexOf(CHANGELOG_HEADING);
  if (heading === -1) {
    return `${normalised}\n${CHANGELOG_HEADING}\n\n${entry}`;
  }
  let end = lines.length;
  for (let index = heading + 1; index < lines.length; index += 1) {
    if (lines[index]?.startsWith('## ') === true) {
      end = index;
      break;
    }
  }
  let last = heading;
  for (let index = end - 1; index > heading; index -= 1) {
    if ((lines[index] ?? '').trim() !== '') {
      last = index;
      break;
    }
  }
  const entryLines = entry.replace(/\n+$/, '').split('\n');
  const after = end < lines.length ? ['', ...lines.slice(end)] : [];
  return `${[...lines.slice(0, last + 1), '', ...entryLines, ...after].join('\n')}\n`;
}

const execFileAsync = promisify(execFile);

/** The file system and git, as the script uses them. */
const nodeIo: CalibrateIo = {
  async readText(path) {
    try {
      return await readFile(path, 'utf8');
    } catch (error) {
      if (isRecord(error) && error['code'] === 'ENOENT') {
        return null;
      }
      throw error;
    }
  },
  async writeAtomic(path, text) {
    const temporary = `${path}.tmp-${String(process.pid)}`;
    await writeFile(temporary, text, 'utf8');
    await rename(temporary, path);
  },
  async isTracked(path) {
    try {
      await execFileAsync('git', [
        '-C',
        dirname(path),
        'ls-files',
        '--error-unmatch',
        '--',
        basename(path),
      ]);
      return true;
    } catch {
      return false;
    }
  },
};

/** Reads the four files, checks them, and writes the new weights and the changelog entry, or nothing (L-ease-calibration). */
export async function runCalibration(
  args: CalibrateArgs,
  now: Date,
  io: CalibrateIo = nodeIo,
): Promise<EaseCalibration> {
  const modelText = await io.readText(args.model);
  if (modelText === null) {
    throw new CalibrateRefusal('model_invalid');
  }
  const metricsText = await io.readText(args.metrics);
  if (metricsText === null) {
    throw new CalibrateRefusal('metrics_invalid');
  }
  const weightsText = await io.readText(args.weights);
  if (weightsText === null) {
    throw new CalibrateRefusal('weights_invalid');
  }
  const doc = await io.readText(args.changelog);
  if (doc === null) {
    throw new CalibrateRefusal('changelog_missing');
  }
  if (args.publish && !(await io.isTracked(args.changelog))) {
    throw new CalibrateRefusal('changelog_untracked');
  }
  const calibration = planCalibration(modelText, metricsText, weightsText);
  const marker = `Ease weights ${calibration.next.version}`;
  if (doc.split('\n').some((line) => line.startsWith('### ') && line.includes(marker))) {
    throw new CalibrateRefusal('already_applied');
  }
  const date = now.toISOString().slice(0, 10);
  // Both texts are worked out before the first write.
  const weightsOut = formatWeights(calibration.next);
  const docOut = appendChangelog(doc, changelogEntry(calibration, date));
  await io.writeAtomic(args.weights, weightsOut);
  await io.writeAtomic(args.changelog, docOut);
  return calibration;
}

async function main(argv: readonly string[]): Promise<number> {
  let args: CalibrateArgs;
  try {
    args = parseCalibrateArgs(argv, repoRoot());
  } catch (error) {
    const reason = error instanceof CalibrateUsageError ? error.reason : errorName(error);
    process.stderr.write(`ease-calibrate.failed step=args reason=${reason}\n`);
    return 2;
  }
  try {
    const c = await runCalibration(args, new Date());
    const out = (line: string): void => {
      process.stdout.write(`${line}\n`);
    };
    out(`ease-calibrate.weights previous=${c.previous.version} next=${c.next.version}`);
    out(`ease-calibrate.clamped names=${c.clamped.length === 0 ? 'none' : c.clamped.join(',')}`);
    out(
      `ease-calibrate.logloss model=${c.metrics.logloss.toFixed(LOSS_DECIMALS)} replaced=${c.metrics.launchLogloss.toFixed(LOSS_DECIMALS)} better=${String(c.better)}`,
    );
    out('ease-calibrate.done');
    return 0;
  } catch (error) {
    if (error instanceof CalibrateRefusal) {
      process.stderr.write(`ease-calibrate.refused reason=${error.reason}\n`);
    } else {
      process.stderr.write(`ease-calibrate.failed step=run reason=${errorName(error)}\n`);
    }
    return 1;
  }
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.constructor.name : 'unknown';
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
