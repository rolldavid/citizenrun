// The pure core of the raw-filing self-test (PIPE-spike-fec-selftest steps 1, 5 and 6).
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import { repoRoot } from '../../lib/paths.ts';
import { loadFecMapping } from '../../sources/fec-raw/mapping.ts';
import { readFiling } from '../../sources/fec-raw/reader.ts';
import type { FilingHeader } from '../../sources/fec-raw/reader.ts';
import {
  EARMARK_FORM,
  FIXTURE_CITY,
  FIXTURE_FIRST_NAME,
  FIXTURE_LAST_NAME,
  FIXTURE_STREET,
} from '../../sources/fec-raw/redact.ts';
import {
  FILINGS_COLUMNS,
  KNOWN_FIGURES,
  SELFTEST_COMMITTEES,
  bulkStoreFailure,
  cycleOf,
  dailyZipUrl,
  fallbackFor,
  filingsCsv,
  filingsRows,
  isRefusal,
  keepRead,
  knownFigures,
  postedFilingUrl,
  statusLabel,
} from './fec-selftest.ts';
import type { FilingOutcome, KeptFiling, SelftestTarget } from './fec-selftest.ts';

const SIX: SelftestTarget[] = SELFTEST_COMMITTEES.map((c) => ({ ...c, judged: true }));
const OVER: SelftestTarget = {
  committeeId: 'C99999901',
  cycles: [2026],
  lines: ['23'],
  judged: false,
};

function header(over: Partial<FilingHeader>): FilingHeader {
  return {
    fileNumber: 1,
    version: '8.5',
    form: 'F3XN',
    amendment: 'N',
    reportType: 'M10',
    coverageFrom: '2026-09-01',
    coverageThrough: '2026-09-30',
    amendsFileNumber: null,
    ...over,
  };
}

function read(
  committeeId: string,
  fileNumber: number,
  over: Partial<FilingHeader> = {},
  line23 = { summary: 1_000, rows: 1_000 },
  listedCycle = 2026,
): FilingOutcome {
  const kept: KeptFiling = {
    kind: 'read',
    header: header({ fileNumber, ...over }),
    checks: [
      {
        line: '23',
        summaryCents: line23.summary,
        rowsCents: line23.rows,
        differenceCents: line23.rows - line23.summary,
      },
      { line: '24', summaryCents: 0, rowsCents: 0, differenceCents: 0 },
    ],
    rows: { '23': 2, '24': 0 },
    ownCents: 400,
    earmarkedCents: line23.rows - 400,
  };
  return { committeeId, listedCycle, fileNumber, kept };
}

