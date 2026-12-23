import { describe, expect, it } from 'vitest';
import {
  IL_PARTY_BATCH17_SOURCES,
  SOURCE_IDS,
  ilPartyBatch17Period,
  parseIlTazewellDemocraticLines,
  parseIlWilliamsonCanvassText,
} from './il-party-batch17.ts';

const DAY = '2026-12-23';

describe('il-party-batch17', () => {
  it('declares three Illinois batch 17 sources and enforces period window', () => {
    expect(IL_PARTY_BATCH17_SOURCES.map((s) => s.key)).toEqual([...SOURCE_IDS]);
    expect(ilPartyBatch17Period('2026-03-31')).toBe(false);
    expect(ilPartyBatch17Period('2026-04-01')).toBe(true);
    expect(ilPartyBatch17Period('2028-04-01')).toBe(false);
  });

  it('parses Williamson County EL52 canvass text for both parties, skipping No Candidate and ties', () => {
    const txt = [
      '\x1bE\x1b&l2a0o7c067F',
      'NUMBERED KEY CANVASS   REPUBLICAN   OFFICIAL',
      'RUN DATE:03/31/26 02:52 PM   REPORT-EL52   PAGE 0032',
      'PCT. COMMITTEEPERSON BLAIRSVILLE 1',
      '  (VOTE FOR)  1',
      '   01 = ALEX RIVERA   126  100.00',
      '   02 = OVER VOTES      0      03 = UNDER VOTES   63',
      '====================================================================',
      'NUMBERED KEY CANVASS   REPUBLICAN   OFFICIAL',
      'PCT. COMMITTEEPERSON BLAIRSVILLE 2',
      '  (VOTE FOR)  1',
      '   01 = NO CANDIDATE    0',
      '====================================================================',
      'NUMBERED KEY CANVASS   DEMOCRATIC   OFFICIAL',
      'PCT. COMMITTEEPERSON HERRIN 1',
      '  (VOTE FOR)  1',
      '   01 = JORDAN PATEL   94  60.00',
      '   02 = MORGAN CHEN    62  40.00',
      '====================================================================',
      'NUMBERED KEY CANVASS   DEMOCRATIC   OFFICIAL',
      'PCT. COMMITTEEPERSON HERRIN 2',
      '  (VOTE FOR)  1',
      '   01 = CASEY BROOKS   40  50.00',
      '   02 = TAYLOR NOVAK   40  50.00',
      '====================================================================',
    ].join('\n');

    const rep = parseIlWilliamsonCanvassText(txt, 'republican', DAY);
    expect(rep.kind).toBe('ok');
    if (rep.kind !== 'ok') return;
    expect(rep.rows.map((r) => [r.seat, r.holder?.full, r.asOf])).toEqual([
      ['Blairsville 1', 'Alex Rivera', '2026-03-31'],
    ]);
    expect(rep.counts.droppedContact).toBe(0);

    const dem = parseIlWilliamsonCanvassText(txt, 'democratic', DAY);
    expect(dem.kind).toBe('ok');
    if (dem.kind !== 'ok') return;
    // Herrin 2 tie (40 vs 40) is dropped; only Herrin 1 winner is emitted.
    expect(dem.rows.map((r) => [r.seat, r.holder?.full])).toEqual([['Herrin 1', 'Jordan Patel']]);
    expect(dem.counts.droppedContact).toBe(0);
  });

  it('parses Tazewell County Final Results Democratic Precinct Committeeperson lines', () => {
    const lines = [
      'Election Summary Report',
      'Date: 4/2/2026',
      'GENERAL PRIMARY ELECTION',
      'TUESDAY, MARCH 17, 2026',
      'TAZEWELL COUNTY, ILLINOIS',
      'FINAL RESULTS',
      'D FONDULAC 2 COMMITTEEPERSON',
      '(DEMOCRATIC)',
      'Number of Precincts 1',
      'Precincts Reporting 1 100.00%',
      'Vote For 1',
      'Total Votes 72',
      'DEVON CARTER 72 100.00%',
      'D CINCINNATI 3 COMMITTEEPERSON',
      '(DEMOCRATIC)',
      'Total Votes 0',
      'No Candidate',
    ];

    const res = parseIlTazewellDemocraticLines(lines, DAY);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows.map((r) => [r.seat, r.holder?.full, r.asOf])).toEqual([
      ['Fondulac 2', 'Devon Carter', '2026-04-02'],
    ]);
    expect(res.counts.droppedContact).toBe(0);
  });
});
