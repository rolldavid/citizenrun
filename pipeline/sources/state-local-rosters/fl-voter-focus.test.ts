import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  FL_VOTER_FOCUS_COUNTIES,
  FL_VOTER_FOCUS_KEY,
  FL_VOTER_FOCUS_STALE_BOARD_COUNTIES,
  FL_VOTER_FOCUS_STALE_SCHOOL_BOARD_COUNTIES,
  FL_VOTER_FOCUS_UNIT_ALIASES,
  FL_VOTER_FOCUS_VOLUSIA_BOARD_HANDOVER,
  evaluateFlVoterFocusFreshness,
  expandFlSpecialDistrictName,
  findFlVoterFocusCounty,
  flVoterFocusCountyUrl,
  flVoterFocusHandoverDate,
  flVoterFocusRowFamily,
  flVoterFocusWinnersFromDirectoryRows,
  parseFlVoterFocusHtml,
  readFlVoterFocus,
  readFlVoterFocusCounty,
  resolveFlVoterFocusUnitAlias,
} from './fl-voter-focus.ts';
import type { FlSpecialDistrictSeatPlan } from './fl-special-district-notices.ts';
import { FL_FAC_COUNTIES_PAGE_URL, parseFlFacCounties } from './fl-fac-counties.ts';

function mockContext(body: string, url: string): { ctx: RunContext; requested: string[] } {
  const bytes = new TextEncoder().encode(body);
  const requested: string[] = [];
  const ctx = {
    today: '2026-12-24',
    now: new Date('2026-12-24T12:00:00.000Z'),
    bucket: { getBytes: () => Promise.resolve(bytes) },
    fetcher: {
      fetch: (req: { url: string }) => {
        requested.push(req.url);
        return Promise.resolve({
          kind: 'ok',
          finalUrl: url,
          cacheKey: 'mock:fl-voter-focus',
          contentType: 'text/html',
        });
      },
    },
  } as unknown as RunContext;
  return { ctx, requested };
}

function allStrings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(allStrings);
  if (value !== null && typeof value === 'object') return Object.values(value).flatMap(allStrings);
  return [];
}

function expectNoContactLeak(value: unknown): void {
  for (const text of allStrings(value)) {
    expect(looksPersonal(text), `leaked contact text: ${text}`).toBe(false);
    expect(text).not.toContain('@');
    expect(text).not.toMatch(/\b(?:239|941|813)-555-\d{4}\b/);
    expect(text).not.toMatch(/PO\s+Box|P\.O\.\s+Box|Blvd|Ave\b/i);
  }
}

const LEE_FIXTURE = `
<!doctype html><html><body>
<table>
  <tr id="ResultRow_1">
    <td class="OfficeName">United States Senator</td>
    <td class="OfficeHolder"><span class="Value Holder">Sample Senator</span><span class="Value Party">REP</span></td>
    <td class="HolderStatus" style="display:none">Active</td>
    <td class="ContactInformation">239-555-0100</td>
    <td class="District">Statewide</td>
    <td class="Precinct">All</td>
  </tr>
  <tr id="ResultRow_2">
    <td class="OfficeName">County Commissioner District 1</td>
    <td class="OfficeHolder"><span class="Value Holder">Camila Delgado</span><span class="Value Party">REP</span></td>
    <td class="HolderStatus" style="display:none">Term: 2024 - 2028</td>
    <td class="ContactInformation">PO Box 398, Fort Myers, FL 33902 | 239-555-0101 | cdelgado@leegov.example</td>
    <td class="District">District 1</td>
    <td class="Precinct">101, 102, 103</td>
  </tr>
  <tr id="ResultRow_3">
    <td class="OfficeName">City of Cape Coral Mayor</td>
    <td class="OfficeHolder"><span class="Value Holder">Derrick Holloway</span><span class="Value Party">NOP</span></td>
    <td class="HolderStatus" style="display:none"></td>
    <td class="ContactInformation">1015 Cultural Park Blvd | 239-555-0102 | Term Expires: 11/2028</td>
    <td class="District">Citywide</td>
    <td class="Precinct">201, 202</td>
  </tr>
  <tr id="ResultRow_4">
    <td class="OfficeName">Lee County School Board District 4</td>
    <td class="OfficeHolder">Valerie Okafor NOP</td>
    <td class="HolderStatus" style="display:none">2024-2028</td>
    <td class="ContactInformation">vokafor@leeschools.example 239-555-0104</td>
    <td class="District">District 4</td>
    <td class="Precinct">401</td>
  </tr>
  <tr id="ResultRow_5">
    <td class="OfficeName">Bonita Springs Fire Control &amp; Rescue District Seat 3</td>
    <td class="OfficeHolder"><span class="Value Holder">Grant, Arthur</span><span class="Value Party">Nonpartisan</span></td>
    <td class="HolderStatus" style="display:none">Active</td>
    <td class="ContactInformation">Term Ends 2028 | 239-555-0105</td>
    <td class="District">Seat 3</td>
    <td class="Precinct">501</td>
  </tr>
  <tr id="ResultRow_6">
    <td class="OfficeName">Property Appraiser</td>
    <td class="OfficeHolder"><span class="Value Holder">Vacant</span></td>
    <td class="HolderStatus" style="display:none">Vacant</td>
    <td class="ContactInformation"></td>
    <td class="District">Countywide</td>
    <td class="Precinct">All</td>
  </tr>
  <tr id="ResultRow_7">
    <td class="OfficeName">County Administrator</td>
    <td class="OfficeHolder"><span class="Value Holder">Leslie Vance</span></td>
    <td class="HolderStatus" style="display:none">Appointed</td>
    <td class="ContactInformation">239-555-0107</td>
    <td class="District">Countywide</td>
    <td class="Precinct">All</td>
  </tr>
  <tr id="ResultRow_8">
    <td class="OfficeName">County Commissioner District 5</td>
    <td class="OfficeHolder"><span class="Value Holder">Retired Member</span></td>
    <td class="HolderStatus" style="display:none">Term: 2020 - 2024</td>
    <td class="ContactInformation"></td>
    <td class="District">District 5</td>
    <td class="Precinct">505</td>
  </tr>
</table>
</body></html>
`;

