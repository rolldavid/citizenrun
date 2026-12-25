import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { writeXlsx } from '../lib/xlsx.ts';
import { EDITION_RECORD_FILE, EditionRecordSchema } from './dataset.ts';
import { s01Sample, scriptedRun } from './dataset.fixtures.ts';
import {
  SCHOOL_FINANCE_DETAIL_HEADER,
  SCHOOL_REVENUE_COLUMNS,
  SCHOOL_SPENDING_COLUMNS,
  SchoolFinanceDetailHeaderError,
  SchoolFinanceDetailRowError,
  isSchoolSentinel,
  parseSchoolThousands,
  readSchoolFinanceDetail,
  readSchoolFinanceDetailFile,
} from './nces-f33-detail.ts';
import {
  SCHOOL_FINANCE_DATASET,
  SCHOOL_FINANCE_EDITION,
  SCHOOL_FINANCE_FILE,
  SCHOOL_FINANCE_SHEET,
  SCHOOL_FINANCE_URL,
} from './school-finance.ts';

const SAMPLE = 'school-finance/elsec24t-first50.xlsx';
const CHECKED_AT = '2026-12-25T00:00:00.000Z';

type Cell = string | number | null;
type DetailRow = Partial<Record<(typeof SCHOOL_FINANCE_DETAIL_HEADER)[number], Cell>>;

function detailRow(values: DetailRow): Cell[] {
  return SCHOOL_FINANCE_DETAIL_HEADER.map((col) => values[col] ?? null);
}

async function makeWorkbook(
  rows: readonly Cell[][],
  header: readonly Cell[] = [...SCHOOL_FINANCE_DETAIL_HEADER],
  sheetName: string = SCHOOL_FINANCE_SHEET,
): Promise<Uint8Array> {
  return writeXlsx([{ name: sheetName, rows: [[...header], ...rows.map((r) => [...r])] }]);
}

const readDetail = (bytes: Uint8Array) =>
  readSchoolFinanceDetailFile(Readable.from([Buffer.from(bytes)]), CHECKED_AT);

describe('nces-f33-detail: amount parsing and sentinel handling', () => {
  it('detects NCES/Census missing, N/A, suppressed, and negative sentinels', () => {
    for (const sentinel of [
      -1,
      -2,
      -9,
      '-1',
      '-2',
      '-9',
      'N',
      'n',
      'M',
      'NA',
      'N/A',
      '',
      null,
      undefined,
    ]) {
      expect(isSchoolSentinel(sentinel)).toBe(true);
      expect(parseSchoolThousands(sentinel)).toBeNull();
    }
    expect(parseSchoolThousands('-50')).toBeNull();
    expect(parseSchoolThousands('not-a-number')).toBeNull();
    expect(parseSchoolThousands(Number.NaN)).toBeNull();
    expect(parseSchoolThousands(Number.POSITIVE_INFINITY)).toBeNull();
  });

  it('converts integer and fractional thousands to exact dollars and cents without float drift', () => {
    expect(parseSchoolThousands(263942)).toEqual({
      thousands: 263_942,
      dollars: 263_942_000,
      cents: 26_394_200_000,
      printed: '263942',
    });
    expect(parseSchoolThousands('2,500')).toEqual({
      thousands: 2500,
      dollars: 2_500_000,
      cents: 250_000_000,
      printed: '2,500',
    });
    // Values like 0.29 and 1.15 can drift under IEEE-754 float multiplication (0.29 * 100000).
    expect(parseSchoolThousands('0.29')).toEqual({
      thousands: 0.29,
      dollars: 290,
      cents: 29_000,
      printed: '0.29',
    });
    expect(parseSchoolThousands('1.15')).toEqual({
      thousands: 1.15,
      dollars: 1150,
      cents: 115_000,
      printed: '1.15',
    });
    expect(parseSchoolThousands('56.5')).toEqual({
      thousands: 56.5,
      dollars: 56_500,
      cents: 5_650_000,
      printed: '56.5',
    });
    expect(parseSchoolThousands('123456.789')).toEqual({
      thousands: 123_456.789,
      dollars: 123_456_789,
      cents: 12_345_678_900,
      printed: '123456.789',
    });
    expect(parseSchoolThousands(0)).toEqual({
      thousands: 0,
      dollars: 0,
      cents: 0,
      printed: '0',
    });
  });
});

