import { describe, expect, it } from 'vitest';
import {
  PA_PARTY_BATCH21_SOURCES,
  SOURCE_IDS,
  paPartyBatch21Period,
  parsePaBeaverLines,
  parsePaLawrenceLines,
  parsePaMercerLines,
  parsePaMontgomeryLines,
} from './pa-party-batch21.ts';

describe('pa-party-batch21 (Montgomery, Beaver, Lawrence, Mercer PA County Committees)', () => {
  it('registers SOURCE_IDS and enforces period gate', () => {
    expect(PA_PARTY_BATCH21_SOURCES.map((s) => s.key)).toEqual([...SOURCE_IDS]);
    expect(paPartyBatch21Period('2026-12-23')).toBe(true);
    expect(paPartyBatch21Period('2026-05-01')).toBe(false);
    expect(paPartyBatch21Period('2030-07-01')).toBe(false);
  });

  it('parses Montgomery County Dominion official summary PDF and excludes State Committee', () => {
    const lines = [
      'Page: 1 of 265 6/8/2026 9:57:51 AM',
      'Election Summary Report',
      'Montgomery County',
      'May 19, 2026',
      'OFFICIAL RESULTS',
      'Member of Democratic State Committee (Senate District 4) (Vote for 4)',
      'DEM',
      'SKYLER CHEN DEM 100 100 1 201',
      'Abington 1-1 Democratic Committeeperson (Vote for 2)',
      'DEM',
      'AVERY LIN DEM 111 123 2 236',
      'JORDAN VEGA DEM 103 125 2 230',
      'Write-in 1 0 0 1',
      'Total Votes 214 248 4 466',
      'Abington 1-1 Republican Committeeperson (Vote for 2)',
      'REP',
      'MORGAN PATEL REP 80 40 0 120',
      'Write-in 2 1 0 3',
      'Abington 1-2 Republican Committeeperson (Vote for 1)',
      'REP',
      'CASEY BROOKS REP 10 5 0 15',
      'Write-in 15 5 0 20',
    ];

    const read = parsePaMontgomeryLines(lines, '2026-12-23');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(3);
    expect(read.counts.unread).toBe(1);
    expect(read.rows.map((r) => `${r.party ?? ''}:${r.holder?.full ?? ''}`)).toEqual([
      'democratic:Avery Lin',
      'democratic:Jordan Vega',
      'republican:Morgan Patel',
    ]);
    expect(read.rows[0]?.asOf).toBe('2026-06-08');

    const unofficial = parsePaMontgomeryLines(
      lines.map((l) => (l === 'OFFICIAL RESULTS' ? 'UNOFFICIAL RESULTS' : l)),
      '2026-12-23',
    );
    expect(unofficial.kind).toBe('format');
  });

  it('parses Beaver, Lawrence, and Mercer official ES&S PDFs cleanly', () => {
    const beaver = parsePaBeaverLines(
      [
        'Precinct Level Results Report OFFICIAL RESULTS',
        '2026 General Primary -- Beaver County, PA',
        'May 19, 2026',
        'DEMOCRATIC COMMITTEEMAN ALIQUIPPA 1',
        'Vote For 1',
        'TAYLOR KIM 95 60 35 0',
        'Write-In Totals 2 2 0 0',
        'DEMOCRATIC COMMITTEEWOMAN ALIQUIPPA 1',
        'Vote For 1',
        'Write-In Totals 4 4 0 0',
      ],
      '2026-12-23',
    );
    expect(beaver.kind).toBe('ok');
    if (beaver.kind === 'ok') {
      expect(beaver.rows).toHaveLength(1);
      expect(beaver.rows[0]?.holder?.full).toBe('Taylor Kim');
      expect(beaver.rows[0]?.seat).toBe('Aliquippa 1');
    }

    const lawrence = parsePaLawrenceLines(
      [
        'Summary Results Report OFFICIAL RESULTS',
        '2026 PRIMARY',
        'JUNE 5th 2026',
        'May 19, 2026 Lawrence County',
        'ELECTION SUMMARY OFFICIAL - 06/05/2026 9:36 AM Page 5 of 82',
        'DEM MEMBER OF DEMOCRATIC COUNTY COMMITTEE - MALE New Castle 2-2',
        'Vote For 1',
        'RILEY MORALES 94 100.00% 60 34 0',
        'Write-In Totals 1 1 0 0',
      ],
      '2026-12-23',
    );
    expect(lawrence.kind).toBe('ok');
    if (lawrence.kind === 'ok') {
      expect(lawrence.rows).toHaveLength(1);
      expect(lawrence.rows[0]?.holder?.full).toBe('Riley Morales');
      expect(lawrence.rows[0]?.asOf).toBe('2026-06-05');
    }

    const mercer = parsePaMercerLines(
      [
        'Summary Results Report 2026 Primary Election May, 19 2026 OFFICIAL RESULTS',
        'Election Summary - 06/02/2026 09:00 AM',
        'DEM PRECINCT COMMITTEEMAN Clark Borough',
        'Vote For 1',
        'QUINN BENNETT 46 30 16 0',
        'Write-In Totals 0 0 0 0',
        'REP PRECINCT COMMITTEEWOMAN Clark Borough',
        'Vote For 1',
        'DREW CARTER 72 50 22 0',
        'Write-In Totals 2 2 0 0',
      ],
      '2026-12-23',
    );
    expect(mercer.kind).toBe('ok');
    if (mercer.kind === 'ok') {
      expect(mercer.rows).toHaveLength(2);
      expect(mercer.rows.map((r) => `${r.party ?? ''}:${r.holder?.full ?? ''}`)).toEqual([
        'democratic:Quinn Bennett',
        'republican:Drew Carter',
      ]);
    }
  });
});
