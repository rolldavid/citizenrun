import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  FL_VOTER_FOCUS_COUNTIES,
  FL_VOTER_FOCUS_KEY,
  expandFlSpecialDistrictName,
  findFlVoterFocusCounty,
  flVoterFocusCountyUrl,
  parseFlVoterFocusHtml,
  readFlVoterFocusCounty,
} from './fl-voter-focus.ts';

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
  it('covers all 67 Florida counties and marks Manatee city rows as stale', () => {
    expect(FL_VOTER_FOCUS_COUNTIES).toHaveLength(67);
    expect(findFlVoterFocusCounty('stjohns')?.county).toBe('St. Johns');
    expect(findFlVoterFocusCounty('St. Johns County')?.slug).toBe('stjohns');
    expect(findFlVoterFocusCounty('Miami-Dade')?.gate).toBe('empty');
    expect(findFlVoterFocusCounty('manatee')?.staleCityRows).toBe(true);
    expect(findFlVoterFocusCounty('lee')?.staleCityRows).toBe(false);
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

    expect(
      parsed.rows.map((r) => [r.unit.kind, r.unit.name, r.unit.county, r.bodyName, r.holder?.full]),
    ).toEqual([
      ['county', 'Columbia County', 'Columbia', 'Board of County Commissioners', 'Marcus Bennett'],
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
        'Baytree Community Development District',
        'Tessa Alvarez',
      ],
      [
        'special_district',
        'Columbia Soil and Water Conservation District',
        'Columbia',
        'Columbia Soil and Water Conservation District',
        'Caleb Foster',
      ],
      ['special_district', 'Barefoot Bay', 'Columbia', 'Barefoot Bay', 'Nora Caldwell'],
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
});
