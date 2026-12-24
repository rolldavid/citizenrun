import { describe, expect, it } from 'vitest';
import {
  COUNTY_PRIMARY_PARTY_BATCH21_SOURCES,
  SOURCE_IDS,
  ilPartyBatch21Period,
  orPartyBatch21Period,
  parseIlMontgomeryPages,
  parseOrBentonPcpLines,
  parseOrOcvrDp012Pages,
  parseWyParkLines,
  wyPartyBatch21Period,
} from './county-primary-party-batch21.ts';
import type { PdfItem } from './va.ts';

function item(x: number, y: number, str: string): PdfItem {
  return { x, y, str, width: 20 };
}

describe('county-primary-party-batch21 (OR, WY, IL 2026 party rosters)', () => {
  it('registers SOURCE_IDS and enforces period gates', () => {
    expect(COUNTY_PRIMARY_PARTY_BATCH21_SOURCES.map((s) => s.key)).toEqual([...SOURCE_IDS]);
    expect(orPartyBatch21Period('2026-12-23')).toBe(true);
    expect(orPartyBatch21Period('2026-05-01')).toBe(false);
    expect(wyPartyBatch21Period('2026-12-23')).toBe(true);
    expect(wyPartyBatch21Period('2026-08-01')).toBe(false);
    expect(ilPartyBatch21Period('2026-12-23')).toBe(true);
    expect(ilPartyBatch21Period('2026-03-01')).toBe(false);
  });

  it('parses Benton County OR official PCP summary PDFs', () => {
    const read = parseOrBentonPcpLines(
      [
        'Democrat Precinct Committeeperson Summary Benton County May 2026 Primary Election May 19, 2026 OFFICIAL RESULTS',
        'DEM PCP - 06/12/2026 12:44PM Page 1 of 14',
        'DEM Precinct Committee Person - Democrat 01',
        'Vote For 2',
        'TOTAL',
        'Avery Lin 580',
        'Jordan Vega 595',
        'Write-In Totals 12',
        'DEM Precinct Committee Person - Democrat 02',
        'Vote For 2',
        'No Candidate Filed 0',
      ],
      'democratic',
      '2026-12-23',
    );
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.rows).toHaveLength(2);
      expect(read.counts.unread).toBe(1);
      expect(read.rows.map((r) => r.holder?.full)).toEqual(['Jordan Vega', 'Avery Lin']);
      expect(read.rows[0]?.asOf).toBe('2026-06-12');
    }
  });

  it('parses Oregon OCVR DP-012 PDFs by x-coordinate and drops Voter ID, addresses, and phones', () => {
    const page: PdfItem[] = [
      item(27, 560, 'County: POLK Date : 9/30/2026 8:59:14 AM'),
      item(27, 545, 'Precinct Committee Person Report Report No. : DP-012'),
      item(58, 520, 'Voter ID'),
      item(112, 520, 'Name'),
      item(270, 520, 'Mailing Address'),
      item(414, 520, 'Residential Address'),
      item(549, 520, 'Status'),
      item(600, 520, 'Phone'),
      item(670, 520, 'Assignment'),
      item(27, 500, 'Party :'),
      item(85, 500, 'Democrat'),
      item(40, 486, 'Precinct :'),
      item(103, 486, '102'),
      item(58, 455, '200032919'),
      item(112, 455, 'Patel, Morgan'),
      item(270, 455, 'PO BOX 163 SAMPLE OR 97371'),
      item(414, 455, '4955 N OAK GROVE RD SAMPLE OR 97371'),
      item(549, 455, 'A'),
      item(600, 455, '(503) 555-0199'),
      item(670, 455, 'Elected'),
      item(58, 430, '200032920'),
      item(112, 430, 'Brooks, Casey'),
      item(414, 430, '100 MAIN ST SAMPLE OR 97371'),
      item(549, 430, 'A'),
      item(670, 430, 'Appointed'),
      item(49, 400, 'Total Committee Persons: 2 Total Vacancies: 5'),
    ];
    const read = parseOrOcvrDp012Pages('or-polk-democratic-pcp', [page], '2026-12-23');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(2);
    expect(read.counts.unread).toBe(5);
    expect(read.rows[0]?.holder?.full).toBe('Morgan Patel');
    expect(read.rows[0]?.selection).toBe('elected');
    expect(read.rows[1]?.holder?.full).toBe('Casey Brooks');
    expect(read.rows[1]?.selection).toBe('appointed');
    for (const row of read.rows) {
      expect(row.quote).not.toContain('OAK GROVE');
      expect(row.quote).not.toContain('555-0199');
      expect(row.quote).not.toContain('200032919');
    }
  });

  it('parses Park County WY August 18, 2026 official primary summary PDF', () => {
    const read = parseWyParkLines(
      [
        'OFFICIAL RESULTS Park County, Wyoming PRIMARY ELECTION Election Summary August 18, 2026',
        'County-Election Summary - 08/21/2026 09:25AM Page 6 of 31',
        'REP PRECINCT COMMITTEEMAN PCT 1-1',
        'Vote For 2',
        'TAYLOR KIM 199 70.57%',
        'Write-In Totals 83 29.43%',
        'DEM PRECINCT COMMITTEEWOMAN PCT 1-1',
        'Vote For 1',
        'RILEY MORALES 64 91.43%',
        'Write-In Totals 6 8.57%',
      ],
      '2026-12-23',
    );
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.rows).toHaveLength(2);
      expect(read.rows[0]?.party).toBe('republican');
      expect(read.rows[0]?.seat).toBe('1-1');
      expect(read.rows[1]?.party).toBe('democratic');
      expect(read.rows[1]?.asOf).toBe('2026-08-21');
    }
  });

  it('parses Montgomery County IL committeeperson PDF by x-coordinate and drops address, phone, email', () => {
    const page: PdfItem[] = [
      item(21.8, 515.5, 'REPUBLICAN PRECINCT COMMITTEEPERSONS'),
      item(21.8, 484.7, 'Precinct'),
      item(99.7, 484.7, 'Name'),
      item(213.4, 484.7, 'Address'),
      item(348.4, 484.7, 'City'),
      item(447.2, 484.7, 'State Zip'),
      item(525.1, 484.7, 'Phone'),
      item(603.0, 484.7, 'email'),
      item(21.8, 448.8, 'AUDUBON'),
      item(21.8, 427.8, "BOIS D'ARC"),
      item(99.8, 427.8, 'QUINN BENNETT'),
      item(213.6, 427.8, '211 E SAMPLE AVE'),
      item(348.5, 427.8, 'SAMPLEVILLE'),
      item(447.2, 427.8, 'IL 62056'),
      item(525.1, 427.8, '217-555-0100'),
      item(603.0, 427.8, 'quinn@example.test'),
    ];
    const read = parseIlMontgomeryPages([page], 'republican', '2026-12-23');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(1);
    expect(read.counts.unread).toBe(1);
    expect(read.rows[0]?.holder?.full).toBe('Quinn Bennett');
    expect(read.rows[0]?.seat).toBe("Bois D'Arc");
    expect(read.rows[0]?.quote).not.toContain('SAMPLE AVE');
    expect(read.rows[0]?.quote).not.toContain('555-0100');
    expect(read.rows[0]?.quote).not.toContain('example.test');
  });
});
