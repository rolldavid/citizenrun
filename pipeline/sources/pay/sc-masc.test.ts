import { describe, expect, it } from 'vitest';
import type { ParsedListingRow } from '../census-gus.ts';
import { buildUnitIndex } from '../../pay/units.ts';
import {
  SC_MASC_REPORTS_URL,
  SC_MASC_TITLE_MAP,
  parseScMascReportHtml,
  resolveUniqueScTownPid6,
  toScMascRegisterRecords,
} from './sc-masc.ts';

const MASKED_MASC_HTML = `
<html><body>
<table>
  <tr><td>Search Results</td></tr>
  <tr><td>Anderson</td></tr>
  <tr><td>Population:</td><td>28,106</td></tr>
  <tr><th>Position</th><th>Employees</th><th>Minimum</th><th>Actual</th><th>Maximum</th></tr>
  <tr><td>Council Member</td><td>8</td><td>$10,609.12</td><td>$10,609.12</td><td>$10,609.12</td></tr>
  <tr><td>Mayor</td><td>1</td><td>$15,913.62</td><td>$15,913.62</td><td>$15,913.62</td></tr>
  <tr><td>Municipal Judge</td><td>1</td><td></td><td></td><td></td></tr>
  <tr><td>Barnwell</td></tr>
  <tr><td>Population:</td><td>4,652</td></tr>
  <tr><td>Council Member</td><td>6</td><td>$3,500.00</td><td>$3,500.00</td><td>$3,500.00</td></tr>
  <tr><td>Mayor</td><td>1</td><td>$4,600.00</td><td>$4,600.00</td><td>$4,600.00</td></tr>
  <tr><td>Municipal Judge</td><td>1</td><td>$23,000.00</td><td>$23,000.00</td><td>$23,000.00</td></tr>
  <tr><td>Beaufort</td></tr>
  <tr><td>Population:</td><td>13,607</td></tr>
  <tr><td>Council Member</td><td>4</td><td></td><td></td><td></td></tr>
  <tr><td>Mayor</td><td>1</td><td></td><td></td><td></td></tr>
  <tr><td>Springfield</td></tr>
  <tr><td>Population:</td><td>455</td></tr>
  <tr><td>Mayor</td><td>1</td><td>$2,400.00</td><td>$2,400.00</td><td>$2,400.00</td></tr>
</table>
</body></html>
`;

function scListingRow(pid6: string, name: string, fipsCounty: string): ParsedListingRow {
  return {
    tab: 'General Purpose',
    pid6,
    unit_name: name,
    unit_type: '2 - MUNICIPAL',
    title: null,
    city: null,
    state: 'SC',
    zip: null,
    web_address: null,
    political_code_description: null,
    population: 5000,
    population_source_year: 2020,
    fips_state: '45',
    fips_county: fipsCounty,
    fips_place: '00001',
    county_area_name: 'County',
    active: true,
    function_name: null,
    school_enrollment: null,
    enrollment_year: null,
    school_level_description: null,
    parent_pid6: null,
    parent_unit_name: null,
  };
}

describe('SC MASC Compensation Survey reader', () => {
  it('parses Mayor and Council Member annual pay while skipping appointed judges and blank salaries', () => {
    const parsed = parseScMascReportHtml(MASKED_MASC_HTML, { surveyYear: 2026 });

    expect(parsed.skippedAppointed).toBe(2);
    expect(parsed.skippedBlankSalary).toBe(2);
    expect(parsed.droppedContact).toBe(0);
    expect(parsed.records).toHaveLength(5);

    const andersonMayor = parsed.records.find(
      (r) => r.town === 'Anderson' && r.position === 'Mayor',
    );
    expect(andersonMayor).toMatchObject({
      state: 'SC',
      town: 'Anderson',
      population: 28_106,
      position: 'Mayor',
      headcount: 1,
      annualSalaryCents: 1_591_362,
      surveyYear: 2026,
      sourceUrl: SC_MASC_REPORTS_URL,
    });
    expect(andersonMayor?.quote).toContain('$15,913.62/yr');

    const barnwellCouncil = parsed.records.find(
      (r) => r.town === 'Barnwell' && r.position === 'Council Member',
    );
    expect(barnwellCouncil?.annualSalaryCents).toBe(350_000);
  });

  it('matches towns strictly by unique normalized name and refuses ambiguous duplicate town names', () => {
    const units = buildUnitIndex(
      [
        scListingRow('450001', 'City of Anderson', '007'),
        scListingRow('450002', 'City of Barnwell', '011'),
        // Two hypothetical Springfields in different counties -> must be refused as ambiguous.
        scListingRow('450003', 'Town of Springfield', '075'),
        scListingRow('450004', 'Town of Springfield', '079'),
      ],
      'SC',
    );

    expect(resolveUniqueScTownPid6('Anderson', units)).toBe('450001');
    expect(resolveUniqueScTownPid6('Springfield', units)).toBeNull();

    const parsed = parseScMascReportHtml(MASKED_MASC_HTML, { surveyYear: 2026 });
    const converted = toScMascRegisterRecords(parsed.records, units);

    expect(converted.records).toHaveLength(4);
    expect(converted.unmatched).toBe(1);
    expect(converted.records.map((r) => r.position)).toEqual([
      'Council Member',
      'Mayor',
      'Council Member',
      'Mayor',
    ]);
    expect(SC_MASC_TITLE_MAP.map((m) => m.office_type_id)).toEqual(['mayor', 'city-council']);
  });
});
