import { gunzipSync } from 'node:zlib';
import { beforeEach, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { BMoneyReceiptSchema } from '@citizenrun/shared/kinds';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { readStageRows } from '../lib/runner.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import {
  RAW_RUN_REPORT,
  RawProgressSchema,
  RawRunReportSchema,
  rawChecksFile,
  rawRowsFile,
  readRawForCommittees,
} from './raw.ts';
import type { RawReadInputs } from './raw.ts';
import {
  AIPAC_PAC,
  JOSH_FOR_JERSEY,
  builtFiling,
  efilingZip,
  fixtureFiling,
  rawContext,
  rawInputs,
} from './raw-testing.ts';
import { RawCheckLineSchema } from './types.ts';
import type { FilingLogEntry } from './types.ts';

beforeEach(async () => {
  await resetStorage();
});

async function keysOf(bucket: DataBucket): Promise<string[]> {
  const keys: string[] = [];
  for await (const info of bucket.list('')) keys.push(info.key);
  return keys.sort();
}

async function stageRows<T>(bucket: DataBucket, file: string, schema: z.ZodType<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const row of readStageRows(bucket, 's07-money-raw', 'US', file, schema)) out.push(row);
  return out;
}

/** A made-up filing of `committee` for January 2025 with one $1,000.00 contribution. */
function january(committee: string, amount = '1000.00', tx = 'FIXTURE-J1'): Uint8Array {
  return builtFiling({
    committee,
    from: '20250101',
    through: '20250131',
    line23: amount,
    rows: [{ amount, date: '20250115', tx }],
  });
}

const C1 = 'C99999911';
const C2 = 'C99999912';
const C3 = 'C99999913';

function selection(...ids: string[]): RawReadInputs['selection'] {
  return ids.map((committeeId) => ({
    committeeId,
    cycle: 2026,
    basis: ['line23_gap'],
    topicListed: false,
  }));
}