describe('nces-f33-detail: real F-33 workbook sample', () => {
  it('reads all 10 spending functions, 6 revenue columns, and debt from elsec24t-first50.xlsx', async () => {
    const result = await readDetail(await s01Sample(SAMPLE));
    expect(result.rows).toBe(50);
    expect(result.systems.size).toBe(50);
    expect(result.skippedRows).toBe(0);
    expect(Object.keys(SCHOOL_SPENDING_COLUMNS)).toHaveLength(10);
    expect(Object.keys(SCHOOL_REVENUE_COLUMNS)).toHaveLength(6);

    // Row 2: BALDWIN COUNTY SCHOOL DISTRICT (PID6 100191)
    const baldwin = result.systems.get('100191');
    expect(baldwin).toBeDefined();
    expect(baldwin).toMatchObject({
      pid6: '100191',
      fips: '01',
      ncesid: '0100270',
      name: 'BALDWIN COUNTY SCHOOL DISTRICT',
      year: 2024,
      enroll: 31_818,
      totalExpThousands: 617_631,
      totalExpCents: 61_763_100_000,
      totalRevThousands: 626_970,
      totalRevCents: 62_697_000_000,
      currentSpendingThousands: 464_771,
      debtOutThousands: 192_634,
      debtOutCents: 19_263_400_000,
      reconcilesExpenditure: true,
      reconcilesRevenue: true,
    });
    expect(baldwin?.spending.map((item) => [item.column, item.amountThousands])).toEqual([
      ['TCURINST', 263_942],
      ['TCURSPUP', 29_979],
      ['TCURSSTA', 18_332],
      ['TCURSGEN', 6_806],
      ['TCURSSCH', 27_091],
      ['TCURSOTH', 91_636],
      ['TCURONON', 26_985],
      ['TCAPOUT', 145_357],
      ['TPAYOTH', 396],
      ['TINTRST', 7_107],
    ]);
    expect(baldwin?.revenue.map((item) => [item.column, item.amountThousands])).toEqual([
      ['TFEDREV', 58_642],
      ['TSTREV', 287_000],
      ['TLOCREV', 281_328],
      ['LOCRPROP', 91_577],
      ['LOCRTAX', 91_870],
      ['LOCRCHAR', 15_569],
    ]);
    expect(baldwin?.spending[0]?.meta).toEqual({
      source_url: SCHOOL_FINANCE_URL,
      quote: 'PID6 100191, TCURINST 263942',
      confidence: 'medium',
      checked_at: CHECKED_AT,
    });

    // Row 3: ONEONTA CITY SCHOOL DISTRICT (PID6 100192) has DEBTOUT = 0, omitted from debt items
    const oneonta = result.systems.get('100192');
    expect(oneonta).toMatchObject({
      pid6: '100192',
      totalExpThousands: 19_788,
      totalRevThousands: 21_063,
      debtOutThousands: 0,
      reconcilesExpenditure: true,
      reconcilesRevenue: true,
    });
    expect(oneonta?.debt).toEqual([]);

    // Every single one of the 50 Alabama districts in the sample reconciles expenditure & revenue.
    const allReconcileExp = [...result.systems.values()].every((s) => s.reconcilesExpenditure);
    const allReconcileRev = [...result.systems.values()].every((s) => s.reconcilesRevenue);
    expect(allReconcileExp).toBe(true);
    expect(allReconcileRev).toBe(true);
    expect(result.spendingItems + result.revenueItems + result.debtItems).toBe(result.items.length);
  });
});

