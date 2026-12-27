import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import type { PdfItem } from '../state-local-rosters/va.ts';
import {
  OH_BOE_COUNTY_REGISTRY,
  ohBoeResultPdfUrl,
  parseOhBoeResultPages,
  readOhBoeCountyPdf,
} from './oh-boe-county-pdfs.ts';

function singleColPage(lines: readonly string[]): PdfItem[] {
  return lines.map((str, idx) => ({
    str,
    x: 40,
    y: 740 - idx * 14,
    width: str.length * 4.5,
  }));
}

function twoColPage(left: readonly string[], right: readonly string[]): PdfItem[] {
  return [
    ...left.map((str, idx) => ({
      str,
      x: 40,
      y: 740 - idx * 14,
      width: str.length * 4.5,
    })),
    ...right.map((str, idx) => ({
      str,
      x: 340,
      y: 740 - idx * 14,
      width: str.length * 4.5,
    })),
  ];
}

describe('Ohio County BOE certified result PDF reader', () => {
  it('parses single-column reports, skips tax levies, deduplicates repeated copies, and reconciles totals', () => {
    const contestBlock = [
      'Official Results — Summary Results Report',
      'Scioto County General Election November 4, 2025',
      'Portsmouth City Council Ward 2',
      'Vote For 1',
      'Jordan Miller (R) 1,240 58.22%',
      'Taylor Brooks (D) 890 41.78%',
      'Total Votes Cast 2,130',
      'Proposed Tax Levy (Renewal) — Fire District',
      'Vote For 1',
      'For the Tax Levy 3,410 61.00%',
      'Against the Tax Levy 2,180 39.00%',
      'Total Votes Cast 5,590',
      'Green Township Trustee',
      'Vote For 2',
      'Casey Bennett 940',
      'Morgan Vance 880',
      'Alex Grant 410',
      'Write-In Totals 20',
      'Total Votes Cast 2,250',
    ];
    // Simulate Scioto County PDF containing repeated copies of the exact same report
    const pages = [singleColPage(contestBlock), singleColPage(contestBlock)];

    const parsed = parseOhBoeResultPages(pages, {
      county: 'Scioto County',
      electionDate: '2025-11-04',
      sourceUrl: ohBoeResultPdfUrl('scioto', '2025-11-04') ?? '',
    });

    expect(parsed.kind).toBe('ok');
    expect(parsed.skippedIssues).toBe(2);
    expect(parsed.deduplicatedContests).toBe(2);
    expect(parsed.failedTotalCheck).toBe(0);
    expect(parsed.contests).toHaveLength(2);

    const trustee = parsed.contests.find((c) => c.title === 'Green Township Trustee');
    expect(trustee?.voteFor).toBe(2);
    expect(trustee?.totalVotes).toBe(2250);
    expect(trustee?.candidates.map((c) => [c.name, c.votes, c.winner])).toEqual([
      ['Casey Bennett', 940, true],
      ['Morgan Vance', 880, true],
      ['Alex Grant', 410, false],
    ]);

    const council = parsed.contests.find((c) => c.title === 'Portsmouth City Council Ward 2');
    expect(council?.candidates.map((c) => [c.name, c.party, c.winner])).toEqual([
      ['Jordan Miller', 'republican', true],
      ['Taylor Brooks', 'democratic', false],
    ]);
  });

  it('splits two-column layouts cleanly (Washington/Ashland/Brown/Meigs) and rejects mismatched totals and ties', () => {
    const pages = [
      twoColPage(
        [
          'Official Results — Washington County',
          'Marietta City Mayor',
          'Vote For 1',
          'Elena Novak (R) 2,410',
          'David Kim (D) 1,990',
          'Total Votes Cast 4,400',
        ],
        [
          'Belpre Township Trustee',
          'Vote For 1',
          'Sam Carter 500',
          'Pat Reynolds 500',
          'Total Votes Cast 1,000',
          'Corrupted Total Contest',
          'Vote For 1',
          'Robin Hale 300',
          'Total Votes Cast 999',
        ],
      ),
    ];

    const parsed = parseOhBoeResultPages(pages, {
      county: 'Washington County',
      electionDate: '2025-11-04',
      sourceUrl: ohBoeResultPdfUrl('washington', '2025-11-04') ?? '',
      layout: 'two_column',
    });

    expect(parsed.kind).toBe('ok');
    expect(parsed.failedTotalCheck).toBe(1);
    expect(parsed.contests.map((c) => c.title)).toEqual([
      'Belpre Township Trustee',
      'Marietta City Mayor',
    ]);
    // Exact boundary tie leaves neither candidate marked winner
    const tie = parsed.contests.find((c) => c.title === 'Belpre Township Trustee');
    expect(tie?.candidates.every((c) => !c.winner)).toBe(true);
  });

  it('refuses UNOFFICIAL reports and holds Lorain County in the registry while retaining last-good data on failure', async () => {
    const unofficialPages = [
      singleColPage([
        'UNOFFICIAL ELECTION RESULTS',
        'Lorain County — November 4, 2025',
        'Elyria City Mayor',
        'Vote For 1',
        'Jordan Cole 4,100',
        'Total Votes Cast 4,100',
      ]),
    ];

    const parsed = parseOhBoeResultPages(unofficialPages, {
      county: 'Lorain County',
      electionDate: '2025-11-04',
      sourceUrl: ohBoeResultPdfUrl('lorain', '2025-11-04') ?? '',
    });
    expect(parsed.kind).toBe('unofficial');
    expect(parsed.contests).toEqual([]);

    const ctx = { today: '2026-12-25', now: new Date('2026-12-25T12:00:00Z') } as RunContext;
    const heldLorain = await readOhBoeCountyPdf(ctx, 'lorain', '2025-11-04');
    expect(heldLorain.kind).toBe('held');
    expect(heldLorain.alarm).toBe('held:marked_unofficial');

    // Verify 54 active official counties + 1 held (Lorain) in registry
    expect(OH_BOE_COUNTY_REGISTRY.filter((c) => c.holdReason === undefined)).toHaveLength(54);
    expect(ohBoeResultPdfUrl('adams', '2025-11-04')).toBe(
      'https://www.boe.ohio.gov/adams/c/elecres/20251104results.pdf',
    );
  });

  it('rejects Ohio non-candidate placeholders like No Valid Petition Filed', () => {
    const pages = [
      singleColPage([
        'Official Results — Seneca County',
        'Tiffin Village Clerk-Treasurer',
        'Vote For 1',
        'No Valid Petition Filed 0',
        'Total Votes Cast 0',
        'Tiffin Village Mayor',
        'Vote For 1',
        'Morgan Ellis 510',
        'Total Votes Cast 510',
      ]),
    ];

    const parsed = parseOhBoeResultPages(pages, {
      county: 'Seneca County',
      electionDate: '2023-11-07',
      sourceUrl: ohBoeResultPdfUrl('seneca', '2023-11-07') ?? '',
    });

    expect(parsed.kind).toBe('ok');
    expect(parsed.contests.map((c) => c.title)).toEqual(['Tiffin Village Mayor']);
  });
});
