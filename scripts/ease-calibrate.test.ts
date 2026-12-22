import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EASE_WEIGHT_KEYS, EASE_WEIGHT_SIGNS, EaseWeightsSchema } from '@citizenrun/shared';
import type { LinearModelFile } from '@citizenrun/shared';
import { LAUNCH_EASE_WEIGHTS } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  appendChangelog,
  CalibrateRefusal,
  CalibrateUsageError,
  changelogEntry,
  CHANGELOG_HEADING,
  formatWeights,
  parseCalibrateArgs,
  parseEaseMetrics,
  planCalibration,
  runCalibration,
  type CalibrateArgs,
  type CalibrateIo,
} from './ease-calibrate.ts';

const ROOT = '/repo';
const REPO_WEIGHTS = '/repo/packages/shared/src/scoring/ease-weights.json';
const REPO_METHODOLOGY = '/repo/docs/methodology.md';
const identity = (dir: string): string => dir;

const COEFS = [-1.3, 0.6, 0.25, 0.4, -0.2, -0.25, -0.35, -0.5];

function withCoef(key: (typeof EASE_WEIGHT_KEYS)[number], coef: number): number[] {
  return COEFS.map((c, index) => (EASE_WEIGHT_KEYS[index] === key ? coef : c));
}

/** A sign-fixed ease_calibration model with the given coefficients in weights order. */
function model(
  coefs: readonly number[],
  overrides: Partial<LinearModelFile> = {},
): LinearModelFile {
  return {
    format: 'linear-v1',
    name: 'ease_calibration',
    version: '20281212-abc1234',
    link: 'logit',
    intercept: 0.9,
    features: EASE_WEIGHT_KEYS.map((name, index) => ({
      name,
      coef: coefs[index] ?? 0,
      mean: 0,
      scale: 1,
      sign: EASE_WEIGHT_SIGNS[name],
    })),
    metrics: {},
    ...overrides,
  };
}

type MetricsShape = {
  format: string;
  name: string;
  version: string;
  git_sha: string;
  export: { export_id: string; created_at: string };
  rows: { train: number; valid: number };
  eval: Record<string, unknown>;
  gate: { rows: number; clamped: unknown[] };
  params: Record<string, unknown>;
};

/** A metrics object as the trainer writes it for ease_calibration. */
function metrics(change: (m: MetricsShape) => void = () => undefined): MetricsShape {
  const m: MetricsShape = {
    format: 'metrics-v1',
    name: 'ease_calibration',
    version: '20281212-abc1234',
    git_sha: '0123456789abcdef0123456789abcdef01234567',
    export: { export_id: 'ease-fixture', created_at: '2028-12-12T00:00:00.000Z' },
    rows: { train: 412, valid: 0 },
    eval: { logloss: 0.61, launch_logloss: 0.64 },
    gate: { rows: 412, clamped: [] },
    params: {},
  };
  change(m);
  return m;
}

const json = (value: unknown): string => JSON.stringify(value);

function args(change: Partial<CalibrateArgs> = {}): CalibrateArgs {
  return {
    model: '/scratch/model.json',
    metrics: '/scratch/metrics.json',
    weights: '/scratch/ease-weights.json',
    changelog: '/scratch/methodology.md',
    publish: false,
    ...change,
  };
}

/** The files without one path. */
function without(files: Record<string, string>, path: string): Record<string, string> {
  return Object.fromEntries(Object.entries(files).filter(([key]) => key !== path));
}

/** An in-memory file system; isTracked is true exactly for the paths in tracked. */
function memoryIo(
  files: Record<string, string>,
  tracked: ReadonlySet<string> = new Set(),
): CalibrateIo & { files: Map<string, string>; writes: string[] } {
  const store = new Map(Object.entries(files));
  const writes: string[] = [];
  return {
    files: store,
    writes,
    readText: (path) => Promise.resolve(store.get(path) ?? null),
    writeAtomic: (path, text) => {
      writes.push(path);
      store.set(path, text);
      return Promise.resolve();
    },
    isTracked: (path) => Promise.resolve(tracked.has(path)),
  };
}

