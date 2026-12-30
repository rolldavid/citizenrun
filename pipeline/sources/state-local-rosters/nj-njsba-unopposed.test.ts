import { describe, expect, it } from 'vitest';
import { writeXlsx } from '../../lib/xlsx.ts';
import {
  computeNjBoardAgreement,
  normalizeNjSchoolDistrictName,
  parseNjNjsbaWorkbook,
  resolveNjCountyFromSheet,
} from './nj-njsba-unopposed.ts';

describe('New Jersey school board unopposed candidate workbook reader', () => {
  it('resolves county sheet names and normalizes abbreviated NJ school district titles', () => {
    expect(resolveNjCountyFromSheet('Atlantic')).toBe('Atlantic');
    expect(resolveNjCountyFromSheet('Cape May Candidates')).toBe('Cape May');
    expect(resolveNjCountyFromSheet('Morris - Nov 2026')).toBe('Morris');
    expect(resolveNjCountyFromSheet('Statewide Summary')).toBeNull();

    expect(normalizeNjSchoolDistrictName('E. Hanover Twp. BOE')).toBe(
      'East Hanover Township School District',
    );
    expect(normalizeNjSchoolDistrictName('N. Plainfield Boro Public Schools')).toBe(
      'North Plainfield Borough School District',
    );
    expect(normalizeNjSchoolDistrictName('Lenape Reg. H.S.')).toBe(
      'Lenape Regional High School District',
    );
    expect(normalizeNjSchoolDistrictName('Mt. Olive Twp. Sch. Dist.')).toBe(
      'Mount Olive Township School District',
    );
  });

  it('reads unopposed contests across county sheets, drops email columns on read, and records nobody_filed chairs', async () => {
    const workbook = await writeXlsx([
      {
        name: 'Statewide Summary',
        rows: [
          ['County', 'Total Candidates', 'Open Seats'],
          ['Atlantic', 45, 50],
        ],
      },
      {
        name: 'Morris Candidates',
        rows: [
          [
            'District',
            'Town',
            'Term',
            'Seats',
            'Candidate Name',
            'Email Address',
            'Home Address',
            'Incumbent',
          ],
          // Unopposed 3-seat contest with 2 candidates -> 2 unopposed winners + 1 nobody_filed seat.
          [
            'E. Hanover Twp. BOE',
            'East Hanover',
            '3-Year Full Term',
            3,
            'Avery Morgan',
            'avery.morgan@example.test',
            '100 Sample St, East Hanover NJ 07936',
            'Yes',
          ],
          [
            'E. Hanover Twp. BOE',
            'East Hanover',
            '3-Year Full Term',
            3,
            'Jordan Ellis',
            'jordan.ellis@example.test',
            '200 Sample Ave, East Hanover NJ 07936',
            'No',
          ],
          // Contested 1-seat unexpired contest with 2 candidates -> must be skipped.
          [
            'E. Hanover Twp. BOE',
            'East Hanover',
            '1-Year Unexpired',
            1,
            'Casey Reed',
            'casey.reed@example.test',
            '300 Sample Rd, East Hanover NJ 07936',
            'No',
          ],
          [
            'E. Hanover Twp. BOE',
            'East Hanover',
            '1-Year Unexpired',
            1,
            'Taylor Brooks',
            'taylor.brooks@example.test',
            '400 Sample Ln, East Hanover NJ 07936',
            'No',
          ],
          // Unopposed 1-seat contest with 0 candidates -> 1 nobody_filed seat.
          ['Mendham Boro', 'Mendham Borough', '2-Year Unexpired', 1, 'No Candidate', '', '', 'No'],
        ],
      },
      {
        name: 'Burlington Candidates',
        rows: [
          [
            'School District',
            'Municipality',
            'Term',
            'Openings',
            'First Name',
            'Last Name',
            'Email',
          ],
          ['Lenape Reg.', 'Medford', '3 Year', 1, 'Riley', 'Parker', 'riley.parker@example.test'],
        ],
      },
    ]);

    const parsed = await parseNjNjsbaWorkbook(workbook, { readOn: '2026-12-30' });

    expect(parsed.countiesRead).toBe(2);
    expect(parsed.droppedContactColumns).toBe(3);
    expect(parsed.droppedContactRows).toBe(0);
    expect(parsed.contestedSkipped).toBe(1);
    expect(parsed.unopposedContests).toBe(3);
    expect(parsed.rows).toHaveLength(3);

    // Every emitted row is unofficial association data and carries zero contact PII.
    for (const row of parsed.rows) {
      expect(row.quote).toContain('Elected without an opponent');
      expect(row.quote).toContain('unofficial');
      expect(row.quote).not.toContain('@');
      expect(row.quote).not.toContain('Sample St');
      expect(row.quote).not.toContain('Sample Ave');
      expect(row.selection).toBe('elected');
      expect(row.termStart).toBe('2027-01');
    }

    expect(
      parsed.rows.map((r) => `${r.unit.county ?? ''}|${r.unit.name}|${r.holder?.full ?? ''}`),
    ).toEqual([
      'Burlington|Lenape Regional District|Riley Parker',
      'Morris|East Hanover Township School District|Avery Morgan',
      'Morris|East Hanover Township School District|Jordan Ellis',
    ]);

    expect(parsed.nobodyFiled).toEqual([
      {
        county: 'Morris',
        district: 'E. Hanover Twp. BOE',
        normalizedDistrict: 'East Hanover Township School District',
        town: 'East Hanover',
        term: '3-Year Full Term',
        seats: 3,
        filed: 2,
        unfilled: 1,
        status: 'nobody_filed',
      },
      {
        county: 'Morris',
        district: 'Mendham Boro',
        normalizedDistrict: 'Mendham Borough School District',
        town: 'Mendham Borough',
        term: '2-Year Unexpired',
        seats: 1,
        filed: 0,
        unfilled: 1,
        status: 'nobody_filed',
      },
    ]);

    // Agreement check against official board pages.
    const official = new Map<string, ReadonlySet<string>>([
      ['morris|east hanover', new Set(['avery morgan', 'patricia lane'])],
    ]);
    const agreement = computeNjBoardAgreement(parsed.rows, official);
    expect(agreement).toEqual({ compared: 2, agreed: 1, agreementRate: 0.5 });
  });
});
