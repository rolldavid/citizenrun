import { NoticeRunIdSchema, RecordNoticeContactRowSchema } from '@citizenrun/shared/kinds';
import type { RecordNoticeContactRow } from '@citizenrun/shared/kinds';
import { rmSync } from 'node:fs';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createDataBucket } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { readNdjsonGz } from '../lib/ndjson.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { NoticeListError } from './notice-list-common.ts';
import { runRecordsNoticeList } from './notice-list.ts';
import {
  NOTICE_RUN_ID,
  PRIVATE_MARKERS,
  allKeys,
  noticeContext,
  noticeDataDir,
  putNoticeDatasets,
} from './notice-list.fixtures.ts';

const NOTICE_DATA_DIR = noticeDataDir();
afterAll(() => {
  rmSync(NOTICE_DATA_DIR, { recursive: true, force: true });
});

async function setup(): Promise<{
  bucket: DataBucket;
  run: (key: string) => ReturnType<typeof runRecordsNoticeList>;
  lines: ReturnType<typeof captureLogger>['lines'];
}> {
  const { config } = await getTestBucket('data');
  const { log, lines } = captureLogger();
  const bucket = createDataBucket(config, { dryRun: false, log });
  await putNoticeDatasets(bucket);
  const ctx = noticeContext(bucket, log);
  return {
    bucket,
    lines,
    run: (key) => runRecordsNoticeList(ctx, key, { dataDir: NOTICE_DATA_DIR }),
  };
}

async function readBack(bucket: DataBucket, key: string): Promise<RecordNoticeContactRow[]> {
  const found = await bucket.getStream(key);
  if (found === null) {
    throw new Error('the notice list was not written');
  }
  const rows: RecordNoticeContactRow[] = [];
  for await (const row of readNdjsonGz(found.body, RecordNoticeContactRowSchema)) {
    rows.push(row);
  }
  return rows;
}

describe('records-notice-list on the test bucket', () => {
  beforeEach(async () => {
    await resetStorage();
  });

  it('every line parses and the file name matches NoticeRunIdSchema', async () => {
    const { bucket, run } = await setup();
    const result = await run('us-house');
    expect(result.runId).toBe(NOTICE_RUN_ID);
    expect(NoticeRunIdSchema.safeParse(result.runId).success).toBe(true);
    expect(result.key).toBe(`notices-private/body_go_live/${result.runId}.ndjson.gz`);
    const rows = await readBack(bucket, result.key);
    expect(rows.map((row) => row.line)).toEqual([1, 2, 3, 4]);
    expect(rows.map((row) => [row.addressee, row.person_key, row.delivery])).toEqual([
      ['member', 'bioguide:Z900011', 'web_form'],
      ['member', 'bioguide:Z900012', 'post'],
      ['member', 'bioguide:Z900013', 'no_address'],
      ['clerk', null, 'web_form'],
    ]);
    expect(rows[0]?.web_form_url).toBe('https://fixture-member-1.example.test/contact');
    expect(rows[1]?.postal_address).toEqual(['123 Fixture St', 'Testville, ZZ 00000']);
    expect(rows[3]?.web_form_url).toBe('https://clerk.example.test/contact');
    expect(result.rows).toBe(4);
  });

  it('a state body takes email first and its clerk with no link is no_address', async () => {
    const { bucket, run } = await setup();
    const result = await run('zz-house');
    const rows = await readBack(bucket, result.key);
    expect(rows.map((row) => [row.line, row.person_key, row.delivery])).toEqual([
      [1, 'openstates:ocd-person/00000000-0000-4000-8000-000000000011', 'email'],
      [2, 'openstates:ocd-person/00000000-0000-4000-8000-000000000012', 'post'],
      [3, null, 'no_address'],
    ]);
    expect(rows[0]?.email).toBe('fixture@example.test');
  });

  it('the list is written only under the private prefix', async () => {
    const { bucket, run } = await setup();
    const before = new Set(await allKeys(bucket));
    await run('us-house');
    const added = (await allKeys(bucket)).filter((key) => !before.has(key));
    expect(added).toHaveLength(1);
    expect(added[0]?.startsWith('notices-private/')).toBe(true);
  });

  it('no log line holds an address', async () => {
    const { run, lines } = await setup();
    await run('us-house');
    await run('zz-house');
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      for (const marker of [...PRIVATE_MARKERS, 'clerk.example.test']) {
        expect(line.raw).not.toContain(marker);
      }
    }
  });

  it('an unknown body writes nothing and exits 2', async () => {
    const { bucket, run, lines } = await setup();
    const before = await allKeys(bucket);
    const error: unknown = await run('zz-senate').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NoticeListError);
    expect(error).toMatchObject({ code: 'notice_list.unknown_body', exitCode: 2 });
    expect(await allKeys(bucket)).toEqual(before);
    expect(lines).toEqual([]);
  });
});
