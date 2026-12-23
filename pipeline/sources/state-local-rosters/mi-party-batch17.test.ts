import { describe, expect, it } from 'vitest';
import {
  MI_PARTY_BATCH17_SOURCES,
  SOURCE_IDS,
  miPartyBatch17Period,
  parseMiBayDelegatesLines,
} from './mi-party-batch17.ts';

const DAY = '2026-12-23';

describe('mi-party-batch17', () => {
  it('declares Bay County Dem and Rep sources and enforces period window', () => {
    expect(MI_PARTY_BATCH17_SOURCES.map((s) => s.key)).toEqual([...SOURCE_IDS]);
    expect(miPartyBatch17Period('2026-08-14')).toBe(false);
    expect(miPartyBatch17Period('2026-08-15')).toBe(true);
    expect(miPartyBatch17Period('2028-09-01')).toBe(false);
  });

  it('parses Bay County Dem and Rep precinct delegates, respecting Vote For and Write-In Totals', () => {
    const lines = [
      'Summary Results Report OFFICIAL RESULTS',
      '2026 Primary Election',
      'August 4, 2026 Bay County',
      'Election Summary - 08/14/2026 02:10PM Page 1 of 18',
      'DEM Delegate to County Convention Bay City, Ward 3, Pct 1',
      'Vote For 2',
      'Alex Rivera 310 100 200 10',
      'Jordan Patel 280 90 180 10',
      'Morgan Chen 140 50 85 5',
      'Write-In Totals 4 4 0 0',
      'REP Delegate to County Convention Essexville City, Pct 2',
      'Vote For 2',
      'Casey Brooks 155 150 0 5',
      'Taylor Novak 12 10 0 2',
      'Write-In Totals 18 18 0 0',
    ];

    const dem = parseMiBayDelegatesLines(lines, 'democratic', DAY);
    expect(dem.kind).toBe('ok');
    if (dem.kind !== 'ok') return;
    expect(dem.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['Bay City Ward 3 Pct 1', 'Alex Rivera'],
      ['Bay City Ward 3 Pct 1', 'Jordan Patel'],
    ]);
    expect(dem.rows[0]?.termStart).toBe('2026-08-04');
    expect(dem.rows[0]?.asOf).toBe('2026-08-14');
    expect(dem.counts.droppedContact).toBe(0);

    const rep = parseMiBayDelegatesLines(lines, 'republican', DAY);
    expect(rep.kind).toBe('ok');
    if (rep.kind !== 'ok') return;
    // Taylor Novak (12) is below Write-In Totals (18) and is excluded.
    expect(rep.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['Essexville City Pct 2', 'Casey Brooks'],
    ]);
    expect(rep.counts.droppedContact).toBe(0);
  });
});
