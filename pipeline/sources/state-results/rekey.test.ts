// The one-time move of the shared results sources' stored exports under their states' keys
// (`pnpm pipeline results-rekey`). The exports, URLs and cached tallies are made up.
import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';
import { gunzipSync, gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../env.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import { NO_FETCHER, createRunContext } from '../../lib/runner.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { MemoryBucket } from '../../testing/memory-bucket.ts';
import { claritySource, enhancedVotingSource } from './clarity.ts';
import { rekeySharedExports } from './rekey.ts';
import {
  ExportSidecarSchema,
  ListingFileSchema,
  TalliesFileSchema,
  listStoredExports,
} from './store.ts';

const ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'fixture',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'fixture',
  DATA_SECRET_ACCESS_KEY: 'fixture',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'error',
  PIPELINE_RUN_ID: 'fixture-run',
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});

const EV = 'https://app.enhancedvoting.com/results/public/api/elections';
const CLARITY = 'https://results.enr.clarityelections.com';

/** The keys of the first release: the source id with no state. */
const OLD = {
  waFranklin: 'datasets/enhanced-voting-20241105/2024-11-20/53021-nov2024-data.json',
  waFranklinLater: 'datasets/enhanced-voting-20241105/2024-11-27/53021-nov2024-data.json',
  idFranklin: 'datasets/enhanced-voting-20241105/2024-11-20/16041-nov2024-data.json',
  // Two statewide sites of one election id shared this name; the one stored last stands.
  statewide: 'datasets/enhanced-voting-20241105/2024-11-20/state-nov2024-data.json',
  unknown: 'datasets/enhanced-voting-20241105/2024-11-20/99999-nov2024-data.json',
  paWashington: 'datasets/clarity-enr-20241105/2024-11-06/42125-120000-detailxml.zip',
  txWashington: 'datasets/clarity-enr-20241105/2024-11-06/48477-120001-detailxml.zip',
} as const;

/** A single-state source's export, which the move leaves alone. */
const WA_OWN = 'datasets/wa-results-20241105/2024-11-20/export.csv';

const URLS: Readonly<Record<keyof typeof OLD, string>> = {
  waFranklin: `${EV}/franklin-county-wa/nov2024/data`,
  waFranklinLater: `${EV}/franklin-county-wa/nov2024/data`,
  idFranklin:
    'https://results.voteidaho.gov/results/public/api/elections/franklin-county-id/nov2024/data',
  statewide: 'https://results.voteidaho.gov/results/public/api/elections/id/nov2024/data',
  unknown: 'https://example.test/not-an-election',
  paWashington: `${CLARITY}/PA/Washington/120000/1/reports/detailxml.zip`,
  txWashington: `${CLARITY}/TX/Washington/120001/1/reports/detailxml.zip`,
};

/** The keys each export moves to. */
const NEW = {
  waFranklin:
    'datasets/wa-enhanced-voting-20241105/2024-11-20/53021-franklin-county-wa-nov2024-data.json',
  waFranklinLater:
    'datasets/wa-enhanced-voting-20241105/2024-11-27/53021-franklin-county-wa-nov2024-data.json',
  idFranklin:
    'datasets/id-enhanced-voting-20241105/2024-11-20/16041-franklin-county-id-nov2024-data.json',
  statewide: 'datasets/id-enhanced-voting-20241105/2024-11-20/state-id-nov2024-data.json',
  paWashington: 'datasets/pa-clarity-enr-20241105/2024-11-06/42125-120000-detailxml.zip',
  txWashington: 'datasets/tx-clarity-enr-20241105/2024-11-06/48477-120001-detailxml.zip',
} as const;

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

async function put(
  bucket: DataBucket,
  key: string,
  url: string,
  body: string,
  sidecarSha?: string,
): Promise<void> {
  const written = await bucket.putBytes(key, Buffer.from(body, 'utf8'), 'application/json');
  await bucket.putJson(
    `${key}.json`,
    {
      url,
      fetched_at: `${key.split('/')[2] ?? ''}T12:00:00.000Z`,
      sha256: sidecarSha ?? written.sha256,
      etag: null,
      last_modified: null,
      bytes: written.bytes,
    },
    ExportSidecarSchema,
  );
}

function cacheEntry(source: string, objectKey: string, contest: string) {
  return {
    source_id: source,
    object_key: objectKey,
    source_sha256: '0'.repeat(64),
    parser_version: 1,
    certified_stated: true,
    tallies: [
      {
        contestName: contest,
        jurisdictionText: null,
        districtText: null,
        partyText: null,
        electionLabel: null,
        magnitude: 1,
        candidates: [{ name: 'Fixture Candidate', partyText: null, votes: 1, writeIn: false }],
        writeInTotal: 0,
      },
    ],
  };
}

