import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BundleManifestSchema, BundlePointerSchema } from '@citizenrun/shared';
import type { BundleManifest } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../env.ts';
import { bucketKeys, createDataBucket } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import { NO_FETCHER, createRunContext } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { getTestBucket, resetStorage, testRunId } from '../testing/setup.ts';
import { LegislatorColumnError, loadLegislatorIds, loadPublishedPeopleKeys } from './inputs.ts';

const ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'unused',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'unused',
  DATA_SECRET_ACCESS_KEY: 'unused',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'debug',
  PIPELINE_RUN_ID: null,
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});

const VERSION = '20261201T020000Z-full';
// A saved excerpt of the congress-legislators file, with its sidecar, from the known-bodies stage.
const LEGISLATORS_EXCERPT = join(
  import.meta.dirname,
  '..',
  '__fixtures__',
  's02',
  'known',
  'legislators-current-excerpt.csv',
);

async function context(): Promise<{
  ctx: RunContext;
  bucket: DataBucket;
  lines: ReturnType<typeof captureLogger>['lines'];
}> {
  const { config } = await getTestBucket('data');
  const { log, lines } = captureLogger();
  const bucket = createDataBucket(config, { dryRun: false, log });
  const ctx = createRunContext({
    env: { ...ENV, PIPELINE_RUN_ID: testRunId() },
    now: new Date('2026-12-08T12:00:00.000Z'),
    bucket,
    fetcher: NO_FETCHER,
    log,
  });
  return { ctx, bucket, lines };
}

/** A published full bundle whose people file holds `keys`, with its manifest and pointer. */
async function publishPeople(bucket: DataBucket, keys: readonly string[]): Promise<void> {
  const people = encodeNdjsonGz(keys.map((key) => ({ source_key: key, name: 'Fixture Person' })));
  await bucket.putBytes(`bundles/${VERSION}/people.ndjson.gz`, people, 'application/gzip');
  const manifest: BundleManifest = {
    format: 'citizenrun-bundle',
    kind: 'full',
    version: VERSION,
    schema_version: 1,
    schema_revision: 14,
    created_at: '2026-12-01T02:00:00.000Z',
    git_sha: 'f'.repeat(40),
    geometry_version: '20261201T010000Z-geometry',
    tiger_vintage: null,
    states: ['ZZ'],
    files: [
      {
        name: 'people',
        state: null,
        path: 'people.ndjson.gz',
        sha256: createHash('sha256').update(people).digest('hex'),
        bytes: people.byteLength,
        rows: keys.length,
      },
    ],
    assets: [],
    datasets: {},
    checks: [],
    filing_sources: [],
    two_source_fields: 0,
    coverage_path: null,
    attribution_path: null,
  };
  await bucket.putJson(`bundles/${VERSION}/manifest.json`, manifest, BundleManifestSchema);
  await bucket.putJson(
    bucketKeys.pointer('full'),
    {
      kind: 'full',
      version: VERSION,
      manifest: `bundles/${VERSION}/manifest.json`,
      published_at: '2026-12-01T02:10:00.000Z',
    },
    BundlePointerSchema,
  );
}

async function storeLegislators(bucket: DataBucket, edition: string, text: string): Promise<void> {
  await bucket.putBytes(
    bucketKeys.dataset('congress-legislators', edition, 'legislators-current.csv'),
    Buffer.from(text, 'utf8'),
    'text/csv',
  );
}

beforeEach(async () => {
  await resetStorage();
});

describe('records ingest inputs', () => {
  it('people keys from the published full bundle', async () => {
    const { ctx, bucket } = await context();
    await publishPeople(bucket, ['bioguide:A000001', 'openstates:ocd-person/fixture']);
    const found = await loadPublishedPeopleKeys(ctx);
    expect(found?.version).toBe(VERSION);
    expect([...(found?.keys ?? [])].sort()).toEqual([
      'bioguide:A000001',
      'openstates:ocd-person/fixture',
    ]);
  });

  it('missing pointer returns null', async () => {
    const { ctx, lines } = await context();
    expect(await loadPublishedPeopleKeys(ctx)).toBeNull();
    const missing = lines.filter((line) => line.parsed['event'] === 'records.people_index_missing');
    expect(missing).toHaveLength(1);
    expect(missing[0]?.parsed['level']).toBe('warn');
  });

  it('lis and icpsr maps', async () => {
    const { ctx, bucket } = await context();
    const text = await readFile(LEGISLATORS_EXCERPT, 'utf8');
    // An older edition with other ids is not read: the newest edition is.
    await storeLegislators(bucket, '2026-01-01', 'bioguide_id,lis_id,icpsr_id\nZ999999,S999,1\n');
    await storeLegislators(bucket, '2026-11-26', text);
    const ids = await loadLegislatorIds(ctx);
    expect(Object.fromEntries(ids.bioguideByLis)).toEqual({ S317: 'B001261', S410: 'L000571' });
    expect(Object.fromEntries(ids.bioguideByIcpsr)).toEqual({ 20953: 'L000571', 40707: 'B001261' });
  });

  it('missing lis_id column fails naming it', async () => {
    const { ctx, bucket } = await context();
    await storeLegislators(bucket, '2026-11-26', 'bioguide_id,icpsr_id\nB001261,40707\n');
    const failure = await loadLegislatorIds(ctx).then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(LegislatorColumnError);
    expect((failure as LegislatorColumnError).column).toBe('lis_id');
  });
});
