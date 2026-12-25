import { describe, expect, it } from 'vitest';
import {
  IN_ENR_SCHOOL_BOARDS,
  parseInAllOfficeSchoolBoards,
  resolveIndianaSchoolDistrictLabel,
} from './in-enr-school-boards.ts';
import { rowCarriesContact } from './types.ts';

const CSV_HEADER =
  'JurisdictionName,Office,OfficeCategory,NameonBallot,NumberofOfficeSeats,TotalVotes,Winner,ReportingCountyName';

describe('Indiana AllOfficeResults.csv school boards reader', () => {
  it('resolves school corporation names from JurisdictionName or falls back to Office text', () => {
    expect(resolveIndianaSchoolDistrictLabel('Avon Comm Schools', 'School Board District 1')).toBe(
      'Avon Comm Schools',
    );
    expect(
      resolveIndianaSchoolDistrictLabel('D4', 'Carmel Clay School Board Member District 4'),
    ).toBe('Carmel Clay');
    expect(
      resolveIndianaSchoolDistrictLabel(
        '1 Keener,2 Kankakee,3 Wheatfield',
        'Kankakee Valley School Corporation Board Member At-Large',
      ),
    ).toBe('Kankakee Valley School Corporation');
    expect(resolveIndianaSchoolDistrictLabel('4', 'District 4')).toBeNull();
  });

  it('sums multi-county votes, cross-checks Winner flags against top-N, enforces Certified=T, and computes two-cycle board sizes', () => {
    const csv2024 = [
      CSV_HEADER,
      // Multi-county school board race: Bob wins after summing two counties (400 + 350 > 600)
      'Benton Community School Corporation,Benton Community School Board At-Large,School Board,ALICE MONROE,1,600,N,Benton',
      'Benton Community School Corporation,Benton Community School Board At-Large,School Board,BOB HENDERSON,1,400,Y,Benton',
      'Benton Community School Corporation,Benton Community School Board At-Large,School Board,BOB HENDERSON,1,350,Y,Tippecanoe',
      // 2 more seats in 2024 (total 3 in 2024)
      'Benton Community School Corporation,Benton Community School Board District 2,School Board,CAROL PEREZ,2,820,Y,Benton',
      'Benton Community School Corporation,Benton Community School Board District 2,School Board,DAVID KIM,2,790,Y,Benton',
      'Benton Community School Corporation,Benton Community School Board District 2,School Board,EVAN RUNNER,2,500,N,Benton',
      // Non-school contest ignored
      'Benton,Township Trustee,Township,IGNORE TRUSTEE,1,900,Y,Benton',
      // Disagreement between Winner flag and top-N -> held
      'Batesville Community School Corporation,School Board District 1,School Board,WRONG FLAG,1,100,Y,Ripley',
      'Batesville Community School Corporation,School Board District 1,School Board,HIGH VOTES,1,500,N,Ripley',
    ].join('\n');

    const csv2026 = [
      CSV_HEADER,
      // 2 seats in 2026 -> 3 + 2 = 5 bodySize across 2024 + 2026
      'Benton Community School Corporation,Benton Community School Board District 3,School Board,FIONA CLARK,2,910,Y,Benton',
      'Benton Community School Corporation,Benton Community School Board District 3,School Board,GEORGE PATEL,2,880,Y,Benton',
    ].join('\n');

    // Uncertified 2026 file must be skipped while certified 2024 loads cleanly.
    const only2024 = parseInAllOfficeSchoolBoards(
      [
        { electionDate: '2024-11-05', csvText: csv2024, certified: true },
        { electionDate: '2026-11-03', csvText: csv2026, certified: false },
      ],
      { readOn: '2026-12-24' },
    );

    expect(only2024).not.toBeNull();
    expect(only2024?.skippedUncertified).toBe(1);
    expect(only2024?.skippedDisagreement).toBe(1);
    expect(only2024?.rows.map((r) => r.holder?.full)).toEqual([
      'Bob Henderson',
      'Carol Perez',
      'David Kim',
    ]);
    expect(only2024?.rows.every((r) => !rowCarriesContact(r))).toBe(true);

    // Once 2026 is certified, both cycles merge and bodySize resolves to 5.
    const bothCertified = parseInAllOfficeSchoolBoards(
      [
        { electionDate: '2024-11-05', csvText: csv2024, certified: true },
        { electionDate: '2026-11-03', csvText: csv2026, certified: true },
      ],
      { readOn: '2026-12-24' },
    );
    expect(bothCertified?.rows).toHaveLength(5);
    expect(bothCertified?.rows[0]).toMatchObject({
      directory: IN_ENR_SCHOOL_BOARDS.key,
      unit: {
        state: 'IN',
        name: 'Benton Community School Corporation',
        kind: 'school_district',
      },
      bodySize: 5,
      selection: 'elected',
      electionYears: [2024, 2026],
    });
  });

  it('supports an explicit district alias map for cryptic district labels', () => {
    const csv = [CSV_HEADER, 'D4,District 4,School Board,HANNAH REED,1,420,Y,Allen'].join('\n');
    const withoutAlias = parseInAllOfficeSchoolBoards(
      [{ electionDate: '2024-11-05', csvText: csv, certified: true }],
      { readOn: '2026-12-24' },
    );
    expect(withoutAlias?.rows).toHaveLength(0);
    expect(withoutAlias?.skippedUnresolvedLabel).toBe(1);

    const withAlias = parseInAllOfficeSchoolBoards(
      [{ electionDate: '2024-11-05', csvText: csv, certified: true }],
      {
        readOn: '2026-12-24',
        districtAliases: new Map([['d4', 'Fort Wayne Community Schools']]),
      },
    );
    expect(withAlias?.rows).toHaveLength(1);
    expect(withAlias?.rows[0]?.unit.name).toBe('Fort Wayne Community Schools');
    expect(withAlias?.rows[0]?.unit.county).toBe('Allen County');
  });
});