const MANATEE_FIXTURE = `
<!doctype html><html><body>
<table>
  <tr id="ResultRow_1">
    <td class="OfficeName">City of Bradenton Mayor</td>
    <td class="OfficeHolder"><span class="Value Holder">Stale City Mayor</span><span class="Value Party">NOP</span></td>
    <td class="HolderStatus" style="display:none">Active</td>
    <td class="ContactInformation">941-555-0111</td>
    <td class="District">Citywide</td>
  </tr>
  <tr id="ResultRow_2">
    <td class="OfficeName">Palmetto City Commission Ward 2</td>
    <td class="OfficeHolder"><span class="Value Holder">Stale Commissioner</span><span class="Value Party">NOP</span></td>
    <td class="HolderStatus" style="display:none">Active</td>
    <td class="ContactInformation">941-555-0112</td>
    <td class="District">Ward 2</td>
  </tr>
  <tr id="ResultRow_3">
    <td class="OfficeName">County Commissioner District 3</td>
    <td class="OfficeHolder"><span class="Value Holder">Sonia Alvarez</span><span class="Value Party">REP</span></td>
    <td class="HolderStatus" style="display:none">Term: 2024 - 2028</td>
    <td class="ContactInformation">941-555-0113 | salvarez@mymanatee.example</td>
    <td class="District">District 3</td>
  </tr>
  <tr id="ResultRow_4">
    <td class="OfficeName">Manatee County School Board District 1</td>
    <td class="OfficeHolder"><span class="Value Holder">Kevin Lind</span><span class="Value Party">NOP</span></td>
    <td class="HolderStatus" style="display:none">Term: 2024 - 2028</td>
    <td class="ContactInformation">941-555-0114</td>
    <td class="District">District 1</td>
  </tr>
</table>
</body></html>
`;

describe('Florida Voter Focus county registry', () => {
  it('covers all 67 Florida counties, holds the 21 stale boards and 10 stale school boards, and keeps Volusia current until Jan 5', () => {
    expect(FL_VOTER_FOCUS_COUNTIES).toHaveLength(67);
    expect(FL_VOTER_FOCUS_COUNTIES.filter((c) => c.gate === 'untested')).toHaveLength(0);
    expect(FL_VOTER_FOCUS_STALE_BOARD_COUNTIES).toHaveLength(21);
    expect(FL_VOTER_FOCUS_STALE_SCHOOL_BOARD_COUNTIES).toHaveLength(10);
    expect(FL_VOTER_FOCUS_COUNTIES.filter((c) => c.staleCountyBoardRows)).toHaveLength(21);
    expect(FL_VOTER_FOCUS_COUNTIES.filter((c) => c.staleSchoolBoardRows)).toHaveLength(10);
    expect(findFlVoterFocusCounty('stjohns')?.county).toBe('St. Johns');
    expect(findFlVoterFocusCounty('St. Johns County')?.slug).toBe('stjohns');
    expect(findFlVoterFocusCounty('Miami-Dade')?.gate).toBe('empty');
    expect(findFlVoterFocusCounty('manatee')?.staleCityRows).toBe(true);
    expect(findFlVoterFocusCounty('lee')?.staleCityRows).toBe(false);
    expect(findFlVoterFocusCounty('polk')?.staleCountyBoardRows).toBe(true);
    expect(findFlVoterFocusCounty('polk')?.staleSchoolBoardRows).toBe(false);
    expect(findFlVoterFocusCounty('lake')?.staleCountyBoardRows).toBe(false);
    expect(findFlVoterFocusCounty('lake')?.staleSchoolBoardRows).toBe(true);
    expect(findFlVoterFocusCounty('volusia')?.staleCountyBoardRows).toBe(false);
    expect(findFlVoterFocusCounty('volusia')?.staleSchoolBoardRows).toBe(false);
    expect(findFlVoterFocusCounty('volusia')?.boardHandoverDate).toBe(
      FL_VOTER_FOCUS_VOLUSIA_BOARD_HANDOVER,
    );
    expect(flVoterFocusHandoverDate('Volusia County', 'county_board')).toBe('2027-01-05');
    expect(flVoterFocusHandoverDate('Duval', 'county_board')).toBe('2027-07-01');
    expect(flVoterFocusHandoverDate('Orange', 'county_board')).toBe('2026-12-08');
    expect(flVoterFocusHandoverDate('Alachua', 'county_board')).toBe('2026-11-17');
    expect(flVoterFocusCountyUrl('lee')).toBe(
      'https://www.voterfocus.com/OfficeHolders/WHOfficesResult.php?County=lee',
    );
    expect(() => flVoterFocusCountyUrl('unknown-county')).toThrow();
  });
});

