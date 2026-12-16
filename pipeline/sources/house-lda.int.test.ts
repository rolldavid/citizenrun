import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../env.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { TestClock, makeFetcher } from '../lib/fetch/test-fakes.ts';
import type { Recorded, Scripted } from '../lib/fetch/test-fakes.ts';
import { createRunContext } from '../lib/runner.ts';
import { storedZip } from '../lib/zip.fixtures.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { EDITION_RECORD_FILE, EditionRecordSchema } from './dataset.ts';
import {
  HOUSE_LDA_DATASET,
  HOUSE_LDA_FIRST_YEAR,
  HOUSE_LDA_FORMAT,
  HOUSE_LDA_LISTS,
  refreshHouseLda,
} from './house-lda.ts';
import type { HouseLdaFormat, HouseLdaRead } from './house-lda.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'house-lda');
const FORMAT = HOUSE_LDA_FORMAT as HouseLdaFormat;
const LISTED = 'Sun, 06 Dec 2026 09:33:43 GMT';
const LC_ZIP_MODIFIED = 'Mon, 07 Dec 2026 06:05:54 GMT';
const LD_ZIP_MODIFIED = 'Tue, 08 Dec 2026 06:01:47 GMT';
/** The latest half-year and quarter the stored lists name. */
const LC_ZIP = 'https://disclosurespreview.house.gov/data/LC/2026_YearEnd_XML.zip';
const LD_ZIP = 'https://disclosurespreview.house.gov/data/LD/2026_4thQuarter_XML.zip';
const PERSON_VALUES = ['Fixture Lobbyist', 'Fixture Prefix', '123 Fixture St', 'Testville'];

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
    LOG_LEVEL: 'debug',
    PIPELINE_RUN_ID: runId,
    FEC_API_KEY: null,
    PIPELINE_SCRATCH_URL: null,
    ANTHROPIC_API_KEY: null,
    AI_BUDGET_USD: null,
    AI_LABELS_BUDGET_USD: null,
    isCi: false,
  };
}

async function saved(name: string): Promise<Buffer> {
  const { bytes } = await readSavedSample(join(FIXTURES, name));
  return Buffer.from(bytes);
}

type Served = { body: Buffer; lastModified: string; contentType: string } | { status: number };

/** The fake House Clerk: each file by URL, answering If-Modified-Since with 304 when unchanged. */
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
      headers: { 'content-type': file.contentType, 'last-modified': file.lastModified },
      body: file.body,
    };
  }
}

/**
 * The stored list cut to the entries of the years before the reader's floor and the one zip this
 * clerk serves, so a run reads that zip alone (every listed zip from 2018 is read).
 */
async function listServing(name: string, zipUrl: string): Promise<Buffer> {
  const served = zipUrl.slice(zipUrl.lastIndexOf('/') + 1);
  const entries = JSON.parse((await saved(name)).toString('utf8')) as { file: string }[];
  const kept = entries.filter(
    (entry) => entry.file === served || Number(entry.file.slice(0, 4)) < HOUSE_LDA_FIRST_YEAR,
  );
  return Buffer.from(JSON.stringify(kept, null, 2));
}

async function clerkWithFixtures(): Promise<FakeClerk> {
  const clerk = new FakeClerk();
  const json = 'application/json';
  clerk.files.set(HOUSE_LDA_LISTS.LD, {
    body: await listServing('LdSearchPastFilings.json', LD_ZIP),
    lastModified: LISTED,
    contentType: json,
  });
  clerk.files.set(HOUSE_LDA_LISTS.LC, {
    body: await listServing('LcSearchPastFilings.json', LC_ZIP),
    lastModified: LISTED,
    contentType: json,
  });
  const zip = 'application/x-zip-compressed';
  clerk.files.set(LC_ZIP, {
    body: storedZip([
      { name: '701291235.xml', data: await saved('ld203-org-701291235.xml') },
      { name: '701302124.xml', data: await saved('ld203-org-701302124.xml') },
      { name: '701310213.xml', data: await saved('ld203-org-701310213.xml') },
      { name: '799999999.xml', data: await readFile(join(FIXTURES, 'zz-ld203-lobbyist.xml')) },
    ]),
    lastModified: LC_ZIP_MODIFIED,
    contentType: zip,
  });
  clerk.files.set(LD_ZIP, {
    body: storedZip([
      { name: '301890185.xml', data: await saved('ld2-301890185.xml') },
      { name: '301917261.xml', data: await saved('ld2-301917261.xml') },
    ]),
    lastModified: LD_ZIP_MODIFIED,
    contentType: zip,
  });
  return clerk;
}