function usageReason(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(CalibrateUsageError);
    return (error as CalibrateUsageError).reason;
  }
  throw new Error('nothing was thrown');
}

function refusalReason(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(CalibrateRefusal);
    return (error as CalibrateRefusal).reason;
  }
  throw new Error('nothing was thrown');
}

async function asyncRefusalReason(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    expect(error).toBeInstanceOf(CalibrateRefusal);
    return (error as CalibrateRefusal).reason;
  }
  throw new Error('nothing was thrown');
}

const LAUNCH_TEXT = formatWeights(LAUNCH_EASE_WEIGHTS);

const ENTRY = [
  '### 2028-12-15: Ease weights calibrated-20281212-abc1234',
  '',
  'Fitted on 412 decided elections from training export ease-fixture, at commit 0123456789abcdef0123456789abcdef01234567; model version 20281212-abc1234.',
  'Log loss on those elections: 0.610000 with these weights, 0.640000 with the weights they replace (launch-2).',
  'Clamped at 0: none.',
  '',
  '| Weight | Before | After |',
  '| --- | --- | --- |',
  '| intercept | 1.2 | 0.9 |',
  '| votes_to_win | -1.1 | -1.3 |',
  '| uncontested | 0.8 | 0.6 |',
  '| open_seat | 0.7 | 0.25 |',
  '| margin | 0.5 | 0.4 |',
  '| incumbent_cash | -0.4 | -0.2 |',
  '| cash_advantage | -0.3 | -0.25 |',
  '| ballot_cost | -0.5 | -0.35 |',
  '| deadline_pressure | -0.6 | -0.5 |',
  '',
].join('\n');

describe('parseCalibrateArgs', () => {
  const scratch = [
    '--model',
    '/scratch/model.json',
    '--metrics',
    '/scratch/metrics.json',
    '--weights',
    '/scratch/ease-weights.json',
    '--changelog',
    '/scratch/methodology.md',
  ];
  const parse = (argv: readonly string[]): CalibrateArgs =>
    parseCalibrateArgs(argv, ROOT, identity);
  const replaced = (flag: string, value: string, extra: string[] = []): string[] => {
    const out = [...scratch];
    out[out.indexOf(flag) + 1] = value;
    return [...out, ...extra];
  };

  it('parses the paths', () => {
    expect(parse(scratch)).toEqual(args());
    expect(usageReason(() => parse(scratch.slice(0, 2).concat(scratch.slice(4))))).toBe(
      'missing_flag',
    );
    expect(usageReason(() => parse([...scratch, '--model', '/scratch/other.json']))).toBe(
      'repeated_flag',
    );
    expect(usageReason(() => parse([...scratch, '--force']))).toBe('unknown_flag');
    expect(usageReason(() => parse(replaced('--weights', REPO_WEIGHTS)))).toBe('publish_required');
    expect(usageReason(() => parse(replaced('--changelog', '/repo/methodology.md')))).toBe(
      'publish_required',
    );
    const published = replaced('--weights', REPO_WEIGHTS);
    published[published.indexOf('--changelog') + 1] = REPO_METHODOLOGY;
    expect(parse([...published, '--publish'])).toEqual(
      args({ weights: REPO_WEIGHTS, changelog: REPO_METHODOLOGY, publish: true }),
    );
    const withPublish = (flag: string, value: string): string[] => {
      const out = [...published, '--publish'];
      out[out.indexOf(flag) + 1] = value;
      return out;
    };
    expect(usageReason(() => parse(withPublish('--weights', '/repo/x.json')))).toBe(
      'not_the_weights_file',
    );
    expect(usageReason(() => parse(withPublish('--weights', '/scratch/ease-weights.json')))).toBe(
      'not_the_weights_file',
    );
    expect(usageReason(() => parse(withPublish('--changelog', '/repo/README.md')))).toBe(
      'not_the_methodology',
    );
    expect(usageReason(() => parse(withPublish('--changelog', '/scratch/methodology.md')))).toBe(
      'not_the_methodology',
    );
  });

  it('refuses a repeated publish flag and a flag with no value', () => {
    expect(usageReason(() => parse([...scratch, '--publish', '--publish']))).toBe('repeated_flag');
    expect(usageReason(() => parse([...scratch.slice(0, 7), '--publish']))).toBe('missing_flag');
  });

  it('a folder that does not exist is refused', () => {
    const missing = (dir: string): string => {
      if (dir === '/repo/docs') {
        throw new Error('no such folder');
      }
      return dir;
    };
    expect(
      usageReason(() =>
        parseCalibrateArgs(
          replaced('--weights', REPO_WEIGHTS, ['--publish']).map((v) =>
            v === '/scratch/methodology.md' ? REPO_METHODOLOGY : v,
          ),
          ROOT,
          missing,
        ),
      ),
    ).toBe('no_such_folder');
  });
});

