import { createHash } from 'node:crypto';
import { addDays } from '@citizenrun/rules';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  FIXTURE_CODES,
  FIXTURE_LAYOUT,
  FIXTURE_TX_CONTEXT,
  filersCsv,
  fixtureZip,
} from '../__fixtures__/tx-tec/zz-layout.fixtures.ts';
import type { PipelineEnv } from '../env.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { FetchRequest, FetchResult, Fetcher } from '../lib/fetch/types.ts';
import { createRunContext } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { EDITION_RECORD_FILE, EditionRecordSchema } from './dataset.ts';
import { createTxTecRegistrationsAdapter, ensureTxTecEdition } from './tx-tec.ts';

const ZIP_URL = 'https://prd.tecprd.ethicsefile.com/public/cf/public/TEC_CF_CSV.zip';
const FILE = 'TEC_CF_CSV.zip';
const NOW = new Date('2027-03-01T12:00:00.000Z');
const TODAY = '2027-03-01';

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

/** A fetcher that answers every download with `answer`, writing a zip to the key when it is `ok`. */
function fakeFetcher(
  bucket: DataBucket,
  answer: 'zip' | Exclude<FetchResult, { kind: 'ok' }>,
): Fetcher & { downloads: { req: FetchRequest; key: string }[] } {
  const downloads: { req: FetchRequest; key: string }[] = [];
  return {
    downloads,
    fetch: () => Promise.reject(new Error('the source fetches no page')),
    async download(req, key) {
      downloads.push({ req, key });
      if (answer !== 'zip') {
        return answer;
      }
      const zip = fixtureZip();
      const written = await bucket.putBytes(key, zip, 'application/zip');
      return {
        kind: 'ok',
        finalUrl: req.url,
        status: 200,
        contentType: 'application/zip',
        etag: '"fixture-etag"',
        lastModified: null,
        sha256: written.sha256,
        bytes: written.bytes,
        cacheKey: key,
      };
    },
    stream: () => Promise.reject(new Error('the source streams nothing')),
  };
}

function runOf(bucket: DataBucket, fetcher: Fetcher): RunContext {
  return createRunContext({ env: ENV, now: NOW, bucket, fetcher, log: captureLogger().log });
}

/** Stores an edition of the fixture zip dated `edition`, as `datasets seed` stores one. */
async function seedEdition(bucket: DataBucket, edition: string): Promise<string> {
  const zip = fixtureZip();
  const key = bucketKeys.dataset('tx-tec', edition, FILE);
  const written = await bucket.putBytes(key, zip, 'application/zip');
  await bucket.putJson(
    bucketKeys.dataset('tx-tec', edition, EDITION_RECORD_FILE),
    {
      dataset: 'tx-tec',
      edition,
      downloaded_on: edition,
      source_url: ZIP_URL,
      seeded: true,
      files: [
        {
          name: FILE,
          url: ZIP_URL,
          sha256: written.sha256,
          bytes: written.bytes,
          etag: '"seeded-etag"',
          last_modified: null,
        },
      ],
    },
    EditionRecordSchema,
  );
  return key;
}

async function data(): Promise<DataBucket> {
  return (await getTestBucket('data')).bucket;
}

beforeEach(async () => {
  await resetStorage();
});