describe('readRawForCommittees in the test bucket', () => {
  it('writes the transaction ids under funding-private/txn/ only and deletes every raw object', async () => {
    const { bucket } = await getTestBucket('data');
    const posted = new Map([
      [2032495, await fixtureFiling(AIPAC_PAC, 2032495)],
      [
        1,
        builtFiling({
          committee: AIPAC_PAC,
          from: '20250101',
          through: '20260831',
          line23: '',
          rows: [],
        }),
      ],
    ]);
    const { ctx } = await rawContext(bucket, posted);
    await readRawForCommittees(
      ctx,
      rawInputs({
        selection: selection(AIPAC_PAC),
        bulkFileNumbers: new Map([[AIPAC_PAC, [1, 2032495]]]),
      }),
      { committee: null, backfill: false, elapsedMs: () => 0 },
    );
    const keys = await keysOf(bucket);
    expect(keys.filter((key) => key.startsWith('raw/'))).toEqual([]);
    const txn = keys.filter((key) => key.startsWith('funding-private/txn/'));
    expect(txn).toContain(`funding-private/txn/2026/${JOSH_FOR_JERSEY}/${AIPAC_PAC}.ndjson.gz`);
    expect(
      txn.every((key) => /^funding-private\/txn\/2026\/C\d{8}\/C00797670\.ndjson\.gz$/.test(key)),
    ).toBe(true);
    for (const key of keys) {
      const bytes = (await bucket.getBytes(key)) ?? new Uint8Array();
      const text = (key.endsWith('.gz') ? gunzipSync(bytes) : Buffer.from(bytes)).toString('utf8');
      if (key.startsWith('funding-private/txn/')) {
        expect(text, key).toContain('FIXTURE-');
      } else {
        expect(text, key).not.toContain('FIXTURE-');
      }
    }
    // The headers read are cached once per file number.
    expect(keys).toContain(bucketKeys.filingHeaderKey(2032495));
  });

  it('a backfill stops new fetches at its time limit, records where it stands, and the next run resumes and reuses the stored object', async () => {
    const { bucket } = await getTestBucket('data');
    const posted = new Map([
      [101, january(C1)],
      [102, january(C2)],
      [103, january(C3, '1000.00', 'FIXTURE-J3')],
      [
        104,
        builtFiling({
          committee: C3,
          from: '20250201',
          through: '20250228',
          line23: '500.00',
          rows: [{ amount: '500.00', date: '20250210' }],
        }),
      ],
    ]);
    const inputs = rawInputs({
      selection: selection(C1, C2, C3),
      bulkFileNumbers: new Map([
        [C1, [101]],
        [C2, [102]],
        [C3, [103, 104]],
      ]),
    });
    const first = await rawContext(bucket, posted, { runId: 'run-one' });
    const fetched = () => first.requests().filter((url) => url.includes('/dcdev/posted/')).length;
    // The limit passes once the third posted file is in: after the second committee and one file of the third.
    await readRawForCommittees(first.ctx, inputs, {
      committee: null,
      backfill: true,
      elapsedMs: () => (fetched() >= 3 ? 19_800_001 : 1_000),
    });
    expect(first.requests().filter((url) => url.includes('/dcdev/posted/'))).toEqual([
      'https://docquery.fec.gov/dcdev/posted/101.fec',
      'https://docquery.fec.gov/dcdev/posted/102.fec',
      'https://docquery.fec.gov/dcdev/posted/103.fec',
    ]);
    const progress = await bucket.getJson(
      bucketKeys.fundingStateKey('raw-progress.json'),
      RawProgressSchema,
    );
    expect(progress?.cycles['2026']).toEqual({ done: [C1, C2], pending: [C3] });
    expect(progress?.sessions).toEqual([
      expect.objectContaining({
        fetched: 3,
        reason: 'time_limit',
        started_at: '2026-12-04T12:00:00.000Z',
      }),
    ]);
    expect(await keysOf(bucket)).toContain(bucketKeys.rawFecFiling(C3, 103));
    // The two committees read are in the output, so no journal entry is left.
    const journal = async () =>
      (await keysOf(bucket)).filter((key) => key.startsWith(bucketKeys.rawBackfillPrefix()));
    expect(await journal()).toEqual([]);
    const report = await bucket.getJson(
      bucketKeys.stageOut('s07-money-raw', 'US', RAW_RUN_REPORT),
      RawRunReportSchema,
    );
    expect(report).toMatchObject({ mode: 'backfill', stopped: 'time_limit' });
    expect(report?.counts).toMatchObject({ reconciled: 2, not_reached: 1, filings_fetched: 3 });

    const second = await rawContext(bucket, posted, { runId: 'run-two' });
    await readRawForCommittees(second.ctx, inputs, {
      committee: null,
      backfill: true,
      elapsedMs: () => 1_000,
    });
    // Only the third committee is read, and its stored object is not asked for again.
    expect(second.requests().filter((url) => url.includes('/dcdev/posted/'))).toEqual([
      'https://docquery.fec.gov/dcdev/posted/104.fec',
    ]);
    const after = await bucket.getJson(
      bucketKeys.fundingStateKey('raw-progress.json'),
      RawProgressSchema,
    );
    expect(after?.cycles['2026']).toEqual({ done: [C1, C2, C3], pending: [] });
    expect(after?.sessions.map((session) => session.reason)).toEqual(['time_limit', 'complete']);
    const rows = await stageRows(bucket, rawRowsFile(2026), BMoneyReceiptSchema);
    expect(rows.map((row) => row.committee_id)).toEqual([C1, C2, C3]);
    expect(rows.find((row) => row.committee_id === C3)).toMatchObject({
      gross_cents: 150_000,
      source_files: [103, 104],
    });
    expect((await keysOf(bucket)).filter((key) => key.startsWith('raw/'))).toEqual([]);
    expect(await journal()).toEqual([]);
  });

  it('a refused posted file with a known date is read from the e-filing zip', async () => {
    const { bucket } = await getTestBucket('data');
    const body = january(C1);
    const log: FilingLogEntry[] = [
      {
        committeeId: C1,
        fileNumber: 201,
        form: 'F3XN',
        reportType: 'M2',
        coverageFrom: '2025-01-01',
        coverageThrough: '2025-01-31',
        filedOn: '2025-02-19',
        seenAt: '2025-02-20T00:00:00.000Z',
      },
    ];
    const zip = efilingZip({ '200.fec': january(C2), '201.fec': body });
    const { ctx, requests } = await rawContext(bucket, new Map(), {
      refused: new Set([201]),
      other: (url) =>
        url.pathname.endsWith('/electronic/20250219.zip')
          ? {
              status: 200,
              headers: { 'content-type': 'application/zip' },
              body: zip,
              chunkSize: 97,
            }
          : null,
    });
    await readRawForCommittees(ctx, rawInputs({ selection: selection(C1), filingsLog: log }), {
      committee: null,
      backfill: false,
      elapsedMs: () => 0,
    });
    expect(requests()).toEqual([
      'https://docquery.fec.gov/dcdev/posted/201.fec',
      'https://www.fec.gov/files/bulk-downloads/electronic/20250219.zip',
    ]);
    const [line] = await stageRows(bucket, rawChecksFile(2026), RawCheckLineSchema);
    expect(line).toMatchObject({ committeeId: C1, outcome: 'reconciled', fileNumbers: [201] });
    expect((await keysOf(bucket)).filter((key) => key.startsWith('raw/'))).toEqual([]);
  });

  it('a refused file with no date lands in raw_unfetched and the committee keeps its previous lines', async () => {
    const { bucket } = await getTestBucket('data');
    const posted = new Map([[301, january(C1)]]);
    const inputs = rawInputs({ selection: selection(C1), bulkFileNumbers: new Map([[C1, [301]]]) });
    const first = await rawContext(bucket, posted, { runId: 'run-one' });
    await readRawForCommittees(first.ctx, inputs, {
      committee: null,
      backfill: false,
      elapsedMs: () => 0,
    });
    const rowsBefore = await stageRows(bucket, rawRowsFile(2026), BMoneyReceiptSchema);
    const checksBefore = await stageRows(bucket, rawChecksFile(2026), RawCheckLineSchema);
    expect(rowsBefore).toHaveLength(1);

    const second = await rawContext(bucket, posted, { refused: new Set([301]), runId: 'run-two' });
    await readRawForCommittees(second.ctx, inputs, {
      committee: null,
      backfill: false,
      elapsedMs: () => 0,
    });
    expect(second.requests()).toEqual(['https://docquery.fec.gov/dcdev/posted/301.fec']);
    const report = await bucket.getJson(
      bucketKeys.stageOut('s07-money-raw', 'US', RAW_RUN_REPORT),
      RawRunReportSchema,
    );
    expect(report?.raw_unfetched).toEqual([
      { committee_id: C1, file_number: 301, reason: 'refused' },
    ]);
    expect(report?.counts.unfetched).toBe(1);
    expect(await stageRows(bucket, rawRowsFile(2026), BMoneyReceiptSchema)).toEqual(rowsBefore);
    expect(await stageRows(bucket, rawChecksFile(2026), RawCheckLineSchema)).toEqual(checksBefore);
  });
});
