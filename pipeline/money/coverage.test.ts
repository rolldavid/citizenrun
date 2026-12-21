import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  REPORT_TYPES,
  calendarCoverageEnd,
  ensureFilingHeaders,
  fillBuildHeaders,
  loadFilingHeaders,
  makeCoverageEnd,
  reportName,
} from './coverage.ts';
import { AIPAC_PAC, fixtureFiling, rawContext } from './raw-testing.ts';
import type { FilingHeaderEntry, FilingLogEntry } from './types.ts';

describe('the filing headers cache', () => {
  it('retains unreadable and untouched headers as pending while caching valid files', async () => {
    const bucket = createMemoryBucket();
    const { ctx, requests } = await rawContext(
      bucket,
      new Map([
        [2032495, await fixtureFiling(AIPAC_PAC, 2032495)],
        [2037312, Buffer.from('invalid')],
      ]),
    );
    const wanted = [2032495, 2037312, 2037313, 2037314, 2037315, 2037316].map((fileNumber) => ({
      committeeId: AIPAC_PAC,
      fileNumber,
      filedOn: null,
    }));
    const outcome = await fillBuildHeaders(ctx, wanted, 3);
    expect(outcome.read).toBe(1);
    expect(outcome.pending.sort()).toEqual([2037312, 2037313, 2037314, 2037315, 2037316]);
    expect(requests().filter((url) => url.includes('/dcdev/posted/'))).toHaveLength(3);
    expect(bucket.keys().filter((key) => key.startsWith('raw/'))).toEqual([]);
    const headers = await loadFilingHeaders(ctx, [2037312, 2032495, 2032495]);
    expect([...headers.keys()]).toEqual([2032495]);
    expect(makeCoverageEnd(headers, new Map())(2037312, '12G', 2026)).toBeNull();
  });

  it('rotates beyond failed priority requests and never HEADs the entire pending list', async () => {
    const bucket = createMemoryBucket();
    const { ctx, requests } = await rawContext(bucket, new Map());
    const wanted = Array.from({ length: 100 }, (_, index) => ({
      committeeId: AIPAC_PAC,
      fileNumber: 2032000 + index,
      filedOn: null,
    }));
    let checked = 0;
    const counted = {
      ...ctx,
      bucket: {
        ...ctx.bucket,
        head: (key: string) => {
          if (key.includes('/filing-headers/')) checked++;
          return bucket.head(key);
        },
      },
    };
    for (const today of ['2026-12-04', '2026-12-05']) {
      const result = await fillBuildHeaders({ ...counted, today }, wanted, 4);
      expect(result.read).toBe(0);
      expect(new Set(result.pending)).toEqual(new Set(wanted.map((w) => w.fileNumber)));
    }
    const urls = requests().filter((url) => url.includes('/dcdev/posted/'));
    expect(checked).toBe(8);
    expect(urls).toHaveLength(8);
    expect(urls.slice(0, 3)).toEqual(urls.slice(4, 7));
    expect(urls[3]).not.toEqual(urls[7]);
  });

  it('reads at most maxFetches headers, caches each once, deletes the raw object and leaves the rest pending', async () => {
    const bucket = createMemoryBucket();
    const posted = new Map([
      [2032495, await fixtureFiling(AIPAC_PAC, 2032495)],
      [2037312, await fixtureFiling(AIPAC_PAC, 2037312)],
    ]);
    const { ctx, requests } = await rawContext(bucket, posted);
    const wanted = [
      { committeeId: AIPAC_PAC, fileNumber: 2037312, filedOn: null },
      { committeeId: AIPAC_PAC, fileNumber: 2032495, filedOn: null },
    ];
    expect(await ensureFilingHeaders(ctx, wanted, { maxFetches: 1 })).toEqual({
      read: 1,
      pending: [2032495],
    });
    const headers = await loadFilingHeaders(ctx, [2037312, 2032495]);
    expect([...headers.keys()]).toEqual([2037312]);
    expect(headers.get(2037312)).toEqual({
      fileNumber: 2037312,
      committeeId: AIPAC_PAC,
      form: 'F3XN',
      reportCode: '12G',
      coverageFrom: '2026-10-01',
      coverageThrough: '2026-10-14',
      amends: null,
      readAt: '2026-12-04T12:00:00.000Z',
    });
    expect(bucket.keys().filter((key) => key.startsWith('raw/'))).toEqual([]);
    // A cached header is never read again.
    expect(await ensureFilingHeaders(ctx, wanted, { maxFetches: 5 })).toEqual({
      read: 1,
      pending: [],
    });
    expect(requests().filter((url) => url.includes('/dcdev/posted/'))).toEqual([
      'https://docquery.fec.gov/dcdev/posted/2037312.fec',
      'https://docquery.fec.gov/dcdev/posted/2032495.fec',
    ]);
    expect(bucket.keys()).toContain(bucketKeys.filingHeaderKey(2032495));
    // The 12G report's end comes from its header; the calendar has none for it.
    const end = makeCoverageEnd(await loadFilingHeaders(ctx, [2037312]), new Map());
    expect(end(2037312, '12G', 2026)).toBe('2026-10-14');
  });
});