describe('parseEaseMetrics', () => {
  it('reads only consistent metrics', () => {
    expect(parseEaseMetrics(metrics())).toEqual({
      version: '20281212-abc1234',
      gitSha: '0123456789abcdef0123456789abcdef01234567',
      exportId: 'ease-fixture',
      rows: 412,
      logloss: 0.61,
      launchLogloss: 0.64,
      clamped: [],
    });
    const broken: ((m: MetricsShape) => void)[] = [
      (m) => (m.format = 'metrics-v0'),
      (m) => (m.name = 'filing_matcher'),
      (m) => (m.rows.valid = 3),
      (m) => (m.gate.rows = 411),
      (m) => (m.gate.clamped = ['open']),
      (m) => (m.gate.clamped = ['open_seat', 'open_seat']),
      (m) => (m.eval['logloss'] = null),
      (m) => (m.git_sha = m.git_sha.slice(1)),
      (m) => (m.export.export_id = ''),
    ];
    for (const change of broken) {
      expect(parseEaseMetrics(metrics(change)), String(change)).toBeNull();
    }
    expect(parseEaseMetrics(null)).toBeNull();
    expect(parseEaseMetrics([])).toBeNull();
  });
});

describe('planCalibration', () => {
  it('plans a normal calibration', () => {
    const c = planCalibration(json(model(COEFS)), json(metrics()), LAUNCH_TEXT);
    expect(c.next.version).toBe('calibrated-20281212-abc1234');
    expect(c.previous).toEqual(LAUNCH_EASE_WEIGHTS);
    expect(c.modelVersion).toBe('20281212-abc1234');
    expect(c.clamped).toEqual([]);
    expect(c.better).toBe(true);
  });

  it('names the clamped coefficient', () => {
    const c = planCalibration(
      json(model(withCoef('open_seat', 0))),
      json(metrics((m) => (m.gate.clamped = ['open_seat']))),
      LAUNCH_TEXT,
    );
    expect(c.clamped).toEqual(['open_seat']);
    expect(changelogEntry(c, '2028-12-15').split('\n')).toContain('Clamped at 0: open_seat.');
  });

  describe('refuses', () => {
    const cases: [string, () => unknown, string][] = [
      [
        'an empty model',
        () => planCalibration('{}', json(metrics()), LAUNCH_TEXT),
        'model_invalid',
      ],
      [
        'a tree model',
        () =>
          planCalibration(
            json({ ...model(COEFS), format: 'gbdt-v1' }),
            json(metrics()),
            LAUNCH_TEXT,
          ),
        'model_invalid',
      ],
      [
        'model text that is not JSON',
        () => planCalibration('{', json(metrics()), LAUNCH_TEXT),
        'model_invalid',
      ],
      [
        'metrics of another version',
        () =>
          planCalibration(
            json(model(COEFS)),
            json(metrics((m) => (m.version = '20281213-abc1234'))),
            LAUNCH_TEXT,
          ),
        'version_mismatch',
      ],
      [
        'malformed weights',
        () =>
          planCalibration(
            json(model(COEFS)),
            json(metrics()),
            LAUNCH_TEXT.replace('"intercept": 1.2', '"intercept": "1.2"'),
          ),
        'weights_invalid',
      ],
      [
        'weights already calibrated by this model',
        () =>
          planCalibration(
            json(model(COEFS)),
            json(metrics()),
            formatWeights({ ...LAUNCH_EASE_WEIGHTS, version: 'calibrated-20281212-abc1234' }),
          ),
        'already_applied',
      ],
      [
        'a wrong-signed coefficient',
        () =>
          planCalibration(json(model(withCoef('open_seat', -0.2))), json(metrics()), LAUNCH_TEXT),
        'coefficient_sign',
      ],
      [
        'metrics that clamp nothing for a clamped model',
        () => planCalibration(json(model(withCoef('open_seat', 0))), json(metrics()), LAUNCH_TEXT),
        'clamped_mismatch',
      ],
      [
        'metrics without the launch log loss',
        () =>
          planCalibration(
            json(model(COEFS)),
            json(metrics((m) => delete m.eval['launch_logloss'])),
            LAUNCH_TEXT,
          ),
        'metrics_invalid',
      ],
      [
        'metrics text that is not JSON',
        () => planCalibration(json(model(COEFS)), 'nope', LAUNCH_TEXT),
        'metrics_invalid',
      ],
    ];
    it.each(cases)('%s', (_name, run, reason) => {
      expect(refusalReason(run)).toBe(reason);
    });
  });
});

