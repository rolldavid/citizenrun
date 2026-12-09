import { Readable } from 'node:stream';
import { RecordNoticeContactRowSchema } from '@citizenrun/shared/kinds';
import type { RecordNoticeContactRow } from '@citizenrun/shared/kinds';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { readNdjsonGz } from '../lib/ndjson.ts';
import { NoticeListError } from '../records/notice-list-common.ts';
import { NOTICE_RUN_ID, noticeContext } from '../records/notice-list.fixtures.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { MemoryBucket } from '../testing/memory-bucket.ts';
import {
  committeeRow,
  readCommitteeAddresses,
  readListedCommittees,
  runMoneyNoticeList,
} from './notice-list.ts';
import type { CommitteeAddress } from './notice-list.ts';
import {
  TREASURER_MARKER,
  moneyFixtureText,
  publishMoneyBundle,
  putCmFile,
  topicRows,
} from './notice-list.fixtures.ts';

const LINK = { entityKey: 'fec:C99999901', issueId: 'rent-housing' };
const FULL: CommitteeAddress = {
  committeeId: 'C99999901',
  street1: '123 FIXTURE ST',
  street2: 'SUITE 1',
  city: 'TESTVILLE',
  state: 'ZZ',
  zip: '00000',
};

function ctxOf(bucket: MemoryBucket) {
  const { log, lines } = captureLogger();
  return { ctx: noticeContext(bucket, log), lines };
}

async function rowsOf(bucket: MemoryBucket, key: string): Promise<RecordNoticeContactRow[]> {
  const bytes = await bucket.getBytes(key);
  const rows: RecordNoticeContactRow[] = [];
  for await (const row of readNdjsonGz(
    Readable.from([Buffer.from(bytes ?? new Uint8Array())]),
    RecordNoticeContactRowSchema,
  )) {
    rows.push(row);
  }
  return rows;
}

describe('committeeRow', () => {
  it('is post with the street lines and "<CITY>, <ST> <ZIP>"', () => {
    expect(committeeRow(LINK, FULL)).toEqual({
      addressee: 'committee',
      person_key: null,
      entity_key: 'fec:C99999901',
      issue_id: 'rent-housing',
      delivery: 'post',
      email: null,
      web_form_url: null,
      postal_address: ['123 FIXTURE ST', 'SUITE 1', 'TESTVILLE, ZZ 00000'],
    });
    expect(committeeRow(LINK, { ...FULL, street2: null }).postal_address).toEqual([
      '123 FIXTURE ST',
      'TESTVILLE, ZZ 00000',
    ]);
  });

  it('a committee with no street line is written with delivery no_address', () => {
    const cases: (CommitteeAddress | null)[] = [
      { ...FULL, street1: null },
      { ...FULL, city: null },
      { ...FULL, state: null },
      { ...FULL, zip: null },
      null,
    ];
    for (const address of cases) {
      const row = committeeRow(LINK, address);
      expect(row).toEqual({
        addressee: 'committee',
        person_key: null,
        entity_key: 'fec:C99999901',
        issue_id: 'rent-housing',
        delivery: 'no_address',
        email: null,
        web_form_url: null,
        postal_address: null,
      });
      expect(RecordNoticeContactRowSchema.safeParse({ ...row, line: 1 }).success).toBe(true);
    }
  });
});

describe('readListedCommittees', () => {
  it('a committee listed under two issues has two rows, sorted, withdrawn rows left out', async () => {
    const bucket = createMemoryBucket();
    await publishMoneyBundle(bucket, { revision: 7 });
    expect(await readListedCommittees(ctxOf(bucket).ctx)).toEqual([
      { entityKey: 'fec:C99999901', issueId: 'rent-housing' },
      { entityKey: 'fec:C99999901', issueId: 'utility-bills' },
      { entityKey: 'fec:C99999902', issueId: 'rent-housing' },
      { entityKey: 'fec:C99999903', issueId: 'wages-workers' },
    ]);
  });

  it('no pointer, a revision 6 bundle or no listed row gives an empty list', async () => {
    const none = createMemoryBucket();
    expect(await readListedCommittees(ctxOf(none).ctx)).toEqual([]);
    const r6 = createMemoryBucket();
    await publishMoneyBundle(r6, { revision: 6 });
    expect(await readListedCommittees(ctxOf(r6).ctx)).toEqual([]);
    const withdrawn = createMemoryBucket();
    await publishMoneyBundle(withdrawn, {
      revision: 7,
      rows: topicRows().map((row) => ({ ...row, status: 'withdrawn' })),
    });
    expect(await readListedCommittees(ctxOf(withdrawn).ctx)).toEqual([]);
  });

  it('a row that fails its schema fails the read', async () => {
    const bucket = createMemoryBucket();
    await publishMoneyBundle(bucket, {
      revision: 7,
      rows: [{ ...topicRows()[0], status: 'queued' }],
    });
    await expect(readListedCommittees(ctxOf(bucket).ctx)).rejects.toMatchObject({
      code: 'notice_list.money_bundle_invalid',
    });
  });
});

