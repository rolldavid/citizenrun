import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { filingsRunContext, memoryBucket } from '../testing/filings.ts';
import { EDITION_RECORD_FILE, EditionRecordSchema } from './dataset.ts';
import {
  NH_CFS_EXPORT_URL,
  NH_CFS_HEADERS,
  NH_CFS_PAGE_URL,
  checkNhCfsHeader,
  csvHeader,
  nhCfsEdition,
  nhCfsRequestBody,
  nhCfsYears,
  storeNhCfsEdition,
} from './nh-cfs.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'nh-cfs');
const RECEIPTS = new Uint8Array(readFileSync(join(FIXTURES, 'nh-cfs-2024-TCON.csv')));
const SPENDING = new Uint8Array(readFileSync(join(FIXTURES, 'nh-cfs-2024-TEXP.csv')));
const AT = '2026-12-09T20:00:00.000Z';

function run(now = AT) {
  const bucket = memoryBucket();
  return { ctx: filingsRunContext({ bucket, now }), bucket };
}

describe('New Hampshire campaign finance exports', () => {
  it('asks for each filing year from 2016 with the body the downloads page sends', () => {
    expect(nhCfsYears('2026-12-09')).toEqual([
      2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026,
    ]);
    expect(nhCfsRequestBody(2024, 'TCON')).toEqual({
      type: 'CSV',
      filingYear: '2024',
      transactionTypeCode: 'TCON',
    });
    expect(nhCfsEdition(2022, 'TEXP')).toBe('2022-TEXP');
  });

  it('reads each fixture header as its code expects, and refuses another code, a page or a changed header', () => {
    expect(csvHeader(RECEIPTS)).toEqual(NH_CFS_HEADERS.TCON);
    expect(csvHeader(SPENDING)).toEqual(NH_CFS_HEADERS.TEXP);
    expect(checkNhCfsHeader(RECEIPTS, 'TCON')).toBe('ok');
    expect(checkNhCfsHeader(SPENDING, 'TEXP')).toBe('ok');
    expect(checkNhCfsHeader(RECEIPTS, 'TEXP')).toBe('header_changed');
    const html = new TextEncoder().encode('<HTML><HEAD><TITLE>Access Denied</TITLE>');
    expect(checkNhCfsHeader(html, 'TCON')).toBe('not_csv');
    const dropped = Buffer.from(RECEIPTS).toString('utf8').replace(',Timed Report', '');
    expect(checkNhCfsHeader(new TextEncoder().encode(dropped), 'TCON')).toBe('header_changed');
  });

  it('stores a fixture year as its edition, with its key, header and record', async () => {
    const { ctx } = run();
    const stored = await storeNhCfsEdition(ctx, {
      year: 2024,
      code: 'TCON',
      bytes: RECEIPTS,
      finalUrl: NH_CFS_EXPORT_URL,
      via: 'browser',
    });
    expect(stored).toMatchObject({
      result: 'saved',
      file: {
        key: 'datasets/nh-cfs/2024-TCON/export.csv',
        bytes: RECEIPTS.byteLength,
        contentType: 'text/csv',
        url: NH_CFS_EXPORT_URL,
        via: 'browser',
        capture: null,
        fetchedAt: AT,
      },
    });
    const body = await ctx.bucket.getBytes('datasets/nh-cfs/2024-TCON/export.csv');
    expect(csvHeader(body ?? new Uint8Array())).toEqual(NH_CFS_HEADERS.TCON);
    const record = await ctx.bucket.getJson(
      `datasets/nh-cfs/2024-TCON/${EDITION_RECORD_FILE}`,
      EditionRecordSchema,
    );
    expect(record).toMatchObject({
      dataset: 'nh-cfs',
      edition: '2024-TCON',
      downloaded_on: '2026-12-09',
      source_url: NH_CFS_PAGE_URL,
      seeded: false,
      files: [{ name: 'export.csv', url: NH_CFS_EXPORT_URL, bytes: RECEIPTS.byteLength }],
    });
  });

  it('a second identical export is unchanged and only confirms the record', async () => {
    const bucket = memoryBucket();
    const first = filingsRunContext({ bucket, now: AT });
    await storeNhCfsEdition(first, {
      year: 2024,
      code: 'TEXP',
      bytes: SPENDING,
      finalUrl: NH_CFS_EXPORT_URL,
      via: 'http',
    });
    const later = filingsRunContext({ bucket, now: '2026-12-16T20:00:00.000Z' });
    const again = await storeNhCfsEdition(later, {
      year: 2024,
      code: 'TEXP',
      bytes: SPENDING,
      finalUrl: NH_CFS_EXPORT_URL,
      via: 'http',
    });
    expect(again.result).toBe('unchanged');
    const record = await bucket.getJson(
      `datasets/nh-cfs/2024-TEXP/${EDITION_RECORD_FILE}`,
      EditionRecordSchema,
    );
    expect(record?.downloaded_on).toBe('2026-12-09');
    expect(record?.confirmed_on).toBe('2026-12-16');
  });

  it('a changed header stores nothing', async () => {
    const { ctx, bucket } = run();
    const stored = await storeNhCfsEdition(ctx, {
      year: 2024,
      code: 'TEXP',
      bytes: RECEIPTS,
      finalUrl: NH_CFS_EXPORT_URL,
      via: 'http',
    });
    expect(stored).toEqual({ result: 'error', reason: 'header_changed' });
    expect(bucket.keys()).toEqual([]);
  });
});
