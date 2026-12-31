import { describe, expect, it } from 'vitest';
import {
  normalizeTbgfDistrictLabel,
  nswcaElectionNewsRecords,
  nyTbgfSpecialDistrictIndex,
  rs2417aStandardWorkDayRecords,
} from './ny-special-district-records.ts';

describe('New York special district record parsers (CR-65)', () => {
  it('parses NSWCA election news: incoming-year intro paragraph, wrapped line pairs, district-first layouts, suffixes/initials/compound surnames, and excludes staff', () => {
    const html = `
      <article>
        <p>NSWCA congratulates all newly elected water commissioners taking office in January 2027 across Nassau and Suffolk counties.</p>
        <p>Albertson Water District — Avery J. Van Der Berg, Jr.</p>
        <p>Bethpage Water District</p>
        <p>Blake M. De Luca</p>
        <p>III</p>
        <p>Carle Place Water District: Casey O'Connor-Smith</p>
        <p>Franklin Square Water District — Dana Staff, District Secretary</p>
        <p>Jericho Water District — Emery Finance, Management Treasurer</p>
      </article>
    `;

    const result = nswcaElectionNewsRecords(html);
    expect(result.incomingYear).toBe(2027);
    expect(result.records).toEqual([
      {
        districtName: 'Albertson Water District',
        commissionerName: 'Avery J. Van Der Berg Jr.',
        incomingYear: 2027,
        roleTitle: 'Commissioner',
        quote: 'Albertson Water District — Avery J. Van Der Berg Jr.',
      },
      {
        districtName: 'Bethpage Water District',
        commissionerName: 'Blake M. De Luca III',
        incomingYear: 2027,
        roleTitle: 'Commissioner',
        quote: 'Bethpage Water District — Blake M. De Luca III',
      },
      {
        districtName: 'Carle Place Water District',
        commissionerName: "Casey O'Connor-Smith",
        incomingYear: 2027,
        roleTitle: 'Commissioner',
        quote: "Carle Place Water District — Casey O'Connor-Smith",
      },
    ]);
    expect(result.skippedStaff).toHaveLength(2);
    expect(JSON.stringify(result.records)).not.toMatch(
      /Secretary|Treasurer|Dana Staff|Emery Finance/i,
    );
  });

  it('parses RS 2417-A / Standard Work Day resolutions: extracts only elected title, name, body, and exact term range; handles wrapped rows; drops IDs, pay, work records, signatures, contacts, and appointed rows', () => {
    const resolutionText = `
      Standard Work Day and Reporting Resolution for the Plainview Water District
      Elected Officials
      Title | Name | Reg No | Last 4 | Std Work Day | Term | ROA Days/Mo | Pay
      Water Commissioner | Avery J. Quill | 0A998877 | 4321 | 6 | 01/01/2025 - 12/31/2027 | 12.50 | $18,000
      Water Commissioner | Blake
      Van Der Berg Jr. | 0B112233 | 8765 | 6 | 1/1/26-12/31/28 | 10.25 | $18,000
      Appointed Officials
      District Attorney | Casey Counsel | 0C445566 | 1111 | 6 | 01/01/2026 - 12/31/2026 | 4.00 | $45,000
      District Secretary | Dana Clerk | 0D778899 | 2222 | 7 | 01/01/2026 - 12/31/2026 | 20.00 | $65,000
      I, Dana Clerk, Secretary of the Governing Board, hereby certify this resolution.
      Signature: /s/ Dana Clerk, 516-555-0199, clerk@example.invalid
    `;

    const result = rs2417aStandardWorkDayRecords(resolutionText);
    expect(result.bodyName).toBe('Plainview Water District');
    expect(result.skippedAppointedOrStaff).toBe(2);
    expect(result.records).toEqual([
      {
        electedTitle: 'Water Commissioner',
        officialName: 'Avery J. Quill',
        bodyName: 'Plainview Water District',
        termStart: '2025-01-01',
        termEnd: '2027-12-31',
      },
      {
        electedTitle: 'Water Commissioner',
        officialName: 'Blake Van Der Berg Jr.',
        bodyName: 'Plainview Water District',
        termStart: '2026-01-01',
        termEnd: '2028-12-31',
      },
    ]);
    // Verify ZERO staff IDs, pay, work records, signatures, contacts, or appointed names leak.
    const serialized = JSON.stringify(result);
    expect(serialized).not.toMatch(
      /0A998877|4321|8765|12\.50|18,000|Casey Counsel|Dana Clerk|516-555|example\.invalid/i,
    );
  });

  it('indexes NY Tax & Finance TBGF rows retaining non-numeric factors, preserving numbers/qualifiers within county FIPS, and flagging cross-county collisions', () => {
    expect(normalizeTbgfDistrictLabel('Water Dist. No. 1 Ext. 2')).toBe(
      'water district no 1 extension 2',
    );
    expect(normalizeTbgfDistrictLabel('Water Dist. #2')).toBe('water district no 2');

    const csv = [
      'county_fips,county_name,state_code,district_label,tbgf_factor',
      '36059,Nassau,280101,Water Dist. No. 1,1.0125',
      '36059,Nassau,280102,Water Dist. No. 1 Ext. 2,N/A',
      '36059,Nassau,280103,Park District,',
      '36103,Suffolk,280101,Water Dist. No. 2,*',
      '36103,Suffolk,470201,Park District,1.0080',
    ].join('\n');

    const index = nyTbgfSpecialDistrictIndex(csv);
    expect(index.districts).toHaveLength(5);
    expect(index.retainedWithoutFactor).toBe(3);

    // Distinct numbers & qualifiers within the same county stay distinct.
    const nassauLabels = index.districts
      .filter((d) => d.countyFips === '36059')
      .map((d) => d.normalizedLabel);
    expect(nassauLabels).toEqual([
      'water district no 1',
      'water district no 1 extension 2',
      'park district',
    ]);

    // Cross-county state_code collision (`280101`) and normalized_name collision (`park district`) flagged.
    expect(index.collisions).toEqual([
      expect.objectContaining({
        collisionKind: 'state_code',
        key: '280101',
        countyFipsList: ['36059', '36103'],
      }),
      expect.objectContaining({
        collisionKind: 'normalized_name',
        key: 'park district',
        countyFipsList: ['36059', '36103'],
      }),
    ]);
  });
});