describe('Florida Voter Focus HTML parser', () => {
  it('parses local offices, extracts terms, handles trailing party suffixes, and strips all contacts', () => {
    const parsed = parseFlVoterFocusHtml(LEE_FIXTURE, {
      county: 'lee',
      sourceUrl: flVoterFocusCountyUrl('lee'),
      readOn: '2026-12-24',
    });

    expect(parsed.county).toBe('Lee');
    expect(parsed.droppedContact).toBe(0);
    expect(parsed.skippedStateOrFederal).toBe(1);
    expect(parsed.skippedVacant).toBe(1);
    expect(parsed.skippedStaffOrAppointed).toBe(1);
    expect(parsed.skippedExpired).toBe(1);

    expect(
      parsed.rows.map((r) => [
        r.unit.kind,
        r.unit.name,
        r.seat,
        r.holder?.full,
        r.party,
        r.termStart,
        r.termEnd,
      ]),
    ).toEqual([
      ['county', 'Lee County', 'District 1', 'Camila Delgado', 'REP', '2024', '2028'],
      ['city', 'Cape Coral', null, 'Derrick Holloway', 'Nonpartisan', null, '2028-11'],
      [
        'school_district',
        'Lee County School District',
        'District 4',
        'Valerie Okafor',
        'Nonpartisan',
        '2024',
        '2028',
      ],
      [
        'special_district',
        'Bonita Springs Fire Control & Rescue District',
        'Seat 3',
        'Arthur Grant',
        'Nonpartisan',
        null,
        '2028',
      ],
    ]);

    for (const row of parsed.rows) {
      expect(row.directory).toBe(FL_VOTER_FOCUS_KEY);
      expect(row.selection).toBe('elected');
      expect(row.readOn).toBe('2026-12-24');
    }
    expectNoContactLeak(parsed.rows);
  });

  it('skips stale Manatee municipal/city rows while keeping county and school rows', () => {
    const parsed = parseFlVoterFocusHtml(MANATEE_FIXTURE, {
      county: 'manatee',
      sourceUrl: flVoterFocusCountyUrl('manatee'),
      readOn: '2026-12-24',
    });

    expect(parsed.skippedStaleCity).toBe(2);
    expect(parsed.rows.map((r) => [r.unit.kind, r.holder?.full])).toEqual([
      ['county', 'Sonia Alvarez'],
      ['school_district', 'Kevin Lind'],
    ]);
    expectNoContactLeak(parsed.rows);
  });

  it('routes municipal councils, commissioners, and abbreviated special districts without falling back to county seats', () => {
    const html = `
<!doctype html><html><body>
<table>
  <tr id="ResultRow_1">
    <td class="OfficeName">Board of County Commissioner District 1</td>
    <td class="OfficeHolder"><span class="Value Holder">Marcus Bennett</span><span class="Value Party">REP</span></td>
    <td class="HolderStatus">Active</td>
    <td class="ContactInformation"></td>
    <td class="District">District 1</td>
  </tr>
  <tr id="ResultRow_2">
    <td class="OfficeName">Fort White Town Council Seat 1</td>
    <td class="OfficeHolder"><span class="Value Holder">Elena Ortiz</span><span class="Value Party">NOP</span></td>
    <td class="HolderStatus">Active</td>
    <td class="ContactInformation"></td>
    <td class="District">Seat 1</td>
  </tr>
  <tr id="ResultRow_3">
    <td class="OfficeName">Fort White Commissioner Seat 2</td>
    <td class="OfficeHolder"><span class="Value Holder">Devon Brooks</span><span class="Value Party">NOP</span></td>
    <td class="HolderStatus">Active</td>
    <td class="ContactInformation"></td>
    <td class="District">Seat 2</td>
  </tr>
  <tr id="ResultRow_4">
    <td class="OfficeName">Lake City Council District 10</td>
    <td class="OfficeHolder"><span class="Value Holder">Hannah Patel</span><span class="Value Party">NOP</span></td>
    <td class="HolderStatus">Active</td>
    <td class="ContactInformation"></td>
    <td class="District">District 10</td>
  </tr>
  <tr id="ResultRow_5">
    <td class="OfficeName">Town of CallahanCouncil Member</td>
    <td class="OfficeHolder"><span class="Value Holder">Gavin Mercer</span><span class="Value Party">NOP</span></td>
    <td class="HolderStatus">Active</td>
    <td class="ContactInformation"></td>
    <td class="District">Seat 3</td>
  </tr>
  <tr id="ResultRow_6">
    <td class="OfficeName">West Melbourne Councilmember</td>
    <td class="OfficeHolder"><span class="Value Holder">Priya Nair</span><span class="Value Party">NOP</span></td>
    <td class="HolderStatus">Active</td>
    <td class="ContactInformation"></td>
    <td class="District">At-Large</td>
  </tr>
  <tr id="ResultRow_7">
    <td class="OfficeName">Melbourne Village Commissioner</td>
    <td class="OfficeHolder"><span class="Value Holder">Owen Gallagher</span><span class="Value Party">NOP</span></td>
    <td class="HolderStatus">Active</td>
    <td class="ContactInformation"></td>
    <td class="District">At-Large</td>
  </tr>
  <tr id="ResultRow_8">
    <td class="OfficeName">Baytree CDD Seat 2</td>
    <td class="OfficeHolder"><span class="Value Holder">Tessa Alvarez</span><span class="Value Party">NOP</span></td>
    <td class="HolderStatus">Active</td>
    <td class="ContactInformation"></td>
    <td class="District">Seat 2</td>
  </tr>
  <tr id="ResultRow_9">
    <td class="OfficeName">Columbia SWCD Seat 4</td>
    <td class="OfficeHolder"><span class="Value Holder">Caleb Foster</span><span class="Value Party">NOP</span></td>
    <td class="HolderStatus">Active</td>
    <td class="ContactInformation"></td>
    <td class="District">Seat 4</td>
  </tr>
  <tr id="ResultRow_10">
    <td class="OfficeName">Barefoot Bay Trustee</td>
    <td class="OfficeHolder"><span class="Value Holder">Nora Caldwell</span><span class="Value Party">NOP</span></td>
    <td class="HolderStatus">Active</td>
    <td class="ContactInformation"></td>
    <td class="District">Seat 1</td>
  </tr>
  <tr id="ResultRow_11">
    <td class="OfficeName">City Council Member</td>
    <td class="OfficeHolder"><span class="Value Holder">Liam Rhodes</span><span class="Value Party">NOP</span></td>
    <td class="HolderStatus">Active</td>
    <td class="ContactInformation"></td>
    <td class="District">City of Alachua</td>
  </tr>
  <tr id="ResultRow_12">
    <td class="OfficeName">City Council Member</td>
    <td class="OfficeHolder"><span class="Value Holder">Ambiguous Member</span><span class="Value Party">NOP</span></td>
    <td class="HolderStatus">Active</td>
    <td class="ContactInformation"></td>
    <td class="District">District 2</td>
  </tr>
</table>
</body></html>
`;
    const parsed = parseFlVoterFocusHtml(html, {
      county: 'columbia',
      sourceUrl: flVoterFocusCountyUrl('columbia'),
      readOn: '2026-12-24',
    });

    // Columbia's county commission board is held after the Nov 2026 handover while municipal
    // and special-district rows on the same page continue to route cleanly.
    expect(parsed.heldFamilies).toEqual(['county_board']);
    expect(parsed.skippedStaleCountyBoard).toBe(1);
    expect(
      parsed.rows.map((r) => [r.unit.kind, r.unit.name, r.unit.county, r.bodyName, r.holder?.full]),
    ).toEqual([
      ['town', 'Fort White', 'Columbia', 'Fort White Town Council', 'Elena Ortiz'],
      ['city', 'Fort White', 'Columbia', 'Fort White City Commission', 'Devon Brooks'],
      ['city', 'Lake City', 'Columbia', 'Lake City Council', 'Hannah Patel'],
      ['town', 'Callahan', 'Columbia', 'Callahan Town Council', 'Gavin Mercer'],
      ['city', 'West Melbourne', 'Columbia', 'West Melbourne City Council', 'Priya Nair'],
      [
        'village',
        'Melbourne Village',
        'Columbia',
        'Melbourne Village Commission',
        'Owen Gallagher',
      ],
      [
        'special_district',
        'Baytree Community Development District',
        'Columbia',
        'Baytree Community Development District Governing Board',
        'Tessa Alvarez',
      ],
      [
        'special_district',
        'Columbia Soil and Water Conservation District',
        'Columbia',
        'Columbia Soil and Water Conservation District Governing Board',
        'Caleb Foster',
      ],
      [
        'special_district',
        'Barefoot Bay',
        'Columbia',
        'Barefoot Bay Governing Board',
        'Nora Caldwell',
      ],
      ['city', 'Alachua', 'Columbia', 'Alachua City Council', 'Liam Rhodes'],
    ]);
    // Generic municipal title with no city name in OfficeName or District is held as unread,
    // never misrouted onto Columbia County or another city.
    expect(parsed.unread).toContain('City Council Member');
    expect(expandFlSpecialDistrictName('K.L. Wastewater Bd.')).toBe('K.L. Wastewater Board');
    expect(expandFlSpecialDistrictName('Wildwood Utility Dependant Dist.')).toBe(
      'Wildwood Utility Dependent District',
    );
  });

  it('holds county board rows for all 21 stale boards after handover while keeping non-stale officers', () => {
    for (const slug of FL_VOTER_FOCUS_STALE_BOARD_COUNTIES) {
      const entry = findFlVoterFocusCounty(slug);
      expect(entry).not.toBeNull();
      const html = `
<!doctype html><html><body><table>
  <tr id="ResultRow_1">
    <td class="OfficeName">Board of County Commissioners District 2</td>
    <td class="OfficeHolder"><span class="Value Holder">Departed Commissioner</span><span class="Value Party">REP</span></td>
    <td class="HolderStatus">Active</td>
    <td class="ContactInformation"></td>
    <td class="District">District 2</td>
  </tr>
  <tr id="ResultRow_2">
    <td class="OfficeName">Sheriff</td>
    <td class="OfficeHolder"><span class="Value Holder">Current Sheriff</span><span class="Value Party">REP</span></td>
    <td class="HolderStatus">Term: 2024 - 2028</td>
    <td class="ContactInformation"></td>
    <td class="District">Countywide</td>
  </tr>
  <tr id="ResultRow_3">
    <td class="OfficeName">${entry?.county ?? slug} County School Board District 2</td>
    <td class="OfficeHolder"><span class="Value Holder">School Member</span><span class="Value Party">NOP</span></td>
    <td class="HolderStatus">Active</td>
    <td class="ContactInformation"></td>
    <td class="District">District 2</td>
  </tr>
</table></body></html>`;

      const parsed = parseFlVoterFocusHtml(html, {
        county: slug,
        sourceUrl: flVoterFocusCountyUrl(slug),
        readOn: '2026-12-26',
      });

      expect(
        parsed.rows.filter((r) => flVoterFocusRowFamily(r) === 'county_board'),
        `${slug} leaked a county board row`,
      ).toHaveLength(0);
      expect(parsed.heldFamilies).toContain('county_board');
      expect(parsed.skippedStaleCountyBoard).toBe(1);
      expect(parsed.rows.some((r) => r.officeTitle === 'Sheriff')).toBe(true);

      const schoolRows = parsed.rows.filter((r) => flVoterFocusRowFamily(r) === 'school_board');
      if (entry?.staleSchoolBoardRows) {
        expect(schoolRows, `${slug} leaked a stale school board row`).toHaveLength(0);
        expect(parsed.heldFamilies).toContain('school_board');
      } else {
        expect(schoolRows, `${slug} dropped a fresh school board row`).toHaveLength(1);
      }
    }
  });

  it('holds all 10 stale school boards while keeping Lake and Okaloosa county boards and superintendents', () => {
    for (const slug of FL_VOTER_FOCUS_STALE_SCHOOL_BOARD_COUNTIES) {
      const entry = findFlVoterFocusCounty(slug);
      expect(entry).not.toBeNull();
      const html = `
<!doctype html><html><body><table>
  <tr id="ResultRow_1">
    <td class="OfficeName">County Commissioner District 1</td>
    <td class="OfficeHolder"><span class="Value Holder">Elena Vance</span><span class="Value Party">REP</span></td>
    <td class="HolderStatus">Active</td>
    <td class="ContactInformation"></td>
    <td class="District">District 1</td>
  </tr>
  <tr id="ResultRow_2">
    <td class="OfficeName">${entry?.county ?? slug} County School Board District 4</td>
    <td class="OfficeHolder"><span class="Value Holder">Departed School Member</span><span class="Value Party">NOP</span></td>
    <td class="HolderStatus">Active</td>
    <td class="ContactInformation"></td>
    <td class="District">District 4</td>
  </tr>
  <tr id="ResultRow_3">
    <td class="OfficeName">Superintendent of Schools</td>
    <td class="OfficeHolder"><span class="Value Holder">Sitting Superintendent</span><span class="Value Party">REP</span></td>
    <td class="HolderStatus">Term: 2024 - 2028</td>
    <td class="ContactInformation"></td>
    <td class="District">Countywide</td>
  </tr>
</table></body></html>`;

      const parsed = parseFlVoterFocusHtml(html, {
        county: slug,
        sourceUrl: flVoterFocusCountyUrl(slug),
        readOn: '2026-12-26',
      });

      expect(
        parsed.rows.filter((r) => flVoterFocusRowFamily(r) === 'school_board'),
        `${slug} leaked a stale school board row`,
      ).toHaveLength(0);
      expect(parsed.skippedStaleSchoolBoard).toBe(1);
      expect(parsed.rows.some((r) => r.officeTitle === 'Superintendent of Schools')).toBe(true);

      const boardRows = parsed.rows.filter((r) => flVoterFocusRowFamily(r) === 'county_board');
      if (slug === 'lake' || slug === 'okaloosa') {
        expect(boardRows, `${slug} should keep its fresh county board`).toHaveLength(1);
      } else {
        expect(boardRows, `${slug} should hold its stale county board`).toHaveLength(0);
      }
    }
  });

  it('keeps Volusia County Council current until January 5, 2027 and tests winners only on and after handover', () => {
    const volusiaOldHtml = `
<!doctype html><html><body><table>
  <tr id="ResultRow_1">
    <td class="OfficeName">Volusia County Council District 1</td>
    <td class="OfficeHolder"><span class="Value Holder">Clara Henson</span><span class="Value Party">NOP</span></td>
    <td class="HolderStatus">Term: 2022 - 2026</td>
    <td class="ContactInformation"></td>
    <td class="District">District 1</td>
  </tr>
  <tr id="ResultRow_2">
    <td class="OfficeName">Volusia County Council Chair</td>
    <td class="OfficeHolder"><span class="Value Holder">David Porter</span><span class="Value Party">NOP</span></td>
    <td class="HolderStatus">Active</td>
    <td class="ContactInformation"></td>
    <td class="District">At-Large</td>
  </tr>
</table></body></html>`;

    const volusiaUpdatedHtml = `
<!doctype html><html><body><table>
  <tr id="ResultRow_1">
    <td class="OfficeName">Volusia County Council District 1</td>
    <td class="OfficeHolder"><span class="Value Holder">Marcus Delgado</span><span class="Value Party">NOP</span></td>
    <td class="HolderStatus">Term: 2027 - 2031</td>
    <td class="ContactInformation"></td>
    <td class="District">District 1</td>
  </tr>
  <tr id="ResultRow_2">
    <td class="OfficeName">Volusia County Council Chair</td>
    <td class="OfficeHolder"><span class="Value Holder">Nadia Brooks</span><span class="Value Party">NOP</span></td>
    <td class="HolderStatus">Term: 2027 - 2031</td>
    <td class="ContactInformation"></td>
    <td class="District">At-Large</td>
  </tr>
</table></body></html>`;

    const winners = [
      { county: 'volusia', family: 'county_board' as const, name: 'Marcus Delgado' },
      { county: 'volusia', family: 'county_board' as const, name: 'Nadia Brooks' },
    ];

    // Before Jan 5 (Dec 26 and Jan 4): Volusia's prior names and bare 2026 terms are still current.
    for (const preDay of ['2026-12-26', '2027-01-04']) {
      const before = parseFlVoterFocusHtml(volusiaOldHtml, {
        county: 'volusia',
        sourceUrl: flVoterFocusCountyUrl('volusia'),
        readOn: preDay,
        winners,
      });
      expect(before.heldFamilies).toEqual([]);
      expect(before.freshness?.countyBoard.testedWinners).toBe(0);
      expect(before.freshness?.countyBoard.held).toBe(false);
      expect(before.rows.map((r) => [r.bodyName, r.holder?.full])).toEqual([
        ['County Council', 'Clara Henson'],
        ['County Council', 'David Porter'],
      ]);
    }

    // On Jan 5: old page fails winner check and expires bare 2026 terms.
    const staleOnJan5 = parseFlVoterFocusHtml(volusiaOldHtml, {
      county: 'volusia',
      sourceUrl: flVoterFocusCountyUrl('volusia'),
      readOn: '2027-01-05',
      winners,
    });
    expect(staleOnJan5.skippedExpired).toBe(1);
    expect(staleOnJan5.heldFamilies).toEqual(['county_board']);
    expect(staleOnJan5.freshness?.countyBoard.held).toBe(true);
    expect(staleOnJan5.freshness?.countyBoard.missingWinners).toEqual([
      'Marcus Delgado',
      'Nadia Brooks',
    ]);
    expect(staleOnJan5.rows).toHaveLength(0);

    // On Jan 5: updated page with the new winners passes and seats them.
    const freshOnJan5 = parseFlVoterFocusHtml(volusiaUpdatedHtml, {
      county: 'volusia',
      sourceUrl: flVoterFocusCountyUrl('volusia'),
      readOn: '2027-01-05',
      winners,
    });
    expect(freshOnJan5.heldFamilies).toEqual([]);
    expect(freshOnJan5.freshness?.countyBoard.held).toBe(false);
    expect(freshOnJan5.freshness?.countyBoard.matchedWinners).toBe(2);
    expect(freshOnJan5.rows.map((r) => r.holder?.full)).toEqual(['Marcus Delgado', 'Nadia Brooks']);
  });

  it('compares winner surnames strictly within the same body, tolerates spelling variants, and releases holds once updated', () => {
    // Winner `Jordan Morales` still sits on the School Board from an older post, while
    // Board of County Commissioners still names the departed commissioner -> MUST HOLD county_board.
    const crossBodyHtml = `
<!doctype html><html><body><table>
  <tr id="ResultRow_1">
    <td class="OfficeName">County Commissioner District 2</td>
    <td class="OfficeHolder"><span class="Value Holder">Departed Incumbent</span><span class="Value Party">DEM</span></td>
    <td class="HolderStatus">Active</td>
    <td class="ContactInformation"></td>
    <td class="District">District 2</td>
  </tr>
  <tr id="ResultRow_2">
    <td class="OfficeName">Bay County School Board District 1</td>
    <td class="OfficeHolder"><span class="Value Holder">Jordan Morales</span><span class="Value Party">NOP</span></td>
    <td class="HolderStatus">Active</td>
    <td class="ContactInformation"></td>
    <td class="District">District 1</td>
  </tr>
</table></body></html>`;

    const crossBody = parseFlVoterFocusHtml(crossBodyHtml, {
      county: 'bay',
      sourceUrl: flVoterFocusCountyUrl('bay'),
      readOn: '2026-12-26',
      winners: [{ county: 'bay', family: 'county_board', name: 'Jordan Morales' }],
    });
    expect(crossBody.heldFamilies).toEqual(['county_board']);
    expect(crossBody.freshness?.countyBoard.held).toBe(true);
    expect(crossBody.freshness?.countyBoard.missingWinners).toEqual(['Jordan Morales']);
    expect(crossBody.rows.map((r) => [flVoterFocusRowFamily(r), r.holder?.full])).toEqual([
      ['school_board', 'Jordan Morales'],
    ]);

    // Broward-style two-way surname spelling (`McKinzie` vs `McKenzie`) matches within the same
    // body and releases a previously held board once updated.
    const updatedBrowardHtml = `
<!doctype html><html><body><table>
  <tr id="ResultRow_1">
    <td class="OfficeName">County Commissioner District 8</td>
    <td class="OfficeHolder"><span class="Value Holder">Robert McKenzie</span><span class="Value Party">DEM</span></td>
    <td class="HolderStatus">Term: 2026 - 2030</td>
    <td class="ContactInformation"></td>
    <td class="District">District 8</td>
  </tr>
</table></body></html>`;

    const updatedBroward = parseFlVoterFocusHtml(updatedBrowardHtml, {
      county: 'broward',
      sourceUrl: flVoterFocusCountyUrl('broward'),
      readOn: '2026-12-26',
      winners: [{ county: 'broward', family: 'county_board', name: 'Robert McKinzie' }],
    });
    expect(updatedBroward.heldFamilies).toEqual([]);
    expect(updatedBroward.freshness?.countyBoard.matchedWinners).toBe(1);
    expect(updatedBroward.rows.map((r) => r.holder?.full)).toEqual(['Robert McKenzie']);

    // Distinct short surnames (`Smith` vs `Smyth` with different first initial) must NOT falsely match.
    const mismatchReport = evaluateFlVoterFocusFreshness({
      county: 'bay',
      rows: updatedBroward.rows,
      winners: [{ county: 'bay', family: 'county_board', name: 'Alice Smyth' }],
      readOn: '2026-12-26',
    });
    expect(mismatchReport.countyBoard.held).toBe(true);
  });

  it('expires bare 2026 term ends on non-Volusia county boards after handover and bridges FAC winners', () => {
    const fac = parseFlFacCounties(
      {
        counties: [
          {
            county: 'Alachua',
            races: [
              {
                office: 'County Commissioner',
                district: 'District 2',
                up: true,
                candidates: [{ name: 'Marihelen Wheeler', party: 'Dem', elected: true }],
              },
            ],
          },
        ],
      },
      { sourceUrl: FL_FAC_COUNTIES_PAGE_URL, readOn: '2026-12-26' },
    );
    const winners = flVoterFocusWinnersFromDirectoryRows(fac?.rows ?? []);
    expect(winners).toEqual([
      { county: 'alachua', family: 'county_board', name: 'Marihelen Wheeler' },
    ]);

    const alachuaBare2026Html = `
<!doctype html><html><body><table>
  <tr id="ResultRow_1">
    <td class="OfficeName">County Commissioner District 2</td>
    <td class="OfficeHolder"><span class="Value Holder">Old Commissioner</span><span class="Value Party">DEM</span></td>
    <td class="HolderStatus">Term: 2022 - 2026</td>
    <td class="ContactInformation"></td>
    <td class="District">District 2</td>
  </tr>
</table></body></html>`;

    const parsed = parseFlVoterFocusHtml(alachuaBare2026Html, {
      county: 'alachua',
      sourceUrl: flVoterFocusCountyUrl('alachua'),
      readOn: '2026-12-26',
      winners,
    });
    expect(parsed.skippedExpired).toBe(1);
    expect(parsed.heldFamilies).toEqual(['county_board', 'school_board']);
    expect(parsed.rows).toHaveLength(0);
  });
});

