import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../env.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { TestClock, makeFetcher, quietLogger } from '../lib/fetch/test-fakes.ts';
import type { Recorded, Scripted } from '../lib/fetch/test-fakes.ts';
import { createRunContext } from '../lib/runner.ts';
import { storedZip } from '../lib/zip.fixtures.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import { EDITION_RECORD_FILE, EditionRecordSchema, datasetEntry } from './dataset.ts';
import { HOUSE_FD_DATASET, houseFdZipUrl, readHouseFd } from './house-fd.ts';
import type { HouseFdRead } from './house-fd.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'house-fd');
const FIRST_MODIFIED = 'Mon, 07 Dec 2026 09:00:00 GMT';
const LATER_MODIFIED = 'Wed, 09 Dec 2026 09:00:00 GMT';

beforeEach(async () => {
  await resetStorage();
});

function env(runId: string): PipelineEnv {
  return {
    DATA_BUCKET: 'fixture',
    DATA_ENDPOINT: 'http://localhost:8333',
    DATA_REGION: 'us-east-1',
    DATA_ACCESS_KEY_ID: 'fixture',
    DATA_SECRET_ACCESS_KEY: 'fixture',
    S3_FORCE_PATH_STYLE: true,
    LOG_LEVEL: 'error',
    PIPELINE_RUN_ID: runId,
    FEC_API_KEY: null,
    PIPELINE_SCRATCH_URL: null,
    ANTHROPIC_API_KEY: null,
    AI_BUDGET_USD: null,
    AI_LABELS_BUDGET_USD: null,
    isCi: false,
  };
}

type Served = { body: Buffer; lastModified: string } | { status: number };

/** The fake Clerk: each yearly zip by URL, answering If-Modified-Since with 304 when unchanged. */
class FakeClerk {
  readonly files = new Map<string, Served>();

  answer(headers: Readonly<Record<string, string>>, url: URL): Scripted {
    if (url.pathname === '/robots.txt') {
      return { status: 404, body: 'not found' };
    }
    const file = this.files.get(url.href);
    if (file === undefined) {
      return { status: 404, body: 'not found' };
    }
    if ('status' in file) {
      return { status: file.status, body: 'not here' };
    }
    if (headers['If-Modified-Since'] === file.lastModified) {
      return { status: 304 };
    }
    return {
      status: 200,
      headers: {
        'content-type': 'application/x-zip-compressed',
        'last-modified': file.lastModified,
      },
      body: file.body,
    };
  }
}

function yearZip(year: number, xml: string): Buffer {
  return storedZip([
    { name: `${String(year)}FD.txt`, data: Buffer.from('not read\n') },
    { name: `${String(year)}FD.xml`, data: Buffer.from(xml) },
  ]);
}

async function excerptXml(): Promise<string> {
  const { bytes } = await readSavedSample(join(FIXTURES, '2025FD.excerpt.xml'));
  return Buffer.from(bytes).toString('utf8');
}

async function madeUpXml(): Promise<string> {
  return readFile(join(FIXTURES, 'zz-house-fd-index.xml'), 'utf8');
}

async function run(
  bucket: DataBucket,
  clerk: FakeClerk,
  runId: string,
  now: string,
  years: readonly number[],
): Promise<{ read: HouseFdRead; zips: Recorded[] }> {
  const made = await makeFetcher({
    bucket,
    clock: new TestClock(now),
    handler: (req, url) => clerk.answer(req.headers, url),
  });
  const ctx = createRunContext({
    env: env(runId),
    now: new Date(now),
    bucket,
    fetcher: made.fetcher,
    log: quietLogger(),
  });
  const read = await readHouseFd(ctx, years);
  for (const edition of new Set(Object.values(read.editions))) {
    expect(datasetEntry(ctx, HOUSE_FD_DATASET, edition).edition).toBe(edition);
  }
  return { read, zips: made.transport.pages() };
}

