import { describe, expect, it } from 'vitest';
import {
  PA_PARTY_BATCH17_SOURCES,
  SOURCE_IDS,
  paPartyBatch17Period,
  parsePaBerksDemocraticLines,
  parsePaBerksRepublicanLines,
  parsePaCentreDemocraticLines,
  parsePaChesterDemocraticLines,
  parsePaChesterRepublicanLines,
  parsePaNorthamptonDemocraticLines,
  parsePaNorthamptonRepublicanLines,
} from './pa-party-batch17.ts';

const DAY = '2026-12-23';

describe('pa-party-batch17', () => {
  it('declares seven distinct PA batch 17 sources and enforces period window', () => {
    expect(PA_PARTY_BATCH17_SOURCES.map((s) => s.key)).toEqual([...SOURCE_IDS]);
    expect(paPartyBatch17Period('2026-05-31')).toBe(false);
    expect(paPartyBatch17Period('2026-06-01')).toBe(true);
    expect(paPartyBatch17Period('2030-06-01')).toBe(false);
  });

  it('parses Berks County Dem and Rep committee races, excluding State Committee and ties', () => {
    const lines = [
      'Summary Results Report OFFICIAL RESULTS',
      '2026 General Primary',
      'May 19, 2026 Berks County',
      'Election Summary - 06/05/2026 03:04PM Page 1 of 2',
      'DEM Member of Democratic State Committee',
      'Vote For 4',
      'Jordan Patel 900 500 400 0',
      'DEM County Committeeperson Reading 3-1',
      'Vote For 2',
      'Alex Rivera 110 70 40 0',
      'Morgan Chen 85 50 35 0',
      'Casey Brooks 85 45 40 0',
      'Write-In Totals 5 5 0 0',
      'DEM County Committeeperson Reading 4-1',
      'Vote For 1',
      'Taylor Novak 12 10 2 0',
      'Write-In Totals 20 20 0 0',
      'REP County Committeeman Reading 4-1',
      'Vote For 1',
      'Devon Carter, Jr. 44 30 14 0',
      'Write-In Totals 2 2 0 0',
      'REP County Committeewoman Reading 4-1',
      'Vote For 1',
      'Samira Ortiz 51 40 11 0',
      'Write-In Totals 0 0 0 0',
    ];

    const dem = parsePaBerksDemocraticLines(lines, DAY);
    expect(dem.kind).toBe('ok');
    if (dem.kind !== 'ok') return;
    // Cutoff tie between Morgan Chen (85) and Casey Brooks (85) is omitted; Taylor Novak lost to Write-In Totals (20).
    expect(dem.rows.map((r) => [r.seat, r.holder?.full])).toEqual([['Reading 3-1', 'Alex Rivera']]);
    expect(dem.rows[0]?.asOf).toBe('2026-06-05');
    expect(dem.counts.droppedContact).toBe(0);

    const rep = parsePaBerksRepublicanLines(lines, DAY);
    expect(rep.kind).toBe('ok');
    if (rep.kind !== 'ok') return;
    expect(rep.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['Reading 4-1', 'Devon Carter, Jr.'],
      ['Reading 4-1', 'Samira Ortiz'],
    ]);
    expect(rep.counts.droppedContact).toBe(0);
  });

  it('rejects unofficial ES&S reports', () => {
    const unofficial = [
      'Summary Results Report UNOFFICIAL RESULTS',
      'May 19, 2026 Berks County',
      'DEM County Committeeperson Reading 3-1',
      'Vote For 1',
      'Alex Rivera 50 30 20 0',
    ];
    expect(parsePaBerksDemocraticLines(unofficial, DAY).kind).toBe('format');
  });

  it('parses Chester, Northampton, and Centre County official committee contests', () => {
    const chesterLines = [
      'Summary Results Report OFFICIAL RESULTS',
      'May 19, 2026 Chester County',
      'Election Summary - 06/03/2026 03:33PM Page 1 of 2',
      'DEM Democratic County Committee Member 014 Birmingham 1',
      'Vote For 2',
      'Riley Park 140 90 50 0',
      'Avery Kim 132 82 50 0',
      'Write-In Totals 3 3 0 0',
      'REP Republican County Committee Member 010 Avondale',
      'Vote For 2',
      'Quinn Reyes 80 60 20 0',
      'Write-In Totals 10 8 2 0',
    ];
    const chesterDem = parsePaChesterDemocraticLines(chesterLines, DAY);
    expect(chesterDem.kind).toBe('ok');
    if (chesterDem.kind === 'ok') {
      expect(chesterDem.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
        ['014 Birmingham 1', 'Riley Park'],
        ['014 Birmingham 1', 'Avery Kim'],
      ]);
    }
    const chesterRep = parsePaChesterRepublicanLines(chesterLines, DAY);
    expect(chesterRep.kind).toBe('ok');
    if (chesterRep.kind === 'ok') {
      expect(chesterRep.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
        ['010 Avondale', 'Quinn Reyes'],
      ]);
    }

    const northamptonLines = [
      'Summary Results Report OFFICIAL RESULTS',
      'May 19, 2026 NORTHAMPTON COUNTY, PA',
      'DEM DEMOCRATIC COMMITTEE MEMBER - MALE 040101-1 BETHLEHEM 1-NORTH',
      'Vote For 1',
      'JORDAN PATEL 210 100 110 0',
      'Write-In Totals 4 2 2 0',
      'REP REPUBLICAN COMMITTEE PERSONS 030000-1 BATH BORO',
      'Vote For 2',
      'MORGAN CHEN 96 69 27 0',
      'Write-In Totals 1 1 0 0',
    ];
    const northDem = parsePaNorthamptonDemocraticLines(northamptonLines, DAY);
    expect(northDem.kind).toBe('ok');
    if (northDem.kind === 'ok') {
      expect(northDem.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
        ['Bethlehem 1-North', 'Jordan Patel'],
      ]);
    }
    const northRep = parsePaNorthamptonRepublicanLines(northamptonLines, DAY);
    expect(northRep.kind).toBe('ok');
    if (northRep.kind === 'ok') {
      expect(northRep.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
        ['Bath Boro', 'Morgan Chen'],
      ]);
    }

    const centreLines = [
      'Summary Results Report OFFICIAL RESULTS',
      'May 19, 2026 Centre County',
      'Election Summary - 06/04/2026 03:00PM Page 2 of 15',
      'DEM COUNTY DEMOCRATIC COMMITTEE PRECINCT PERSON 1 BELLEFONTE NORTH',
      'Vote For 2',
      'CASEY BROOKS 86 62 24 0',
      'Write-In Totals 0 0 0 0',
    ];
    const centreDem = parsePaCentreDemocraticLines(centreLines, DAY);
    expect(centreDem.kind).toBe('ok');
    if (centreDem.kind === 'ok') {
      expect(centreDem.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
        ['1 Bellefonte North', 'Casey Brooks'],
      ]);
      expect(centreDem.rows[0]?.asOf).toBe('2026-06-04');
    }
  });
});
