import { Readable } from 'node:stream';
import { NoticeRunIdSchema, RecordNoticeContactRowSchema } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import { readNdjsonGz } from '../lib/ndjson.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  NoticeListError,
  noticeRunId,
  splitAddress,
  writeNoticeList,
} from './notice-list-common.ts';
import type { NoticeContactRow } from './notice-list-common.ts';
import { NOTICE_RUN_ID, PRIVATE_MARKERS, noticeContext } from './notice-list.fixtures.ts';

const MEMBER: Omit<NoticeContactRow, 'line'> = {
  addressee: 'member',
  person_key: 'bioguide:Z900011',
  entity_key: null,
  issue_id: null,
  delivery: 'post',
  email: null,
  web_form_url: null,
  postal_address: ['123 Fixture St', 'Testville, ZZ 00000'],
};
const CLERK: Omit<NoticeContactRow, 'line'> = {
  addressee: 'clerk',
  person_key: null,
  entity_key: null,
  issue_id: null,
  delivery: 'web_form',
  email: null,
  web_form_url: 'https://clerk.example.test/contact',
  postal_address: null,
};

describe('noticeRunId', () => {
  it('is the UTC date and time of now to the second', () => {
    expect(noticeRunId(new Date('2026-12-09T14:05:09.123Z'))).toBe('20261209T140509Z');
    expect(noticeRunId(new Date('2027-01-01T00:00:00.000Z'))).toBe('20270101T000000Z');
  });

  it('passes NoticeRunIdSchema whatever the offset the date was written with', () => {
    const id = noticeRunId(new Date('2026-12-31T23:30:00-05:00'));
    expect(id).toBe('20270101T043000Z');
    expect(NoticeRunIdSchema.safeParse(id).success).toBe(true);
  });
});

describe('splitAddress', () => {
  it('splits on semicolons and line ends, trims and collapses inner whitespace', () => {
    expect(splitAddress('123 Fixture St;Testville, ZZ 00000')).toEqual([
      '123 Fixture St',
      'Testville, ZZ 00000',
    ]);
    expect(splitAddress('  123   Fixture St \r\n Suite\t1\nTestville,  ZZ 00000  ')).toEqual([
      '123 Fixture St',
      'Suite 1',
      'Testville, ZZ 00000',
    ]);
  });

  it('drops empty parts and is null when nothing is left', () => {
    expect(splitAddress(';;123 Fixture St;;')).toEqual(['123 Fixture St']);
    expect(splitAddress(' ; \n ')).toBeNull();
    expect(splitAddress('')).toBeNull();
    expect(splitAddress(null)).toBeNull();
  });
});

describe('writeNoticeList', () => {
  it('numbers the rows from 1 in the order given and writes one object at the private key', async () => {
    const bucket = createMemoryBucket();
    const { log } = captureLogger();
    const result = await writeNoticeList(
      noticeContext(bucket, log),
      'body_go_live',
      NOTICE_RUN_ID,
      [MEMBER, CLERK],
      'us-house',
    );
    expect(result.key).toBe(`notices-private/body_go_live/${NOTICE_RUN_ID}.ndjson.gz`);
    expect(result.counts).toEqual({ email: 0, web_form: 1, post: 1, no_address: 0 });
    expect(bucket.keys()).toEqual([result.key]);
    const bytes = await bucket.getBytes(result.key);
    const rows: NoticeContactRow[] = [];
    for await (const row of readNdjsonGz(
      Readable.from([Buffer.from(bytes ?? new Uint8Array())]),
      RecordNoticeContactRowSchema,
    )) {
      rows.push(row);
    }
    expect(rows).toEqual([
      { ...MEMBER, line: 1 },
      { ...CLERK, line: 2 },
    ]);
    expect(Object.keys(rows[0] ?? {})).toEqual([
      'line',
      'addressee',
      'person_key',
      'entity_key',
      'issue_id',
      'delivery',
      'email',
      'web_form_url',
      'postal_address',
    ]);
  });

  it('writes nothing when one row fails the schema', async () => {
    const bucket = createMemoryBucket();
    const { log, lines } = captureLogger();
    const noAddressWithEmail = {
      ...MEMBER,
      delivery: 'no_address',
      postal_address: null,
      email: 'fixture@example.test',
    } as const;
    await expect(
      writeNoticeList(noticeContext(bucket, log), 'body_go_live', NOTICE_RUN_ID, [
        MEMBER,
        noAddressWithEmail,
      ]),
    ).rejects.toThrow(RangeError);
    expect(bucket.keys()).toEqual([]);
    expect(lines).toEqual([]);
  });

  it('refuses a run id that is not of the notice form', async () => {
    const bucket = createMemoryBucket();
    const { log } = captureLogger();
    await expect(
      writeNoticeList(noticeContext(bucket, log), 'committee_listed', '2026-12-09', [CLERK]),
    ).rejects.toThrow(RangeError);
    expect(bucket.keys()).toEqual([]);
  });

  it('logs one done line with counts only', async () => {
    const bucket = createMemoryBucket();
    const { log, lines } = captureLogger();
    await writeNoticeList(
      noticeContext(bucket, log),
      'body_go_live',
      NOTICE_RUN_ID,
      [MEMBER, CLERK],
      'us-house',
    );
    expect(lines.map((line) => line.parsed['event'])).toEqual(['notice_list.done']);
    expect(lines[0]?.parsed).toMatchObject({
      kind: 'body_go_live',
      runId: NOTICE_RUN_ID,
      target: 'us-house',
      rows: 2,
      emailRows: 0,
      webFormRows: 1,
      postRows: 1,
      noAddressRows: 0,
    });
    for (const marker of [
      ...PRIVATE_MARKERS,
      'clerk.example.test',
      'notices-private/body_go_live/',
    ]) {
      expect(lines[0]?.raw).not.toContain(marker);
    }
  });
});

describe('NoticeListError', () => {
  it('exits 2 for a refused body and 1 for a failure', () => {
    expect(new NoticeListError('notice_list.unknown_body').exitCode).toBe(2);
    expect(new NoticeListError('notice_list.unsupported_body').exitCode).toBe(2);
    expect(new NoticeListError('notice_list.header_mismatch').exitCode).toBe(1);
    expect(new NoticeListError('notice_list.dataset_missing').exitCode).toBe(1);
  });
});
