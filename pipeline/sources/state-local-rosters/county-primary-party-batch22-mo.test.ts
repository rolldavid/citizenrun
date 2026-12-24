import { describe, expect, it } from 'vitest';
import {
  COUNTY_PRIMARY_PARTY_BATCH22_MO_SOURCES,
  SOURCE_IDS,
  moPrimaryBatch22Period,
  parseGreeneMoCentralCommitteeLines,
  parseJacksonMoCentralCommitteePages,
} from './county-primary-party-batch22-mo.ts';
import type { PdfItem } from './va.ts';

const DAY = '2026-12-23';
const item = (x: number, y: number, str: string): PdfItem => ({ x, y, str, width: 10 });

describe('county-primary-party-batch22-mo', () => {
  it('registers all MO source ids with unique URLs and valid period gates', () => {
    expect(COUNTY_PRIMARY_PARTY_BATCH22_MO_SOURCES.map((s) => s.key)).toEqual([...SOURCE_IDS]);
    const urls = new Set(COUNTY_PRIMARY_PARTY_BATCH22_MO_SOURCES.map((s) => s.url));
    expect(urls.size).toBe(SOURCE_IDS.length);
    expect(moPrimaryBatch22Period('2026-08-15')).toBe(true);
    expect(moPrimaryBatch22Period('2026-08-04')).toBe(false);
    expect(moPrimaryBatch22Period('2028-09-01')).toBe(false);
  });

  it('parses Jackson County MO two-column official primary PDF while skipping Libertarian', () => {
    const page: PdfItem[] = [
      item(199, 760, 'JACKSON COUNTY, MISSOURI'),
      item(518, 760, 'Date: 8/12/2026'),
      item(223, 745, 'AUGUST 4, 2026'),
      item(234, 730, 'OFFICIAL'),
      item(18, 710, 'Registered Voters 247,018'),
      // Left column (x < 305)
      item(22, 680, 'B1 COMMITTEEMAN'),
      item(25, 668, '(REPUBLICAN)'),
      item(22, 650, 'Vote For 1'),
      item(26, 634, 'JORDAN VANCE'),
      item(216, 634, '481'),
      item(258, 634, '97.57%'),
      item(26, 620, 'Write-in'),
      item(222, 620, '12'),
      item(264, 620, '2.43%'),
      // Right column (x >= 305): Libertarian skipped + Democratic included
      item(315, 680, 'B1 COMMITTEEMAN'),
      item(318, 668, '(LIBERTARIAN)'),
      item(315, 650, 'Vote For 1'),
      item(319, 634, 'NO CANDIDATE FILED'),
      item(315, 600, 'B2 COMMITTEEWOMAN'),
      item(318, 588, '(DEMOCRATIC)'),
      item(315, 570, 'Vote For 1'),
      item(319, 554, 'AVERY MERCER'),
      item(510, 554, '215'),
      item(552, 554, '96.41%'),
      item(319, 540, 'Write-in'),
      item(516, 540, '8'),
      item(552, 540, '3.59%'),
    ];
    const read = parseJacksonMoCentralCommitteePages([page], 'https://jcebmo.org/doc.pdf', DAY);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows.map((r) => [r.party, r.officeTitle, r.seat, r.holder?.full, r.asOf])).toEqual([
      ['democratic', 'Central Committeewoman', 'B2', 'Avery Mercer', '2026-08-12'],
      ['republican', 'Central Committeeman', 'B1', 'Jordan Vance', '2026-08-12'],
    ]);
  });

  it('parses Greene County MO official primary summary PDF lines', () => {
    const lines = [
      'Summary Results Report OFFICIAL RESULTS',
      'MO Greene 260804 Primary 6110',
      'August 4, 2026 Greene County',
      'REP For Committeewoman - Ward 11',
      'Vote For 1',
      'TOTAL VOTE %',
      'Morgan Ellis 317 52.75%',
      'Taylor Finch 283 47.09%',
      'Write-In Totals 1 0.17%',
      'Total Votes Cast 601 100.00%',
      'REP For Committeeman - Ward 31',
      'Vote For 1',
      'Casey Rowan 191 100.00%',
      'Total Votes Cast 191 100.00%',
      'Election Summary - 08/11/2026',
    ];
    const read = parseGreeneMoCentralCommitteeLines(
      lines,
      'https://vote.greenecountymo.gov/doc.pdf',
      DAY,
    );
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows.map((r) => [r.party, r.officeTitle, r.seat, r.holder?.full, r.asOf])).toEqual([
      ['republican', 'Central Committeeman', 'Ward 31', 'Casey Rowan', '2026-08-11'],
      ['republican', 'Central Committeewoman', 'Ward 11', 'Morgan Ellis', '2026-08-11'],
    ]);
  });
});
