import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import {
  BOfficeholderSchema,
  BPersonSchema,
  BUNDLE_SCHEMA_REVISION,
  BUNDLE_SCHEMA_VERSION,
  BundleManifestSchema,
  BundlePointerSchema,
} from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { holder, person } from '../../bundle/testing/rows.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import { StageMetaSchema } from '../../lib/runner.ts';
import { filingsRunContext } from '../../testing/filings.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  extractBaselineHoldersByState,
  holderBaselineKey,
  priorYearEndPeriod,
  readHolderBaseline,
  snapshotHolderBaselines,
  writeHolderBaseline,
} from './baseline.ts';

const NOW_DEC31 = new Date('2026-12-31T23:17:00.000Z');

function gzipNdjson(rows: readonly unknown[]): Uint8Array {
  const text = rows.map((row) => `${JSON.stringify(row)}\n`).join('');
  return gzipSync(Buffer.from(text, 'utf8'));
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

async function seedFullBundle(input: {
  bucket: ReturnType<typeof createMemoryBucket>;
  version: string;
  createdAt: string;
  people: readonly unknown[];
  officeholders: readonly unknown[];
}): Promise<void> {
  const peopleBytes = gzipNdjson(input.people);
  const holderBytes = gzipNdjson(input.officeholders);
  const peoplePath = 'people.ndjson.gz';
  const holdersPath = 'officeholders.ndjson.gz';
  await input.bucket.putBytes(
    bucketKeys.bundleFile(input.version, peoplePath),
    peopleBytes,
    'application/gzip',
  );
  await input.bucket.putBytes(
    bucketKeys.bundleFile(input.version, holdersPath),
    holderBytes,
    'application/gzip',
  );
  const manifestKey = bucketKeys.bundleFile(input.version, 'manifest.json');
  await input.bucket.putJson(
    manifestKey,
    {
      format: 'citizenrun-bundle',
      kind: 'full',
      version: input.version,
      schema_version: BUNDLE_SCHEMA_VERSION,
      schema_revision: BUNDLE_SCHEMA_REVISION,
      created_at: input.createdAt,
      git_sha: 'a'.repeat(40),
      geometry_version: '20261231T090000Z-geometry',
      tiger_vintage: null,
      states: ['PA', 'KY'],
      files: [
        {
          name: 'people',
          state: null,
          path: peoplePath,
          sha256: sha256(peopleBytes),
          bytes: peopleBytes.byteLength,
          rows: input.people.length,
        },
        {
          name: 'officeholders',
          state: null,
          path: holdersPath,
          sha256: sha256(holderBytes),
          bytes: holderBytes.byteLength,
          rows: input.officeholders.length,
        },
      ],
      assets: [],
      datasets: {},
      checks: [],
      filing_sources: [],
      two_source_fields: 0,
      coverage_path: null,
      attribution_path: 'ATTRIBUTION.md',
    },
    BundleManifestSchema,
  );
  await input.bucket.putJson(
    bucketKeys.pointer('full'),
    {
      kind: 'full',
      version: input.version,
      manifest: manifestKey,
      published_at: input.createdAt,
    },
    BundlePointerSchema,
  );
}

describe('holder baseline snapshots', () => {
  it('computes prior year-end period and validated bucket keys', () => {
    expect(priorYearEndPeriod('2027-01-03')).toBe('2026-12-31');
    expect(priorYearEndPeriod('2027-06-15')).toBe('2026-12-31');
    expect(holderBaselineKey('2026-12-31', 'KY')).toBe(
      'pipeline-state/holder-baselines/2026-12-31/KY.json',
    );
    expect(() => holderBaselineKey('2026-12', 'KY')).toThrow(RangeError);
    expect(() => holderBaselineKey('2026-12-31', 'ky')).toThrow(RangeError);
  });

  it('extracts current federal, state, and local holders by state while ignoring ended terms', () => {
    const retiredGov = person('openstates:ocd-person/gov1', {
      name: 'Martha Retired',
      first_name: 'Martha',
      last_name: 'Retired',
    });
    const retiredRep = person('bioguide:R000001', {
      name: 'Edward Former',
      first_name: 'Edward',
      last_name: 'Former',
    });
    const pastHolder = person('local:ky:old', {
      name: 'Old Past',
      first_name: 'Old',
      last_name: 'Past',
    });
    const byState = extractBaselineHoldersByState({
      officeholders: [
        holder('pa-governor', retiredGov.source_key, { until: null }),
        holder('pa-us-house-district-1', retiredRep.source_key, { until: null }),
        holder('ky-adair-county-pva', pastHolder.source_key, { until: '2025-12-31' }),
      ],
      people: new Map([
        [retiredGov.source_key, retiredGov],
        [retiredRep.source_key, retiredRep],
        [pastHolder.source_key, pastHolder],
      ]),
    });

    expect(byState.get('PA')).toEqual({
      'pa-governor': ['martha retired'],
      'pa-us-house-district-1': ['edward former'],
    });
    expect(byState.has('KY')).toBe(false);
  });

  it('snapshots all office levels from the Dec 31 full edition, is idempotent, and refuses post-period editions', async () => {
    const bucket = createMemoryBucket();
    const retiredGov = person('openstates:ocd-person/gov1', {
      name: 'Martha Retired',
      first_name: 'Martha',
      last_name: 'Retired',
    });
    const retiredLocal = person('local:ky:pva1', {
      name: 'Samuel Outgoing',
      first_name: 'Samuel',
      last_name: 'Outgoing',
    });
    await seedFullBundle({
      bucket,
      version: '20261231T090700Z-full',
      createdAt: '2026-12-31T09:07:00.000Z',
      people: [retiredGov, retiredLocal],
      officeholders: [
        holder('pa-governor', retiredGov.source_key, { until: null }),
        holder('ky-adair-county-pva', retiredLocal.source_key, { until: null }),
      ],
    });

    const ctx = filingsRunContext({ bucket, now: NOW_DEC31 });
    const first = await snapshotHolderBaselines(ctx, ['PA', 'KY', 'OH'], '2026-12-31');
    expect(first).toEqual({ saved: 2, skipped: 0, empty: 1 });

    const pa = await readHolderBaseline(ctx, '2026-12-31', 'PA');
    expect([...(pa?.get('pa-governor') ?? [])]).toEqual(['martha retired']);
    const ky = await readHolderBaseline(ctx, '2026-12-31', 'KY');
    expect([...(ky?.get('ky-adair-county-pva') ?? [])]).toEqual(['samuel outgoing']);
    expect(await readHolderBaseline(ctx, '2026-12-31', 'OH')).toBeNull();

    // Second call skips already snapshotted states.
    const second = await snapshotHolderBaselines(ctx, ['PA', 'KY'], '2026-12-31');
    expect(second).toEqual({ saved: 0, skipped: 2, empty: 0 });

    // A January full bundle is never snapshotted into a 2026-12-31 baseline.
    const janBucket = createMemoryBucket();
    await seedFullBundle({
      bucket: janBucket,
      version: '20270104T090700Z-full',
      createdAt: '2027-01-04T09:07:00.000Z',
      people: [retiredGov],
      officeholders: [holder('pa-governor', retiredGov.source_key, { until: null })],
    });
    const janCtx = filingsRunContext({
      bucket: janBucket,
      now: new Date('2027-01-04T12:00:00.000Z'),
    });
    expect(await snapshotHolderBaselines(janCtx, ['PA'], '2026-12-31')).toEqual({
      saved: 0,
      skipped: 0,
      empty: 1,
    });
  });

  it('falls back to pre-period stage outputs when no full bundle is published', async () => {
    const bucket = createMemoryBucket();
    const retiredOfficer = person('openstates:ocd-person/ag1', {
      name: 'Helen Outgoing',
      first_name: 'Helen',
      last_name: 'Outgoing',
    });
    const ctx = filingsRunContext({ bucket, now: new Date('2026-12-31T08:00:00.000Z') });
    const peopleBytes = gzipNdjson([BPersonSchema.parse(retiredOfficer)]);
    const holderBytes = gzipNdjson([
      BOfficeholderSchema.parse(
        holder('pa-attorney-general', retiredOfficer.source_key, { until: null }),
      ),
    ]);
    await bucket.putBytes(
      bucketKeys.stageOut('s02-known', 'PA', 'people.ndjson.gz'),
      peopleBytes,
      'application/gzip',
    );
    await bucket.putBytes(
      bucketKeys.stageOut('s02-known', 'PA', 'officeholders.ndjson.gz'),
      holderBytes,
      'application/gzip',
    );
    await bucket.putJson(
      bucketKeys.stageMeta('s02-known', 'PA'),
      {
        stage: 's02-known',
        state: 'PA',
        run_id: 'fixture-run',
        started_at: '2026-12-31T07:55:00.000Z',
        finished_at: '2026-12-31T08:00:00.000Z',
        git_sha: null,
        files: [
          { name: 'people', rows: 1, sha256: sha256(peopleBytes) },
          { name: 'officeholders', rows: 1, sha256: sha256(holderBytes) },
        ],
        checks: [],
        datasets: {},
      },
      StageMetaSchema,
    );

    const res = await snapshotHolderBaselines(ctx, ['PA'], '2026-12-31');
    expect(res).toEqual({ saved: 1, skipped: 0, empty: 0 });
    const pa = await readHolderBaseline(ctx, '2026-12-31', 'PA');
    expect([...(pa?.get('pa-attorney-general') ?? [])]).toEqual(['helen outgoing']);

    // Immutable by default unless overwrite is set.
    expect(
      await writeHolderBaseline(ctx, {
        period: '2026-12-31',
        state: 'PA',
        holders: { 'pa-attorney-general': ['other name'] },
        source: 'bundle',
        bundleVersion: '20261231T090700Z-full',
      }),
    ).toBe('skipped');
  });
});
