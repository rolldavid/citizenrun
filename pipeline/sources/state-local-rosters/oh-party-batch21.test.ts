import { describe, expect, it } from 'vitest';
import {
  OH_PARTY_BATCH21_SOURCES,
  SOURCE_IDS,
  ohPartyBatch21Period,
  parseOhMahoningLines,
  parseOhOttawaLines,
  parseOhSanduskyLines,
  parseOhStarkLines,
} from './oh-party-batch21.ts';

describe('oh-party-batch21 (Mahoning, Stark, Sandusky, Ottawa OH Central Committees)', () => {
  it('registers SOURCE_IDS and enforces period gate', () => {
    expect(OH_PARTY_BATCH21_SOURCES.map((s) => s.key)).toEqual([...SOURCE_IDS]);
    expect(ohPartyBatch21Period('2026-12-23')).toBe(true);
    expect(ohPartyBatch21Period('2026-05-01')).toBe(false);
    expect(ohPartyBatch21Period('2028-07-01')).toBe(false);
  });

  it('parses Mahoning, Sandusky, and Ottawa official canvass ES&S PDFs and skips State Central Committee', () => {
    const mahoning = parseOhMahoningLines(
      [
        'OFFICIAL RESULTS Summary Results Report 2026 Primary Election Mahoning County May 5, 2026',
        'Election Summary - 05/19/2026 09:47AM',
        'DEM For Member of State Central Committee, Man',
        'Vote For 1',
        'Skyler Chen 9,250 100.00%',
        'DEM For Member of County Central Committee YGN1 A',
        'Vote For 1',
        'Avery Lin 85 100.00%',
        'REP For Member of County Central Committee BOARDMAN 1',
        'Vote For 1',
        'Jordan Vega 140 70.00%',
        'Morgan Patel 60 30.00%',
        'DEM For Member of County Central Committee YGN1 B',
        'Vote For 1',
        'No Valid Petition Filed 0',
      ],
      '2026-12-23',
    );
    expect(mahoning.kind).toBe('ok');
    if (mahoning.kind === 'ok') {
      expect(mahoning.rows).toHaveLength(2);
      expect(mahoning.counts.unread).toBe(1);
      expect(mahoning.rows.map((r) => `${r.party ?? ''}:${r.holder?.full ?? ''}`)).toEqual([
        'democratic:Avery Lin',
        'republican:Jordan Vega',
      ]);
      expect(mahoning.rows[0]?.asOf).toBe('2026-05-19');
    }

    const sandusky = parseOhSanduskyLines(
      [
        'Election Summary with Group Detail 2026 Primary Election May 5, 2026 Official Results Sandusky County, Ohio',
        'Dem Member of County Central Committee City of Bellevue 2-B',
        'Vote For 1',
        'Casey Brooks 48 100.00% 36 8 4 0',
        'Rep Member of County Central Committee City of Clyde B',
        'Vote For 1',
        'Taylor Kim 62 100.00% 40 15 6 1',
      ],
      '2026-12-23',
    );
    expect(sandusky.kind).toBe('ok');
    if (sandusky.kind === 'ok') {
      expect(sandusky.rows).toHaveLength(2);
      expect(sandusky.rows[0]?.seat).toBe('City of Bellevue 2-B');
      expect(sandusky.rows[1]?.party).toBe('republican');
    }

    const ottawa = parseOhOttawaLines(
      [
        'Summary Results Report 2026 Primary Election May 5, 2026 Official Canvass Ottawa County',
        'Dem Member of County Central Committee Port Clinton 1A',
        'Vote For 1',
        'Riley Morales 71 100.00%',
        'Rep Member of County Central Committee Port Clinton 2A',
        'Vote For 1',
        'Quinn Bennett 92 100.00%',
      ],
      '2026-12-23',
    );
    expect(ottawa.kind).toBe('ok');
    if (ottawa.kind === 'ok') {
      expect(ottawa.rows).toHaveLength(2);
      expect(ottawa.rows[0]?.holder?.full).toBe('Riley Morales');
      expect(ottawa.rows[1]?.holder?.full).toBe('Quinn Bennett');
    }
  });

  it('parses Stark County Dominion official results PDF and rejects unofficial reports', () => {
    const lines = [
      'Page: 1 of 36 5/20/2026 10:32:57 AM',
      'Election Summary Report',
      'Stark County',
      'May 05, 2026',
      'Official Results',
      'Dem. Member of State Central Committee, Man (29th District) (Vote for 1)',
      'DEM',
      'Skyler Chen 573',
      'Dem. Precinct Central Committee, Alliance 2-A (Vote for 1)',
      'DEM',
      'Candidate Party Total',
      'Drew Carter 56',
      'Total Votes 56',
      'Unresolved Write-In 0',
      'Dem. Precinct Central Committee, Canal Fulton D (Vote for 1)',
      'DEM',
      'Robin Okafor 115',
      'Total Votes 115',
      'Unresolved Write-In 0',
    ];
    const read = parseOhStarkLines(lines, '2026-12-23');
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.rows).toHaveLength(2);
      expect(read.rows.map((r) => r.holder?.full)).toEqual(['Drew Carter', 'Robin Okafor']);
      expect(read.rows[0]?.seat).toBe('Alliance 2-A');
      expect(read.rows[0]?.asOf).toBe('2026-05-20');
    }
    expect(
      parseOhStarkLines(
        lines.map((l) => (l === 'Official Results' ? 'Unofficial Results' : l)),
        '2026-12-23',
      ).kind,
    ).toBe('format');
  });
});
