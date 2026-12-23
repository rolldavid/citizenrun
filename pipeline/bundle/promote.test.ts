import type { BundleManifest } from '@citizenrun/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultCliDeps, main } from '../cli.ts';
import type { CliDeps } from '../cli.ts';
import {
  ArtifactPathError,
  PromotableVersionSchema,
  fullArtifactKeys,
  isPromotableKey,
  requiredKeys,
  resolveManifestPath,
} from './promote-artifact.ts';
import { pointerDecision } from './promote.ts';

const MONEY = '20261204T120000Z-money';
const FULL = '20261204T120000Z-full';
const FILINGS = '20261204T120000Z-filings';
const RECORDS = '20261204T120000Z-records';
const HEX = (digit: string) => digit.repeat(64);

let errors: string[] = [];

beforeEach(() => {
  errors = [];
  vi.spyOn(console, 'error').mockImplementation((...parts: unknown[]) => {
    errors.push(parts.map(String).join(' '));
  });
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** Argument errors end before the environment is read. */
function deps(): CliDeps {
  return {
    ...defaultCliDeps(),
    validateDataFiles: () => Promise.resolve(),
    loadEnv: () => {
      throw new Error('an argument error reads no environment');
    },
  };
}

describe('promote on the command line', () => {
  it('promote --version <v> with neither --from nor --pack exits 2 naming both', async () => {
    expect(await main(['promote', '--version', MONEY], deps())).toBe(2);
    const printed = errors.join('\n');
    expect(printed).toContain('--from <dir>');
    expect(printed).toContain('--pack <dir>');
  });

  it('--pack with a -money version exits 2', async () => {
    expect(await main(['promote', '--version', MONEY, '--pack', '/tmp/x'], deps())).toBe(2);
    expect(errors.join('\n')).toContain('--from only');
  });

  it('--from and --pack together exit 2', async () => {
    expect(
      await main(['promote', '--version', MONEY, '--from', '/tmp/a', '--pack', '/tmp/b'], deps()),
    ).toBe(2);
  });

  it('a version that is not a published version, or a geometry version, exits 2', async () => {
    for (const version of [
      'sample-20261204T120000Z-money',
      'sample-20261204T120000Z-full',
      '20261204T120000Z-geometry',
      'x',
    ]) {
      expect(await main(['promote', '--version', version, '--from', '/tmp/a'], deps())).toBe(2);
      expect(await main(['promote', '--version', version, '--pack', '/tmp/a'], deps())).toBe(2);
    }
  });

  it('every kind passes with --from, and a full or filings version with --pack', async () => {
    const reads = 'an argument error reads no environment';
    for (const version of [FULL, FILINGS, MONEY, RECORDS]) {
      const args = ['promote', '--version', version, '--from', '/tmp/a'];
      await expect(main(args, deps()), version).rejects.toThrow(reads);
    }
    for (const version of [FULL, FILINGS]) {
      const args = ['promote', '--version', version, '--pack', '/tmp/a'];
      await expect(main(args, deps()), version).rejects.toThrow(reads);
      await expect(main([...args, '--all'], deps()), version).rejects.toThrow(reads);
    }
  });

  it('--all is refused without --pack', async () => {
    expect(await main(['promote', '--version', FULL, '--from', '/tmp/a', '--all'], deps())).toBe(2);
    expect(errors.join('\n')).toContain('--pack only');
  });

  it('an unknown option or a state exits 2', async () => {
    expect(
      await main(['promote', '--version', MONEY, '--from', '/tmp/a', '--kind', 'money'], deps()),
    ).toBe(2);
    expect(
      await main(['promote', '--version', MONEY, '--from', '/tmp/a', '--state', 'NC'], deps()),
    ).toBe(2);
  });
});

describe('pointerDecision', () => {
  it('writes over an absent or older pointer and keeps one of the same or a newer version', () => {
    expect(pointerDecision(null, MONEY)).toBe('write');
    expect(pointerDecision({ version: '20261127T120000Z-money' }, MONEY)).toBe('write');
    expect(pointerDecision({ version: MONEY }, MONEY)).toBe('keep_newer');
    expect(pointerDecision({ version: '20261211T120000Z-money' }, MONEY)).toBe('keep_newer');
  });
});

describe('isPromotableKey', () => {
  it('accepts the open data of a full, filings or geometry bundle', () => {
    for (const key of [
      'bundles/20270614T090700Z-full/offices.ndjson.gz',
      'bundles/20270614T092900Z-filings/filings.ndjson.gz',
      'bundles/20270614T090700Z-geometry/geometry/NC.ndjson.gz',
      `assets/photos/${HEX('a')}.jpg`,
      `assets/forms/${HEX('b')}.pdf`,
      'ai-ledger/2027-06/pipeline-total.json',
    ]) {
      expect(isPromotableKey(key), key).toBe(true);
    }
  });

  it('refuses the private and pipeline-only keys, the pointers and a path that leaves a folder', () => {
    for (const key of [
      'raw/filings/NC/2027-06-14/x.json',
      'pipeline-state/hosts.json',
      `cache/raw/${HEX('c')}.html`,
      'field-reports/2027-06-14/a.ndjson.gz',
      'bundles/index/full.json',
      'reports/coverage/20270614T090700Z-full.json',
      'ai-ledger/2027-06/worker.json',
      'bundles/20270614T090700Z-full/../../raw/x',
      'assets/photos/abc.jpg',
    ]) {
      expect(isPromotableKey(key), key).toBe(false);
    }
  });
});

describe('PromotableVersionSchema', () => {
  it('takes a full or filings version and refuses a geometry or a sample one', () => {
    expect(PromotableVersionSchema.safeParse(FULL).success).toBe(true);
    expect(PromotableVersionSchema.safeParse(FILINGS).success).toBe(true);
    expect(PromotableVersionSchema.safeParse('20261204T120000Z-geometry').success).toBe(false);
    expect(PromotableVersionSchema.safeParse(`sample-${FULL}`).success).toBe(false);
  });
});

describe('resolveManifestPath', () => {
  it('resolves an asset and a file of an earlier geometry folder', () => {
    expect(resolveManifestPath('bundles/V-full/manifest.json', '../../assets/photos/h.jpg')).toBe(
      'assets/photos/h.jpg',
    );
    expect(
      resolveManifestPath(
        'bundles/G2-geometry/manifest.json',
        '../G1-geometry/geometry/NC.ndjson.gz',
      ),
    ).toBe('bundles/G1-geometry/geometry/NC.ndjson.gz');
  });

  it('throws for a path that leaves the bucket', () => {
    for (const path of ['../../../etc', '/etc', '', '../../../../x/y']) {
      expect(() => resolveManifestPath('bundles/V-full/manifest.json', path), path).toThrow(
        ArtifactPathError,
      );
    }
  });
});

const G1 = '20261203T120000Z-geometry';
const G2 = '20261204T120000Z-geometry';

function manifestOf(
  version: string,
  over: Partial<Pick<BundleManifest, 'geometry_version' | 'attribution_path'>>,
  files: readonly string[],
  assets: readonly string[] = [],
): BundleManifest {
  return {
    format: 'citizenrun-bundle',
    kind: version.endsWith('-geometry') ? 'geometry' : 'full',
    version,
    schema_version: 1,
    schema_revision: 0,
    created_at: '2026-12-04T12:00:00.000Z',
    git_sha: 'a'.repeat(40),
    geometry_version: null,
    tiger_vintage: null,
    states: ['NC'],
    files: files.map((path) => ({
      name: 'offices',
      state: null,
      path,
      sha256: HEX('d'),
      bytes: 1,
      rows: 1,
    })),
    assets: assets.map((path) => ({
      path,
      sha256: HEX('e'),
      kind: 'photo',
      bytes: 1,
      content_type: 'image/jpeg',
    })),
    datasets: {},
    checks: [],
    filing_sources: [],
    two_source_fields: 0,
    coverage_path: `../../reports/coverage/${version}.json`,
    attribution_path: 'ATTRIBUTION.md',
    ...over,
  };
}

const PHOTOS = ['1', '2', '3'].map((digit) => `assets/photos/${HEX(digit)}.jpg`);
const geometry = manifestOf(G2, {}, ['geometry/NC.ndjson.gz', `../${G1}/zip_centroids.ndjson.gz`]);
const full = manifestOf(
  FULL,
  { geometry_version: G2 },
  ['offices.ndjson.gz', 'elections.ndjson.gz'],
  PHOTOS.map((key) => `../../${key}`),
);

describe('requiredKeys', () => {
  it('lists the bundle, the geometry with its earlier file and the assets, each manifest last', () => {
    expect(
      requiredKeys(`bundles/${FULL}/manifest.json`, full, {
        manifestKey: `bundles/${G2}/manifest.json`,
        manifest: geometry,
      }),
    ).toEqual({
      bundle: [
        `bundles/${FULL}/ATTRIBUTION.md`,
        `bundles/${FULL}/elections.ndjson.gz`,
        `bundles/${FULL}/offices.ndjson.gz`,
        `bundles/${FULL}/manifest.json`,
      ],
      geometry: [
        `bundles/${G1}/zip_centroids.ndjson.gz`,
        `bundles/${G2}/ATTRIBUTION.md`,
        `bundles/${G2}/geometry/NC.ndjson.gz`,
        `bundles/${G2}/manifest.json`,
      ],
      assets: PHOTOS,
    });
  });

  it('a bundle without an attribution file needs none', () => {
    const bare = manifestOf(FILINGS, { attribution_path: null }, ['filings.ndjson.gz']);
    expect(requiredKeys(`bundles/${FILINGS}/manifest.json`, bare, null)).toEqual({
      bundle: [`bundles/${FILINGS}/filings.ndjson.gz`, `bundles/${FILINGS}/manifest.json`],
      geometry: [],
      assets: [],
    });
  });
});

describe('fullArtifactKeys', () => {
  const earlier = manifestOf(
    '20261203T120000Z-full',
    { geometry_version: G2 },
    ['offices.ndjson.gz'],
    PHOTOS.slice(0, 2).map((key) => `../../${key}`),
  );

  it('against an earlier manifest holds the folder and the new asset, and is not complete', () => {
    const { keys, complete } = fullArtifactKeys({
      manifest: full,
      geometry,
      previous: earlier,
      all: false,
    });
    expect(complete).toBe(false);
    expect(keys.filter((key) => !key.startsWith(`bundles/${FULL}/`))).toEqual([PHOTOS[2]]);
  });

  it('adds the geometry when the earlier manifest named another version', () => {
    const { keys, complete } = fullArtifactKeys({
      manifest: full,
      geometry,
      previous: { ...earlier, geometry_version: G1 },
      all: false,
    });
    expect(complete).toBe(false);
    expect(keys).toContain(`bundles/${G2}/manifest.json`);
    expect(keys).toContain(`bundles/${G1}/zip_centroids.ndjson.gz`);
  });

  it('is complete with no earlier manifest, and with all', () => {
    for (const [previous, all] of [
      [null, false],
      [earlier, true],
    ] as const) {
      const { keys, complete } = fullArtifactKeys({ manifest: full, geometry, previous, all });
      expect(complete).toBe(true);
      expect(keys).toHaveLength(4 + 4 + 3);
    }
  });
});
