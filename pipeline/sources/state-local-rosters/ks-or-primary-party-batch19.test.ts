import { describe, expect, it } from 'vitest';
import {
  KS_OR_PARTY_BATCH19_SOURCES,
  SOURCE_IDS,
  findKsJohnsonPdfUrl,
  findKsSedgwickPdfUrl,
  findOrClackamasPdfUrl,
  ksOrPartyBatch19Period,
  parseKsElectionwareLines,
  parseOrClackamasPcpLines,
} from './ks-or-primary-party-batch19.ts';

const TODAY = '2026-12-23';

describe('ks-or-primary-party-batch19', () => {
  it('declares three distinct sources matching SOURCE_IDS', () => {
    expect(KS_OR_PARTY_BATCH19_SOURCES.map((s) => s.key)).toEqual([...SOURCE_IDS]);
  });

  it('discovers official PDF URLs from county election landing pages', () => {
    expect(
      findKsJohnsonPdfUrl(
        '<a href="/sites/default/files/2026-08/PR2026%20Official%20Final%20Results%20Precinct%20Committee%20People%20OU.pdf">Official Final Results with Precinct Committee People</a>',
      ),
    ).toBe(
      'https://www.jocoelection.org/sites/default/files/2026-08/PR2026%20Official%20Final%20Results%20Precinct%20Committee%20People%20OU.pdf',
    );
    expect(
      findKsSedgwickPdfUrl(
        '<a href="/media/73990/election-summary-official-results.pdf">Official Results</a>',
      ),
    ).toBe('https://www.sedgwickcounty.org/media/73990/election-summary-official-results.pdf');
    expect(
      findOrClackamasPdfUrl(
        '<a href="https://docs.clackamas.us/documents/drupal/test-id">Official Results for the May 19, 2026 Primary Election</a>',
      ),
    ).toBe('https://docs.clackamas.us/documents/drupal/test-id');
  });

  it('parses Kansas Electionware lines and omits write-in losses and ties', () => {
    const lines = [
      'Johnson County, KS 2026 Primary Election August 4, 2026 Official Final Results',
      'DEM Precinct Committeeman Olathe Township Precinct 01',
      'Vote For 1',
      'TOTAL',
      'Alice Example 120',
      'Bob Sample 80',
      'Write-In Totals 3',
      'Total Votes Cast 203',
      'REP Precinct Committeewoman Shawnee Ward 2 Precinct 04',
      'Vote For 1',
      'TOTAL',
      'Carol Tester 10',
      'Write-In Totals 15',
      'Total Votes Cast 25',
      'REP Precinct Committeeman Shawnee Ward 2 Precinct 05',
      'Vote For 1',
      'TOTAL',
      'David Tie 50',
      'Elena Tie 50',
      'Write-In Totals 0',
      'Total Votes Cast 100',
    ];
    const read = parseKsElectionwareLines(
      {
        key: 'ks-johnson-precinct-committee',
        county: 'Johnson',
        bodyPage: 'https://www.jocoelection.org/events-elections/august-4-2026-primary-election',
        officialBannerRe: /Official Final Results/iu,
        asOfDefault: '2026-08-17',
      },
      lines,
      'https://www.jocoelection.org/sites/default/files/2026-08/test.pdf',
      TODAY,
    );
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows.map((r) => [r.party, r.role, r.seat, r.holder?.full])).toEqual([
      ['Democratic', 'Precinct Committeeman', 'Olathe Township Precinct 01', 'Alice Example'],
    ]);
    expect(read.counts.droppedContact).toBe(0);
  });

  it('parses Clackamas OR PCP lines with ORS 248.015 3-vote floor and write-in check', () => {
    const lines = [
      'Ballots Cast per Contest - Accumulative Summary',
      'Clackamas County, May 19, 2026 Primary Election',
      'Official Results',
      'Precinct Committee Person - Democratic - 101 (G) (Vote for 3)',
      'Alice Example 220 40.00%',
      'Bob Sample 180 32.73%',
      'Low Votes 2 0.36%',
      'Write-in 15 2.73%',
      'Total 417 100.00%',
      'Precinct Committee Person - Republican - 102 (Y) (Vote for 1)',
      'Carol Tester 10 30.00%',
      'Write-in 12 36.00%',
      'Total 22 100.00%',
    ];
    const read = parseOrClackamasPcpLines(
      lines,
      'https://docs.clackamas.us/documents/drupal/test-id',
      TODAY,
    );
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows.map((r) => [r.party, r.seat, r.holder?.full])).toEqual([
      ['Democratic', 'Precinct 101', 'Alice Example'],
      ['Democratic', 'Precinct 101', 'Bob Sample'],
    ]);
    expect(ksOrPartyBatch19Period('or-clackamas-pcp', '2026-05-01')).toBe(false);
    expect(ksOrPartyBatch19Period('or-clackamas-pcp', TODAY)).toBe(true);
  });
});
