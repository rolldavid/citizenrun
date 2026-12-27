import { EventEmitter } from 'node:events';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { readNdjsonGz } from '../lib/ndjson.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { MemoryBucket } from '../testing/memory-bucket.ts';
import { Readable } from 'node:stream';
import {
  BACKFILL_LIMIT_MS,
  RAW_RUN_REPORT,
  RawBackfillEntrySchema,
  RawProgressSchema,
  RawRunReportSchema,
  contiguousRun,
  rawChecksFile,
  rawReadCycles,
  rawRowsFile,
  readRawForCommittees,
  rowsFromReads,
  selectLatestAmendments,
  stopOnSigterm,
  writesOneRowPerContribution,
} from './raw.ts';
import type { RawRead, RawReadInputs } from './raw.ts';
import type { BuiltRow } from './raw-testing.ts';
import {
  AIPAC_2026,
  AIPAC_PAC,
  FIXTURE_FILER,
  FIXTURE_RECIPIENT,
  JOSH_FOR_JERSEY,
  MAPPING,
  NORPAC,
  NORPAC_2026,
  RAW_NOW,
  builtFiling,
  fixtureFiling,
  rawContext,
  rawInputs,
  rawRead,
} from './raw-testing.ts';
import { RawCheckLineSchema } from './types.ts';
import type { FilingHeader } from '../sources/fec-raw/header.ts';
import type { BMoneyReceipt, RawCheckLine } from './types.ts';
import { BMoneyReceiptSchema } from '@citizenrun/shared/kinds';
import type { z } from 'zod';

function okRead(value: RawRead | { error: string }): RawRead {
  if ('error' in value) throw new Error(`read failed: ${value.error}`);
  return value;
}

async function stageFile<T>(
  bucket: MemoryBucket,
  name: string,
  schema: z.ZodType<T>,
): Promise<T[]> {
  const bytes = await bucket.getBytes(
    bucketKeys.stageOut('s07-money-raw', 'US', `${name}.ndjson.gz`),
  );
  if (bytes === null) return [];
  const out: T[] = [];
  for await (const row of readNdjsonGz(Readable.from([Buffer.from(bytes)]), schema)) out.push(row);
  return out;
}

const rowsOf = (bucket: MemoryBucket, cycle: number): Promise<BMoneyReceipt[]> =>
  stageFile(bucket, rawRowsFile(cycle), BMoneyReceiptSchema);
const checksOf = (bucket: MemoryBucket, cycle: number): Promise<RawCheckLine[]> =>
  stageFile(bucket, rawChecksFile(cycle), RawCheckLineSchema);

async function reportOf(bucket: MemoryBucket) {
  return bucket.getJson(
    bucketKeys.stageOut('s07-money-raw', 'US', RAW_RUN_REPORT),
    RawRunReportSchema,
  );
}

/** A made-up filing of AIPAC PAC that carries the cycle from its first day to 2026-08-31 with no rows. */
const BRIDGE = 1;

function header(fileNumber: number, from: string, through: string): FilingHeader {
  return {
    fileNumber,
    version: '8.5',
    form: 'F3XN',
    amendment: 'N',
    reportType: 'M2',
    coverageFrom: from,
    coverageThrough: through,
    amendsFileNumber: null,
  };
}

