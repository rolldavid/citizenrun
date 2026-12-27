import { describe, expect, it } from 'vitest';
import {
  KS_CLEARWATER_CEMETERY,
  KS_CLEARWATER_TERM_END,
  KS_CLEARWATER_TERM_START,
  clearwaterCemeteryRow,
  isWriteInSpellingVariant,
  parseClearwaterCemeteryResult,
} from './ks-clearwater-cemetery.ts';
import type { PdfItem } from './va.ts';

function line(y: number, left: string, right?: string): PdfItem[] {
  return right === undefined
    ? [{ x: 30, y, str: left, width: 0 }]
    : [
        { x: 30, y, str: left, width: 0 },
        { x: 250, y, str: right, width: 0 },
      ];
}

const OFFICIAL_PAGES: PdfItem[][] = [
  [
    { x: 20, y: 759, str: 'Summary Results Report', width: 0 },
    { x: 476, y: 759, str: 'OFFICIAL RESULTS', width: 0 },
    ...line(741, '2026 General Election'),
    ...line(720, 'November 3, 2026', 'Sedgwick, County'),
    ...line(684, 'Cemetery Board of Trustee Clearwater Cemetery'),
    ...line(672, 'Vote For 1'),
    ...line(609, 'Write-In Totals', '306'),
    ...line(591, 'Write-In: Dalton Chambers', '198'),
    ...line(573, 'Write-In: Daltn Chambers', '1'),
    ...line(555, 'Write-In: Dalton Chamers', '1'),
    ...line(537, 'Write-In: Dalton Chember', '1'),
    ...line(519, 'Write-In: Dalton Chambors', '1'),
    ...line(501, 'Write-In: Dalon Chambers', '1'),
    ...line(483, 'Write-In: Chambers', '2'),
    ...line(465, 'Write-In: Jordan Chambers', '1'),
    ...line(447, 'Write-In: Chris Chambers', '1'),
    ...line(429, 'Write-In: Kyle Stonebraker', '13'),
    ...line(411, 'Write-In: Kyl Stonebraker', '1'),
    ...line(393, 'Write-In: "blank"', '13'),
    ...line(375, 'Total Votes Cast', '306'),
    ...line(357, 'Precincts Reporting', '2 of 2'),
    ...line(39, 'Election Summary - 11/16/2026', 'Page 63 of 66'),
  ],
];

describe('Clearwater Cemetery District official results parser', () => {
  it('joins unambiguous write-in spelling variants without merging distinct people', () => {
    expect(isWriteInSpellingVariant('Dalton Chambers', 'Dalton Chambers')).toBe(true);
    expect(isWriteInSpellingVariant('Daltn Chambers', 'Dalton Chambers')).toBe(true);
    expect(isWriteInSpellingVariant('Dalton Chamers', 'Dalton Chambers')).toBe(true);
    expect(isWriteInSpellingVariant('Dalton Chember', 'Dalton Chambers')).toBe(true);
    expect(isWriteInSpellingVariant('Dalton Chambors', 'Dalton Chambers')).toBe(true);
    expect(isWriteInSpellingVariant('Dalon Chambers', 'Dalton Chambers')).toBe(true);
    expect(isWriteInSpellingVariant('Chambers', 'Dalton Chambers')).toBe(true);

    // Distinct individuals sharing the surname MUST NOT be merged.
    expect(isWriteInSpellingVariant('Jordan Chambers', 'Dalton Chambers')).toBe(false);
    expect(isWriteInSpellingVariant('Chris Chambers', 'Dalton Chambers')).toBe(false);
    expect(isWriteInSpellingVariant('Kyle Stonebraker', 'Dalton Chambers')).toBe(false);
  });

  it('extracts the verified official winner and enforces handover timing', () => {
    const parsed = parseClearwaterCemeteryResult(OFFICIAL_PAGES);
    expect(parsed).toEqual({
      contest: 'Cemetery Board of Trustee Clearwater Cemetery',
      winnerName: 'Dalton Chambers',
      exactVotes: 198,
      combinedVotes: 205,
      runnerUpVotes: 14,
      totalVotesCast: 306,
      summaryDate: '2026-11-16',
      official: true,
      variantCount: 7,
    });

    expect(parsed).not.toBeNull();
    if (parsed === null) return;
    expect(clearwaterCemeteryRow(parsed, '2027-01-10', '2027-01-10')).toBeNull();
    const row = clearwaterCemeteryRow(parsed, '2027-01-11', '2027-01-11');
    expect(row).toMatchObject({
      directory: KS_CLEARWATER_CEMETERY.key,
      unit: {
        kind: 'special_district',
        state: 'KS',
        name: 'Clearwater Cemetery District',
        county: 'Sedgwick',
      },
      officeTitle: 'At-Large Trustee',
      holder: { full: 'Dalton Chambers', first: 'Dalton', last: 'Chambers' },
      termStart: KS_CLEARWATER_TERM_START,
      termEnd: KS_CLEARWATER_TERM_END,
      termYears: 4,
      bodySize: 3,
      asOf: '2026-11-16',
    });
  });

  it('rejects unofficial reports or incomplete precinct counts', () => {
    const unofficial = OFFICIAL_PAGES.map((page) =>
      page.map((it) => (it.str === 'OFFICIAL RESULTS' ? { ...it, str: 'UNOFFICIAL RESULTS' } : it)),
    );
    expect(parseClearwaterCemeteryResult(unofficial)).toBeNull();

    const partial = OFFICIAL_PAGES.map((page) =>
      page.map((it) => (it.str === '2 of 2' ? { ...it, str: '1 of 2' } : it)),
    );
    expect(parseClearwaterCemeteryResult(partial)).toBeNull();
  });
});