async function putCache(
  bucket: DataBucket,
  key: string,
  entries: readonly unknown[],
): Promise<void> {
  const json = JSON.stringify(TalliesFileSchema.parse({ exports: entries }));
  await bucket.putBytes(key, new Uint8Array(gzipSync(Buffer.from(json))), 'application/gzip');
}

async function cacheOf(bucket: DataBucket, key: string): Promise<string[] | null> {
  const bytes = await bucket.getBytes(key);
  if (bytes === null) return null;
  return TalliesFileSchema.parse(JSON.parse(gunzipSync(bytes).toString('utf8'))).exports.map(
    (entry) => `${entry.source_id} ${entry.object_key}`,
  );
}

const WA_CACHE = 'pipeline-state/results/WA/2024-11-05.json.gz';
const ID_CACHE = 'pipeline-state/results/ID/2024-11-05.json.gz';

/** The first release's store: every state's exports under the shared ids, and each state's cache holding them all. */
async function firstRelease(): Promise<MemoryBucket> {
  const bucket = createMemoryBucket();
  for (const name of Object.keys(OLD) as (keyof typeof OLD)[]) {
    await put(bucket, OLD[name], URLS[name], `made-up ${name}`);
  }
  await put(bucket, WA_OWN, 'https://example.test/wa/export.csv', 'made-up wa-results');
  // A sidecar with no export beside it is no stored export.
  await bucket.putJson(
    'datasets/enhanced-voting-20241105/2024-11-20/orphan.json',
    {
      url: 'https://example.test/x',
      fetched_at: '2024-11-20T12:00:00.000Z',
      sha256: '0'.repeat(64),
      etag: null,
      last_modified: null,
      bytes: 0,
    },
    ExportSidecarSchema,
  );
  await putCache(bucket, WA_CACHE, [
    cacheEntry('enhanced-voting', OLD.idFranklin, 'Idaho contest'),
    cacheEntry('enhanced-voting', OLD.waFranklin, 'Washington contest'),
    cacheEntry('wa-results', WA_OWN, 'Washington statewide contest'),
  ]);
  await putCache(bucket, ID_CACHE, [
    cacheEntry('enhanced-voting', OLD.idFranklin, 'Idaho contest'),
    cacheEntry('enhanced-voting', OLD.waFranklin, 'Washington contest'),
  ]);
  // A state's date listing sits beside the caches; the move never reads it.
  await bucket.putJson(
    'pipeline-state/results/NC/listing.json',
    { listed_at: '2026-12-01T00:00:00.000Z', dates: ['2024-11-05'] },
    ListingFileSchema,
  );
  return bucket;
}

function ctxOf(bucket: DataBucket) {
  return createRunContext({
    env: ENV,
    now: new Date('2026-12-14T12:00:00.000Z'),
    bucket,
    fetcher: NO_FETCHER,
    log: captureLogger().log,
  });
}

async function collect(body: Readable): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  for await (const chunk of body as AsyncIterable<Buffer>) chunks.push(chunk);
  return new Uint8Array(Buffer.concat(chunks));
}

/** The bucket as a dry run sees it: reads go through, every write and delete is dropped. */
function dryView(bucket: MemoryBucket): DataBucket {
  return {
    ...bucket,
    dryRun: true,
    putBytes: (_key, body) => Promise.resolve({ sha256: sha256(body), bytes: body.byteLength }),
    putJson: () => Promise.resolve(),
    async putStream(_key, body) {
      const bytes = await collect(body);
      return { sha256: sha256(bytes), bytes: bytes.byteLength };
    },
    delete: () => Promise.resolve(),
  };
}