describe('Florida Voter Focus async county reader', () => {
  it('holds stale, empty, and refused counties without making network requests', async () => {
    const { ctx, requested } = mockContext(LEE_FIXTURE, flVoterFocusCountyUrl('pinellas'));
    expect((await readFlVoterFocusCounty(ctx, 'pinellas')).kind).toBe('not_found');
    expect((await readFlVoterFocusCounty(ctx, 'baker')).kind).toBe('not_found');
    expect((await readFlVoterFocusCounty(ctx, 'holmes')).kind).toBe('refused');
    expect(requested).toEqual([]);
  });

  it('reads a passing county and strips contacts', async () => {
    const url = flVoterFocusCountyUrl('lee');
    const { ctx, requested } = mockContext(LEE_FIXTURE, url);
    const read = await readFlVoterFocusCounty(ctx, 'lee');
    expect(requested).toEqual([url]);
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.rows).toHaveLength(4);
      expectNoContactLeak(read.rows);
    }
  });

  it('returns not_found rather than format error when all rows on a page are held as stale, and skips untested counties fail-closed', async () => {
    const onlyBoardHtml = `
<!doctype html><html><body><table>
  <tr id="ResultRow_1">
    <td class="OfficeName">County Commissioner District 2</td>
    <td class="OfficeHolder"><span class="Value Holder">Departed Member</span><span class="Value Party">REP</span></td>
    <td class="HolderStatus">Active</td>
    <td class="ContactInformation"></td>
    <td class="District">District 2</td>
  </tr>
</table></body></html>`;
    const url = flVoterFocusCountyUrl('alachua');
    const { ctx } = mockContext(onlyBoardHtml, url);
    const read = await readFlVoterFocusCounty(ctx, 'alachua');
    expect(read.kind).toBe('not_found');

    const { ctx: untestedCtx, requested } = mockContext(LEE_FIXTURE, flVoterFocusCountyUrl('lee'));
    const leeEntry = findFlVoterFocusCounty('lee');
    expect(leeEntry).not.toBeNull();
    if (leeEntry === null) return;
    const customUntested = {
      ...leeEntry,
      gate: 'untested' as const,
    };
    const agg = await readFlVoterFocus(untestedCtx, { counties: [customUntested] });
    expect(requested).toEqual([]);
    expect(agg.kind).toBe('format');
  });

  it('appends Governing Board to special district body names and enforces 2024/2026 notice holds', () => {
    const html = `
<!doctype html><html><body><table>
  <tr id="ResultRow_1">
    <td class="OfficeName">Amelia Walk Community Development District, Seat 1</td>
    <td class="OfficeHolder"><span class="Value Holder">Avery Quinn</span><span class="Value Party">NOP</span></td>
    <td class="HolderStatus">Active</td>
    <td class="ContactInformation"></td>
    <td class="District">Seat 1</td>
  </tr>
  <tr id="ResultRow_2">
    <td class="OfficeName">Amelia Walk Community Development District, Seat 2</td>
    <td class="OfficeHolder"><span class="Value Holder">Jordan Blake</span><span class="Value Party">NOP</span></td>
    <td class="HolderStatus">Active</td>
    <td class="ContactInformation"></td>
    <td class="District">Seat 2</td>
  </tr>
  <tr id="ResultRow_3">
    <td class="OfficeName">Amelia Walk Community Development District, Seat 5</td>
    <td class="OfficeHolder"><span class="Value Holder">Morgan Ellis</span><span class="Value Party">NOP</span></td>
    <td class="HolderStatus">Active</td>
    <td class="ContactInformation"></td>
    <td class="District">Seat 5</td>
  </tr>
  <tr id="ResultRow_4">
    <td class="OfficeName">Soil &amp; Water Cons Dist, Seat 1</td>
    <td class="OfficeHolder"><span class="Value Holder">Riley Mercer</span><span class="Value Party">NOP</span></td>
    <td class="HolderStatus">Active</td>
    <td class="ContactInformation"></td>
    <td class="District">Seat 1</td>
  </tr>
</table></body></html>`;

    const noticePlans: FlSpecialDistrictSeatPlan[] = [
      {
        districtName: 'Amelia Walk Community Development District',
        family: 'cdd',
        countyCode: 'CLA',
        countyName: 'Clay',
        seatKind: 'Seat',
        seatElectionYear: { '1': 2024, '2': 2026 },
        countByYear: {},
        totalDistinctVoterSeats: 2,
        sourceUrls: ['https://dos.fl.gov/elections/for-voters/notices-of-general-election/'],
      },
      {
        districtName: 'Clay Soil and Water Conservation District',
        family: 'soil',
        countyCode: 'CLA',
        countyName: 'Clay',
        seatKind: 'Seat',
        seatElectionYear: { '1': 2026, '2': 2024 },
        countByYear: {},
        totalDistinctVoterSeats: 2,
        sourceUrls: ['https://dos.fl.gov/elections/for-voters/notices-of-general-election/'],
      },
    ];

    // On 2026-12-29 in non-fresh county Clay (gate: overlay_first):
    // - Seat 1 (2024 notice) stands with Governing Board body name.
    // - Seat 2 (2026 notice, CDD handover Nov 17) is held until a winner confirms Jordan Blake.
    // - Seat 5 (absent from both 2024 and 2026 notices) is held as possible landowner seat.
    // - Soil Seat 1 (2026 notice, handover Jan 5 2027) still stands before Jan 5, 2027!
    const decRun = parseFlVoterFocusHtml(html, {
      county: 'clay',
      sourceUrl: flVoterFocusCountyUrl('clay'),
      readOn: '2026-12-29',
      noticePlans,
    });
    expect(decRun.skippedUnnoticedDistrictSeat).toBe(1);
    expect(decRun.skippedStaleDistrict2026).toBe(1);
    expect(decRun.rows.map((r) => [r.unit.name, r.bodyName, r.seat, r.holder?.full])).toEqual([
      [
        'Amelia Walk Community Development District',
        'Amelia Walk Community Development District Governing Board',
        'Seat 1',
        'Avery Quinn',
      ],
      [
        'Clay Soil and Water Conservation District',
        'Clay Soil and Water Conservation District Governing Board',
        'Seat 1',
        'Riley Mercer',
      ],
    ]);

    // On 2027-01-06 (after soil/mosquito handover), Soil Seat 1 is also held unless confirmed,
    // while confirming Jordan Blake for CDD Seat 2 releases Seat 2.
    const janRun = parseFlVoterFocusHtml(html, {
      county: 'clay',
      sourceUrl: flVoterFocusCountyUrl('clay'),
      readOn: '2027-01-06',
      noticePlans,
      districtWinners: [
        {
          county: 'clay',
          districtName: 'Amelia Walk Community Development District',
          seat: 'Seat 2',
          name: 'Jordan Blake',
        },
      ],
    });
    expect(janRun.skippedUnnoticedDistrictSeat).toBe(1);
    expect(janRun.skippedStaleDistrict2026).toBe(1);
    expect(janRun.rows.map((r) => [r.unit.name, r.seat, r.holder?.full])).toEqual([
      ['Amelia Walk Community Development District', 'Seat 1', 'Avery Quinn'],
      ['Amelia Walk Community Development District', 'Seat 2', 'Jordan Blake'],
    ]);
  });

  it('resolves county-scoped short names, four municipal title forms, generic soil/mosquito, neighbor counties, and clerks', () => {
    expect(FL_VOTER_FOCUS_UNIT_ALIASES.length).toBeGreaterThanOrEqual(40);
    // Ambiguous names stay strictly county-scoped: Holiday Park aliases in Brevard, not Sarasota.
    expect(resolveFlVoterFocusUnitAlias('brevard', 'Holiday Park')?.censusKey).toBe(
      'census:144443',
    );
    expect(resolveFlVoterFocusUnitAlias('sarasota', 'Holiday Park')).toBeNull();
    // Mirada and Mediterra are intentionally not globally aliased.
    expect(resolveFlVoterFocusUnitAlias('lee', 'Mirada')).toBeNull();
    expect(resolveFlVoterFocusUnitAlias('lee', 'Mediterra CDD')).toBeNull();

    const clayHtml = `
<!doctype html><html><body><table>
  <tr id="ResultRow_1">
    <td class="OfficeName">Clerk of the Circuit Court and Comptroller</td>
    <td class="OfficeHolder"><span class="Value Holder">Tara Jenkins</span><span class="Value Party">REP</span></td>
    <td class="HolderStatus">Active</td>
    <td class="ContactInformation">123 Main St | 904-555-0101 | tjenkins@example.invalid</td>
    <td class="District">Countywide</td>
  </tr>
  <tr id="ResultRow_2">
    <td class="OfficeName">Clerk of Courts</td>
    <td class="OfficeHolder"><span class="Value Holder">Nolan Vance</span><span class="Value Party">REP</span></td>
    <td class="HolderStatus">Active</td>
    <td class="ContactInformation"></td>
    <td class="District">Countywide</td>
  </tr>
  <tr id="ResultRow_3">
    <td class="OfficeName">GCS City Council Member, Seat 1</td>
    <td class="OfficeHolder"><span class="Value Holder">Maya Brooks</span><span class="Value Party">NOP</span></td>
    <td class="HolderStatus">Active</td>
    <td class="ContactInformation"></td>
    <td class="District">City of Wrong District</td>
  </tr>
  <tr id="ResultRow_4">
    <td class="OfficeName">KH City Council Member, Seat 2</td>
    <td class="OfficeHolder"><span class="Value Holder">Eliott Frost</span><span class="Value Party">NOP</span></td>
    <td class="HolderStatus">Active</td>
    <td class="ContactInformation"></td>
    <td class="District">Seat 2</td>
  </tr>
  <tr id="ResultRow_5">
    <td class="OfficeName">OP Town Council Member, Seat 3</td>
    <td class="OfficeHolder"><span class="Value Holder">Claire Sutton</span><span class="Value Party">NOP</span></td>
    <td class="HolderStatus">Active</td>
    <td class="ContactInformation"></td>
    <td class="District">Seat 3</td>
  </tr>
  <tr id="ResultRow_6">
    <td class="OfficeName">PF Town Council Member, Seat 4</td>
    <td class="OfficeHolder"><span class="Value Holder">Owen Hart</span><span class="Value Party">NOP</span></td>
    <td class="HolderStatus">Active</td>
    <td class="ContactInformation"></td>
    <td class="District">Seat 4</td>
  </tr>
</table></body></html>`;

    const clayParsed = parseFlVoterFocusHtml(clayHtml, {
      county: 'clay',
      sourceUrl: flVoterFocusCountyUrl('clay'),
      readOn: '2026-12-29',
    });
    expect(clayParsed.skippedStateOrFederal).toBe(0);
    // Title naming a city wins over the District cell (`GCS` -> Green Cove Springs, not District cell).
    expect(clayParsed.rows.map((r) => [r.unit.kind, r.unit.name, r.seat, r.holder?.full])).toEqual([
      ['county', 'Clay County', null, 'Tara Jenkins'],
      ['county', 'Clay County', null, 'Nolan Vance'],
      ['city', 'Green Cove Springs', 'Seat 1', 'Maya Brooks'],
      ['city', 'Keystone Heights', 'Seat 2', 'Eliott Frost'],
      ['town', 'Orange Park', 'Seat 3', 'Claire Sutton'],
      ['town', 'Penney Farms', 'Seat 4', 'Owen Hart'],
    ]);
    expectNoContactLeak(clayParsed.rows);

    const formsHtml = `
<!doctype html><html><body><table>
  <tr id="ResultRow_1">
    <td class="OfficeName">WILDWOOD: COMMISSIONER 2</td>
    <td class="OfficeHolder"><span class="Value Holder">Samira Patel</span><span class="Value Party">NOP</span></td>
    <td class="HolderStatus">Active</td>
    <td class="ContactInformation"></td>
    <td class="District">Citywide</td>
  </tr>
  <tr id="ResultRow_2">
    <td class="OfficeName">City of Oviedo | Council Mem, Grp II</td>
    <td class="OfficeHolder"><span class="Value Holder">Darius Cole</span><span class="Value Party">NOP</span></td>
    <td class="HolderStatus">Active</td>
    <td class="ContactInformation"></td>
    <td class="District"></td>
  </tr>
  <tr id="ResultRow_3">
    <td class="OfficeName">DeFuniak Springs, City Council Member, Seat 1</td>
    <td class="OfficeHolder"><span class="Value Holder">Hannah Reid</span><span class="Value Party">NOP</span></td>
    <td class="HolderStatus">Active</td>
    <td class="ContactInformation"></td>
    <td class="District">Seat 1</td>
  </tr>
  <tr id="ResultRow_4">
    <td class="OfficeName">Neptune Beach Councilor Seat 2</td>
    <td class="OfficeHolder"><span class="Value Holder">Gavin Shaw</span><span class="Value Party">NOP</span></td>
    <td class="HolderStatus">Active</td>
    <td class="ContactInformation"></td>
    <td class="District">Seat 2</td>
  </tr>
  <tr id="ResultRow_5">
    <td class="OfficeName">Liberty Volunteer Fire District, Seat 2</td>
    <td class="OfficeHolder"><span class="Value Holder">Elena Cross</span><span class="Value Party">NOP</span></td>
    <td class="HolderStatus">Active</td>
    <td class="ContactInformation"></td>
    <td class="District">Seat 2</td>
  </tr>
  <tr id="ResultRow_6">
    <td class="OfficeName">Mosquito Control District</td>
    <td class="OfficeHolder"><span class="Value Holder">Lucas Meyer</span><span class="Value Party">NOP</span></td>
    <td class="HolderStatus">Active</td>
    <td class="ContactInformation"></td>
    <td class="District">Seat 1</td>
  </tr>
</table></body></html>`;

    const waltonParsed = parseFlVoterFocusHtml(formsHtml, {
      county: 'walton',
      sourceUrl: flVoterFocusCountyUrl('walton'),
      readOn: '2026-12-29',
    });
    expect(
      waltonParsed.rows.map((r) => [
        r.unit.kind,
        r.unit.name,
        r.unit.county,
        r.bodyName,
        r.seat,
        r.holder?.full,
      ]),
    ).toEqual([
      ['city', 'Wildwood', 'Walton', 'Wildwood City Commission', 'Seat 2', 'Samira Patel'],
      ['city', 'Oviedo', 'Walton', 'Oviedo City Council', 'Group 2', 'Darius Cole'],
      [
        'city',
        'DeFuniak Springs',
        'Walton',
        'DeFuniak Springs City Council',
        'Seat 1',
        'Hannah Reid',
      ],
      ['city', 'Neptune Beach', 'Walton', 'Neptune Beach City Council', 'Seat 2', 'Gavin Shaw'],
      [
        'special_district',
        'Liberty Fire District',
        'Walton',
        'Liberty Fire District Governing Board',
        'Seat 2',
        'Elena Cross',
      ],
      [
        'special_district',
        'South Walton County Mosquito Control District',
        'Walton',
        'South Walton County Mosquito Control District Governing Board',
        'Seat 1',
        'Lucas Meyer',
      ],
    ]);

    // St. Johns abbreviated special districts & Monroe K.L. Wastewater & Bay Lake Powell
    const stJohnsHtml = `
<!doctype html><html><body><table>
  <tr id="ResultRow_1">
    <td class="OfficeName">PV Municipal Service Dist. Trustee - Seat 1</td>
    <td class="OfficeHolder"><span class="Value Holder">Nora Lin</span><span class="Value Party">NOP</span></td>
    <td class="HolderStatus">Active</td>
    <td class="ContactInformation"></td>
    <td class="District">Seat 1</td>
  </tr>
  <tr id="ResultRow_2">
    <td class="OfficeName">Port, Waterway &amp; Beach Commissioner - Grp. 1</td>
    <td class="OfficeHolder"><span class="Value Holder">Victor Ramos</span><span class="Value Party">NOP</span></td>
    <td class="HolderStatus">Active</td>
    <td class="ContactInformation"></td>
    <td class="District">Grp. 1</td>
  </tr>
</table></body></html>`;
    const stJohnsParsed = parseFlVoterFocusHtml(stJohnsHtml, {
      county: 'stjohns',
      sourceUrl: flVoterFocusCountyUrl('stjohns'),
      readOn: '2026-12-29',
    });
    expect(stJohnsParsed.rows.map((r) => [r.unit.name, r.bodyName, r.seat])).toEqual([
      [
        'Ponte Vedra Beach Municipal Service District',
        'Ponte Vedra Beach Municipal Service District Governing Board',
        'Seat 1',
      ],
      [
        'St Augustine Port Waterway and Beach District',
        'St Augustine Port Waterway and Beach District Governing Board',
        'Group 1',
      ],
    ]);

    // Consolidated Duval / Jacksonville bare City Council rows and standalone County Comptroller
    const duvalHtml = `
<!doctype html><html><body><table>
  <tr id="ResultRow_1">
    <td class="OfficeName">City Council At Large Group 1</td>
    <td class="OfficeHolder"><span class="Value Holder">Amina Brooks</span><span class="Value Party">DEM</span></td>
    <td class="HolderStatus">Active</td>
    <td class="ContactInformation"></td>
    <td class="District">At-Large</td>
  </tr>
  <tr id="ResultRow_2">
    <td class="OfficeName">Comptroller</td>
    <td class="OfficeHolder"><span class="Value Holder">Owen Price</span><span class="Value Party">REP</span></td>
    <td class="HolderStatus">Active</td>
    <td class="ContactInformation"></td>
    <td class="District">Countywide</td>
  </tr>
</table></body></html>`;
    const duvalParsed = parseFlVoterFocusHtml(duvalHtml, {
      county: 'duval',
      sourceUrl: flVoterFocusCountyUrl('duval'),
      readOn: '2026-12-29',
    });
    expect(duvalParsed.rows.map((r) => [r.unit.kind, r.unit.name, r.bodyName, r.seat])).toEqual([
      ['city', 'Jacksonville', 'Jacksonville City Council', 'At-Large'],
      ['county', 'Duval County', null, null],
    ]);
  });
});
