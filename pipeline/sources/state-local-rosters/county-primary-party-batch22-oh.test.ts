import { describe, expect, it } from 'vitest';
import {
  COUNTY_PRIMARY_PARTY_BATCH22_OH_SOURCES,
  SOURCE_IDS,
  ohPrimaryBatch22Period,
  parseClermontOhCentralCommitteeLines,
  parseTrumbullOhCentralCommitteeLines,
  parseWoodOhCentralCommitteeLines,
} from './county-primary-party-batch22-oh.ts';

const DAY = '2026-12-23';

describe('county-primary-party-batch22-oh', () => {
  it('registers all OH source ids with unique URLs and valid period gates', () => {
    expect(COUNTY_PRIMARY_PARTY_BATCH22_OH_SOURCES.map((s) => s.key)).toEqual([...SOURCE_IDS]);
    const urls = new Set(COUNTY_PRIMARY_PARTY_BATCH22_OH_SOURCES.map((s) => s.url));
    expect(urls.size).toBe(SOURCE_IDS.length);
    expect(ohPrimaryBatch22Period('2026-05-15')).toBe(true);
    expect(ohPrimaryBatch22Period('2026-05-05')).toBe(false);
    expect(ohPrimaryBatch22Period('2028-06-01')).toBe(false);
  });

  it('parses Clermont County OH official primary PDF lines for both parties', () => {
    const lines = [
      'Summary Results Report - Group Detail OFFICIAL RESULTS',
      '2026 Primary Election',
      'May 5, 2026 Clermont County, Ohio',
      'Dem For Member of County Central Committee CEDAR CITY A',
      'Vote For 1',
      'Jordan Vance 48 100.00% 39 4 5 0',
      'Total Votes Cast 48 100.00% 39 4 5 0',
      'Rep For Member of County Central Committee CEDAR CITY B',
      'Vote For 1',
      'Avery Mercer 32 69.57% 26 0 5 1',
      'Morgan Ellis 14 30.43% 11 1 2 0',
      'Total Votes Cast 46 100.00% 37 1 7 1',
      'Election Summary - 05/20/2026',
    ];
    const read = parseClermontOhCentralCommitteeLines(
      lines,
      'https://boe.clermontcountyohio.gov/doc.pdf',
      DAY,
    );
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows.map((r) => [r.party, r.seat, r.holder?.full, r.asOf])).toEqual([
      ['democratic', 'Cedar City A', 'Jordan Vance', '2026-05-20'],
      ['republican', 'Cedar City B', 'Avery Mercer', '2026-05-20'],
    ]);
  });

  it('parses Trumbull County OH official primary PDF lines and omits write-in-only races', () => {
    const lines = [
      'SUMMARY RESULTS REPORT OFFICIAL RESULTS',
      'PRIMARY/SPECIAL ELECTION',
      'MAY 5, 2026 TRUMBULL COUNTY',
      'Dem-County Central Committee WAR 1A',
      'Vote For 1',
      'Taylor Finch 135 100.00%',
      'Total Votes Cast 135 100.00%',
      'Dem-County Central Committee WAR 1E',
      'Vote For 1',
      'Write-In Totals 10 100.00%',
      'Total Votes Cast 10 100.00%',
      'Rep-County Central Committee WAR 2B',
      'Vote For 1',
      'Quinn Calder 92 100.00%',
      'Total Votes Cast 92 100.00%',
      'Election Summary - 05/19/2026 10:18AM',
    ];
    const read = parseTrumbullOhCentralCommitteeLines(
      lines,
      'https://boe.co.trumbull.oh.gov/doc.pdf',
      DAY,
    );
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows.map((r) => [r.party, r.seat, r.holder?.full])).toEqual([
      ['democratic', 'WAR 1A', 'Taylor Finch'],
      ['republican', 'WAR 2B', 'Quinn Calder'],
    ]);
    expect(read.unreadLines).toEqual(['1 contests had no deterministic ballot winner']);
  });

  it('parses Wood County OH Democratic and Republican official primary PDF lines', () => {
    const demLines = [
      'Page: 1 of 15 5/19/2026 9:25:34 AM',
      'Official Election Results - Democractic County Central Committee',
      'Primary Election',
      'May 5, 2026',
      'Wood County, Ohio',
      'County Central Committee 010 (DEM) (Vote for 1)',
      'DEM',
      'No Valid Petition Filed',
      'County Central Committee 050 (DEM) (Vote for 1)',
      'DEM',
      'Riley Hollis 76 100.00%',
    ];
    const repLines = [
      'Page: 1 of 15 5/19/2026 9:36:23 AM',
      'Official Election Results - Republican County Central Committee',
      'Primary Election',
      'May 5, 2026',
      'Wood County, Ohio',
      'County Central Committee 010 (REP) (Vote for 1)',
      'REP',
      'Casey Rowan 19 100.00%',
    ];
    const demRead = parseWoodOhCentralCommitteeLines(
      demLines,
      'democratic',
      'https://boe.woodcountyohio.gov/dem',
      DAY,
    );
    const repRead = parseWoodOhCentralCommitteeLines(
      repLines,
      'republican',
      'https://boe.woodcountyohio.gov/rep',
      DAY,
    );
    expect(demRead.kind).toBe('ok');
    expect(repRead.kind).toBe('ok');
    if (demRead.kind !== 'ok' || repRead.kind !== 'ok') return;
    expect(demRead.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['Precinct 050', 'Riley Hollis'],
    ]);
    expect(repRead.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['Precinct 010', 'Casey Rowan'],
    ]);
  });
});