async function run(
  bucket: DataBucket,
  clerk: FakeClerk,
  runId: string,
  now: string,
  format: HouseLdaFormat | null = FORMAT,
): Promise<{ read: HouseLdaRead; requests: Recorded[]; logs: string[] }> {
  const made = await makeFetcher({
    bucket,
    clock: new TestClock(now),
    handler: (req, url) => clerk.answer(req.headers, url),
  });
  const captured = captureLogger();
  const ctx = createRunContext({
    env: env(runId),
    now: new Date(now),
    bucket,
    fetcher: made.fetcher,
    log: captured.log,
  });
  const read = await refreshHouseLda(ctx, format);
  return {
    read,
    requests: made.transport.pages().filter((req) => req.path !== '/robots.txt'),
    logs: captured.lines.map((line) => line.raw),
  };
}

async function keys(bucket: DataBucket, prefix = ''): Promise<string[]> {
  const out: string[] = [];
  for await (const info of bucket.list(prefix)) {
    out.push(info.key);
  }
  return out.sort();
}

describe('refreshHouseLda', () => {
  it('with a null format refreshHouseLda makes no request and returns format_unrecorded with every half null', async () => {
    const { bucket } = await getTestBucket('data');
    const clerk = await clerkWithFixtures();
    const { read, requests } = await run(bucket, clerk, 'lda-0', '2026-12-10T12:00:00.000Z', null);
    expect(read).toEqual({ ld203: null, ld2: null, dataset: null, faults: ['format_unrecorded'] });
    expect(requests).toEqual([]);
    expect(await keys(bucket)).toEqual([]);
  });

  it("refreshHouseLda stores the lists and zips under datasets/house-lda/<edition>/ and no stage output or log line holds a fixture person's name", async () => {
    const { bucket } = await getTestBucket('data');
    const clerk = await clerkWithFixtures();
    const { read, logs } = await run(bucket, clerk, 'lda-1', '2026-12-10T12:00:00.000Z');
    expect(read.faults).toEqual([]);
    expect(read.ld203?.entry.fileName).toBe('2026_YearEnd_XML.zip');
    expect(read.ld203?.edition).toBe('20261207T060554Z');
    expect(read.ld203?.reports.map((r) => r.filingId)).toEqual([
      '701291235',
      '701302124',
      '701310213',
    ]);
    expect(read.ld203?.lobbyistReportsSkipped).toBe(1);
    expect(read.ld203?.otherSkipped).toBe(0);
    expect(read.ld203?.reports.every((r) => r.year === 2026 && r.period === 'YearEnd')).toBe(true);
    expect(read.ld2?.entry.fileName).toBe('2026_4thQuarter_XML.zip');
    expect([...(read.ld2?.registrants.keys() ?? [])]).toEqual(['house:31866']);
    expect(read.ld2?.registrants.get('house:31866')).toMatchObject({
      registrantName: 'Distilled Spirits Council of the U.S., Inc.',
      filingDate: '2026-10-20T09:32:17',
    });
    // The newer of the two zips names the dataset's edition.
    expect(read.dataset).toEqual({
      edition: '20261208T060147Z',
      downloadedOn: '2026-12-10',
      sourceUrl: LD_ZIP,
    });

    expect(await keys(bucket, bucketKeys.datasetPrefix(HOUSE_LDA_DATASET))).toEqual([
      'datasets/house-lda/20261206T093343Z/LcSearchPastFilings.json',
      'datasets/house-lda/20261206T093343Z/LdSearchPastFilings.json',
      `datasets/house-lda/20261206T093343Z/${EDITION_RECORD_FILE}`,
      'datasets/house-lda/20261207T060554Z/2026_YearEnd_XML.zip',
      `datasets/house-lda/20261207T060554Z/${EDITION_RECORD_FILE}`,
      'datasets/house-lda/20261208T060147Z/2026_4thQuarter_XML.zip',
      `datasets/house-lda/20261208T060147Z/${EDITION_RECORD_FILE}`,
    ]);
    const record = await bucket.getJson(
      bucketKeys.dataset(HOUSE_LDA_DATASET, '20261206T093343Z', EDITION_RECORD_FILE),
      EditionRecordSchema,
    );
    expect(record?.files.map((file) => file.name)).toEqual([
      'LcSearchPastFilings.json',
      'LdSearchPastFilings.json',
    ]);

    // The zip naming the made-up lobbyist stays under datasets/; nothing else holds the person.
    for (const key of await keys(bucket)) {
      if (key.startsWith('datasets/house-lda/')) {
        continue;
      }
      const text = Buffer.from((await bucket.getBytes(key)) ?? new Uint8Array()).toString('utf8');
      for (const value of PERSON_VALUES) {
        expect(text).not.toContain(value);
      }
    }
    const everything = `${logs.join('\n')}\n${JSON.stringify({ ...read, ld2: [...(read.ld2?.registrants ?? [])] })}`;
    expect(logs.length).toBeGreaterThan(0);
    for (const value of PERSON_VALUES) {
      expect(everything).not.toContain(value);
    }
  });

  it('a second run sends If-Modified-Since from the stored edition and reads the stored copy on 304', async () => {
    const { bucket } = await getTestBucket('data');
    const clerk = await clerkWithFixtures();
    const first = await run(bucket, clerk, 'lda-2', '2026-12-10T12:00:00.000Z');
    expect(first.requests.every((req) => req.headers['If-Modified-Since'] === undefined)).toBe(
      true,
    );

    const second = await run(bucket, clerk, 'lda-3', '2026-12-11T12:00:00.000Z');
    expect(
      Object.fromEntries(second.requests.map((req) => [req.url, req.headers['If-Modified-Since']])),
    ).toEqual({
      [HOUSE_LDA_LISTS.LC]: LISTED,
      [HOUSE_LDA_LISTS.LD]: LISTED,
      [LC_ZIP]: LC_ZIP_MODIFIED,
      [LD_ZIP]: LD_ZIP_MODIFIED,
    });
    expect(second.read.faults).toEqual([]);
    expect(second.read.ld203).toEqual(first.read.ld203);
    expect(second.read.ld2).toEqual(first.read.ld2);
    // Read from the stored copy: the download date is the first run's.
    expect(second.read.dataset).toEqual(first.read.dataset);
    const all = await keys(bucket, bucketKeys.datasetPrefix(HOUSE_LDA_DATASET));
    expect(all.some((key) => key.includes('.part-') || key.includes('/incoming/'))).toBe(false);
    expect(all).toHaveLength(7);

    // A newer LD-2 zip is a new edition beside the stored one.
    const newer = clerk.files.get(LD_ZIP);
    if (newer !== undefined && !('status' in newer)) {
      clerk.files.set(LD_ZIP, { ...newer, lastModified: 'Wed, 09 Dec 2026 06:01:47 GMT' });
    }
    const third = await run(bucket, clerk, 'lda-4', '2026-12-12T12:00:00.000Z');
    expect(third.read.dataset).toEqual({
      edition: '20261209T060147Z',
      downloadedOn: '2026-12-12',
      sourceUrl: LD_ZIP,
    });
    expect(third.read.ld2?.edition).toBe('20261209T060147Z');
  });

  it('a failed LD-2 download leaves ld2 null with a fault and still returns ld203', async () => {
    const { bucket } = await getTestBucket('data');
    const clerk = await clerkWithFixtures();
    clerk.files.set(LD_ZIP, { status: 404 });
    const { read } = await run(bucket, clerk, 'lda-5', '2026-12-10T12:00:00.000Z');
    expect(read.ld2).toBeNull();
    expect(read.faults).toEqual(['house_lda_zip_failed:ld2:2026_4thQuarter_XML.zip:http_status']);
    expect(read.ld203?.reports).toHaveLength(3);
    expect(read.dataset).toEqual({
      edition: '20261207T060554Z',
      downloadedOn: '2026-12-10',
      sourceUrl: LC_ZIP,
    });

    // A failed LD-2 list leaves ld2 null the same way.
    clerk.files.set(HOUSE_LDA_LISTS.LD, { status: 500 });
    const again = await run(bucket, clerk, 'lda-6', '2026-12-11T12:00:00.000Z');
    expect(again.read.ld2).toBeNull();
    expect(again.read.faults).toEqual([expect.stringMatching(/^house_lda_list_failed:LD:/)]);
    expect(again.read.ld203?.reports).toHaveLength(3);
  });
});