describe('the launch weights', () => {
  it('the testing entry exports the launch weights', () => {
    expect(LAUNCH_EASE_WEIGHTS.version).toBe('launch-2');
    expect(EaseWeightsSchema.parse(LAUNCH_EASE_WEIGHTS)).toEqual(LAUNCH_EASE_WEIGHTS);
    expect(Object.isFrozen(LAUNCH_EASE_WEIGHTS)).toBe(true);
    expect(Object.isFrozen(LAUNCH_EASE_WEIGHTS.weights)).toBe(true);
  });
});

describe('the changelog', () => {
  it('the changelog entry', () => {
    const c = planCalibration(json(model(COEFS)), json(metrics()), LAUNCH_TEXT);
    expect(changelogEntry(c, '2028-12-15')).toBe(ENTRY);
  });

  it('appends under the heading', () => {
    expect(appendChangelog('# Methodology\n\nText.\n\n\n', ENTRY)).toBe(
      `# Methodology\n\nText.\n\n${CHANGELOG_HEADING}\n\n${ENTRY}`,
    );
    const second = ENTRY.replace('2028-12-15', '2030-12-15');
    const withGlossary = `# Methodology\n\n${CHANGELOG_HEADING}\n\n${ENTRY}\n## Glossary\n\nWords.\n`;
    expect(appendChangelog(withGlossary, second)).toBe(
      `# Methodology\n\n${CHANGELOG_HEADING}\n\n${ENTRY}\n${second}\n## Glossary\n\nWords.\n`,
    );
    const atEnd = `# Methodology\n\n${CHANGELOG_HEADING}\n\n${ENTRY}`;
    expect(appendChangelog(atEnd, second)).toBe(`${atEnd}\n${second}`);
    expect(appendChangelog('# Methodology\n\nText.', ENTRY)).toBe(
      `# Methodology\n\nText.\n\n${CHANGELOG_HEADING}\n\n${ENTRY}`,
    );
    expect(appendChangelog(`# Methodology\n\n${CHANGELOG_HEADING}\n`, ENTRY)).toBe(
      `# Methodology\n\n${CHANGELOG_HEADING}\n\n${ENTRY}`,
    );
    for (const doc of ['# M\n', '# M', withGlossary, atEnd]) {
      const out = appendChangelog(doc, ENTRY);
      expect(out.endsWith('\n')).toBe(true);
      expect(out.endsWith('\n\n')).toBe(false);
    }
  });

  it('writes the committed format', () => {
    const text = readFileSync(
      join(import.meta.dirname, '..', 'packages', 'shared', 'src', 'scoring', 'ease-weights.json'),
      'utf8',
    );
    const parsed = EaseWeightsSchema.parse(JSON.parse(text));
    expect(formatWeights(parsed)).toBe(text);
    if (parsed.version === LAUNCH_EASE_WEIGHTS.version) {
      expect(formatWeights(LAUNCH_EASE_WEIGHTS)).toBe(text);
    }
  });
});

