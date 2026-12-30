import { describe, expect, it } from 'vitest';
import {
  countyLocalDirectories,
  parseCountyBoardDistricts,
  parseCountyLocalDirectory,
  parseWaukeshaSchoolSection,
} from './county-local-directories.ts';

describe('Wisconsin Clark, Kewaunee county boards and Waukesha school section', () => {
  it('parses Clark County Board (29 supervisors) with District No. N (wards) headings and strips emails/addresses', () => {
    const clark = countyLocalDirectories('WI').find(
      (e) => e.directory === 'wi-clark-local-directory',
    );
    expect(clark?.county_board).toEqual({ expected_districts: 29, term_end: '2028-04' });
    if (!clark || !clark.county_board) return;

    const lines: string[] = ['Clark County Board of Supervisors'];
    for (let i = 1; i <= 29; i += 1) {
      const suffix = String.fromCharCode(64 + ((i - 1) % 26) + 1);
      lines.push(`District No. ${String(i)} (Town of Sample, Ward ${String(i)})`);
      lines.push(`Avery${suffix} Sample${suffix} sample${String(i)}@example.gov`);
      lines.push(`N${String(1000 + i)} County Road A, Neillsville, WI 54456`);
    }

    const parsed = parseCountyBoardDistricts({
      entry: clark,
      lines,
      expectedDistricts: clark.county_board.expected_districts,
      termEnd: clark.county_board.term_end,
      editionDate: '2026',
      sourceUrl: clark.edition_link.direct_url,
      readOn: '2026-12-29',
      placeNames: new Set(),
    });

    expect(parsed.diagnostics.accepted).toBe(true);
    expect(parsed.diagnostics.capturedDistricts).toBe(29);
    expect(parsed.rows).toHaveLength(29);
    expect(parsed.rows[0]?.seat).toBe('District 1');
    expect(parsed.rows[28]?.seat).toBe('District 29');
    expect(parsed.rows.every((r) => r.termEnd === '2028-04')).toBe(true);
    const serialized = JSON.stringify(parsed.rows);
    expect(serialized).not.toContain('@example.gov');
    expect(serialized).not.toContain('County Road A');
  });

  it('parses Kewaunee County Board (20 supervisors) including split "District No . N," headings and strips home addresses', () => {
    const kewaunee = countyLocalDirectories('WI').find(
      (e) => e.directory === 'wi-kewaunee-local-directory',
    );
    expect(kewaunee?.county_board).toEqual({ expected_districts: 20, term_end: '2028-04' });
    if (!kewaunee || !kewaunee.county_board) return;

    const lines: string[] = ['Kewaunee County Board of Supervisors'];
    for (let i = 1; i <= 20; i += 1) {
      const suffix = String.fromCharCode(64 + i);
      if (i % 2 === 1) {
        lines.push(`District No . ${String(i)},`);
      } else {
        // Two-line split heading
        lines.push('District No .');
        lines.push(`${String(i)},`);
      }
      lines.push(
        `Jordan${suffix} Example${suffix}, E${String(4000 + i)} County Road C, Kewaunee, WI 54216`,
      );
    }

    const parsed = parseCountyBoardDistricts({
      entry: kewaunee,
      lines,
      expectedDistricts: kewaunee.county_board.expected_districts,
      termEnd: kewaunee.county_board.term_end,
      editionDate: '2026-05-05',
      sourceUrl: kewaunee.edition_link.direct_url,
      readOn: '2026-12-29',
      placeNames: new Set(),
    });

    expect(parsed.diagnostics.accepted).toBe(true);
    expect(parsed.diagnostics.capturedDistricts).toBe(20);
    expect(parsed.rows).toHaveLength(20);
    expect(parsed.rows[0]?.holder?.full).toBe('JordanA ExampleA');
    expect(parsed.rows[1]?.holder?.full).toBe('JordanB ExampleB');
    expect(parsed.rows[19]?.seat).toBe('District 20');
    const serialized = JSON.stringify(parsed.rows);
    expect(serialized).not.toContain('County Road C');
    expect(serialized).not.toContain('54216');
  });

  it('parses Waukesha directory school section with wrapped roles, excludes non-member board secretary, and holds on April 26, 2027', () => {
    const waukesha = countyLocalDirectories('WI').find(
      (e) => e.directory === 'wi-waukesha-local-directory',
    );
    expect(waukesha?.expected_kinds).toContain('school_district');
    if (!waukesha) return;

    const lines = [
      'Elmbrook School District',
      'School Board Member (Area 1): Avery One',
      '100 Oak St, Brookfield, WI 53005',
      'School Board Member',
      '(Area 2)',
      'Jordan Two',
      'School Board President (At-Large): Casey Three',
      'School Board Member (Area 3): Morgan Four',
      'School Board Member (Area 4): Riley Five',
      'School Board Member (Area 5): Quinn Six',
      'School Board Member (At-Large): Taylor Seven',
      'Board Secretary: Pat Nonmember',
      'District Administrator: Sam Supt',
      'Norris School District',
      'School Board President: Dana Alpha',
      'School Board Clerk: Alex Beta',
      'School Board Treasurer: Jamie Gamma',
      'Secretary to the Board: Robin Staff',
    ];

    const schoolRows = parseWaukeshaSchoolSection({
      entry: waukesha,
      lines,
      editionDate: '2026',
      sourceUrl: waukesha.edition_link.direct_url,
      readOn: '2026-12-29',
    });

    expect(schoolRows.filter((r) => r.unit.name === 'Elmbrook School District')).toHaveLength(7);
    expect(schoolRows.filter((r) => r.unit.name === 'Norris School District')).toHaveLength(3);
    expect(schoolRows.find((r) => r.holder?.full === 'Jordan Two')?.seat).toBe('Area 2');
    const serialized = JSON.stringify(schoolRows);
    expect(serialized).not.toContain('Pat Nonmember');
    expect(serialized).not.toContain('Sam Supt');
    expect(serialized).not.toContain('Robin Staff');
    expect(serialized).not.toContain('100 Oak St');

    // On April 20, 2027 (municipal turnover), Menomonee Falls school rows remain active until April 26, 2027.
    const onApril20 = parseCountyLocalDirectory({
      entry: { ...waukesha, county_board: null },
      lines,
      sourceUrl: waukesha.edition_link.direct_url,
      readOn: '2027-04-20',
    });
    expect(onApril20.rows.filter((r) => r.unit.kind === 'school_district')).toHaveLength(7);

    // On April 26, 2027 (school turnover), unrefreshed 2026 school rows stop.
    const onApril26 = parseWaukeshaSchoolSection({
      entry: waukesha,
      lines,
      editionDate: '2026',
      sourceUrl: waukesha.edition_link.direct_url,
      readOn: '2027-04-26',
    });
    expect(onApril26).toHaveLength(0);
  });
});
