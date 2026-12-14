import { RecordNoticeContactRowSchema } from '@citizenrun/shared/kinds';
import type { RecordNoticeContactRow } from '@citizenrun/shared/kinds';
import { gunzipSync } from 'node:zlib';
import { beforeEach, describe, expect, it } from 'vitest';
import { createDataBucket } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { readNdjsonGz } from '../lib/ndjson.ts';
import { NOTICE_RUN_ID, allKeys, noticeContext } from '../records/notice-list.fixtures.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { runMoneyNoticeList } from './notice-list.ts';
import { TREASURER_MARKER, publishMoneyBundle, putCmFile } from './notice-list.fixtures.ts';

async function setup(revision: 6 | 7) {
  const { config } = await getTestBucket('data');
  const { log, lines } = captureLogger();
  const bucket = createDataBucket(config, { dryRun: false, log });
  await publishMoneyBundle(bucket, { revision });
  await putCmFile(bucket);
  return { bucket, lines, ctx: noticeContext(bucket, log) };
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

describe('money-notice-list on the test bucket', () => {
  beforeEach(async () => {
    await resetStorage();
  });

  it("the file holds no person's name", async () => {
    const { bucket, ctx } = await setup(7);
    const result = await runMoneyNoticeList(ctx);
    const bytes = await bucket.getBytes(result.key ?? '');
    expect(bytes).not.toBeNull();
    expect(gunzipSync(bytes ?? new Uint8Array()).toString('utf8')).not.toContain(TREASURER_MARKER);
  });

  it('a committee with no street line is written with delivery no_address', async () => {
    const { bucket, ctx } = await setup(7);
    const result = await runMoneyNoticeList(ctx);
    const rows = await readBack(bucket, result.key ?? '');
    const third = rows.filter((row) => row.entity_key === 'fec:C99999903');
    expect(third).toHaveLength(1);
    expect(third[0]).toMatchObject({
      delivery: 'no_address',
      email: null,
      web_form_url: null,
      postal_address: null,
    });
  });

  it('a committee listed under two issues has two rows', async () => {
    const { bucket, ctx } = await setup(7);
    const result = await runMoneyNoticeList(ctx);
    const rows = await readBack(bucket, result.key ?? '');
    expect(rows.map((row) => row.line)).toEqual([1, 2, 3, 4]);
    expect(
      rows.filter((row) => row.entity_key === 'fec:C99999901').map((row) => row.issue_id),
    ).toEqual(['rent-housing', 'utility-bills']);
  });

  it('a revision 6 money bundle gives an empty list and writes nothing', async () => {
    const { bucket, ctx } = await setup(6);
    const before = await allKeys(bucket);
    expect(await runMoneyNoticeList(ctx)).toEqual({ runId: NOTICE_RUN_ID, key: null, rows: 0 });
    expect(await allKeys(bucket)).toEqual(before);
  });

  it('the list is written only under notices-private/committee_listed/', async () => {
    const { bucket, ctx, lines } = await setup(7);
    const before = new Set(await allKeys(bucket));
    const result = await runMoneyNoticeList(ctx);
    const added = (await allKeys(bucket)).filter((key) => !before.has(key));
    expect(added).toEqual([result.key]);
    expect(added[0]?.startsWith('notices-private/committee_listed/')).toBe(true);
    for (const line of lines) {
      for (const marker of ['C9999990', 'FIXTURE ST', 'TESTVILLE', TREASURER_MARKER]) {
        expect(line.raw).not.toContain(marker);
      }
    }
  });
});