describe('readRawForCommittees on whole filings', () => {
  it("AIPAC PAC's 2032495 splits into own and earmark rows and reconciles to its own line 23", async () => {
    const bucket = createMemoryBucket();
    const posted = new Map([
      [2032495, await fixtureFiling(AIPAC_PAC, 2032495)],
      [
        BRIDGE,
        builtFiling({
          committee: AIPAC_PAC,
          from: '20250101',
          through: '20260831',
          line23: '',
          rows: [],
        }),
      ],
    ]);
    const { ctx, requests } = await rawContext(bucket, posted);
    const inputs = rawInputs({
      selection: [
        { committeeId: AIPAC_PAC, cycle: 2026, basis: ['bulk_earmark_text'], topicListed: false },
      ],
      bulkFileNumbers: new Map([[AIPAC_PAC, [BRIDGE, 2032495]]]),
    });
    await readRawForCommittees(ctx, inputs, {
      committee: null,
      backfill: false,
      elapsedMs: () => 0,
    });

    const [line] = await checksOf(bucket, 2026);
    expect(line?.outcome).toBe('reconciled');
    const check = line?.checks.find((entry) => entry.fileNumber === 2032495);
    expect(check).toMatchObject({ line23Cents: 396_284_914, rowsCents: 396_284_914 });
    expect((check?.ownCents ?? 0) + (check?.earmarkCents ?? 0)).toBe(check?.line23Cents);
    expect(check?.ownCents).toBeGreaterThan(0);
    expect(check?.earmarkCents).toBeGreaterThan(0);
    expect(line).toMatchObject({
      through: '2026-09-30',
      gapAfter: null,
      fileNumbers: [BRIDGE, 2032495],
    });

    const rows = await rowsOf(bucket, 2026);
    const direct = rows.filter((row) => row.channel === 'direct');
    const earmarked = rows.filter((row) => row.channel === 'earmarked_through');
    expect(direct.length).toBeGreaterThan(0);
    expect(earmarked.length).toBeGreaterThan(0);
    expect(
      rows.every((row) => row.filer_status === 'reconciled' && row.built_from === 'raw_filing'),
    ).toBe(true);
    expect(direct.every((row) => !row.earmark_text && !row.small_group)).toBe(true);
    expect(earmarked.every((row) => row.earmark_text)).toBe(true);
    // Josh for Jersey's own row in this filing: $5,000 on 2026-09-25.
    expect(direct.find((row) => row.recipient_committee_id === JOSH_FOR_JERSEY)).toMatchObject({
      gross_cents: 500_000,
      amount_net_cents: 500_000,
      source_files: [2032495],
      source_url: `https://docquery.fec.gov/cgi-bin/forms/${AIPAC_PAC}/2032495/`,
      through: '2026-09-30',
      checked_at: RAW_NOW,
    });
    // Each posted file was asked for once, and none is left in the raw prefix.
    expect(requests().filter((url) => url.includes('/dcdev/posted/'))).toHaveLength(2);
    expect(bucket.keys().filter((key) => key.startsWith('raw/'))).toEqual([]);
  });

  it('a filing whose rows miss line 23 by one cent makes the committee unreconciled and writes no row', async () => {
    const bucket = createMemoryBucket();
    const posted = new Map([
      [
        11,
        builtFiling({
          from: '20250101',
          through: '20250630',
          line23: '10000.00',
          rows: [{ amount: '9999.99', date: '20250301' }],
        }),
      ],
    ]);
    const { ctx } = await rawContext(bucket, posted);
    await readRawForCommittees(
      ctx,
      rawInputs({
        selection: [
          { committeeId: FIXTURE_FILER, cycle: 2026, basis: ['line23_gap'], topicListed: false },
        ],
        bulkFileNumbers: new Map([[FIXTURE_FILER, [11]]]),
      }),
      { committee: null, backfill: false, elapsedMs: () => 0 },
    );
    const [line] = await checksOf(bucket, 2026);
    expect(line).toMatchObject({ committeeId: FIXTURE_FILER, outcome: 'unreconciled' });
    expect(line?.checks[0]).toMatchObject({ line23Cents: 1_000_000, rowsCents: 999_999 });
    expect(await rowsOf(bucket, 2026)).toEqual([]);
    expect((await reportOf(bucket))?.unreconciled).toEqual([
      { committee_id: FIXTURE_FILER, cycle: 2026 },
    ]);

    // A recorded tolerance of 1 basis point for the filer and cycle covers the cent.
    const again = createMemoryBucket();
    const second = await rawContext(again, posted);
    await readRawForCommittees(
      second.ctx,
      rawInputs({
        selection: [
          { committeeId: FIXTURE_FILER, cycle: 2026, basis: ['line23_gap'], topicListed: false },
        ],
        bulkFileNumbers: new Map([[FIXTURE_FILER, [11]]]),
        tolerances: [
          {
            entity: `fec:${FIXTURE_FILER}`,
            cycle: 2026,
            tolerance_bp: 1,
            decided_on: '2026-12-01',
          },
        ],
      }),
      { committee: null, backfill: false, elapsedMs: () => 0 },
    );
    expect((await checksOf(again, 2026))[0]?.outcome).toBe('reconciled');
    expect(await rowsOf(again, 2026)).toHaveLength(1);
  });

  it('a topic-listed committee is read like a conduit and counted in the run report', async () => {
    const bucket = createMemoryBucket();
    const posted = new Map([
      [
        12,
        builtFiling({
          from: '20250101',
          through: '20250630',
          line23: '10000.00',
          rows: [{ amount: '10000.00', date: '20250301' }],
        }),
      ],
    ]);
    const { ctx } = await rawContext(bucket, posted);
    await readRawForCommittees(
      ctx,
      rawInputs({
        selection: [{ committeeId: FIXTURE_FILER, cycle: 2026, basis: [], topicListed: true }],
        bulkFileNumbers: new Map([[FIXTURE_FILER, [12]]]),
      }),
      { committee: null, backfill: false, elapsedMs: () => 0 },
    );
    const [line] = await checksOf(bucket, 2026);
    expect(line).toMatchObject({
      committeeId: FIXTURE_FILER,
      outcome: 'reconciled',
      fileNumbers: [12],
    });
    expect(await rowsOf(bucket, 2026)).toHaveLength(1);
    expect((await reportOf(bucket))?.counts).toMatchObject({
      committees_selected: 1,
      reconciled: 1,
      topic_listed: 1,
    });
  });

  it('a coverage gap stops rows at the gap and reports it', async () => {
    const bucket = createMemoryBucket();
    const posted = new Map<number, Uint8Array>();
    for (const n of NORPAC_2026) posted.set(n, await fixtureFiling(NORPAC, n));
    const { ctx } = await rawContext(bucket, posted);
    await readRawForCommittees(
      ctx,
      rawInputs({
        selection: [
          { committeeId: NORPAC, cycle: 2026, basis: ['bulk_earmark_text'], topicListed: false },
        ],
        bulkFileNumbers: new Map([[NORPAC, [...NORPAC_2026]]]),
      }),
      { committee: null, backfill: false, elapsedMs: () => 0 },
    );
    // The keyless list has no June 2025 monthly, so the run ends with the May monthly.
    const [line] = await checksOf(bucket, 2026);
    expect(line).toMatchObject({
      outcome: 'reconciled',
      through: '2025-04-30',
      gapAfter: '2025-04-30',
      fileNumbers: [1875407, 1879730, 1884008, 1892012],
    });
    expect(line?.checks.every((entry) => entry.rowsCents === entry.line23Cents)).toBe(true);
    const rows = await rowsOf(bucket, 2026);
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.through).toBe('2025-04-30');
      expect((row.source_files ?? []).every((n) => n <= 1892012)).toBe(true);
    }
    expect((await reportOf(bucket))?.gaps).toEqual([
      { committee_id: NORPAC, cycle: 2026, kind: 'gap', gap_after: '2025-04-30' },
    ]);
  });

  it('a run that does not start on 1 January of the odd year keeps nothing', async () => {
    const bucket = createMemoryBucket();
    const posted = new Map<number, Uint8Array>();
    for (const n of NORPAC_2026.filter((n) => n !== 1875407)) {
      posted.set(n, await fixtureFiling(NORPAC, n));
    }
    const { ctx } = await rawContext(bucket, posted);
    await readRawForCommittees(
      ctx,
      rawInputs({
        selection: [
          { committeeId: NORPAC, cycle: 2026, basis: ['bulk_earmark_text'], topicListed: false },
        ],
        bulkFileNumbers: new Map([[NORPAC, NORPAC_2026.filter((n) => n !== 1875407)]]),
      }),
      { committee: null, backfill: false, elapsedMs: () => 0 },
    );
    expect(await checksOf(bucket, 2026)).toEqual([
      expect.objectContaining({
        outcome: 'no_filings',
        checks: [],
        fileNumbers: [],
        gapAfter: null,
      }),
    ]);
    expect(await rowsOf(bucket, 2026)).toEqual([]);
    expect((await reportOf(bucket))?.gaps).toEqual([
      { committee_id: NORPAC, cycle: 2026, kind: 'missing_start', gap_after: null },
    ]);
  });

  it('no output file contains a transaction id; the private file holds them', async () => {
    const bucket = createMemoryBucket();
    const posted = new Map([
      [2032495, await fixtureFiling(AIPAC_PAC, 2032495)],
      [
        BRIDGE,
        builtFiling({
          committee: AIPAC_PAC,
          from: '20250101',
          through: '20260831',
          line23: '',
          rows: [],
        }),
      ],
    ]);
    const { ctx, events } = await rawContext(bucket, posted);
    await readRawForCommittees(
      ctx,
      rawInputs({
        selection: [
          { committeeId: AIPAC_PAC, cycle: 2026, basis: ['bulk_earmark_text'], topicListed: false },
        ],
        bulkFileNumbers: new Map([[AIPAC_PAC, [BRIDGE, 2032495]]]),
      }),
      { committee: null, backfill: false, elapsedMs: () => 0 },
    );
    const txnKey = bucketKeys.txnKey(2026, JOSH_FOR_JERSEY, AIPAC_PAC);
    let privateFiles = 0;
    for (const key of bucket.keys()) {
      const bytes = (await bucket.getBytes(key)) ?? new Uint8Array();
      const text = (key.endsWith('.gz') ? gunzipSync(bytes) : Buffer.from(bytes)).toString('utf8');
      if (key.startsWith('funding-private/txn/')) {
        privateFiles += 1;
        continue;
      }
      expect(text, key).not.toContain('FIXTURE-');
    }
    expect(privateFiles).toBeGreaterThan(0);
    const lines = gunzipSync((await bucket.getBytes(txnKey)) ?? new Uint8Array())
      .toString('utf8')
      .trim()
      .split('\n')
      .map(
        (line) =>
          JSON.parse(line) as { row_key: string; file_number: number; transaction_ids: string[] },
      );
    expect(lines).toEqual([
      {
        row_key: `fec:2026:${JOSH_FOR_JERSEY}:${AIPAC_PAC}:earmarked_through`,
        file_number: 2032495,
        transaction_ids: expect.arrayContaining([
          expect.stringMatching(/^FIXTURE-\d+$/),
        ]) as unknown,
        earmarks: expect.any(Array) as unknown,
      },
    ]);
    expect(lines[0]?.transaction_ids).toHaveLength(10);
    expect(JSON.stringify(events())).not.toContain('FIXTURE-');
  });
});