describe('runCalibration', () => {
  const NOW = new Date('2028-12-15T20:00:00.000Z');
  const DOC = '# Methodology\n\nText.\n';
  const scratchFiles = (metricsText = json(metrics())): Record<string, string> => ({
    '/scratch/model.json': json(model(COEFS)),
    '/scratch/metrics.json': metricsText,
    '/scratch/ease-weights.json': LAUNCH_TEXT,
    '/scratch/methodology.md': DOC,
  });

  it('writes both files or neither', async () => {
    const io = memoryIo(scratchFiles());
    const c = await runCalibration(args(), NOW, io);
    expect(io.writes).toEqual(['/scratch/ease-weights.json', '/scratch/methodology.md']);
    expect(io.files.get('/scratch/ease-weights.json')).toBe(formatWeights(c.next));
    expect(io.files.get('/scratch/methodology.md')?.endsWith(ENTRY)).toBe(true);

    io.writes.length = 0;
    expect(await asyncRefusalReason(() => runCalibration(args(), NOW, io))).toBe('already_applied');
    expect(io.writes).toEqual([]);

    // A changelog that already holds the entry, beside the launch weights, is refused too.
    const again = memoryIo({
      ...scratchFiles(),
      '/scratch/methodology.md': io.files.get('/scratch/methodology.md') ?? '',
    });
    expect(await asyncRefusalReason(() => runCalibration(args(), NOW, again))).toBe(
      'already_applied',
    );
    expect(again.writes).toEqual([]);

    const clamped = memoryIo({
      ...scratchFiles(),
      '/scratch/model.json': json(model(withCoef('open_seat', 0))),
    });
    expect(await asyncRefusalReason(() => runCalibration(args(), NOW, clamped))).toBe(
      'clamped_mismatch',
    );
    expect(clamped.writes).toEqual([]);

    const missing = memoryIo(without(scratchFiles(), '/scratch/methodology.md'));
    expect(await asyncRefusalReason(() => runCalibration(args(), NOW, missing))).toBe(
      'changelog_missing',
    );
    expect(missing.writes).toEqual([]);

    const publishFiles = {
      '/scratch/model.json': json(model(COEFS)),
      '/scratch/metrics.json': json(metrics()),
      [REPO_WEIGHTS]: LAUNCH_TEXT,
      [REPO_METHODOLOGY]: DOC,
    };
    const publish = args({ weights: REPO_WEIGHTS, changelog: REPO_METHODOLOGY, publish: true });
    const untracked = memoryIo(publishFiles, new Set([REPO_WEIGHTS]));
    expect(await asyncRefusalReason(() => runCalibration(publish, NOW, untracked))).toBe(
      'changelog_untracked',
    );
    expect(untracked.writes).toEqual([]);
    const tracked = memoryIo(publishFiles, new Set([REPO_WEIGHTS, REPO_METHODOLOGY]));
    await runCalibration(publish, NOW, tracked);
    expect(tracked.writes).toEqual([REPO_WEIGHTS, REPO_METHODOLOGY]);
  });

  it('a missing input file is refused', async () => {
    for (const [path, reason] of [
      ['/scratch/model.json', 'model_invalid'],
      ['/scratch/metrics.json', 'metrics_invalid'],
      ['/scratch/ease-weights.json', 'weights_invalid'],
    ] as const) {
      const io = memoryIo(without(scratchFiles(), path));
      expect(await asyncRefusalReason(() => runCalibration(args(), NOW, io))).toBe(reason);
      expect(io.writes).toEqual([]);
    }
  });
});