describe('readHouseFd', () => {
  it('a second run sends If-Modified-Since and reads the stored copy on 304, changed false', async () => {
    const { bucket } = await getTestBucket('data');
    const clerk = new FakeClerk();
    clerk.files.set(houseFdZipUrl(2024), {
      body: yearZip(2024, await madeUpXml()),
      lastModified: FIRST_MODIFIED,
    });
    clerk.files.set(houseFdZipUrl(2025), {
      body: yearZip(2025, await excerptXml()),
      lastModified: FIRST_MODIFIED,
    });

    const first = await run(bucket, clerk, 'hfd-1', '2026-12-08T12:00:00.000Z', [2024, 2025]);
    expect(first.read.changed).toBe(true);
    expect(first.read.faults).toEqual([]);
    expect(first.read.editions).toEqual({ 2024: '2026-12-08', 2025: '2026-12-08' });
    expect(first.read.filings).toHaveLength(13);
    expect(first.zips.every((req) => req.headers['If-Modified-Since'] === undefined)).toBe(true);
    expect(
      await bucket.head(bucketKeys.dataset(HOUSE_FD_DATASET, '2026-12-08', '2025FD.zip')),
    ).not.toBeNull();

    const second = await run(bucket, clerk, 'hfd-2', '2026-12-09T12:00:00.000Z', [2024, 2025]);
    expect(second.zips.map((req) => req.headers['If-Modified-Since'])).toEqual([
      FIRST_MODIFIED,
      FIRST_MODIFIED,
    ]);
    expect(second.read.changed).toBe(false);
    expect(second.read.faults).toEqual([]);
    expect(second.read.editions).toEqual(first.read.editions);
    expect(second.read.filings).toEqual(first.read.filings);
    const record = await bucket.getJson(
      bucketKeys.dataset(HOUSE_FD_DATASET, '2026-12-08', EDITION_RECORD_FILE),
      EditionRecordSchema,
    );
    expect(record?.confirmed_on).toBe('2026-12-09');
    expect(record?.files.map((file) => file.name)).toEqual(['2024FD.zip', '2025FD.zip']);
    // No part file is left behind.
    const keys: string[] = [];
    for await (const info of bucket.list(bucketKeys.datasetPrefix(HOUSE_FD_DATASET))) {
      keys.push(info.key);
    }
    expect(keys.some((key) => key.includes('.part-'))).toBe(false);

    // The current year's index gains a filing: only that year is a new edition.
    const grown = (await excerptXml()).replace(
      '</FinancialDisclosure>',
      '  <Member>\n    <Prefix />\n    <Last>Member 5</Last>\n    <First>Fixture</First>\n    <Suffix />\n    <FilingType>P</FilingType>\n    <StateDst>ZZ05</StateDst>\n    <Year>2025</Year>\n    <FilingDate>12/9/2026</FilingDate>\n    <DocID>20000005</DocID>\n  </Member>\n</FinancialDisclosure>',
    );
    clerk.files.set(houseFdZipUrl(2025), {
      body: yearZip(2025, grown),
      lastModified: LATER_MODIFIED,
    });
    const third = await run(bucket, clerk, 'hfd-3', '2026-12-10T12:00:00.000Z', [2024, 2025]);
    expect(third.read.changed).toBe(true);
    expect(third.read.editions).toEqual({ 2024: '2026-12-08', 2025: '2026-12-10' });
    expect(third.read.filings).toHaveLength(14);
    expect(third.read.filings.find((filing) => filing.docId === '20000005')?.documentUrl).toBe(
      'https://disclosures-clerk.house.gov/public_disc/ptr-pdfs/2025/20000005.pdf',
    );
  });

  it('a failed year leaves its filings out with a fault', async () => {
    const { bucket } = await getTestBucket('data');
    const clerk = new FakeClerk();
    clerk.files.set(houseFdZipUrl(2024), { status: 404 });
    clerk.files.set(houseFdZipUrl(2025), {
      body: yearZip(2025, await excerptXml()),
      lastModified: FIRST_MODIFIED,
    });
    const { read } = await run(bucket, clerk, 'hfd-4', '2026-12-08T12:00:00.000Z', [2024, 2025]);
    expect(read.faults).toEqual(['house_fd_year_failed:2024:http_status']);
    expect(read.editions).toEqual({ 2025: '2026-12-08' });
    expect(read.filings).toHaveLength(9);
    expect(read.filings.every((filing) => filing.year === 2025)).toBe(true);
    expect(read.changed).toBe(true);
  });

  it('a failed year with a stored copy is read from that copy with a fault', async () => {
    const { bucket } = await getTestBucket('data');
    const clerk = new FakeClerk();
    clerk.files.set(houseFdZipUrl(2024), {
      body: yearZip(2024, await madeUpXml()),
      lastModified: FIRST_MODIFIED,
    });
    await run(bucket, clerk, 'hfd-5', '2026-12-08T12:00:00.000Z', [2024]);
    clerk.files.set(houseFdZipUrl(2024), { status: 404 });
    const { read } = await run(bucket, clerk, 'hfd-6', '2026-12-09T12:00:00.000Z', [2024]);
    expect(read.faults).toEqual(['house_fd_stale:2024:http_status']);
    expect(read.editions).toEqual({ 2024: '2026-12-08' });
    expect(read.filings).toHaveLength(4);
    expect(read.changed).toBe(false);
  });

  it('a page in place of the zip is never parsed, and a zip with no index is a fault', async () => {
    const { bucket } = await getTestBucket('data');
    const clerk = new FakeClerk();
    const made = await makeFetcher({
      bucket,
      clock: new TestClock('2026-12-08T12:00:00.000Z'),
      handler: (req, url) => {
        if (url.href === houseFdZipUrl(2023)) {
          return { status: 200, headers: { 'content-type': 'text/html' }, body: '<html></html>' };
        }
        if (url.href === houseFdZipUrl(2024)) {
          return {
            status: 200,
            headers: { 'content-type': 'application/zip' },
            body: storedZip([{ name: 'readme.txt', data: Buffer.from('no index\n') }]),
          };
        }
        return clerk.answer(req.headers, url);
      },
    });
    const ctx = createRunContext({
      env: env('hfd-7'),
      now: new Date('2026-12-08T12:00:00.000Z'),
      bucket,
      fetcher: made.fetcher,
      log: quietLogger(),
    });
    const read = await readHouseFd(ctx, [2023, 2024]);
    expect(read.faults).toEqual([
      'house_fd_year_failed:2023:needs_seed',
      'house_fd_index_missing:2024',
    ]);
    expect(read.filings).toEqual([]);
    expect(read.editions).toEqual({});
  });
});