describe('the earmarks on the private lines', () => {
  const OTHER_RECIPIENT = 'C99999903';
  const rows: BuiltRow[] = [
    { amount: '1234.56', date: '20250302', earmark: true },
    { amount: '789.01', date: '20250407', earmark: true },
    { amount: '-789.01', date: '20250410', earmark: true },
    { amount: '2000.00', date: '20250501' },
    { amount: '321.09', date: '20250603', earmark: true, recipient: OTHER_RECIPIENT },
  ];
  const filing = (extra: typeof rows = []) =>
    builtFiling({
      from: '20250101',
      through: '20251231',
      line23: '3555.65',
      rows: [...rows, ...extra],
    });

  it('the private line carries earmarks with the date and amount of each positive earmark row and no void', () => {
    const read = okRead(
      rawRead(
        FIXTURE_FILER,
        2026,
        31,
        filing([{ amount: '55.55', date: '20250502', earmark: true, memo: true }]),
      ),
    );
    const { txn } = rowsFromReads([read], MAPPING, rawInputs(), RAW_NOW);
    expect(txn.map((line) => [line.rowKey, line.fileNumber, line.earmarks])).toEqual([
      [
        `fec:2026:${FIXTURE_RECIPIENT}:${FIXTURE_FILER}:earmarked_through`,
        31,
        [
          { date: '2025-03-02', amount_cents: 123_456 },
          { date: '2025-04-07', amount_cents: 78_901 },
        ],
      ],
      [
        `fec:2026:${OTHER_RECIPIENT}:${FIXTURE_FILER}:earmarked_through`,
        31,
        [{ date: '2025-06-03', amount_cents: 32_109 }],
      ],
    ]);
  });

  it('no output outside funding-private/ holds an earmark amount and date pair', async () => {
    const bucket = createMemoryBucket();
    const { ctx, events } = await rawContext(bucket, new Map([[31, filing()]]));
    await readRawForCommittees(
      ctx,
      rawInputs({
        selection: [
          {
            committeeId: FIXTURE_FILER,
            cycle: 2026,
            basis: ['bulk_earmark_text'],
            topicListed: false,
          },
        ],
        bulkFileNumbers: new Map([[FIXTURE_FILER, [31]]]),
      }),
      { committee: null, backfill: false, elapsedMs: () => 0 },
    );
    const pairs = [
      ['2025-03-02', '123456'],
      ['2025-04-07', '78901'],
      ['2025-06-03', '32109'],
    ] as const;
    const privateKey = bucketKeys.txnKey(2026, FIXTURE_RECIPIENT, FIXTURE_FILER);
    const privateLines = gunzipSync((await bucket.getBytes(privateKey)) ?? new Uint8Array())
      .toString('utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { earmarks: unknown });
    expect(privateLines.map((line) => line.earmarks)).toEqual([
      [
        { date: '2025-03-02', amount_cents: 123_456 },
        { date: '2025-04-07', amount_cents: 78_901 },
      ],
    ]);
    let others = 0;
    for (const key of bucket.keys()) {
      if (key.startsWith('funding-private/')) continue;
      others += 1;
      const bytes = (await bucket.getBytes(key)) ?? new Uint8Array();
      const text = (key.endsWith('.gz') ? gunzipSync(bytes) : Buffer.from(bytes)).toString('utf8');
      for (const [date, cents] of pairs) {
        expect(text.includes(date) && text.includes(cents), key).toBe(false);
      }
    }
    expect(others).toBeGreaterThan(0);
    const logged = JSON.stringify(events());
    for (const [date] of pairs) expect(logged).not.toContain(date);
  });
});

describe('rowsFromReads on the fixture reads', () => {
  it('the 22-filing fixture set gives Josh for Jersey own $10,000.00 and earmarked $807,114.06 in 602 contributions (607 earmark rows less 5 voids)', async () => {
    const reads: RawRead[] = [];
    const empty: number[] = [];
    for (const n of AIPAC_2026) {
      const whole = n === 2032495 || n === 2037312;
      const read = rawRead(
        AIPAC_PAC,
        2026,
        n,
        await fixtureFiling(AIPAC_PAC, n),
        whole ? ['SB23', 'SA16'] : ['SB23'],
      );
      if ('error' in read) {
        // A cut file with no row to Josh for Jersey keeps only its summary line.
        expect(read.error).toBe('reader_no_rows');
        empty.push(n);
        continue;
      }
      reads.push(read);
    }
    expect(empty).toEqual([1881622, 1890842, 1896661, 2009101, 2014018]);
    const { rows } = rowsFromReads(
      reads,
      MAPPING,
      rawInputs({
        recipientLinks: (recipient) =>
          recipient === JOSH_FOR_JERSEY ? { recipientKind: 'campaign' } : null,
      }),
      RAW_NOW,
    );
    const josh = rows.filter((row) => row.recipient_committee_id === JOSH_FOR_JERSEY);
    expect(josh.map((row) => row.channel)).toEqual(['direct', 'earmarked_through']);
    expect(josh[0]).toMatchObject({
      source_key: `fec:2026:${JOSH_FOR_JERSEY}:${AIPAC_PAC}:direct`,
      amount_net_cents: 1_000_000,
      gross_cents: 1_000_000,
      count: 2,
      count_kind: 'contributions',
      earmark_text: false,
      source_files: [1970275, 2032495],
    });
    // The filings hold 607 earmark rows of $808,963.24 and 5 voids of $1,849.18: $807,114.06.
    // Four voids match an earlier contribution. The fifth, -$650.00 dated 2025-10-29 in 1956675,
    // has no +$650.00 row dated on or before it (the two are dated 2025-11-05 and 2026-03-31), so
    // by the matching rule it stays out of the net as voids_unloaded_cents on this row.
    const earmarked = josh[1];
    expect((earmarked?.amount_net_cents ?? 0) - (earmarked?.voids_unloaded_cents ?? 0)).toBe(
      80_711_406,
    );
    expect(earmarked).toMatchObject({
      source_key: `fec:2026:${JOSH_FOR_JERSEY}:${AIPAC_PAC}:earmarked_through`,
      amount_net_cents: 80_776_406,
      gross_cents: 80_896_324,
      voids_cents: 119_918,
      refunds_cents: 0,
      refund_source: null,
      voids_unloaded_cents: 65_000,
      count: 603,
      count_kind: 'contributions',
      small_group: false,
      earmark_text: true,
      recipient_kind: 'campaign',
      through: '2026-10-14',
      source_url: `https://docquery.fec.gov/cgi-bin/forms/${AIPAC_PAC}/2037312/`,
    });
    // No row for a recipient no link covers.
    expect(rows.every((row) => row.recipient_committee_id === JOSH_FOR_JERSEY)).toBe(true);
  });

  it('a $5,000 void in 2025 whose only matching contribution is in 2024 is netted in the 2023-24 row', () => {
    const r2024 = okRead(
      rawRead(
        FIXTURE_FILER,
        2024,
        21,
        builtFiling({
          from: '20230101',
          through: '20241231',
          line23: '7500.00',
          rows: [
            { amount: '5000.00', date: '20240501' },
            { amount: '2500.00', date: '20240601' },
          ],
        }),
      ),
    );
    const r2026 = okRead(
      rawRead(
        FIXTURE_FILER,
        2026,
        22,
        builtFiling({
          from: '20250101',
          through: '20250331',
          line23: '-5000.00',
          rows: [{ amount: '-5000.00', date: '20250310' }],
        }),
      ),
    );
    const { rows } = rowsFromReads([r2024, r2026], MAPPING, rawInputs(), RAW_NOW);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      cycle: 2024,
      channel: 'direct',
      gross_cents: 750_000,
      voids_cents: 500_000,
      amount_net_cents: 250_000,
      voids_unloaded_cents: 0,
      count: 1,
      source_files: [21, 22],
    });
    // Without 2023-24 loaded the void stays out of the net, on its own period's row.
    const alone = rowsFromReads([r2026], MAPPING, rawInputs({ loadedCycles: [2026] }), RAW_NOW);
    expect(alone.rows).toEqual([
      expect.objectContaining({
        cycle: 2026,
        gross_cents: 0,
        voids_cents: 0,
        voids_unloaded_cents: 500_000,
      }),
    ]);
  });

  it('NORPAC is a batch conduit; its row to Josh for Jersey has no count when no SA11AI row names the recipient, and $28,240 with two elections is not a small group because it exceeds $28,000', async () => {
    // NORPAC's own filings: fewer than 95% of its earmark rows are at or under $3,500.
    const norpac: RawRead[] = [];
    for (const n of NORPAC_2026)
      norpac.push(okRead(rawRead(NORPAC, 2026, n, await fixtureFiling(NORPAC, n))));
    const amounts = norpac.flatMap((read) =>
      read.read.rows.flatMap((row) =>
        row.type === 'SB23' && !row.memo && row.earmarkText && row.cents > 0 ? [row.cents] : [],
      ),
    );
    expect(writesOneRowPerContribution(amounts, 2026)).toBe(false);
    const fromNorpac = rowsFromReads(norpac, MAPPING, rawInputs(), RAW_NOW).rows;
    const earmarkedRows = fromNorpac.filter((row) => row.channel === 'earmarked_through');
    expect(earmarkedRows.length).toBeGreaterThan(0);
    // No SA11AI memo in these filings names a recipient, so no earmarked row has a count.
    expect(earmarkedRows.every((row) => row.count === null && row.count_kind === 'none')).toBe(
      true,
    );

    // The row of the worked example, in a made-up filing of the same shape: batch rows above the
    // limit, one row of $28,240 to the recipient, and itemised receipts that do not name it.
    const batch = (amount: string, through: string) =>
      okRead(
        rawRead(
          FIXTURE_FILER,
          2026,
          31,
          builtFiling({
            from: '20260901',
            through,
            line23: '0',
            rows: [
              { amount, date: '20260910', recipient: JOSH_FOR_JERSEY, earmark: true },
              { amount: '12000.00', date: '20260911', recipient: 'C99999903', earmark: true },
              { amount: '9000.00', date: '20260912', recipient: 'C99999904', earmark: true },
            ],
            line11ai: '200.00',
            sa11ai: [
              { amount: '100.00', memo: 'EARMARK OF FIXTURE PERSON FOR ANOTHER COMMITTEE' },
              { amount: '100.00', memo: 'EARMARK OF FIXTURE PERSON' },
            ],
          }).map((byte) => byte),
          ['SB23'],
        ),
      );
    const inputs = rawInputs({ recipientNames: new Map([[JOSH_FOR_JERSEY, 'JOSH FOR JERSEY']]) });
    const over = rowsFromReads([batch('28240.00', '20260930')], MAPPING, inputs, RAW_NOW).rows;
    expect(over.find((row) => row.recipient_committee_id === JOSH_FOR_JERSEY)).toMatchObject({
      amount_net_cents: 2_824_000,
      count: null,
      count_kind: 'none',
      small_group: false,
      source_files: [31],
    });
    const at = rowsFromReads([batch('28000.00', '20260930')], MAPPING, inputs, RAW_NOW).rows;
    expect(at.find((row) => row.recipient_committee_id === JOSH_FOR_JERSEY)).toMatchObject({
      small_group: true,
      amount_net_cents: null,
      count: null,
      count_kind: 'none',
      source_files: null,
      source_url: `https://www.fec.gov/data/committee/${FIXTURE_FILER}/?cycle=2026`,
    });
  });

  it('a batch conduit whose itemised receipts name the recipient counts them', () => {
    const read = okRead(
      rawRead(
        FIXTURE_FILER,
        2026,
        41,
        builtFiling({
          from: '20260901',
          through: '20260930',
          line23: '0',
          rows: [
            { amount: '30000.00', date: '20260910', recipient: FIXTURE_RECIPIENT, earmark: true },
            { amount: '9000.00', date: '20260912', recipient: 'C99999904', earmark: true },
          ],
          line11ai: '0',
          sa11ai: [
            ...Array.from({ length: 6 }, () => ({
              amount: '0',
              memo: 'EARMARK OF FIXTURE PERSON FOR FIXTURE RECIPIENT COMMITTEE',
            })),
            { amount: '0', memo: `EARMARKED FOR ${FIXTURE_RECIPIENT}` },
            { amount: '0', memo: 'EARMARK OF FIXTURE PERSON' },
          ],
        }),
        ['SB23'],
      ),
    );
    const { rows } = rowsFromReads(
      [read],
      MAPPING,
      rawInputs({ recipientNames: new Map([[FIXTURE_RECIPIENT, 'Fixture Recipient Committee']]) }),
      RAW_NOW,
    );
    expect(rows.find((row) => row.recipient_committee_id === FIXTURE_RECIPIENT)).toMatchObject({
      count: 7,
      count_kind: 'contributions',
      small_group: false,
    });
    // The other recipient is named by none: no count, and $9,000 is a small group.
    expect(rows.find((row) => row.recipient_committee_id === 'C99999904')).toMatchObject({
      small_group: true,
      count: null,
    });
  });

  it('an earmark row to a joint fundraising committee is a jfc row', () => {
    const read = okRead(
      rawRead(
        FIXTURE_FILER,
        2026,
        51,
        builtFiling({
          from: '20250101',
          through: '20250131',
          line23: '0',
          rows: Array.from({ length: 6 }, (_, i) => ({
            amount: '1000.00',
            date: `2025011${String(i)}`,
            recipient: FIXTURE_RECIPIENT,
            earmark: true,
          })),
        }),
        ['SB23'],
      ),
    );
    const { rows } = rowsFromReads(
      [read],
      MAPPING,
      rawInputs({ recipientLinks: () => ({ recipientKind: 'jfc' }) }),
      RAW_NOW,
    );
    expect(rows).toEqual([
      expect.objectContaining({
        channel: 'earmarked_through',
        recipient_kind: 'jfc',
        count: 6,
        amount_net_cents: 600_000,
      }),
    ]);
  });
});