describe('results-rekey', () => {
  it("moves each export under its own state's key and drops the old keys' cached tallies", async () => {
    const bucket = await firstRelease();
    const counts = await rekeySharedExports(bucket, captureLogger().log);

    expect(counts.sources['enhanced-voting']).toEqual({
      listed: 5,
      moved: 4,
      already: 0,
      left: 1,
      states: { ID: 2, WA: 2 },
    });
    expect(counts.sources['clarity-enr']).toEqual({
      listed: 2,
      moved: 2,
      already: 0,
      left: 0,
      states: { PA: 1, TX: 1 },
    });
    expect(counts.left).toBe(1);
    expect(counts.cache).toEqual({ files: 2, rewritten: 2, dropped: 4 });

    const keys = bucket.keys();
    for (const name of Object.keys(NEW) as (keyof typeof NEW)[]) {
      // The bytes and the sidecar move unchanged.
      expect(Buffer.from((await bucket.getBytes(NEW[name])) ?? []).toString('utf8')).toBe(
        `made-up ${name}`,
      );
      expect((await bucket.getJson(`${NEW[name]}.json`, ExportSidecarSchema))?.url).toBe(
        URLS[name],
      );
      expect(keys).not.toContain(OLD[name]);
      expect(keys).not.toContain(`${OLD[name]}.json`);
    }
    // An export whose URL names no state stays where it was; a single-state source is untouched.
    expect(keys).toContain(OLD.unknown);
    expect(keys).toContain(`${OLD.unknown}.json`);
    expect(keys).toContain(WA_OWN);
    expect(keys).toContain('pipeline-state/results/NC/listing.json');
    // The other state's entry and the old keys leave each cache; a file left empty is deleted.
    expect(await cacheOf(bucket, WA_CACHE)).toEqual([`wa-results ${WA_OWN}`]);
    expect(await cacheOf(bucket, ID_CACHE)).toBeNull();

    // Each state's sources now list their own state's exports alone.
    const ctx = ctxOf(bucket);
    const none = () => Promise.resolve([]);
    const listed = async (source: Parameters<typeof listStoredExports>[1]) =>
      (await listStoredExports(ctx, source)).map((stored) => stored.objectKey);
    expect(await listed(enhancedVotingSource('WA', none))).toEqual([NEW.waFranklinLater]);
    expect(await listed(enhancedVotingSource('ID', none))).toEqual([NEW.idFranklin, NEW.statewide]);
    expect(await listed(enhancedVotingSource('FL', none))).toEqual([]);
    expect(await listed(claritySource('PA', 'county', none))).toEqual([NEW.paWashington]);
    expect(await listed(claritySource('TX', 'county', none))).toEqual([NEW.txWashington]);
    expect(await listed(claritySource('IL', 'county', none))).toEqual([]);

    // A second run moves nothing and leaves the one it cannot place.
    const again = await rekeySharedExports(bucket, captureLogger().log);
    expect(again.sources['enhanced-voting']).toMatchObject({ listed: 1, moved: 0, left: 1 });
    expect(again.sources['clarity-enr']).toMatchObject({ listed: 0, moved: 0, left: 0 });
    expect(again.cache).toEqual({ files: 1, rewritten: 0, dropped: 0 });
  });

  it('an export already under its new key from the same URL only loses its old key', async () => {
    const bucket = createMemoryBucket();
    await put(bucket, OLD.paWashington, URLS.paWashington, 'made-up old');
    await put(bucket, NEW.paWashington, URLS.paWashington, 'made-up new');
    // Under the TX key, an export of another URL: the old one stays for a look by hand.
    await put(bucket, OLD.txWashington, URLS.txWashington, 'made-up old');
    await put(
      bucket,
      NEW.txWashington,
      `${CLARITY}/TX/Washington/120002/1/reports/detailxml.zip`,
      'x',
    );
    const counts = await rekeySharedExports(bucket, captureLogger().log);
    expect(counts.sources['clarity-enr']).toEqual({
      listed: 2,
      moved: 0,
      already: 1,
      left: 1,
      states: {},
    });
    expect(Buffer.from((await bucket.getBytes(NEW.paWashington)) ?? []).toString('utf8')).toBe(
      'made-up new',
    );
    expect(bucket.keys()).not.toContain(OLD.paWashington);
    expect(bucket.keys()).toContain(OLD.txWashington);
  });

  it('an export that is not the one its sidecar describes is left in place', async () => {
    const bucket = createMemoryBucket();
    await put(bucket, OLD.paWashington, URLS.paWashington, 'made-up', 'f'.repeat(64));
    const counts = await rekeySharedExports(bucket, captureLogger().log);
    expect(counts.sources['clarity-enr']).toMatchObject({ moved: 0, left: 1 });
    expect(bucket.keys()).toContain(OLD.paWashington);
    expect(bucket.keys()).not.toContain(NEW.paWashington);
  });

  it('a dry run counts the same moves and writes nothing', async () => {
    const bucket = await firstRelease();
    const before = bucket.keys();
    const counts = await rekeySharedExports(dryView(bucket), captureLogger().log);
    expect(counts.sources['enhanced-voting']).toMatchObject({ moved: 4, left: 1 });
    expect(counts.sources['clarity-enr']).toMatchObject({ moved: 2, left: 0 });
    expect(counts.cache).toEqual({ files: 2, rewritten: 2, dropped: 4 });
    expect(bucket.keys()).toEqual(before);
  });
});