describe('the Texas Ethics Commission editions', () => {
  it('revalidates recent and same-day editions conditionally and keeps stored copies on not_modified', async () => {
    const bucket = await data();
    const edition = addDays(TODAY, -3);
    const key = await seedEdition(bucket, edition);
    const notModified = fakeFetcher(bucket, { kind: 'not_modified', finalUrl: ZIP_URL });
    expect(await ensureTxTecEdition(runOf(bucket, notModified))).toEqual({
      edition,
      objectKey: key,
      sourceUrl: ZIP_URL,
    });
    expect(notModified.downloads).toHaveLength(1);
    expect(notModified.downloads[0]?.req).toMatchObject({
      url: ZIP_URL,
      conditional: { etag: '"seeded-etag"', lastModified: null },
    });

    // A same-day run still asks the source and updates immediately if the file changed.
    await seedEdition(bucket, TODAY);
    const updated = fakeFetcher(bucket, 'zip');
    expect(await ensureTxTecEdition(runOf(bucket, updated))).toEqual({
      edition: TODAY,
      objectKey: `datasets/tx-tec/${TODAY}/${FILE}`,
      sourceUrl: ZIP_URL,
    });
    expect(updated.downloads).toHaveLength(1);
    expect(updated.downloads[0]?.req).toMatchObject({
      url: ZIP_URL,
      conditional: { etag: '"seeded-etag"', lastModified: null },
    });
  });

  it("an old edition is downloaded to today's key", async () => {
    const bucket = await data();
    await seedEdition(bucket, addDays(TODAY, -8));
    const fetcher = fakeFetcher(bucket, 'zip');
    const edition = await ensureTxTecEdition(runOf(bucket, fetcher));
    expect(edition).toEqual({
      edition: TODAY,
      objectKey: `datasets/tx-tec/${TODAY}/${FILE}`,
      sourceUrl: ZIP_URL,
    });
    expect(fetcher.downloads).toHaveLength(1);
    expect(fetcher.downloads[0]?.req).toMatchObject({
      url: ZIP_URL,
      class: 'dataset',
      maxBytes: 2_000_000_000,
      conditional: { etag: '"seeded-etag"', lastModified: null },
    });
    const stored = await bucket.getBytes(`datasets/tx-tec/${TODAY}/${FILE}`);
    expect(Buffer.from(stored ?? [])).toEqual(fixtureZip());
    const record = await bucket.getJson(
      bucketKeys.dataset('tx-tec', TODAY, EDITION_RECORD_FILE),
      EditionRecordSchema,
    );
    expect(record).toMatchObject({ edition: TODAY, seeded: false, source_url: ZIP_URL });
    // The part key is gone.
    const keys: string[] = [];
    for await (const info of bucket.list(`datasets/tx-tec/${TODAY}/`)) {
      keys.push(info.key);
    }
    expect(keys.sort()).toEqual([
      `datasets/tx-tec/${TODAY}/${FILE}`,
      `datasets/tx-tec/${TODAY}/_edition.json`,
    ]);
  });

  it('with no edition yet, the zip is downloaded on schedule, unconditionally (D-982)', async () => {
    const bucket = await data();
    const fetcher = fakeFetcher(bucket, 'zip');
    expect(await ensureTxTecEdition(runOf(bucket, fetcher))).toEqual({
      edition: TODAY,
      objectKey: `datasets/tx-tec/${TODAY}/${FILE}`,
      sourceUrl: ZIP_URL,
    });
    expect(fetcher.downloads).toHaveLength(1);
    expect(fetcher.downloads[0]?.req).toEqual({
      url: ZIP_URL,
      class: 'dataset',
      maxBytes: 2_000_000_000,
    });
    const record = await bucket.getJson(
      bucketKeys.dataset('tx-tec', TODAY, EDITION_RECORD_FILE),
      EditionRecordSchema,
    );
    expect(record).toMatchObject({ edition: TODAY, seeded: false, downloaded_on: TODAY });
  });

  it('a refusal falls back to the newest edition', async () => {
    const bucket = await data();
    await seedEdition(bucket, addDays(TODAY, -20));
    const older = await seedEdition(bucket, addDays(TODAY, -8));
    const fetcher = fakeFetcher(bucket, { kind: 'disallowed', reason: 'blocked_host' });
    expect(await ensureTxTecEdition(runOf(bucket, fetcher))).toEqual({
      edition: addDays(TODAY, -8),
      objectKey: older,
      sourceUrl: ZIP_URL,
    });
    expect(fetcher.downloads).toHaveLength(1);
    expect(await bucket.head(`datasets/tx-tec/${TODAY}/${FILE}`)).toBeNull();
  });

  it('a refusal with no edition gives none', async () => {
    const bucket = await data();
    const fetcher = fakeFetcher(bucket, { kind: 'challenge', status: 403 });
    expect(await ensureTxTecEdition(runOf(bucket, fetcher))).toBeNull();
  });

  it('the registrations snapshot is the filer file', async () => {
    const bucket = await data();
    await seedEdition(bucket, addDays(TODAY, -3));
    const run = runOf(bucket, fakeFetcher(bucket, 'zip'));
    const adapter = createTxTecRegistrationsAdapter({
      layout: FIXTURE_LAYOUT,
      codes: FIXTURE_CODES,
    });
    const snapshot = await adapter.fetch({ run, parse: FIXTURE_TX_CONTEXT, previous: null });
    expect(snapshot?.bodyKey).toMatch(new RegExp(`^raw/filings/TX/${TODAY}/tx-tec/\\d{6}Z\\.csv$`));
    expect(snapshot?.url).toBe(ZIP_URL);
    const body = await bucket.getBytes(snapshot?.bodyKey ?? '');
    expect(Buffer.from(body ?? [])).toEqual(filersCsv());
    expect(snapshot?.sha256).toBe(createHash('sha256').update(filersCsv()).digest('hex'));
    const again = await adapter.fetch({
      run,
      parse: FIXTURE_TX_CONTEXT,
      previous: {
        url: snapshot?.url ?? '',
        rawKey: snapshot?.bodyKey ?? '',
        sha256: snapshot?.sha256 ?? '',
        etag: null,
        lastModified: null,
        fetchedAt: snapshot?.fetchedAt ?? '',
      },
    });
    expect(again).toBeNull();
  });
});
