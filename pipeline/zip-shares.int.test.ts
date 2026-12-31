// scripts/zip-shares over one small archive of ZIP areas and one small geometry edition, invented
// boxes in degrees, on the scratch PostGIS server.
import {
  BUNDLE_SCHEMA_VERSION,
  BundleManifestSchema,
  BundlePointerSchema,
  createLogger,
} from '@citizenrun/shared';
import type { BGeometry } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { makeShares } from '../scripts/zip-shares/index.ts';
import { dbf, shapefile } from '../scripts/zip-shares/shapefile.fixtures.ts';
import type { Ring } from '../scripts/zip-shares/shapefile.fixtures.ts';
import { bucketKeys } from './lib/bucket.ts';
import { encodeNdjsonGz } from './lib/ndjson.ts';
import { SCRATCH_SERVER_URL } from './lib/scratch-db.ts';
import { multiPolygonToWkb, toHex } from './lib/wkb.ts';
import { storedZip } from './lib/zip.fixtures.ts';
import { TIGER_DATASET, TIGER_EDITION } from './sources/tiger.ts';
import { createMemoryBucket } from './testing/memory-bucket.ts';
import type { MemoryBucket } from './testing/memory-bucket.ts';
import { testRunId, testScratchUrl } from './testing/setup.ts';

const OPTS = {
  server: testScratchUrl() ?? SCRATCH_SERVER_URL,
  runId: testRunId(),
  log: createLogger({ service: 'pipeline', level: 'error', sink: () => undefined }),
};

function box(x0: number, y0: number, x1: number, y1: number): Ring {
  return [
    [x0, y0],
    [x0, y1],
    [x1, y1],
    [x1, y0],
    [x0, y0],
  ];
}

/** The ring of a hole runs the other way round. */
function hole(x0: number, y0: number, x1: number, y1: number): Ring {
  return [...box(x0, y0, x1, y1)].reverse();
}

const hashOf = (letter: string): string => letter.repeat(64);

function geometryRow(key: string, letter: string, ring: Ring | null): BGeometry {
  const wkb =
    ring === null ? null : toHex(multiPolygonToWkb([[ring.map(([x, y]) => [x, y] as const)]]));
  return {
    source_key: key,
    lookup_wkb: wkb,
    display_wkb: wkb,
    label_point: null,
    outline_svg: null,
    outline_bbox: null,
    geom_hash: hashOf(letter),
  };
}

/** A bucket with the archive of the ZIP areas and, unless `rows` is null, a published edition. */
async function bucketWith(
  zips: readonly (readonly [string, readonly Ring[] | null])[],
  rows: readonly BGeometry[] | null,
): Promise<MemoryBucket> {
  const bucket = createMemoryBucket();
  const name = `tl_${TIGER_EDITION}_us_zcta520`;
  const column = zips.map(([zip]) => zip);
  await bucket.putBytes(
    bucketKeys.dataset(TIGER_DATASET, TIGER_EDITION, `${name}.zip`),
    storedZip([
      { name: `${name}.dbf`, data: dbf('ZCTA5CE20', column) },
      { name: `${name}.shp`, data: shapefile(zips.map(([, rings]) => rings)) },
    ]),
    'application/zip',
  );
  if (rows === null) {
    return bucket;
  }
  const version = '20270115T060000Z-geometry';
  const manifest = `bundles/${version}/manifest.json`;
  const bytes = encodeNdjsonGz(rows);
  // An edition names an unchanged file of an earlier one by its path.
  const earlier = '20270101T060000Z-geometry';
  await bucket.putBytes(`bundles/${earlier}/geometry/ZZ.ndjson.gz`, bytes, 'application/gzip');
  await bucket.putJson(
    manifest,
    {
      format: 'citizenrun-bundle',
      kind: 'geometry',
      version,
      schema_version: BUNDLE_SCHEMA_VERSION,
      schema_revision: 0,
      created_at: '2027-01-15T06:00:00.000Z',
      git_sha: '0'.repeat(40),
      geometry_version: null,
      tiger_vintage: '2026',
      states: ['ZZ'],
      files: [
        {
          name: 'geometry',
          state: 'ZZ',
          path: `../${earlier}/geometry/ZZ.ndjson.gz`,
          sha256: hashOf('0'),
          bytes: bytes.byteLength,
          rows: rows.length,
        },
      ],
      assets: [],
      datasets: {},
      checks: [],
      filing_sources: [],
      two_source_fields: 0,
      coverage_path: 'coverage.json',
      attribution_path: 'attribution.json',
    },
    BundleManifestSchema,
  );
  await bucket.putJson(
    bucketKeys.pointer('geometry'),
    {
      kind: 'geometry',
      version,
      manifest,
      published_at: '2027-01-15T06:00:00.000Z',
    },
    BundlePointerSchema,
  );
  return bucket;
}

describe('zip-shares make', () => {
  it('gives the share of the land of each ZIP code in each district it reaches', async () => {
    const bucket = await bucketWith(
      [
        // One box with a hole in its east, whose rings come one after the other.
        ['99001', [box(-100, 40, -99, 41), hole(-99.4, 40.2, -99.2, 40.8)]],
        ['99002', [box(-98, 40, -97, 41)]],
        ['99003', null],
      ],
      [
        geometryRow('county:99001', 'a', box(-101, 39, -98.5, 42)),
        geometryRow('place:9900001', 'b', box(-100, 40, -99.5, 41)),
        // Reaches into the second ZIP code by less than a thousandth of its width.
        geometryRow('place:9900002', 'c', box(-97.0005, 40, -96, 41)),
        geometryRow('place:9900003', 'd', null),
        geometryRow('nation:US', 'e', box(-179, 0, 0, 80)),
      ],
    );
    const rows = await makeShares(bucket, OPTS);
    expect(rows).toEqual([
      { zip: '99001', district: 'county:99001', outline: 'a'.repeat(16), share: 1 },
      { zip: '99001', district: 'place:9900001', outline: 'b'.repeat(16), share: 0.5682 },
    ]);
  });

  it('stops without an edition or an archive, and with a table that does not fit the shapes', async () => {
    await expect(makeShares(createMemoryBucket(), OPTS)).rejects.toThrow('is not in the bucket');
    await expect(
      makeShares(await bucketWith([['99001', [box(-100, 40, -99, 41)]]], null), OPTS),
    ).rejects.toThrow('no geometry edition');
    await expect(
      makeShares(await bucketWith([['9900', [box(0, 0, 1, 1)]]], []), OPTS),
    ).rejects.toThrow('does not fit');
  });
});