describe('nces-f33-detail: synthetic rows, sentinels, and errors', () => {
  it('skips sentinels (-1, -2, -9, N, blank) and zero values without failing the row', async () => {
    const bytes = await makeWorkbook([
      detailRow({
        STATE: '01',
        PID6: 990101,
        FIPST: 1,
        NAME: 'TEST UNIFIED SCHOOL DISTRICT',
        NCESID: 100999,
        YRDATA: 24,
        ENROLL: -2,
        TOTALREV: 1000,
        TFEDREV: 200,
        TSTREV: 500,
        TLOCREV: 300,
        LOCRPROP: -1,
        LOCRTAX: -2,
        LOCRCHAR: 'N',
        TOTALEXP: 950,
        TCURSPND: 800,
        TCURINST: 500,
        TCURSPUP: 100,
        TCURSSTA: 0,
        TCURSGEN: 50,
        TCURSSCH: 50,
        TCURSOTH: 100,
        TCURONON: -9,
        TCAPOUT: 150,
        TPAYOTH: '',
        TINTRST: null,
        DEBTOUT: '450.5',
      }),
      // Row with invalid YRDATA is skipped cleanly
      detailRow({
        PID6: '990102',
        YRDATA: 'FY',
        TOTALEXP: 500,
        TCURINST: 500,
      }),
      // Empty row is ignored
      detailRow({}),
    ]);

    const result = await readDetail(bytes);
    expect(result.rows).toBe(2);
    expect(result.skippedRows).toBe(1);
    expect(result.systems.size).toBe(1);

    const sys = result.systems.get('990101');
    expect(sys).toBeDefined();
    expect(sys?.fips).toBe('01');
    expect(sys?.ncesid).toBe('0100999');
    expect(sys?.enroll).toBeNull();
    expect(sys?.reconcilesExpenditure).toBe(true);
    expect(sys?.reconcilesRevenue).toBe(true);
    expect(sys?.spending.map((item) => item.column)).toEqual([
      'TCURINST',
      'TCURSPUP',
      'TCURSGEN',
      'TCURSSCH',
      'TCURSOTH',
      'TCAPOUT',
    ]);
    expect(sys?.revenue.map((item) => item.column)).toEqual(['TFEDREV', 'TSTREV', 'TLOCREV']);
    expect(sys?.debt).toHaveLength(1);
    expect(sys?.debt[0]).toMatchObject({
      column: 'DEBTOUT',
      amountThousands: 450.5,
      amountDollars: 450_500,
      amountCents: 45_050_000,
    });
    // Sentinels: LOCRPROP (-1), LOCRTAX (-2), LOCRCHAR (N), TCURONON (-9), TPAYOTH (''), TINTRST (null)
    expect(result.sentinelCells).toBe(6);
  });

  it('rejects missing sheets, missing required columns, and unreadable PID6', async () => {
    const wrongSheet = await makeWorkbook([], [...SCHOOL_FINANCE_DETAIL_HEADER], 'Sheet1');
    await expect(readDetail(wrongSheet)).rejects.toBeInstanceOf(SchoolFinanceDetailHeaderError);

    const missingCol = [...SCHOOL_FINANCE_DETAIL_HEADER].filter((c) => c !== 'TCURINST');
    await expect(readDetail(await makeWorkbook([], missingCol))).rejects.toBeInstanceOf(
      SchoolFinanceDetailHeaderError,
    );

    const badPid = await makeWorkbook([detailRow({ PID6: 'BADPID', YRDATA: 24 })]);
    await expect(readDetail(badPid)).rejects.toBeInstanceOf(SchoolFinanceDetailRowError);
  });

  it('caches reads per RunContext and returns null when no workbook is stored', async () => {
    const empty = scriptedRun(() => undefined);
    expect(await readSchoolFinanceDetail(empty.ctx)).toBeNull();
    expect(empty.fetcher.requests).toEqual([]);

    const stored = scriptedRun(() => undefined);
    const bytes = await s01Sample(SAMPLE);
    const key = bucketKeys.dataset(
      SCHOOL_FINANCE_DATASET,
      SCHOOL_FINANCE_EDITION,
      SCHOOL_FINANCE_FILE,
    );
    await stored.bucket.putBytes(key, bytes, 'application/octet-stream');
    await stored.bucket.putJson(
      bucketKeys.dataset(SCHOOL_FINANCE_DATASET, SCHOOL_FINANCE_EDITION, EDITION_RECORD_FILE),
      {
        dataset: SCHOOL_FINANCE_DATASET,
        edition: SCHOOL_FINANCE_EDITION,
        downloaded_on: '2026-12-20',
        source_url: SCHOOL_FINANCE_URL,
        seeded: false,
        files: [
          {
            name: SCHOOL_FINANCE_FILE,
            url: SCHOOL_FINANCE_URL,
            sha256: 'b'.repeat(64),
            bytes: bytes.byteLength,
            etag: null,
            last_modified: null,
          },
        ],
      },
      EditionRecordSchema,
    );

    const first = readSchoolFinanceDetail(stored.ctx);
    expect(readSchoolFinanceDetail(stored.ctx)).toBe(first);
    const read = await first;
    expect(read?.systems.size).toBe(50);
    expect(read?.systems.get('100191')?.spending[0]?.meta.checked_at).toBe(
      '2026-12-20T00:00:00.000Z',
    );
    expect(stored.fetcher.requests).toEqual([]);
  });
});
