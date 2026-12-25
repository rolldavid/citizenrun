import { describe, expect, it } from 'vitest';
import { directoryHolderOf } from '../../stages/s09-local.ts';
import { matchDirectoryUnit } from '../../stages/local/directory-match.ts';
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
    expect(
      read.rows.map((r) => [r.party, r.unit.name, r.unit.kind, r.role, r.seat, r.holder?.full]),
    ).toEqual([
      [
        'democratic',
        'Johnson County Democratic Party',
        null,
        'Precinct Committeeman',
        'Olathe Township Precinct 01',
        'Alice Example',
      ],
    ]);
    expect(read.counts.droppedContact).toBe(0);
    const stored = read.rows.map(directoryHolderOf);
    expect(stored.every((r) => r !== null)).toBe(true);
    const first = stored[0];
    if (!first) throw Error('missing stored row');
    expect(first.roster_party).toBe('democratic');
    expect(first.term_start).toBe('2026-08-05');
    expect(first.term_end).toBe('2028-08-02');
    expect(
      matchDirectoryUnit(first, [
        { source_key: 'census:200001', kind: 'county', name: 'Johnson County' },
        {
          source_key: 'party:KS:20091:democratic',
          kind: 'party',
          name: 'Johnson County Democratic Party',
        },
      ]),
    ).toBe('party:KS:20091:democratic');
  });

  it('accepts Democratic and Republican labels in any letter case across KS and OR headers', () => {
    const ksLines = [
      'Johnson County, KS 2026 Primary Election August 4, 2026 Official Final Results',
      'DEMOCRATIC Precinct Committeeman Olathe Township Precinct 02',
      'Vote For 1',
      'TOTAL',
      'Nora Example 70',
      'Write-In Totals 0',
      'Total Votes Cast 70',
      'republican Precinct Committeewoman Shawnee Ward 1 Precinct 03',
      'Vote For 1',
      'TOTAL',
      'Owen Sample 65',
      'Write-In Totals 0',
      'Total Votes Cast 65',
    ];
    const ksRead = parseKsElectionwareLines(
      {
        key: 'ks-johnson-precinct-committee',
        county: 'Johnson',
        bodyPage: 'https://www.jocoelection.org/events-elections/august-4-2026-primary-election',
        officialBannerRe: /Official Final Results/iu,
        asOfDefault: '2026-08-17',
      },
      ksLines,
      'https://www.jocoelection.org/sites/default/files/2026-08/test.pdf',
      TODAY,
    );
    expect(ksRead.kind).toBe('ok');
    if (ksRead.kind !== 'ok') return;
    expect(ksRead.rows.map((r) => [r.party, r.unit.name])).toEqual([
      ['democratic', 'Johnson County Democratic Party'],
      ['republican', 'Johnson County Republican Party'],
    ]);
    expect(ksRead.rows.every((r) => directoryHolderOf(r) !== null)).toBe(true);

    const orLines = [
      'Clackamas County, May 19, 2026 Primary Election',
      'Official Results',
      'Precinct Committee Person - DEMOCRATIC - 201 (Vote for 1)',
      'Nora Example 50 100.00%',
      'Total 50 100.00%',
      'Precinct Committee Person - republican - 202 (Vote for 1)',
      'Owen Sample 45 100.00%',
      'Total 45 100.00%',
    ];
    const orRead = parseOrClackamasPcpLines(
      orLines,
      'https://docs.clackamas.us/documents/drupal/test-id',
      TODAY,
    );
    expect(orRead.kind).toBe('ok');
    if (orRead.kind !== 'ok') return;
    expect(orRead.rows.map((r) => [r.party, r.unit.name])).toEqual([
      ['democratic', 'Clackamas County Democratic Party'],
      ['republican', 'Clackamas County Republican Party'],
    ]);
    expect(orRead.rows.every((r) => directoryHolderOf(r) !== null)).toBe(true);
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
    expect(
      read.rows.map((r) => [r.party, r.unit.name, r.unit.kind, r.seat, r.holder?.full]),
    ).toEqual([
      ['democratic', 'Clackamas County Democratic Party', null, 'Precinct 101', 'Alice Example'],
      ['democratic', 'Clackamas County Democratic Party', null, 'Precinct 101', 'Bob Sample'],
    ]);
    const stored = read.rows.map(directoryHolderOf);
    expect(stored.every((r) => r !== null)).toBe(true);
    const first = stored[0];
    if (!first) throw Error('missing stored row');
    expect(first.term_start).toBe('2026-06-23');
    expect(first.term_end).toBe('2028-06-20');
    expect(
      matchDirectoryUnit(first, [
        { source_key: 'census:410001', kind: 'county', name: 'Clackamas County' },
        {
          source_key: 'party:OR:41005:democratic',
          kind: 'party',
          name: 'Clackamas County Democratic Party',
        },
      ]),
    ).toBe('party:OR:41005:democratic');
    expect(ksOrPartyBatch19Period('or-clackamas-pcp', '2026-05-01')).toBe(false);
    expect(ksOrPartyBatch19Period('or-clackamas-pcp', TODAY)).toBe(true);
  });
});