describe('calendarCoverageEnd', () => {
  it('ends a monthly report on the last day of the month before, and the fixed periods on their days', () => {
    expect(calendarCoverageEnd('M2', 2026)).toBe('2026-01-31');
    expect(calendarCoverageEnd('M10', 2026)).toBe('2026-09-30');
    expect(calendarCoverageEnd('M12', 2025)).toBe('2025-11-30');
    expect(calendarCoverageEnd('M3', 2028)).toBe('2028-02-29');
    expect(calendarCoverageEnd('M3', 2026)).toBe('2026-02-28');
    expect(calendarCoverageEnd('Q1', 2027)).toBe('2027-03-31');
    expect(calendarCoverageEnd('Q2', 2027)).toBe('2027-06-30');
    expect(calendarCoverageEnd('Q3', 2026)).toBe('2026-09-30');
    expect(calendarCoverageEnd('MY', 2027)).toBe('2027-06-30');
    expect(calendarCoverageEnd('YE', 2025)).toBe('2025-12-31');
  });

  it('gives null for a report keyed to an election, a termination or an unknown code', () => {
    expect(calendarCoverageEnd('12G', 2026)).toBeNull();
    expect(calendarCoverageEnd('30G', 2026)).toBeNull();
    expect(calendarCoverageEnd('TER', 2026)).toBeNull();
    expect(calendarCoverageEnd('M1', 2026)).toBeNull();
    expect(calendarCoverageEnd('M13', 2026)).toBeNull();
    expect(calendarCoverageEnd('MYE', 2026)).toBeNull();
  });
});

describe('REPORT_TYPES', () => {
  it('names the FEC report types and classes each by its period rule', () => {
    expect(reportName('M10')).toBe('October monthly');
    expect(reportName('12G')).toBe('Pre-general');
    expect(reportName('ye')).toBe('Year end');
    expect(reportName('ZZZ')).toBeNull();
    expect(reportName(null)).toBeNull();
    expect(REPORT_TYPES['Q3']?.rule).toBe('quarter');
    expect(REPORT_TYPES['30G']?.rule).toBe('election');
    expect(REPORT_TYPES['TER']?.rule).toBe('termination');
    // Every calendar-fixed type has a calendar end; no election-keyed one has.
    for (const info of Object.values(REPORT_TYPES)) {
      const fixed = ['month', 'quarter', 'midyear', 'yearend'].includes(info.rule);
      expect(calendarCoverageEnd(info.code, 2026) !== null, info.code).toBe(fixed);
    }
  });
});

describe('makeCoverageEnd', () => {
  const header = (fileNumber: number, coverageThrough: string | null): FilingHeaderEntry => ({
    fileNumber,
    committeeId: 'C99999901',
    form: 'F3XN',
    reportCode: '12G',
    coverageFrom: '2026-10-01',
    coverageThrough,
    amends: null,
    readAt: '2026-12-04T12:00:00.000Z',
  });
  const logged = (fileNumber: number, coverageThrough: string | null): FilingLogEntry => ({
    committeeId: 'C99999901',
    fileNumber,
    form: 'F3XN',
    reportType: '12G',
    coverageFrom: '2026-10-01',
    coverageThrough,
    filedOn: '2026-10-22',
    seenAt: '2026-10-23T00:00:00.000Z',
  });

  it('prefers the header, then the log, then the calendar', () => {
    const end = makeCoverageEnd(
      new Map([
        [1, header(1, '2026-10-14')],
        [3, header(3, null)],
      ]),
      new Map([
        [1, logged(1, '2026-10-10')],
        [2, logged(2, '2026-10-12')],
        [3, logged(3, '2026-10-13')],
      ]),
    );
    expect(end(1, 'M10', 2026)).toBe('2026-10-14');
    expect(end(2, 'M10', 2026)).toBe('2026-10-12');
    expect(end(3, 'M10', 2026)).toBe('2026-10-13');
    expect(end(4, 'M10', 2026)).toBe('2026-09-30');
    expect(end(4, '12G', 2026)).toBeNull();
    expect(end(4, null, 2026)).toBeNull();
    expect(end(4, 'M10', null)).toBeNull();
  });
});