describe('the backfill time limit, the stop request and the journal (rule 13)', () => {
  const C1 = 'C99999911';
  const C2 = 'C99999912';
  const C3 = 'C99999913';
  const C4 = 'C99999914';
  const FILE_OF = new Map([
    [C1, 101],
    [C2, 102],
    [C3, 103],
    [C4, 104],
  ]);

  /** A made-up filing of `committee` for January 2025 with one $1,000.00 contribution. */
  function january(committee: string): Uint8Array {
    return builtFiling({
      committee,
      from: '20250101',
      through: '20250131',
      line23: '1000.00',
      rows: [{ amount: '1000.00', date: '20250115' }],
    });
  }

  const posted = new Map([...FILE_OF].map(([committee, n]) => [n, january(committee)] as const));

  function backfillInputs(...ids: string[]): RawReadInputs {
    return rawInputs({
      selection: ids.map((committeeId) => ({
        committeeId,
        cycle: 2026,
        basis: ['line23_gap'],
        topicListed: false,
      })),
      bulkFileNumbers: new Map(ids.map((id) => [id, [FILE_OF.get(id) ?? 0]] as const)),
    });
  }

  /** OpenFEC's filing list: one F3XN per committee, filed in February 2025. */
  function openFec(url: URL) {
    if (url.hostname !== 'api.open.fec.gov') {
      return null;
    }
    const n = FILE_OF.get(url.searchParams.get('committee_id') ?? '');
    return {
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        pagination: { pages: 1 },
        results: n === undefined ? [] : [{ file_number: n, form_type: 'F3XN' }],
      }),
    };
  }

  const listing = (committee: string) =>
    `https://api.open.fec.gov/v1/filings/?committee_id=${committee}&cycle=2026&form_type=F3X&per_page=100&page=1`;
  const postedUrl = (n: number) => `https://docquery.fec.gov/dcdev/posted/${String(n)}.fec`;
  const fecRequests = (urls: readonly string[]) =>
    urls.filter((url) => url.includes('api.open.fec.gov') || url.includes('/dcdev/posted/'));

  async function progressOf(bucket: MemoryBucket) {
    return bucket.getJson(bucketKeys.fundingStateKey('raw-progress.json'), RawProgressSchema);
  }

  const journalKeys = (bucket: MemoryBucket) =>
    bucket.keys().filter((key) => key.startsWith(bucketKeys.rawBackfillPrefix()));
  const rawKeys = (bucket: MemoryBucket) =>
    bucket.keys().filter((key) => key.startsWith(bucketKeys.rawFecFilingsPrefix()));

  it('counts weekly reads in the same cycle and reaches current filings before older committees', async () => {
    const bucket = createMemoryBucket();
    const weekly = await rawContext(bucket, posted, { runId: 'weekly' });
    await readRawForCommittees(weekly.ctx, backfillInputs(C2), {
      committee: null,
      backfill: false,
      elapsedMs: () => 0,
    });
    expect(await progressOf(bucket)).toBeNull();
    const backfill = await rawContext(bucket, posted, {
      runId: 'backfill',
      other: openFec,
      fecApiKey: 'fixture-key',
    });
    const inputs = backfillInputs(C2, C3);
    const history = backfillInputs(C1, C2).selection.map((entry) => ({ ...entry, cycle: 2024 }));
    await readRawForCommittees(
      backfill.ctx,
      { ...inputs, selection: [...history, ...inputs.selection] },
      {
        committee: null,
        backfill: true,
        elapsedMs: () =>
          backfill.requests().some((url) => url.includes('/dcdev/posted/'))
            ? BACKFILL_LIMIT_MS + 1
            : 0,
      },
    );
    expect(fecRequests(backfill.requests())).toEqual([listing(C3), postedUrl(103)]);
    expect((await progressOf(bucket))?.cycles).toEqual({
      '2024': { done: [], pending: [C1, C2] },
      '2026': { done: [C2, C3], pending: [] },
    });
    expect((await rowsOf(bucket, 2026)).map((row) => row.committee_id)).toEqual([C2, C3]);
  });

  it('keeps an unfetched weekly committee pending when the backfill cannot start it', async () => {
    const bucket = createMemoryBucket();
    const weekly = await rawContext(bucket, new Map(), { runId: 'weekly' });
    await readRawForCommittees(weekly.ctx, backfillInputs(C1), {
      committee: null,
      backfill: false,
      elapsedMs: () => 0,
    });
    const backfill = await rawContext(bucket, posted, { runId: 'backfill' });
    await readRawForCommittees(backfill.ctx, backfillInputs(C1), {
      committee: null,
      backfill: true,
      elapsedMs: () => BACKFILL_LIMIT_MS + 1,
    });
    expect((await progressOf(bucket))?.cycles['2026']).toEqual({ done: [], pending: [C1] });
    expect(fecRequests(backfill.requests())).toEqual([]);
  });

  it('past its time limit a backfill asks OpenFEC and docquery for nothing more, then writes its output and place', async () => {
    const bucket = createMemoryBucket();
    const { ctx, requests, events } = await rawContext(bucket, posted, {
      other: openFec,
      fecApiKey: 'fixture-key',
    });
    const fetched = () => requests().filter((url) => url.includes('/dcdev/posted/')).length;
    // The limit passes once the second posted file is in, with two committees still to list.
    await readRawForCommittees(ctx, backfillInputs(C1, C2, C3, C4), {
      committee: null,
      backfill: true,
      elapsedMs: () => (fetched() >= 2 ? BACKFILL_LIMIT_MS + 1 : 1_000),
    });
    expect(fecRequests(requests())).toEqual([
      listing(C1),
      postedUrl(101),
      listing(C2),
      postedUrl(102),
    ]);
    const report = await reportOf(bucket);
    expect(report).toMatchObject({
      mode: 'backfill',
      stopped: 'time_limit',
      filing_list: { [C1]: 'api', [C2]: 'api' },
    });
    expect(report?.counts).toMatchObject({ reconciled: 2, not_reached: 2, filings_fetched: 2 });
    expect((await rowsOf(bucket, 2026)).map((row) => row.committee_id)).toEqual([C1, C2]);
    expect((await progressOf(bucket))?.cycles['2026']).toEqual({
      done: [C1, C2],
      pending: [C3, C4],
    });
    expect(events().find((event) => event.event === 'money.raw_done')).toMatchObject({
      stopped: 'time_limit',
      notReached: 2,
    });
    expect(journalKeys(bucket)).toEqual([]);
    expect(rawKeys(bucket)).toEqual([]);
  });

  it('a backfill stopped from outside keeps each committee it read, and the next run takes them without a request', async () => {
    const bucket = createMemoryBucket();
    // The process dies while the third committee is in flight: nothing after it runs.
    const dying: DataBucket = {
      ...bucket,
      getBytes(key) {
        if (key === bucketKeys.rawFecFiling(C3, 103)) {
          return Promise.reject(new Error('killed'));
        }
        return bucket.getBytes(key);
      },
    };
    const first = await rawContext(dying, posted, { runId: 'run-one' });
    await expect(
      readRawForCommittees(first.ctx, backfillInputs(C1, C2, C3), {
        committee: null,
        backfill: true,
        elapsedMs: () => 1_000,
      }),
    ).rejects.toThrow('killed');
    expect(fecRequests(first.requests())).toEqual([postedUrl(101), postedUrl(102)]);
    // No output and no place were written, but each committee read is in the journal with its
    // raw object kept.
    expect(await progressOf(bucket)).toBeNull();
    expect(await rowsOf(bucket, 2026)).toEqual([]);
    expect(journalKeys(bucket)).toEqual([
      bucketKeys.rawBackfillEntry(C1),
      bucketKeys.rawBackfillEntry(C2),
    ]);
    const entry = await bucket.getJson(bucketKeys.rawBackfillEntry(C1), RawBackfillEntrySchema);
    expect(entry).toMatchObject({
      committee_id: C1,
      run_id: 'run-one',
      filing_list: 'bulk_and_log',
      file_numbers: [101],
      cycles: [{ cycle: 2026, outcome: 'reconciled' }],
    });
    expect(entry?.cycles[0]?.rows).toHaveLength(1);
    expect(rawKeys(bucket)).toEqual([
      bucketKeys.rawFecFiling(C1, 101),
      bucketKeys.rawFecFiling(C2, 102),
    ]);

    const second = await rawContext(bucket, posted, { runId: 'run-two' });
    await readRawForCommittees(second.ctx, backfillInputs(C1, C2, C3), {
      committee: null,
      backfill: true,
      elapsedMs: () => 1_000,
    });
    // The two committees come from the journal; only the third is fetched.
    expect(fecRequests(second.requests())).toEqual([postedUrl(103)]);
    expect((await rowsOf(bucket, 2026)).map((row) => row.committee_id)).toEqual([C1, C2, C3]);
    expect((await checksOf(bucket, 2026)).map((line) => line.outcome)).toEqual([
      'reconciled',
      'reconciled',
      'reconciled',
    ]);
    expect((await progressOf(bucket))?.cycles['2026']).toEqual({
      done: [C1, C2, C3],
      pending: [],
    });
    const report = await reportOf(bucket);
    expect(report?.stopped).toBeNull();
    expect(report?.counts).toMatchObject({ reconciled: 3, filings_fetched: 1, not_reached: 0 });
    expect(second.events().find((event) => event.event === 'money.raw_done')).toMatchObject({
      resumed: 2,
      stopped: null,
    });
    // The output holds them now, so their entries and every raw object are gone.
    expect(journalKeys(bucket)).toEqual([]);
    expect(rawKeys(bucket)).toEqual([]);
  });

  it('a stop request ends a backfill as its time limit does: no more requests, and its output and place are written', async () => {
    const bucket = createMemoryBucket();
    const { ctx, requests } = await rawContext(bucket, posted);
    const stop = new AbortController();
    const fetched = () => requests().filter((url) => url.includes('/dcdev/posted/')).length;
    await readRawForCommittees(ctx, backfillInputs(C1, C2, C3), {
      committee: null,
      backfill: true,
      // The request arrives once the first posted file is in.
      elapsedMs: () => {
        if (fetched() >= 1) stop.abort();
        return 1_000;
      },
      signal: stop.signal,
    });
    expect(fecRequests(requests())).toEqual([postedUrl(101)]);
    expect((await reportOf(bucket))?.stopped).toBe('time_limit');
    const progress = await progressOf(bucket);
    expect(progress?.cycles['2026']).toEqual({ done: [C1], pending: [C2, C3] });
    expect(progress?.sessions.map((session) => session.reason)).toEqual(['time_limit']);
    expect(journalKeys(bucket)).toEqual([]);
  });

  it('a journal entry of a committee whose rows are already in the output is dropped with its raw object', async () => {
    const bucket = createMemoryBucket();
    const first = await rawContext(bucket, posted, { runId: 'run-one' });
    await readRawForCommittees(first.ctx, backfillInputs(C1), {
      committee: null,
      backfill: true,
      elapsedMs: () => 1_000,
    });
    // An entry left behind as by a run stopped after its output, and the object it read.
    const entry = {
      version: 1 as const,
      run_id: 'run-one',
      read_at: RAW_NOW,
      committee_id: C1,
      filing_list: 'bulk_and_log' as const,
      cycles: [],
      file_numbers: [101],
      raw_unfetched: [],
      faults: [],
      gaps: [],
      unreconciled: [],
    };
    await bucket.putJson(bucketKeys.rawBackfillEntry(C1), entry, RawBackfillEntrySchema);
    await bucket.putBytes(bucketKeys.rawFecFiling(C1, 101), january(C1), 'text/plain');
    const second = await rawContext(bucket, posted, { runId: 'run-two' });
    await readRawForCommittees(second.ctx, backfillInputs(C1, C2), {
      committee: null,
      backfill: true,
      elapsedMs: () => 1_000,
    });
    expect(fecRequests(second.requests())).toEqual([postedUrl(102)]);
    expect((await rowsOf(bucket, 2026)).map((row) => row.committee_id)).toEqual([C1, C2]);
    expect(journalKeys(bucket)).toEqual([]);
    expect(rawKeys(bucket)).toEqual([]);
  });
});

