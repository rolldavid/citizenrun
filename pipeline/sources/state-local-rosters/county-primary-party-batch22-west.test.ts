import { describe, expect, it } from 'vitest';
import {
  COUNTY_PRIMARY_PARTY_BATCH22_WEST_SOURCES,
  SOURCE_IDS,
  parseCampbellWyCommitteeLines,
  parseCarbonWyCommitteeLines,
  parseCowleyKsAbstractPages,
  parseCrawfordKsCommitteeLines,
  parseFranklinKsCommitteeLines,
  parseTetonWyCommitteeLines,
  westPrimaryBatch22Period,
} from './county-primary-party-batch22-west.ts';
import type { PdfItem } from './va.ts';

const DAY = '2026-12-23';
const item = (x: number, y: number, str: string): PdfItem => ({ x, y, str, width: 10 });

describe('county-primary-party-batch22-west', () => {
  it('registers all WY and KS source ids with unique URLs and valid period gates', () => {
    expect(COUNTY_PRIMARY_PARTY_BATCH22_WEST_SOURCES.map((s) => s.key)).toEqual([...SOURCE_IDS]);
    const urls = new Set(COUNTY_PRIMARY_PARTY_BATCH22_WEST_SOURCES.map((s) => s.url));
    expect(urls.size).toBe(SOURCE_IDS.length);
    expect(westPrimaryBatch22Period('WY', '2026-08-25')).toBe(true);
    expect(westPrimaryBatch22Period('WY', '2026-08-18')).toBe(false);
    expect(westPrimaryBatch22Period('KS', '2026-08-15')).toBe(true);
    expect(westPrimaryBatch22Period('KS', '2026-08-04')).toBe(false);
  });

  it('parses Campbell County and Carbon County WY official primary PDF lines', () => {
    const campbell = [
      'Precinct Summary Results Report OFFICIAL RESULTS',
      'PRIMARY ELECTION',
      'August 18, 2026 Campbell County',
      'REP PRECINCT COMMITTEEMAN 01-01',
      'Vote For 2',
      'Jordan Vance 187',
      'Avery Mercer 167',
      'Morgan Ellis 119',
      'Write-In Totals 4',
      'Total Votes Cast 477',
      'DEM PRECINCT COMMITTEEWOMAN 01-07',
      'Vote For 1',
      'Taylor Finch 21',
      'Write-In Totals 0',
      'Total Votes Cast 21',
    ];
    const cr = parseCampbellWyCommitteeLines(campbell, 'https://www.campbellcountywy.gov/doc', DAY);
    expect(cr.kind).toBe('ok');
    if (cr.kind !== 'ok') return;
    expect(cr.rows.map((r) => [r.party, r.officeTitle, r.seat, r.holder?.full])).toEqual([
      ['democratic', 'Precinct Committeewoman', 'Precinct 01-07', 'Taylor Finch'],
      ['republican', 'Precinct Committeeman', 'Precinct 01-01', 'Avery Mercer'],
      ['republican', 'Precinct Committeeman', 'Precinct 01-01', 'Jordan Vance'],
    ]);

    const carbon = [
      'Summary Results Report OFFICIAL RESULTS',
      'Carbon Primary 2026',
      'August 18, 2026 Carbon County',
      'REP REP PCT COMMITTEEWOMAN 1-2 01-02',
      'Vote For 1',
      'Casey Rowan 96',
      'Write-In Totals 2',
      'Total Votes Cast 98',
      'Election Summary - 08/20/2026 03:18PM',
    ];
    const cb = parseCarbonWyCommitteeLines(carbon, 'https://www.carboncountywy.gov/doc', DAY);
    expect(cb.kind).toBe('ok');
    if (cb.kind !== 'ok') return;
    expect(cb.rows).toHaveLength(1);
    expect(cb.rows[0]?.seat).toBe('Precinct 1-2');
    expect(cb.rows[0]?.holder?.full).toBe('Casey Rowan');
  });

  it('parses Teton County WY official sitting roster PDFs with line wrapping', () => {
    const demLines = [
      '2027-2029',
      'Democrat Precinct Committee Men and Committee Women',
      '1-1 (1 PCW, 1 PCM) South Valley – Quinn Calder',
      '1-2 (2 PCW, 2 PCM) East Valley – Riley Hollis/ Parker',
      'Brooks',
    ];
    const read = parseTetonWyCommitteeLines(
      demLines,
      'democratic',
      'https://www.tetoncountywy.gov/dem',
      DAY,
    );
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['Precinct 1-1', 'Quinn Calder'],
      ['Precinct 1-2', 'Parker Brooks'],
      ['Precinct 1-2', 'Riley Hollis'],
    ]);
  });

  it('parses Cowley County KS official abstract PDFs by x-coordinate', () => {
    const page: PdfItem[] = [
      item(320, 760, 'OFFICIAL ABSTRACT OF VOTES CAST IN PRIMARY ELECTION HELD AUGUST 4, 2026'),
      item(44, 740, 'REPUBLICAN BALLOT CAST TURNOUT'),
      item(44, 720, 'NAME OF OFFICE OR QUESTION'),
      item(236, 720, 'NAME OF PERSON VOTED FOR'),
      item(394, 720, 'TOTAL'),
      item(44, 690, 'Maple Committeeman'),
      item(236, 690, 'Sage Holloway'),
      item(407, 690, '130'),
      item(44, 670, 'Cedar Committeewoman'),
      item(236, 670, '*Drew Kendall'),
      item(412, 670, '9'),
      item(44, 650, 'Oak Committeeman'),
      item(417, 650, '0'),
    ];
    const read = parseCowleyKsAbstractPages(
      [page],
      'republican',
      'https://www.cowleycountyks.gov/rep',
      DAY,
    );
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows.map((r) => [r.officeTitle, r.seat, r.holder?.full])).toEqual([
      ['Precinct Committeeman', 'Maple', 'Sage Holloway'],
      ['Precinct Committeewoman', 'Cedar', 'Drew Kendall'],
    ]);
  });

  it('parses Crawford County and Franklin County KS official primary PDFs', () => {
    const crawford = [
      'Summary Results Report OFFICIAL RESULTS',
      '2026 Statewide Primary',
      'August 4, 2026 Crawford',
      'DEM For Precinct Committeeman Maple',
      'Vote For 1',
      'Robin Sterling 44 30 10 4 0',
      'Write-In Totals 2 2 0 0 0',
      'Total Votes Cast 46 32 10 4 0',
    ];
    const cRead = parseCrawfordKsCommitteeLines(
      crawford,
      'https://www.crawfordcountykansas.org/doc.pdf',
      DAY,
    );
    expect(cRead.kind).toBe('ok');
    if (cRead.kind !== 'ok') return;
    expect(cRead.rows.map((r) => [r.party, r.seat, r.holder?.full])).toEqual([
      ['democratic', 'Maple', 'Robin Sterling'],
    ]);

    const franklin = [
      'Summary Precinct Results Report OFFICIAL RESULTS',
      'Kansas Primary Election',
      'August 4, 2026 Franklin County, Kansas',
      'REP Committeewoman Cedar Township',
      'Vote For 1',
      'Dakota Wren 68 55 10 3 0',
      'Write-In Totals 1 1 0 0 0',
      'Total Votes Cast 69 56 10 3 0',
    ];
    const fRead = parseFranklinKsCommitteeLines(
      franklin,
      'https://www.franklincountyks.gov/doc.pdf',
      DAY,
    );
    expect(fRead.kind).toBe('ok');
    if (fRead.kind !== 'ok') return;
    expect(fRead.rows.map((r) => [r.party, r.seat, r.holder?.full])).toEqual([
      ['republican', 'Cedar Township', 'Dakota Wren'],
    ]);
  });
});