describe('readCommitteeAddresses', () => {
  it('keeps the address fields of the wanted committees only', async () => {
    const bucket = createMemoryBucket();
    await putCmFile(bucket);
    const found = await readCommitteeAddresses(
      ctxOf(bucket).ctx,
      new Set(['C99999901', 'C99999903', 'C99999999']),
    );
    expect([...found.values()]).toEqual([
      FULL,
      {
        committeeId: 'C99999903',
        street1: null,
        street2: null,
        city: 'TESTVILLE',
        state: 'ZZ',
        zip: '00000',
      },
    ]);
    expect(JSON.stringify([...found.values()])).not.toContain(TREASURER_MARKER);
  });

  it('reads the newest edition of the latest cycle', async () => {
    const bucket = createMemoryBucket();
    const moved = moneyFixtureText('zz-cm.txt').replace('123 FIXTURE ST|SUITE 1', '9 FIXTURE ST|');
    await putCmFile(bucket, { edition: '20261101T000000Z' });
    await putCmFile(bucket, { edition: '20261115T000000Z', text: moved });
    await putCmFile(bucket, { edition: '20261201T000000Z', file: 'cm24.zip' });
    const found = await readCommitteeAddresses(ctxOf(bucket).ctx, new Set(['C99999901']));
    expect(found.get('C99999901')).toMatchObject({ street1: '9 FIXTURE ST', street2: null });
  });

  it('a line with another field count fails the read', async () => {
    const bucket = createMemoryBucket();
    await putCmFile(bucket, { text: `${moneyFixtureText('zz-cm.txt')}C99999904|SHORT LINE|\n` });
    await expect(
      readCommitteeAddresses(ctxOf(bucket).ctx, new Set(['C99999901'])),
    ).rejects.toMatchObject({ code: 'notice_list.cm_format' });
  });

  it('no stored file fails with dataset_missing', async () => {
    const bucket = createMemoryBucket();
    await expect(
      readCommitteeAddresses(ctxOf(bucket).ctx, new Set(['C99999901'])),
    ).rejects.toBeInstanceOf(NoticeListError);
  });
});

describe('runMoneyNoticeList', () => {
  it("the file holds no person's name", async () => {
    const bucket = createMemoryBucket();
    await publishMoneyBundle(bucket, { revision: 7 });
    await putCmFile(bucket);
    const result = await runMoneyNoticeList(ctxOf(bucket).ctx);
    expect(result).toEqual({
      runId: NOTICE_RUN_ID,
      key: `notices-private/committee_listed/${NOTICE_RUN_ID}.ndjson.gz`,
      rows: 4,
    });
    const bytes = await bucket.getBytes(result.key ?? '');
    expect(gunzipSync(bytes ?? new Uint8Array()).toString('utf8')).not.toContain(TREASURER_MARKER);
    expect(Buffer.from(bytes ?? new Uint8Array()).toString('latin1')).not.toContain(
      TREASURER_MARKER,
    );
  });

  it('writes one row per listed committee and issue, each with its delivery', async () => {
    const bucket = createMemoryBucket();
    await publishMoneyBundle(bucket, { revision: 7 });
    await putCmFile(bucket);
    const result = await runMoneyNoticeList(ctxOf(bucket).ctx);
    const rows = await rowsOf(bucket, result.key ?? '');
    expect(rows.map((r) => [r.line, r.entity_key, r.issue_id, r.delivery])).toEqual([
      [1, 'fec:C99999901', 'rent-housing', 'post'],
      [2, 'fec:C99999901', 'utility-bills', 'post'],
      [3, 'fec:C99999902', 'rent-housing', 'post'],
      [4, 'fec:C99999903', 'wages-workers', 'no_address'],
    ]);
    expect(rows[2]?.postal_address).toEqual(['123 FIXTURE ST', 'TESTVILLE, ZZ 00000']);
    expect(rows.every((r) => r.email === null && r.person_key === null)).toBe(true);
  });

  it('a revision 6 money bundle gives an empty list and writes nothing', async () => {
    const bucket = createMemoryBucket();
    await publishMoneyBundle(bucket, { revision: 6 });
    await putCmFile(bucket);
    const before = bucket.keys();
    const { ctx, lines } = ctxOf(bucket);
    expect(await runMoneyNoticeList(ctx)).toEqual({ runId: NOTICE_RUN_ID, key: null, rows: 0 });
    expect(bucket.keys()).toEqual(before);
    expect(lines.map((line) => line.parsed['event'])).toEqual(['notice_list.empty']);
  });

  it('the list is written only under notices-private/committee_listed/', async () => {
    const bucket = createMemoryBucket();
    await publishMoneyBundle(bucket, { revision: 7 });
    await putCmFile(bucket);
    const before = new Set(bucket.keys());
    const { ctx, lines } = ctxOf(bucket);
    await runMoneyNoticeList(ctx);
    const added = bucket.keys().filter((key) => !before.has(key));
    expect(added).toEqual([`notices-private/committee_listed/${NOTICE_RUN_ID}.ndjson.gz`]);
    for (const line of lines) {
      for (const marker of ['C9999990', 'FIXTURE ST', 'TESTVILLE', TREASURER_MARKER]) {
        expect(line.raw).not.toContain(marker);
      }
    }
  });
});
