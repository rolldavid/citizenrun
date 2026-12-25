import { describe, expect, it } from 'vitest';
import type { PdfItem } from './va.ts';
import {
  COUNTY_PRIMARY_PARTY_BATCH23_SOURCES,
  SOURCE_IDS,
  countyPrimaryBatch23Period,
  parseMiCalhounSovPages,
  parseOrClatsopLines,
  parsePaElkLines,
  parsePaSnyderLines,
  parsePaSusquehannaPages,
  parseWySweetwaterLines,
} from './county-primary-party-batch23.ts';

function row(y: number, cols: readonly [number, string][]): PdfItem[] {
  return cols.map(([x, str]) => ({ x, y, str, width: 10 }));
}

describe('county-primary-party-batch23 (MI, OR, WY, PA certified 2026 primary PDFs)', () => {
  it('declares all six sources and validates state period windows', () => {
    expect(COUNTY_PRIMARY_PARTY_BATCH23_SOURCES.map((s) => s.key)).toEqual([...SOURCE_IDS]);
    expect(countyPrimaryBatch23Period('MI', '2026-12-23')).toBe(true);
    expect(countyPrimaryBatch23Period('OR', '2026-12-23')).toBe(true);
    expect(countyPrimaryBatch23Period('WY', '2026-12-23')).toBe(true);
    expect(countyPrimaryBatch23Period('PA', '2026-12-23')).toBe(true);
    expect(countyPrimaryBatch23Period('WY', '2026-08-01')).toBe(false);
  });

  it('parses Calhoun County MI official SOVC precinct delegates and enforces checksum', () => {
    const cover: PdfItem[] = [
      ...row(590, [
        [8, 'Page: 1 of 138'],
        [680, '8/13/2026 9:59:01 AM'],
      ]),
      ...row(560, [[10, 'Statement of Votes Cast']]),
      ...row(540, [[10, 'Calhoun County, Michigan']]),
      ...row(520, [[10, 'August 04, 2026']]),
      ...row(500, [[10, 'OFFICIAL RESULTS']]),
    ];
    const contest: PdfItem[] = [
      ...row(568, [[9, 'City of Marshall, Precinct 1 Delegate (DEM) (Vote for 2)']]),
      ...row(508, [
        [221, 'Voters'],
        [374, 'Alice Sample'],
        [385, '(DEM)'],
        [458, 'Bob'],
        [469, 'Example'],
        [480, '(DEM)'],
        [553, 'Carol Tester'],
        [564, '(DEM)'],
        [650, 'Total Votes'],
        [678, 'Unresolved'],
        [689, 'Write-In'],
      ]),
      ...row(398, [
        [285, 'County - Total'],
        [373, '285'],
        [462, '374'],
        [552, '100'],
        [641, '759'],
        [703, '8'],
      ]),
    ];
    const res = parseMiCalhounSovPages([cover, contest], '2026-12-23');
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows.map((r) => r.holder?.full ?? '')).toEqual(['Bob Example', 'Alice Sample']);
    expect(res.rows[0]?.seat).toBe('City of Marshall Precinct 1');
    expect(res.counts.droppedContact).toBe(0);
  });

  it('parses Clatsop County OR official PCP summary and rejects unofficial reports', () => {
    const lines = [
      'Precinct Committee Person Summary OFFICIAL RESULTS',
      'Clatsop County',
      'May 19, 2026 Primary Election Clatsop',
      'Election Summary - 06/15/2026 10:00 AM',
      'DEM Precinct Committee Person - Democrat 101 - Astoria West',
      'Vote For 2',
      'TOTAL',
      'Alice Sample 339',
      'Bob Example 359',
      'Carol Tester 120',
      'Write-In Totals 68',
      'Overvotes 0',
      'REP Precinct Committee Person - Republican 123 - Cannon Beach',
      'Vote For 1',
      'TOTAL',
      'David Mock 150',
      'Write-In Totals 5',
      'Overvotes 0',
    ];
    const res = parseOrClatsopLines(lines, '2026-12-23');
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows.map((r) => `${r.party ?? ''}:${r.holder?.full ?? ''}`)).toEqual([
      'democratic:Bob Example',
      'democratic:Alice Sample',
      'republican:David Mock',
    ]);
    const unoff = parseOrClatsopLines(['UNOFFICIAL RESULTS', ...lines.slice(1)], '2026-12-23');
    expect(unoff.kind).toBe('format');
  });

  it('parses Sweetwater County WY official precinct committeemen and committeewomen', () => {
    const lines = [
      'Sweetwater County, Wyoming OFFICIAL RESULTS',
      'Primary 2026',
      'August 18, 2026 Primary Election Summary',
      'Election Summary - 08/31/2026 02:36PM Page 1 of 40',
      'REP PRECINCT COMMITTEEMAN 01-2',
      'Vote For 1',
      'TOTAL VOTE %',
      'ROBERT A. SAMPLE 21 87.50%',
      'Write-In Totals 3 12.50%',
      'Contest Totals 33',
      'DEM PRECINCT COMMITTEEWOMAN 23-2',
      'Vote For 1',
      'TOTAL VOTE %',
      'MARIA EXAMPLE 45 90.00%',
      'Write-In Totals 5 10.00%',
      'Contest Totals 50',
    ];
    const res = parseWySweetwaterLines(lines, '2026-12-23');
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(2);
    expect(res.rows[0]?.officeTitle).toBe('Precinct Committeeman, Precinct 01-2');
    expect(res.rows[1]?.officeTitle).toBe('Precinct Committeewoman, Precinct 23-2');
  });

  it('parses Snyder and Elk PA official precinct summaries', () => {
    const snyderLines = [
      'Summary Results Report OFFICIAL RESULTS',
      'General Primary Election',
      'May 19, 2026 SNYDER COUNTY',
      'Precinct Summary - 06/02/2026 12:01 PM 1 of 75',
      'DEM GOVERNOR',
      'Vote For 1',
      'TOTAL Election Mail Provision',
      'JANE SAMPLE 34 22 12 0',
      'Contest Totals 35 23 12 0',
      'COUNTY COMMITTEE BEAVERTOWN BORO',
      'Vote For 2',
      'TOTAL Election Mail Provision',
      'CRISTI A EXAMPLE 34 22 12 0',
      'Write-In Totals 0 0 0 0',
      'Contest Totals 70 46 24 0',
    ];
    const snRes = parsePaSnyderLines(snyderLines, '2026-12-23');
    expect(snRes.kind).toBe('ok');
    if (snRes.kind === 'ok') {
      expect(snRes.rows).toHaveLength(1);
      expect(snRes.rows[0]?.holder?.full).toBe('Cristi A Example');
    }

    const elkLines = [
      'Summary Results Report OFFICIAL RESULTS',
      'General Primary 2026',
      'May 19, 2026 Elk',
      'Precinct Summary - 05/27/2026 10:36 AM Page 1 of 10',
      'DEM ELK COUNTY DEMOCRATIC COMMITTEE MEMBER FOX #1',
      'Vote For 2',
      'TOTAL Election Day Provisional',
      'JOHN SAMPLE 101 80 21',
      'JOAN EXAMPLE 102 82 20',
      'Write-In Totals 0 0 0',
      'Contest Totals 203 162 41',
    ];
    const elkRes = parsePaElkLines(elkLines, '2026-12-23');
    expect(elkRes.kind).toBe('ok');
    if (elkRes.kind === 'ok') {
      expect(elkRes.rows).toHaveLength(2);
      expect(elkRes.rows[0]?.seat).toBe('Fox #1');
    }
  });

  it('parses Susquehanna County PA official canvass column layout and skips (WI) write-ins', () => {
    const cover: PdfItem[] = [
      ...row(700, [[50, 'CERTIFICATION OF COMPUTATION']]),
      ...row(680, [[50, 'Date: 6/8/2026']]),
      ...row(660, [[50, 'MAY 19, 2026']]),
    ];
    const page: PdfItem[] = [
      ...row(740, [[50, 'OFFICIAL']]),
      ...row(720, [[50, 'CLIFFORD MBR DEM COMMITTEE']]),
      ...row(700, [[50, '(DEMOCRATIC)']]),
      ...row(680, [
        [210, 'MARYANN'],
        [300, 'MAEVE'],
        [390, 'DAVID'],
      ]),
      ...row(670, [
        [100, 'Voters'],
        [135, 'I'],
        [150, 'Votes'],
        [185, 'I'],
        [210, 'SAMPLE'],
        [285, 'I'],
        [300, 'EXAMPLE'],
        [375, 'I'],
        [390, 'MOCK (WI)'],
        [465, 'I'],
        [480, 'Write-in'],
      ]),
      ...row(650, [[50, 'Jurisdiction Wide']]),
      ...row(580, [
        [210, '60'],
        [300, '56'],
        [390, '2'],
        [485, '0'],
      ]),
      ...row(575, [[50, 'Total']]),
    ];
    const res = parsePaSusquehannaPages([cover, page], '2026-12-23');
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows.map((r) => r.holder?.full ?? '')).toEqual(['Maryann Sample', 'Maeve Example']);
    expect(res.rows[0]?.seat).toBe('Clifford');
  });
});