describe('the self-test core', () => {
  it('the latest amendment per coverage period is judged and the others are superseded', () => {
    const outcomes = [
      read('C00441949', 2_000_001, { amendment: 'N' }),
      read('C00441949', 2_000_005, { amendment: 'A', form: 'F3XA' }, { summary: 1_000, rows: 999 }),
      read('C00441949', 2_000_003, { amendment: 'A', form: 'F3XA' }),
      read('C00441949', 2_000_002, { coverageFrom: '2026-08-01', coverageThrough: '2026-08-31' }),
    ];
    const rows = filingsRows(SIX, outcomes);
    expect(rows.map((r) => [r.file_number, r.result, r.judged, r.line])).toEqual([
      [2_000_001, 'superseded', false, null],
      [2_000_002, 'equal', true, '23'],
      [2_000_003, 'superseded', false, null],
      [2_000_005, 'differs', true, '23'],
    ]);
    const latest = rows.find((r) => r.file_number === 2_000_005);
    expect(latest).toMatchObject({
      form: 'F3X',
      amendment: 'A',
      line_total_cents: 1_000,
      row_sum_cents: 999,
      difference_cents: -1,
      rows: 2,
    });
    // A superseded filing keeps its header and leaves the line fields empty.
    expect(rows[0]).toMatchObject({
      coverage_from: '2026-09-01',
      line_total_cents: null,
      row_sum_cents: null,
      difference_cents: null,
      rows: null,
    });
  });

  it('a filing belongs to the cycle of its coverage end', () => {
    expect(cycleOf('2025-01-31')).toBe(2026);
    expect(cycleOf('2026-12-31')).toBe(2026);
    expect(cycleOf('2024-12-31')).toBe(2024);
    expect(cycleOf('2023-06-30')).toBe(2024);
    // Listed in the 2026 files, covering December 2024: a 2024 filing.
    const late = read('C00797670', 1_900_001, {
      coverageFrom: '2024-12-01',
      coverageThrough: '2024-12-31',
    });
    // The same period in two cycles' lists is one period, judged once.
    const outcomes = [
      late,
      read(
        'C00797670',
        1_900_000,
        { coverageFrom: '2024-12-01', coverageThrough: '2024-12-31' },
        undefined,
        2024,
      ),
      read('C00441949', 1_900_002, { coverageFrom: '2024-12-01', coverageThrough: '2024-12-31' }),
    ];
    const rows = filingsRows(SIX, outcomes);
    expect(rows.map((r) => [r.committee_id, r.file_number, r.cycle, r.result, r.judged])).toEqual([
      ['C00797670', 1_900_000, 2024, 'superseded', false],
      ['C00797670', 1_900_001, 2024, 'equal', true],
      // C00441949 is tested in 2025-26 only: its 2024 filing is read and not judged.
      ['C00441949', 1_900_002, 2024, 'equal', false],
    ]);
    const figures = knownFigures(SIX, outcomes);
    expect(figures.find((f) => f.committee_id === 'C00797670' && f.cycle === 2024)).toMatchObject({
      found_cents: 1_000,
      found_filings: 1,
      found_own_cents: 400,
      found_earmarked_cents: 600,
    });
    expect(
      figures.find((f) => f.committee_id === 'C00797670' && f.cycle === 2026)?.found_cents,
    ).toBeNull();
  });

  it("the committees and known figures are the contract's", () => {
    expect(SELFTEST_COMMITTEES).toEqual([
      { committeeId: 'C00797670', cycles: [2024, 2026], lines: ['23'] },
      { committeeId: 'C00441949', cycles: [2026], lines: ['23'] },
      { committeeId: 'C00247403', cycles: [2026], lines: ['23'] },
      { committeeId: 'C00004036', cycles: [2026], lines: ['23'] },
      { committeeId: 'C00799031', cycles: [2026], lines: ['23', '24'] },
      { committeeId: 'C00710848', cycles: [2026], lines: ['24'] },
    ]);
    expect(KNOWN_FIGURES).toEqual([
      {
        committeeId: 'C00797670',
        cycle: 2026,
        totalCents: 5328952953,
        filings: 22,
        ownCents: 307100000,
        earmarkedCents: 5021852953,
      },
      {
        committeeId: 'C00797670',
        cycle: 2024,
        totalCents: 5369947491,
        filings: null,
        ownCents: 350450000,
        earmarkedCents: 5019497500,
      },
      {
        committeeId: 'C00441949',
        cycle: 2026,
        totalCents: 896511643,
        filings: 22,
        ownCents: null,
        earmarkedCents: null,
      },
      {
        committeeId: 'C00247403',
        cycle: 2026,
        totalCents: 269577069,
        filings: 22,
        ownCents: 8783200,
        earmarkedCents: 260793869,
      },
      {
        committeeId: 'C00004036',
        cycle: 2026,
        totalCents: 1119518557,
        filings: null,
        ownCents: null,
        earmarkedCents: null,
      },
    ]);
    // Own and earmarked add up to the 2025-26 totals; the 2023-24 split is the review's, nine cents apart.
    const [aipac26, aipac24, , norpac] = KNOWN_FIGURES;
    expect((aipac26?.ownCents ?? 0) + (aipac26?.earmarkedCents ?? 0)).toBe(aipac26?.totalCents);
    expect((norpac?.ownCents ?? 0) + (norpac?.earmarkedCents ?? 0)).toBe(norpac?.totalCents);
    expect(
      (aipac24?.ownCents ?? 0) + (aipac24?.earmarkedCents ?? 0) - (aipac24?.totalCents ?? 0),
    ).toBe(9);
  });

  it('filings.csv has exactly the listed columns and no name, memo or transaction id', async () => {
    const dir = join(repoRoot(), 'pipeline', 'sources', 'fec-raw', '__fixtures__');
    const mapping = loadFecMapping(repoRoot());
    const outcomes: FilingOutcome[] = [];
    for (const name of (await readdir(dir)).filter((n) => n.endsWith('.redacted.fec'))) {
      const [committeeId = '', number = ''] = name.replace('.redacted.fec', '').split('_');
      const target = SIX.find((t) => t.committeeId === committeeId);
      if (target === undefined) continue;
      const fileNumber = Number(number);
      const bytes = await readFile(join(dir, name));
      const result = readFiling(bytes, mapping, {
        fileNumber,
        lines: target.lines.map((line) => (line === '23' ? 'SB23' : 'SE')),
      });
      outcomes.push({ committeeId, listedCycle: 2026, fileNumber, kept: keepRead(result) });
    }
    expect(outcomes).toHaveLength(7);
    const csv = filingsCsv(filingsRows(SIX, outcomes));
    const lines = csv.split('\n');
    expect(lines[0]).toBe(FILINGS_COLUMNS.join(','));
    expect(FILINGS_COLUMNS).toEqual([
      'committee_id',
      'cycle',
      'file_number',
      'form',
      'amendment',
      'coverage_from',
      'coverage_through',
      'report_type',
      'line',
      'line_total_cents',
      'row_sum_cents',
      'difference_cents',
      'rows',
      'result',
      'judged',
    ]);
    const records: string[][] = parse(csv, { skip_empty_lines: true });
    for (const record of records) {
      expect(record).toHaveLength(FILINGS_COLUMNS.length);
    }
    // Every period filing of the fixtures is read, and its rows equal its line to the cent.
    const body = records.slice(1);
    expect(body.filter((r) => r[13] === 'equal')).toHaveLength(7);
    expect(body.filter((r) => r[13] === 'not_f3x')).toHaveLength(1);
    const tokens = [
      FIXTURE_LAST_NAME,
      FIXTURE_FIRST_NAME,
      FIXTURE_STREET,
      FIXTURE_CITY,
      EARMARK_FORM,
      'FIXTURE-',
      'EARMARK',
    ];
    for (const cellText of body.flat()) {
      for (const token of tokens) {
        expect(cellText.toUpperCase()).not.toContain(token.toUpperCase());
      }
      // Only ids, numbers, dates, codes and the result words appear.
      expect(cellText).toMatch(
        /^(|C\d{8}|-?\d+|\d{4}-\d{2}-\d{2}|[A-Z0-9]{1,4}|[a-z0-9_:]+|true|false)$/,
      );
    }
  });

  it('the over-itemised committee is never judged', () => {
    const outcomes: FilingOutcome[] = [
      read('C99999901', 1_999_901),
      read('C99999901', 1_999_902, {}, { summary: 5, rows: 9 }),
      {
        committeeId: 'C99999901',
        listedCycle: 2026,
        fileNumber: 1_999_903,
        kept: fallbackFor(null),
      },
      {
        committeeId: 'C99999901',
        listedCycle: 2026,
        fileNumber: 1_999_904,
        kept: { kind: 'parser_error', reason: 'amount_format' },
      },
      read('C00247403', 1_918_206),
    ];
    const rows = filingsRows([...SIX, OVER], outcomes);
    expect(rows.filter((r) => r.committee_id === 'C99999901').map((r) => r.judged)).toEqual([
      false,
      false,
      false,
      false,
    ]);
    expect(rows.find((r) => r.file_number === 1_999_902)?.result).toBe('differs');
    expect(rows.find((r) => r.file_number === 1_999_904)?.result).toBe(
      'parser_error:amount_format',
    );
    expect(rows.find((r) => r.file_number === 1_918_206)?.judged).toBe(true);
    // Rows follow the committees' order: the six first, the over-itemised committee last.
    expect(rows.at(-1)?.committee_id).toBe('C99999901');
    expect(rows[0]?.committee_id).toBe('C00247403');
  });

  it('refusals, fallbacks and the posted address', () => {
    expect(postedFilingUrl(2_032_495)).toBe('https://docquery.fec.gov/dcdev/posted/2032495.fec');
    expect(dailyZipUrl('2026-10-20')).toBe(
      'https://www.fec.gov/files/bulk-downloads/electronic/20261020.zip',
    );
    expect(isRefusal({ kind: 'challenge', status: 403 })).toBe(true);
    expect(isRefusal({ kind: 'error', status: 403, reason: 'http_status' })).toBe(true);
    expect(isRefusal({ kind: 'disallowed', reason: 'blocked_host' })).toBe(true);
    expect(isRefusal({ kind: 'disallowed', reason: 'daily_cap' })).toBe(false);
    expect(isRefusal({ kind: 'error', status: 404, reason: 'http_status' })).toBe(false);
    expect(fallbackFor('2026-10-20')).toEqual({
      kind: 'refused',
      fallback: 'daily_zip',
      date: '2026-10-20',
    });
    expect(fallbackFor(null)).toEqual({ kind: 'refused', fallback: 'local_fetch', date: null });
    // A refused or unfetched filing of the six stays judged, so the pass rule reads it as open.
    const rows = filingsRows(SIX, [
      { committeeId: 'C00004036', listedCycle: 2026, fileNumber: 3, kept: fallbackFor(null) },
      {
        committeeId: 'C00004036',
        listedCycle: 2026,
        fileNumber: 4,
        kept: { kind: 'not_fetched', reason: 'daily_cap' },
      },
    ]);
    expect(rows.map((r) => [r.result, r.judged, r.line])).toEqual([
      ['refused', true, null],
      ['not_fetched', true, null],
    ]);
  });
  it('each answer is counted by its status, with the reason of a refused body', () => {
    expect(statusLabel({ kind: 'error', status: 404, reason: 'http_status' })).toBe('404');
    expect(statusLabel({ kind: 'error', status: 200, reason: 'too_large' })).toBe('200:too_large');
    expect(statusLabel({ kind: 'error', status: null, reason: 'network' })).toBe('error:network');
    expect(statusLabel({ kind: 'challenge', status: 403 })).toBe('403');
    expect(statusLabel({ kind: 'disallowed', reason: 'daily_cap' })).toBe('disallowed:daily_cap');
    expect(statusLabel({ kind: 'not_modified', finalUrl: 'https://www.fec.gov/' })).toBe('304');
  });
});

describe('bulkStoreFailure', () => {
  it('names a timeout or an abort while a bulk file streams store_timeout', () => {
    expect(bulkStoreFailure(new DOMException('timed out', 'TimeoutError'))).toBe('store_timeout');
    expect(bulkStoreFailure(new DOMException('aborted', 'AbortError'))).toBe('store_timeout');
  });

  it('names a store answer or a broken connection store_error', () => {
    const answered = Object.assign(new Error('slow down'), { $metadata: { httpStatusCode: 503 } });
    const reset = Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
    const closed = Object.assign(new Error('closed'), { code: 'ERR_STREAM_PREMATURE_CLOSE' });
    expect(bulkStoreFailure(answered)).toBe('store_error');
    expect(bulkStoreFailure(reset)).toBe('store_error');
    expect(bulkStoreFailure(closed)).toBe('store_error');
  });

  it('leaves every other error to end the run', () => {
    expect(bulkStoreFailure(new Error('a reader fault'))).toBeNull();
    expect(bulkStoreFailure(Object.assign(new Error('no file'), { code: 'ENOENT' }))).toBeNull();
    expect(bulkStoreFailure('TimeoutError')).toBeNull();
  });
});
