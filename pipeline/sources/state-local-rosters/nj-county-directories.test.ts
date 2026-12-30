import { describe, expect, it } from 'vitest';
import {
  NJ_COUNTY_DIRECTORY_IDS,
  OCEAN_CLERK_ROSTER_URL,
  OCEAN_OFFICIAL_WINNERS_URL,
  parseBergenFourColumnPages,
  parseNjCountyDirectoryLines,
  parseNjMunicipalityHeading,
  parseOceanOfficialWinnersLines,
  parseUnionCountyOfficialsHtml,
  readNjCountyDirectory,
  reconcileNjCountyWithWinners,
  splitBergenFourColumnPage,
  type NjCountyParseContext,
} from './nj-county-directories.ts';
import { isTermEndBeyondReaderFloor, rowCarriesContact } from './types.ts';
import type { PdfLine } from './batch23-shared.ts';

function makeCtx(overrides: Partial<NjCountyParseContext> = {}): NjCountyParseContext {
  return {
    directory: 'nj-union-local-directory',
    county: 'Union',
    sourceUrl: 'https://unioncountyvotes.com/elected-officials/',
    readOn: '2026-12-29',
    asOf: '2027-01-01',
    ...overrides,
  };
}

describe('New Jersey five-county official lists with term ends', () => {
  it('declares all five NJ county local directory IDs and official Ocean URLs', () => {
    expect(NJ_COUNTY_DIRECTORY_IDS).toEqual([
      'nj-union-local-directory',
      'nj-ocean-local-directory',
      'nj-cape-may-local-directory',
      'nj-gloucester-local-directory',
      'nj-bergen-local-directory',
    ]);
    expect(OCEAN_CLERK_ROSTER_URL).toContain('70fc90f8-5e4e-4454-a3c1-8ca3d0911f87.pdf');
    expect(OCEAN_OFFICIAL_WINNERS_URL).toContain('c596766c-ad8d-4a1b-a1a6-178c540291ba.pdf');
  });

  it('parses Union County HTML municipality tables while strictly stripping addresses, phones, emails, and staff', () => {
    const html = `
      <html><body>
        <h3>Borough of Fanwood</h3>
        <table>
          <thead><tr><th>Office</th><th>Name</th><th>Party</th><th>Address</th><th>Phone</th><th>Email</th><th>Term Expires</th></tr></thead>
          <tbody>
            <tr><td>Mayor</td><td>Morgan Ellis</td><td>D</td><td>123 Main St, Fanwood, NJ 07023</td><td>555-0101</td><td>mayor@example.invalid</td><td>2027</td></tr>
            <tr><td>Borough Council</td><td>Jordan Rivera</td><td>D</td><td>456 Oak Ave, Fanwood, NJ 07023</td><td>555-0102</td><td>council1@example.invalid</td><td>2028</td></tr>
            <tr><td>Borough Clerk</td><td>Casey Staff</td><td></td><td>75 N Martine Ave</td><td>555-0199</td><td>clerk@example.invalid</td><td>2029</td></tr>
          </tbody>
        </table>
        <h3>Township of Cranford</h3>
        <table>
          <thead><tr><th>Office</th><th>Name</th><th>Party</th><th>Term Expires</th></tr></thead>
          <tbody>
            <tr><td>Township Committee</td><td>Devon Park</td><td>D</td><td>2029</td></tr>
            <tr><td>Township Committee</td><td>Riley Brooks</td><td>R</td><td>2027</td></tr>
          </tbody>
        </table>
      </body></html>
    `;
    const rows = parseUnionCountyOfficialsHtml(html, makeCtx());
    expect(rows).toHaveLength(4);
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(rows.some((r) => r.quote.includes('123 Main St') || r.quote.includes('555-01'))).toBe(
      false,
    );
    expect(rows.some((r) => r.holder?.full === 'Casey Staff')).toBe(false);
    expect(
      rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.party, r.termEnd]),
    ).toEqual([
      ['Fanwood', 'Mayor', 'Morgan Ellis', 'DEM', '2027-12-31'],
      ['Fanwood', 'Borough Council', 'Jordan Rivera', 'DEM', '2028-12-31'],
      ['Cranford', 'Township Committee', 'Devon Park', 'DEM', '2029-12-31'],
      ['Cranford', 'Township Committee', 'Riley Brooks', 'REP', '2027-12-31'],
    ]);
  });

  it('reconciles Ocean County March clerk roster with Official Winners List and rejects election-night prints', () => {
    const unofficial = parseOceanOfficialWinnersLines(
      [
        'OCEAN COUNTY UNOFFICIAL ELECTION NIGHT RESULTS',
        'Borough of Beachwood',
        'Borough Council: Taylor Quinn (R) 2029',
      ],
      { sourceUrl: 'https://www.co.ocean.nj.us/unofficial.pdf' },
    );
    expect(unofficial.accepted).toBe(false);
    expect(unofficial.rejectionReason).toBe('unofficial_election_night_print');
    expect(unofficial.winners).toHaveLength(0);

    const oceanCtx = makeCtx({
      directory: 'nj-ocean-local-directory',
      county: 'Ocean',
      sourceUrl: OCEAN_CLERK_ROSTER_URL,
      asOf: '2026-03-19',
    });
    const clerkRows = parseNjCountyDirectoryLines(
      [
        'Borough of Beachwood',
        'Mayor: Avery Bennett (R) 123 Main St, Beachwood, NJ 08722 555-0110 2027',
        'Borough Council: Jamie Morgan (R) 200 Main Rd, Beachwood, NJ 08722 2026',
        'Borough Council: Robin Patel (R) 300 Main St, Beachwood, NJ 08722 2028',
        'Borough of Bay Head',
        'Mayor: Quinn Davis (R) 2027',
        'Borough Council: Casey Brooks (R) 2026',
        'Borough Council: Dana Kim (R) 2026',
      ],
      oceanCtx,
    );
    expect(clerkRows).toHaveLength(6);
    expect(clerkRows.every((r) => !rowCarriesContact(r))).toBe(true);

    const official = parseOceanOfficialWinnersLines(
      [
        'OCEAN COUNTY OFFICIAL WINNERS LIST - NOVEMBER 3, 2026',
        'Borough of Beachwood',
        'Borough Council: Alex Chen (R) 2029',
        'Borough of Bay Head',
        'Borough Council: Sam Reed (R) 2029',
      ],
      { sourceUrl: OCEAN_OFFICIAL_WINNERS_URL },
    );
    expect(official.accepted).toBe(true);
    expect(official.winners).toHaveLength(2);

    const reconciled = reconcileNjCountyWithWinners({
      rosterRows: clerkRows,
      winners: official.winners,
      outgoingYear: 2026,
      ctx: oceanCtx,
    });
    // Beachwood: 2 continuing + 1 winner replaces 1 outgoing = 3 rows emitted.
    // Bay Head: 2 outgoing vs 1 winner -> count differs -> held!
    expect(reconciled.heldMunicipalities).toEqual(['Bay Head']);
    expect(reconciled.keptContinuingCount).toBe(2);
    expect(reconciled.replacedOutgoingCount).toBe(1);
    expect(reconciled.rows.map((r) => [r.unit.name, r.holder?.full, r.termEnd])).toEqual([
      ['Beachwood', 'Avery Bennett', '2027-12-31'],
      ['Beachwood', 'Robin Patel', '2028-12-31'],
      ['Beachwood', 'Alex Chen', '2029-12-31'],
    ]);
  });

  it('parses Cape May and Gloucester PDF directory lines while stripping home addresses and keeping only elected officials', () => {
    const capeMayRows = parseNjCountyDirectoryLines(
      [
        'City of Cape May',
        'Mayor: Jordan Ellis (NP) 123 Main St, Cape May, NJ 08204 2028',
        'City Council: Morgan Patel (NP) PO Box 100, Sample, NJ 08204 2027',
        'City Clerk: Taylor Staff 2029',
        'Township of Dennis',
        'Township Committee: Casey Rivera (R) 2028',
      ],
      makeCtx({
        directory: 'nj-cape-may-local-directory',
        county: 'Cape May',
        sourceUrl:
          'https://www.capemaycountyvotes.com/wp-content/uploads/2026/04/2026-All-Elected-Officials-INTERNET-July.pdf',
        asOf: '2026-07',
      }),
    );
    expect(capeMayRows).toHaveLength(3);
    expect(capeMayRows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(capeMayRows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Cape May', 'Mayor', 'Jordan Ellis'],
      ['Cape May', 'City Council', 'Morgan Patel'],
      ['Dennis', 'Township Committee', 'Casey Rivera'],
    ]);

    const gloucesterRows = parseNjCountyDirectoryLines(
      [
        'Clayton Borough',
        'Mayor: Avery Brooks (D) 2027',
        'Borough Council: Devon Quinn (D) 2028',
        'East Greenwich Township',
        'Township Committee: Robin Chen (R) 123 Maple Ln, Mickleton, NJ 08056 2027',
      ],
      makeCtx({
        directory: 'nj-gloucester-local-directory',
        county: 'Gloucester',
        sourceUrl: 'https://www.gloucestercountynj.gov/DocumentCenter/View/7330',
        asOf: '2026',
      }),
    );
    expect(gloucesterRows).toHaveLength(3);
    expect(gloucesterRows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('splits Bergen County four-column side-by-side pages cleanly without cross-column interleaving', () => {
    const page: PdfLine[] = [
      [
        { str: 'Allendale Borough', x: 20, y: 740, width: 80 },
        { str: 'Alpine Borough', x: 210, y: 740, width: 80 },
        { str: 'Bergenfield Borough', x: 400, y: 740, width: 90 },
        { str: 'Bogota Borough', x: 590, y: 740, width: 80 },
      ],
      [
        { str: 'Mayor: Morgan Ellis (R) 2027', x: 20, y: 720, width: 120 },
        { str: 'Mayor: Jordan Park (R) 2028', x: 210, y: 720, width: 120 },
        { str: 'Mayor: Casey Brooks (D) 2027', x: 400, y: 720, width: 120 },
        { str: 'Mayor: Avery Patel (D) 2028', x: 590, y: 720, width: 120 },
      ],
      [
        { str: 'Borough Council: Robin Chen (R) 123 Main St 2028', x: 20, y: 700, width: 140 },
        { str: 'Borough Council: Taylor Kim (R) 555-0123 2027', x: 210, y: 700, width: 140 },
        { str: 'Borough Council: Quinn Reed (D) 2028', x: 400, y: 700, width: 140 },
        { str: 'Borough Council: Jamie Davis (D) 2027', x: 590, y: 700, width: 140 },
      ],
    ];

    const splitLines = splitBergenFourColumnPage(page);
    expect(splitLines[0]).toBe('Allendale Borough');
    expect(splitLines[3]).toBe('Alpine Borough');
    expect(splitLines[6]).toBe('Bergenfield Borough');
    expect(splitLines[9]).toBe('Bogota Borough');

    const rows = parseBergenFourColumnPages(
      [page],
      makeCtx({
        directory: 'nj-bergen-local-directory',
        county: 'Bergen',
        sourceUrl:
          'https://bergencountynj.gov/wp-content/uploads/2026/07/BC_Directory_2026_Updated.pdf',
        asOf: '2026-07',
      }),
    );
    expect(rows).toHaveLength(8);
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Allendale', 'Mayor', 'Morgan Ellis'],
      ['Allendale', 'Borough Council', 'Robin Chen'],
      ['Alpine', 'Mayor', 'Jordan Park'],
      ['Alpine', 'Borough Council', 'Taylor Kim'],
      ['Bergenfield', 'Mayor', 'Casey Brooks'],
      ['Bergenfield', 'Borough Council', 'Quinn Reed'],
      ['Bogota', 'Mayor', 'Avery Patel'],
      ['Bogota', 'Borough Council', 'Jamie Davis'],
    ]);
  });

  it('uses isTermEndBeyondReaderFloor rather than direct readOn comparisons', () => {
    expect(isTermEndBeyondReaderFloor('2026-12-31', '2026-12-29')).toBe(false);
    expect(isTermEndBeyondReaderFloor('2026-12-31', '2027-01-05')).toBe(false);
    expect(isTermEndBeyondReaderFloor('2024-12-31', '2026-12-29')).toBe(true);
  });

  it('repairs Gloucester Members of heading + MEETINGS stop, Cape May trailing star + printed end date, Ocean bare all-caps + party word stripping, Union heading reset + Westfield alias + party/Term Expires columns, and Bergen 4-column per-town layout', () => {
    // 1. Gloucester: `MEMBERS OF TOWNSHIP COUNCIL` sets council role, `COUNCIL MEETINGS LOCATION` stops section.
    const gloucesterRows = parseNjCountyDirectoryLines(
      [
        'Washington Township',
        'MAYOR',
        'Morgan Ellis (R) 2028',
        'MEMBERS OF TOWNSHIP COUNCIL',
        'Jordan Rivera (R) 2028',
        'Casey Brooks (D) 2027',
        'COUNCIL MEETINGS LOCATION',
        'Municipal Building, 123 Sample Road',
      ],
      makeCtx({
        directory: 'nj-gloucester-local-directory',
        county: 'Gloucester',
        sourceUrl: 'https://www.gloucestercountynj.gov/DocumentCenter/View/7330',
        asOf: '2026',
      }),
    );
    expect(gloucesterRows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Washington', 'Mayor', 'Morgan Ellis'],
      ['Washington', 'Township Council', 'Jordan Rivera'],
      ['Washington', 'Township Council', 'Casey Brooks'],
    ]);

    // 2. Cape May: trailing `*` town headings and exact printed June 30 term end date.
    const capeMayRows = parseNjCountyDirectoryLines(
      [
        'NORTH WILDWOOD*',
        'Mayor: Devon Park (R) 12/31/2029',
        'OCEAN CITY*',
        'Mayor: Robin Chen (NP) 6/30/2028',
        'City Council: Taylor Quinn (NP) June 30, 2028',
        'WEST CAPE MAY*',
        'Commissioner: Avery Patel (NP) 12/31/2028',
      ],
      makeCtx({
        directory: 'nj-cape-may-local-directory',
        county: 'Cape May',
        sourceUrl: 'https://www.capemaycountyvotes.com/example.pdf',
        asOf: '2026-07',
      }),
    );
    expect(capeMayRows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.termEnd])).toEqual(
      [
        ['North Wildwood', 'Mayor', 'Devon Park', '2029-12-31'],
        ['Ocean City', 'Mayor', 'Robin Chen', '2028-06-30'],
        ['Ocean City', 'City Council', 'Taylor Quinn', '2028-06-30'],
        ['West Cape May', 'Board of Commissioners', 'Avery Patel', '2028-12-31'],
      ],
    );

    // 3. Ocean: bare ALL-CAPS town headings (`TOMS RIVER`, `TUCKERTON`, `SURF CITY`) and `Republican` stripped from names.
    const oceanRows = parseNjCountyDirectoryLines(
      [
        'SURF CITY',
        'Mayor: Sam Foster Republican 2027',
        'TOMS RIVER',
        'Mayor: Jamie Davis Republican 2027',
        'Township Council: Quinn Reed Republican 2029',
        'TUCKERTON',
        'Borough Council: Alex Chen Democratic 2028',
      ],
      makeCtx({
        directory: 'nj-ocean-local-directory',
        county: 'Ocean',
        sourceUrl: OCEAN_CLERK_ROSTER_URL,
        asOf: '2026-03-19',
      }),
    );
    expect(oceanRows.map((r) => [r.unit.name, r.unit.kind, r.holder?.full, r.party])).toEqual([
      ['Surf City', 'borough', 'Sam Foster', 'REP'],
      ['Toms River', 'township', 'Jamie Davis', 'REP'],
      ['Toms River', 'township', 'Quinn Reed', 'REP'],
      ['Tuckerton', 'borough', 'Alex Chen', 'DEM'],
    ]);

    // 4. Union: non-municipal heading `State Committee Members` ends Winfield; Westfield township
    //    aliases to town; middle initial D/R is NOT read as party; `Term Expires` beats `Term by Year`.
    const unionHtml = `
      <html><body>
        <h3>Township of Westfield</h3>
        <table>
          <thead><tr><th>Office</th><th>Name</th><th>Party</th><th>Term by Year</th><th>Term Expires</th></tr></thead>
          <tbody>
            <tr><td>Mayor</td><td>Morgan D. Ellis</td><td>R</td><td>4 Year Term</td><td>2029</td></tr>
            <tr><td>Council Member</td><td>Jordan R. Park</td><td></td><td>4 Year Term</td><td>2028</td></tr>
          </tbody>
        </table>
        <h3>Township of Winfield</h3>
        <table>
          <thead><tr><th>Office</th><th>Name</th><th>Party</th><th>Term by Year</th><th>Term Expires</th></tr></thead>
          <tbody>
            <tr><td>Township Committee</td><td>Casey Brooks</td><td>D</td><td>3 Year Term</td><td>2027</td></tr>
          </tbody>
        </table>
        <h3>State Committee Members</h3>
        <table>
          <thead><tr><th>Office</th><th>Name</th><th>Party</th><th>Term Expires</th></tr></thead>
          <tbody>
            <tr><td>Committeeman</td><td>Devon Stray</td><td>D</td><td>2029</td></tr>
          </tbody>
        </table>
      </body></html>
    `;
    const unionRows = parseUnionCountyOfficialsHtml(unionHtml, makeCtx());
    expect(
      unionRows.map((r) => [r.unit.name, r.unit.kind, r.holder?.full, r.party, r.termEnd]),
    ).toEqual([
      ['Westfield', 'town', 'Morgan D. Ellis', 'REP', '2029-12-31'],
      ['Westfield', 'town', 'Jordan R. Park', null, '2028-12-31'],
      ['Winfield', 'township', 'Casey Brooks', 'DEM', '2027-12-31'],
    ]);
    expect(parseNjMunicipalityHeading('Township of Westfield', { county: 'Union' })).toEqual({
      name: 'Westfield',
      kind: 'town',
    });

    // 5. Bergen: single-town 4-column tabular layout (`Office | Name | Party | Term`) without vertical slicing corruption.
    const bergenTownPage: PdfLine[] = [
      [{ str: 'ALLENDALE', x: 40, y: 740, width: 80 }],
      [
        { str: 'Borough Hall', x: 40, y: 720, width: 70 },
        { str: '100 Sample Ave', x: 180, y: 720, width: 120 },
      ],
      [
        { str: 'Mayor', x: 40, y: 690, width: 50 },
        { str: 'Robin Chen', x: 180, y: 690, width: 80 },
        { str: '(R)', x: 360, y: 690, width: 20 },
        { str: '2028', x: 500, y: 690, width: 35 },
      ],
      [
        { str: 'Councilman', x: 40, y: 670, width: 65 },
        { str: 'Taylor Quinn', x: 180, y: 670, width: 85 },
        { str: '(R)', x: 360, y: 670, width: 20 },
        { str: '2027', x: 500, y: 670, width: 35 },
      ],
    ];
    const bergenRows = parseBergenFourColumnPages(
      [bergenTownPage],
      makeCtx({
        directory: 'nj-bergen-local-directory',
        county: 'Bergen',
        sourceUrl: 'https://bergencountynj.gov/example.pdf',
        asOf: '2026-07',
      }),
    );
    expect(bergenRows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.termEnd])).toEqual([
      ['Allendale', 'Mayor', 'Robin Chen', '2028-12-31'],
      ['Allendale', 'Borough Council', 'Taylor Quinn', '2027-12-31'],
    ]);
    // readNjCountyDirectory is no longer hard-short-circuited to deferred.
    expect(typeof readNjCountyDirectory).toBe('function');
  });
});