describe('stopOnSigterm', () => {
  it('turns the first SIGTERM into the stop request, and ends a process still running at the grace deadline', () => {
    vi.useFakeTimers();
    try {
      const target = new EventEmitter();
      const exit = vi.fn<(code: number) => void>();
      const { log, lines } = captureLogger();
      const term = stopOnSigterm(log, { graceMs: 1_000, exit, target });
      expect(term.signal.aborted).toBe(false);
      target.emit('SIGTERM');
      target.emit('SIGTERM');
      expect(term.signal.aborted).toBe(true);
      expect(lines.filter((line) => line.parsed.event === 'money.raw_stop_requested')).toHaveLength(
        1,
      );
      vi.advanceTimersByTime(999);
      expect(exit).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(exit).toHaveBeenCalledTimes(1);
      expect(exit).toHaveBeenCalledWith(143);
      term.dispose();
      expect(target.listenerCount('SIGTERM')).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('with no SIGTERM nothing is stopped and dispose removes the listener', () => {
    const target = new EventEmitter();
    const exit = vi.fn<(code: number) => void>();
    const term = stopOnSigterm(captureLogger().log, { exit, target });
    expect(target.listenerCount('SIGTERM')).toBe(1);
    term.dispose();
    expect(target.listenerCount('SIGTERM')).toBe(0);
    expect(term.signal.aborted).toBe(false);
    expect(exit).not.toHaveBeenCalled();
  });
});

describe('the pure rules', () => {
  it('selectLatestAmendments keeps the highest file number per coverage period', () => {
    const kept = selectLatestAmendments([
      header(10, '2025-01-01', '2025-01-31'),
      header(14, '2025-01-01', '2025-01-31'),
      header(12, '2025-02-01', '2025-02-28'),
      header(11, '2025-01-01', '2025-01-31'),
      { ...header(13, '2025-03-01', '2025-03-31'), coverageThrough: null },
    ]);
    expect(kept.map((filing) => filing.fileNumber)).toEqual([14, 12]);
  });

  it("AIPAC PAC's amended reports reduce to one filing per period", async () => {
    const headers: FilingHeader[] = [];
    for (const n of AIPAC_2026) {
      const read = rawRead(AIPAC_PAC, 2026, n, await fixtureFiling(AIPAC_PAC, n), []);
      if ('error' in read) throw new Error(read.error);
      headers.push(read.read.header);
    }
    // Two made-up earlier versions of the M2 and M4 reports, which the amendments replace.
    headers.push(
      header(1_877_998, '2025-01-01', '2025-01-31'),
      header(1_889_000, '2025-03-01', '2025-03-31'),
    );
    const kept = selectLatestAmendments(headers);
    expect(kept).toHaveLength(22);
    expect(kept.map((filing) => filing.fileNumber)).toContain(1890842);
    expect(kept.map((filing) => filing.fileNumber)).toContain(1903077);
    expect(contiguousRun(kept, 2026)).toEqual({ kept, gapAfter: null });
  });

  it('contiguousRun allows a next filing that starts the day after and stops at a later start', () => {
    const run = contiguousRun(
      [
        header(3, '2025-03-01', '2025-03-31'),
        header(1, '2025-01-01', '2025-01-31'),
        header(2, '2025-02-01', '2025-02-28'),
        header(4, '2025-05-01', '2025-05-31'),
      ],
      2026,
    );
    expect(run.kept.map((filing) => filing.fileNumber)).toEqual([1, 2, 3]);
    expect(run.gapAfter).toBe('2025-03-31');
    expect(contiguousRun([header(5, '2025-01-02', '2025-01-31')], 2026)).toEqual({
      kept: [],
      gapAfter: null,
    });
    expect(contiguousRun([], 2026)).toEqual({ kept: [], gapAfter: null });
  });

  it('writesOneRowPerContribution is true at 95% and false at 94.9%, null for a cycle missing from the limit table', () => {
    const at = (under: number, over: number) => [
      ...Array.from({ length: under }, () => 350_000),
      ...Array.from({ length: over }, () => 350_001),
    ];
    expect(writesOneRowPerContribution(at(950, 50), 2026)).toBe(true);
    expect(writesOneRowPerContribution(at(949, 51), 2026)).toBe(false);
    expect(writesOneRowPerContribution(at(19, 1), 2026)).toBe(true);
    // 2023-24's limit is $3,300.
    expect(writesOneRowPerContribution([330_000, 330_000], 2024)).toBe(true);
    expect(writesOneRowPerContribution([330_001], 2024)).toBe(false);
    expect(writesOneRowPerContribution(at(10, 0), 2030)).toBeNull();
  });

  it('reads the closed prior even-year cycle during January–April of an odd year', async () => {
    expect([...rawReadCycles('2026-12-31')]).toEqual([2026]);
    expect([...rawReadCycles('2027-01-01')]).toEqual([2028, 2026]);
    expect([...rawReadCycles('2027-03-15')]).toEqual([2028, 2026]);
    expect([...rawReadCycles('2027-04-30')]).toEqual([2028, 2026]);
    expect([...rawReadCycles('2027-05-01')]).toEqual([2028]);
    expect([...rawReadCycles('2028-01-15')]).toEqual([2028]);

    const committeeId = 'C99999921';
    const yearEnd = builtFiling({
      committee: committeeId,
      from: '20250101',
      through: '20261231',
      line23: '1000.00',
      rows: [{ amount: '1000.00', date: '20261215' }],
    });
    const posted = new Map([[201, yearEnd]]);

    const janBucket = createMemoryBucket();
    const jan = await rawContext(janBucket, posted, { runId: 'jan-2027' });
    await readRawForCommittees(
      { ...jan.ctx, today: '2027-01-15' },
      rawInputs({
        loadedCycles: [2026, 2028],
        selection: [{ committeeId, cycle: 2026, basis: ['line23_gap'], topicListed: false }],
        bulkFileNumbers: new Map([[committeeId, [201]]]),
      }),
      { committee: null, backfill: false, elapsedMs: () => 0 },
    );
    expect((await checksOf(janBucket, 2026)).map((c) => c.committeeId)).toEqual([committeeId]);
    expect(await rowsOf(janBucket, 2026)).toHaveLength(1);

    const mayBucket = createMemoryBucket();
    const may = await rawContext(mayBucket, posted, { runId: 'may-2027' });
    await readRawForCommittees(
      { ...may.ctx, today: '2027-05-01' },
      rawInputs({
        loadedCycles: [2026, 2028],
        selection: [{ committeeId, cycle: 2026, basis: ['line23_gap'], topicListed: false }],
        bulkFileNumbers: new Map([[committeeId, [201]]]),
      }),
      { committee: null, backfill: false, elapsedMs: () => 0 },
    );
    expect(await checksOf(mayBucket, 2026)).toEqual([]);
  });
});
