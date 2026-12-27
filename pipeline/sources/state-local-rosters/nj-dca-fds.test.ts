import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  NJ_ALPHABET_AGENCY_QUERIES,
  NJ_COUNTIES,
  NJ_COUNTY_AGENCY_QUERIES,
  NJ_DCA_FDS,
  NJ_DCA_FDS_URL,
  NJ_MUNICIPAL_TURNOVER_DATE,
  NJ_NONPARTISAN_NOV_TURNOVER_DATE,
  NJ_OCEAN_ARCGIS_LAYER_URL,
  NJ_OCEAN_ARCGIS_METADATA_URL,
  NJ_OCEAN_ARCGIS_MIN_EDIT_DATE,
  NJ_OCEAN_ARCGIS_OFFICIALS,
  NJ_OCEAN_ARCGIS_QUERY_URL,
  buildNjFdsAgencyQueries,
  buildNjFdsDirectoryRows,
  classifyNjFdsRecord,
  cleanNjMunicipalName,
  confirmNjFdsWithOceanArcgis,
  evaluateNjFdsTurnoverGuard,
  isNjCommitteeChosenMayorMunicipality,
  isNjOceanArcgisEditDateActive,
  joinNjFdsName,
  njFdsOfficeKey,
  njFdsTurnoverDate,
  parseNjFdsEntity,
  parseNjFdsSearchHtml,
  parseNjOceanArcgisEditDate,
  parseNjOceanArcgisFeatures,
  readNjDcaFds,
  readNjOceanArcgisLayer,
} from './nj-dca-fds.ts';

const LANDING_HTML = `<!doctype html><html><body>
  <form method="post" action="fdssearch.aspx">
    <input type="hidden" name="__VIEWSTATE" value="VS_INITIAL" />
    <input type="hidden" name="__VIEWSTATEGENERATOR" value="GEN123" />
    <input type="hidden" name="__EVENTVALIDATION" value="EV_INITIAL" />
  </form>
</body></html>`;

/**
 * Mirrors the live ASP.NET GridView DOM on fds.dca.nj.gov:
 * - Row 0 is the TOP pager row (`tr.pagerclass` with nested `<table>`)
 * - Header row is located by CSS class (`tr.headerclass`)
 * - Separate `Last Name` and `First Name` columns
 * - `Entity` carries `"<Municipality> - County of <County>"`
 * - Data rows carry `tr.rowclass` / `tr.altrowclass` and include a statement view link we NEVER open
 */
const LIVE_GRID_PAGE_1_HTML = `<!doctype html><html><body>
  <form method="post" action="fdssearch.aspx">
    <input type="hidden" name="__VIEWSTATE" value="VS_PAGE1" />
    <input type="hidden" name="__EVENTVALIDATION" value="EV_PAGE1" />
    <span>Showing Records 1 to 25 of 30</span>
    <table id="ContentPlaceHolder1_gvFDSSearch">
      <tbody>
        <tr class="pagerclass">
          <td colspan="7">
            <table><tr><td><span>1</span></td><td><a href="javascript:__doPostBack('ctl00$ContentPlaceHolder1$gvFDSSearch','Page$2')">2</a></td></tr></table>
          </td>
        </tr>
        <tr class="headerclass">
          <th>Statement</th>
          <th>Last Name</th>
          <th>First Name</th>
          <th>Entity</th>
          <th>Board</th>
          <th>Position</th>
          <th>Year</th>
        </tr>
        <tr class="rowclass">
          <td><a href="https://fds.dca.nj.gov/njdca_prod/ViewFDS.aspx?id=999001">View PDF</a></td>
          <td>Smith (Amended)</td>
          <td>Jane</td>
          <td>Westfield Town - County of Union</td>
          <td>Governing Body</td>
          <td>Mayor (Amended)</td>
          <td>2026</td>
        </tr>
        <tr class="altrowclass">
          <td><a href="https://fds.dca.nj.gov/njdca_prod/ViewFDS.aspx?id=999002">View PDF</a></td>
          <td>Smith</td>
          <td>Jane</td>
          <td>Westfield Town - County of Union</td>
          <td>Governing Body</td>
          <td>Mayor</td>
          <td>2026</td>
        </tr>
        <tr class="rowclass">
          <td><a href="https://fds.dca.nj.gov/njdca_prod/ViewFDS.aspx?id=999003">View PDF</a></td>
          <td>Smith</td>
          <td>Jane</td>
          <td>Westfield Town - County of Union</td>
          <td>Planning Board</td>
          <td>Mayor</td>
          <td>2026</td>
        </tr>
        <tr class="altrowclass">
          <td><a href="https://fds.dca.nj.gov/njdca_prod/ViewFDS.aspx?id=999004">View PDF</a></td>
          <td>Rivera</td>
          <td>Carlos</td>
          <td>Alpine Borough - County of Bergen</td>
          <td>Borough of Alpine</td>
          <td>Councilmember</td>
          <td>2026</td>
        </tr>
        <tr class="rowclass">
          <td><a href="https://fds.dca.nj.gov/njdca_prod/ViewFDS.aspx?id=999005">View PDF</a></td>
          <td>Patel</td>
          <td>Priya</td>
          <td>Glen Ridge Borough Township - County of Essex</td>
          <td>Borough of Glen Ridge</td>
          <td>Council Person</td>
          <td>2026</td>
        </tr>
        <tr class="altrowclass">
          <td><a href="https://fds.dca.nj.gov/njdca_prod/ViewFDS.aspx?id=999006">View PDF</a></td>
          <td>O'Connor</td>
          <td>Liam</td>
          <td>Harding Twp. Township - County of Morris</td>
          <td>Township Committee</td>
          <td>Committeeman</td>
          <td>2026</td>
        </tr>
        <tr class="rowclass">
          <td><a href="https://fds.dca.nj.gov/njdca_prod/ViewFDS.aspx?id=999007">View PDF</a></td>
          <td>Lawyer</td>
          <td>Alex</td>
          <td>Westfield Town - County of Union</td>
          <td>Legal</td>
          <td>Corporation Council</td>
          <td>2026</td>
        </tr>
        <tr class="altrowclass">
          <td><a href="https://fds.dca.nj.gov/njdca_prod/ViewFDS.aspx?id=999008">View PDF</a></td>
          <td>Appointee</td>
          <td>Pat</td>
          <td>Westfield Parking Authority - County of Union</td>
          <td>Parking Authority</td>
          <td>Commissioner</td>
          <td>2026</td>
        </tr>
        <tr class="rowclass">
          <td><a href="https://fds.dca.nj.gov/njdca_prod/ViewFDS.aspx?id=999009">View PDF</a></td>
          <td>Firefighter</td>
          <td>Sam</td>
          <td>Woodbridge Township - County of Middlesex</td>
          <td>Fire District #1</td>
          <td>Fire Comissioner</td>
          <td>2026</td>
        </tr>
        <tr class="altrowclass">
          <td><a href="https://fds.dca.nj.gov/njdca_prod/ViewFDS.aspx?id=999010">View PDF</a></td>
          <td>Unnumbered</td>
          <td>Dana</td>
          <td>Brick Township - County of Ocean</td>
          <td>Fire District</td>
          <td>Fire Commissioner</td>
          <td>2026</td>
        </tr>
        <tr class="rowclass">
          <td><a href="https://fds.dca.nj.gov/njdca_prod/ViewFDS.aspx?id=999011">View PDF</a></td>
          <td>Wardmember</td>
          <td>Taylor</td>
          <td>Newark City - County of Essex</td>
          <td>Municipal Council</td>
          <td>Ward 2 Councilman</td>
          <td>2026</td>
        </tr>
        <tr class="altrowclass">
          <td><a href="https://fds.dca.nj.gov/njdca_prod/ViewFDS.aspx?id=999012">View PDF</a></td>
          <td>Pickedmayor</td>
          <td>Jordan</td>
          <td>Harding Twp. Township - County of Morris</td>
          <td>Township Committee</td>
          <td>Mayor</td>
          <td>2026</td>
        </tr>
        <tr class="rowclass">
          <td><a href="https://fds.dca.nj.gov/njdca_prod/ViewFDS.aspx?id=999013">View PDF</a></td>
          <td>Councilmayor</td>
          <td>Casey</td>
          <td>Collingswood Borough - County of Camden</td>
          <td>Borough of Collingswood</td>
          <td>Mayor</td>
          <td>2026</td>
        </tr>
      </tbody>
    </table>
  </form>
</body></html>`;

const LIVE_GRID_PAGE_2_HTML = `<!doctype html><html><body>
  <form method="post" action="fdssearch.aspx">
    <input type="hidden" name="__VIEWSTATE" value="VS_PAGE2" />
    <input type="hidden" name="__EVENTVALIDATION" value="EV_PAGE2" />
    <span>Showing Records 26 to 30 of 30</span>
    <table id="ContentPlaceHolder1_gvFDSSearch">
      <tbody>
        <tr class="pagerclass">
          <td colspan="7">
            <table><tr><td><a href="javascript:__doPostBack('ctl00$ContentPlaceHolder1$gvFDSSearch','Page$1')">1</a></td><td><span>2</span></td></tr></table>
          </td>
        </tr>
        <tr class="headerclass">
          <th>Statement</th>
          <th>Last Name</th>
          <th>First Name</th>
          <th>Entity</th>
          <th>Board</th>
          <th>Position</th>
          <th>Year</th>
        </tr>
        <tr class="rowclass">
          <td><a href="https://fds.dca.nj.gov/njdca_prod/ViewFDS.aspx?id=999014">View PDF</a></td>
          <td>Chen</td>
          <td>Nadia</td>
          <td>County of Union</td>
          <td>Board of County Commissioners</td>
          <td>County Commissioner</td>
          <td>2026</td>
        </tr>
        <tr class="altrowclass">
          <td><a href="https://fds.dca.nj.gov/njdca_prod/ViewFDS.aspx?id=999015">View PDF</a></td>
          <td>Brooks</td>
          <td>Robert</td>
          <td>Union County - County of Union</td>
          <td>Constitutional Office</td>
          <td>Sheriff</td>
          <td>2026</td>
        </tr>
        <tr class="rowclass">
          <td><a href="https://fds.dca.nj.gov/njdca_prod/ViewFDS.aspx?id=999016">View PDF</a></td>
          <td>Alvarez</td>
          <td>Maria</td>
          <td>Hanover Township</td>
          <td>Township Committee</td>
          <td>Committeewoman</td>
          <td>2026</td>
        </tr>
      </tbody>
    </table>
  </form>
</body></html>`;

describe('New Jersey DCA Local Finance Board FDS reader', () => {
  it('generates all 21 %County of <X> prefix queries and supports A-Z county-less fallback', () => {
    expect(NJ_COUNTIES).toHaveLength(21);
    expect(NJ_COUNTY_AGENCY_QUERIES).toHaveLength(21);
    expect(NJ_COUNTY_AGENCY_QUERIES.every((q) => q.startsWith('%County of '))).toBe(true);
    expect(NJ_COUNTY_AGENCY_QUERIES).toContain('%County of Ocean');
    expect(NJ_COUNTY_AGENCY_QUERIES).toContain('%County of Cape May');
    expect(NJ_ALPHABET_AGENCY_QUERIES).toHaveLength(26);
    expect(buildNjFdsAgencyQueries('counties')).toEqual(NJ_COUNTY_AGENCY_QUERIES);
    expect(buildNjFdsAgencyQueries('alphabet')).toEqual(NJ_ALPHABET_AGENCY_QUERIES);
    expect(buildNjFdsAgencyQueries('counties_and_alphabet')).toHaveLength(47);
  });

  it('parses Entity vs County accurately without ever storing a town as a county and cleans doubled municipal words', () => {
    expect(cleanNjMunicipalName('Harding Twp. Township')).toBe('Harding Township');
    expect(cleanNjMunicipalName('Glen Ridge Borough Township')).toBe('Glen Ridge Borough');
    expect(cleanNjMunicipalName('South Orange Village Township')).toBe('South Orange Village');
    expect(cleanNjMunicipalName('Township of Harding Township')).toBe('Harding Township');
    expect(cleanNjMunicipalName('Borough of Glen Ridge Township')).toBe('Glen Ridge Borough');

    // Towns with trailing `- County of <X>` must NEVER become county units.
    expect(parseNjFdsEntity('Alpine Borough - County of Bergen')).toEqual({
      entity: 'Alpine Borough',
      name: 'Alpine',
      kind: 'borough',
      county: 'Bergen',
    });
    expect(parseNjFdsEntity('Harding Twp. Township - County of Morris')).toEqual({
      entity: 'Harding Township',
      name: 'Harding',
      kind: 'township',
      county: 'Morris',
    });
    expect(parseNjFdsEntity('Glen Ridge Borough Township - County of Essex')).toEqual({
      entity: 'Glen Ridge Borough',
      name: 'Glen Ridge',
      kind: 'borough',
      county: 'Essex',
    });
    // Same-name township & county stays a township.
    expect(parseNjFdsEntity('Morris Township - County of Morris')).toEqual({
      entity: 'Morris Township',
      name: 'Morris',
      kind: 'township',
      county: 'Morris',
    });
    expect(parseNjFdsEntity('Ocean Township - County of Monmouth')).toEqual({
      entity: 'Ocean Township',
      name: 'Ocean',
      kind: 'township',
      county: 'Monmouth',
    });
    // Hyphenated municipality name preserves internal hyphen while stripping county behind dash.
    expect(parseNjFdsEntity('Parsippany-Troy Hills Township - County of Morris')).toEqual({
      entity: 'Parsippany-Troy Hills Township',
      name: 'Parsippany-Troy Hills',
      kind: 'township',
      county: 'Morris',
    });
    // Proper-name NJ cities retain `City` (`Atlantic City`, `Union City`, `Ocean City`).
    expect(parseNjFdsEntity('Atlantic City - County of Atlantic')).toEqual({
      entity: 'Atlantic City',
      name: 'Atlantic City',
      kind: 'city',
      county: 'Atlantic',
    });
    // County-less rows (~3,200 of 40,261) parse cleanly with county: null.
    expect(parseNjFdsEntity('Hanover Township')).toEqual({
      entity: 'Hanover Township',
      name: 'Hanover',
      kind: 'township',
      county: null,
    });
    // True county entities stay `kind: 'county'`.
    expect(parseNjFdsEntity('County of Ocean')).toEqual({
      entity: 'County of Ocean',
      name: 'Ocean',
      kind: 'county',
      county: 'Ocean',
    });
    expect(parseNjFdsEntity('Cape May County - County of Cape May')).toEqual({
      entity: 'County of Cape May',
      name: 'Cape May',
      kind: 'county',
      county: 'Cape May',
    });
  });

  it('locates header row by CSS class when row 0 is the ASP.NET pager and joins Last + First Name cleanly', () => {
    expect(joinNjFdsName('Jane', 'Smith (Amended)')).toBe('Jane Smith');
    expect(joinNjFdsName('Robert A.', 'Brooks, Jr.')).toBe('Robert A. Brooks, Jr.');

    const parsed = parseNjFdsSearchHtml(LIVE_GRID_PAGE_1_HTML, 2026);
    expect(parsed.showing).toEqual({ start: 1, end: 25, total: 30 });
    expect(parsed.maxPage).toBe(2);
    expect(parsed.records.length).toBe(13);
    expect(parsed.records[0]).toEqual({
      name: 'Jane Smith',
      agency: 'Westfield Town - County of Union',
      board: 'Governing Body',
      position: 'Mayor',
      year: 2026,
    });
    expect(parsed.records[3]).toEqual({
      name: 'Carlos Rivera',
      agency: 'Alpine Borough - County of Bergen',
      board: 'Borough of Alpine',
      position: 'Councilmember',
      year: 2026,
    });
    expect(parsed.records[4]).toEqual({
      name: 'Priya Patel',
      agency: 'Glen Ridge Borough Township - County of Essex',
      board: 'Borough of Glen Ridge',
      position: 'Council Person',
      year: 2026,
    });
    expect(parsed.records[5]).toEqual({
      name: "Liam O'Connor",
      agency: 'Harding Twp. Township - County of Morris',
      board: 'Township Committee',
      position: 'Committeeman',
      year: 2026,
    });
  });

  it('accepts NJ elected titles, Borough of X boards, and numbered fire districts while enforcing all exclusions', () => {
    // Accepted titles & boards
    expect(
      classifyNjFdsRecord({
        name: 'Carlos Rivera',
        agency: 'Alpine Borough - County of Bergen',
        board: 'Borough of Alpine',
        position: 'Councilmember',
        year: 2026,
      }),
    ).toMatchObject({
      unitName: 'Alpine',
      unitKind: 'borough',
      county: 'Bergen',
      officeTitle: 'Council Member',
    });

    expect(
      classifyNjFdsRecord({
        name: 'Priya Patel',
        agency: 'Glen Ridge Borough Township - County of Essex',
        board: 'Borough of Glen Ridge',
        position: 'Council Person',
        year: 2026,
      }),
    ).toMatchObject({
      unitName: 'Glen Ridge',
      unitKind: 'borough',
      county: 'Essex',
      officeTitle: 'Council Member',
    });

    expect(
      classifyNjFdsRecord({
        name: 'Morgan Lee',
        agency: 'Harding Twp. Township - County of Morris',
        board: 'Township Committee',
        position: 'Committeeperson',
        year: 2026,
      }),
    ).toMatchObject({
      unitName: 'Harding',
      unitKind: 'township',
      county: 'Morris',
      officeTitle: 'Township Committee Member',
      maxSeats: 5,
    });

    expect(
      classifyNjFdsRecord({
        name: 'Robin Kim',
        agency: 'Alpine Borough - County of Bergen',
        board: 'Governing Body',
        position: 'Member',
        year: 2026,
      }),
    ).toMatchObject({
      unitName: 'Alpine',
      unitKind: 'borough',
      county: 'Bergen',
      officeTitle: 'Council Member',
    });

    // Fire district named by town + number with county preserved
    expect(
      classifyNjFdsRecord({
        name: 'Sam Firefighter',
        agency: 'Woodbridge Township - County of Middlesex',
        board: 'Fire District #2',
        position: 'Fire Comissioner',
        year: 2026,
      }),
    ).toMatchObject({
      unitName: 'Woodbridge Fire District No. 2',
      unitKind: 'special_district',
      county: 'Middlesex',
      officeTitle: 'Fire Commissioner',
      maxSeats: 5,
    });

    // Skip Brick (and any fire district without a printed district number)
    expect(
      classifyNjFdsRecord({
        name: 'Dana Unnumbered',
        agency: 'Brick Township - County of Ocean',
        board: 'Fire District',
        position: 'Fire Commissioner',
        year: 2026,
      }),
    ).toBeNull();

    // City ward seats stay empty
    expect(
      classifyNjFdsRecord({
        name: 'Taylor Wardmember',
        agency: 'Newark City - County of Essex',
        board: 'Municipal Council',
        position: 'Ward 2 Councilman',
        year: 2026,
      }),
    ).toBeNull();
    expect(
      classifyNjFdsRecord({
        name: 'Chris Ward',
        agency: 'Westfield Town - County of Union',
        board: 'Ward 1',
        position: 'Councilmember',
        year: 2026,
      }),
    ).toBeNull();

    // Committee-chosen / council-chosen mayor exclusion (all townships + ST-NJ-05 places)
    expect(isNjCommitteeChosenMayorMunicipality('Harding', 'township')).toBe(true);
    expect(isNjCommitteeChosenMayorMunicipality('Collingswood', 'borough')).toBe(true);
    expect(isNjCommitteeChosenMayorMunicipality('Hackensack', 'city')).toBe(true);
    expect(isNjCommitteeChosenMayorMunicipality('Newton', 'town')).toBe(true);
    expect(isNjCommitteeChosenMayorMunicipality('West New York', 'town')).toBe(true);
    expect(isNjCommitteeChosenMayorMunicipality('Ridgewood', 'village')).toBe(true);
    expect(isNjCommitteeChosenMayorMunicipality('Westfield', 'town')).toBe(false);
    expect(isNjCommitteeChosenMayorMunicipality('Alpine', 'borough')).toBe(false);

    expect(
      classifyNjFdsRecord({
        name: 'Jordan Pickedmayor',
        agency: 'Harding Twp. Township - County of Morris',
        board: 'Township Committee',
        position: 'Mayor',
        year: 2026,
      }),
    ).toBeNull();
    expect(
      classifyNjFdsRecord({
        name: 'Casey Councilmayor',
        agency: 'Collingswood Borough - County of Camden',
        board: 'Borough of Collingswood',
        position: 'Mayor',
        year: 2026,
      }),
    ).toBeNull();

    // Appointed / counsel / authorities / liaisons rejected
    expect(
      classifyNjFdsRecord({
        name: 'Alex Lawyer',
        agency: 'Westfield Town - County of Union',
        board: 'Legal Department',
        position: 'Corporation Council',
        year: 2026,
      }),
    ).toBeNull();
    expect(
      classifyNjFdsRecord({
        name: 'Jane Smith',
        agency: 'Westfield Town - County of Union',
        board: 'Planning Board',
        position: 'Mayor',
        year: 2026,
      }),
    ).toBeNull();
    expect(
      classifyNjFdsRecord({
        name: 'Pat Appointee',
        agency: 'Westfield Housing Authority - County of Union',
        board: 'Housing Authority',
        position: 'Commissioner',
        year: 2026,
      }),
    ).toBeNull();
    expect(
      classifyNjFdsRecord({
        name: 'Jamie Liaison',
        agency: 'Alpine Borough - County of Bergen',
        board: 'Governing Body',
        position: 'Council Liaison',
        year: 2026,
      }),
    ).toBeNull();
  });

  it('deduplicates amended filings, preserves counties, and holds oversized boards above seat caps', () => {
    const parsed = parseNjFdsSearchHtml(LIVE_GRID_PAGE_1_HTML, 2026);
    const overflowFire = Array.from({ length: 6 }, (_, i) => ({
      name: `Commissioner ${String.fromCharCode(65 + i)}person`,
      agency: 'Howell Township - County of Monmouth',
      board: 'Fire District No. 1',
      position: 'Fire Commissioner',
      year: 2026,
    }));
    const overflowCommittee = Array.from({ length: 6 }, (_, i) => ({
      name: `Member ${String.fromCharCode(65 + i)}person`,
      agency: 'Colts Neck Township - County of Monmouth',
      board: 'Township Committee',
      position: 'Committeeman',
      year: 2026,
    }));

    const built = buildNjFdsDirectoryRows(
      [...parsed.records, ...overflowFire, ...overflowCommittee],
      {
        sourceUrl: NJ_DCA_FDS_URL,
        readOn: '2026-12-24',
        filingYear: 2026,
      },
    );

    expect(
      built.rows.map((r) => [
        r.unit.name,
        r.unit.kind,
        r.unit.county,
        r.officeTitle,
        r.holder?.full,
      ]),
    ).toEqual([
      ['Alpine', 'borough', 'Bergen', 'Council Member', 'Carlos Rivera'],
      ['Glen Ridge', 'borough', 'Essex', 'Council Member', 'Priya Patel'],
      ['Harding', 'township', 'Morris', 'Township Committee Member', "Liam O'Connor"],
      ['Westfield', 'town', 'Union', 'Mayor', 'Jane Smith'],
      [
        'Woodbridge Fire District No. 1',
        'special_district',
        'Middlesex',
        'Fire Commissioner',
        'Sam Firefighter',
      ],
    ]);
    // Oversized boards are held completely (zero rows emitted for them)
    expect(built.unread.some((u) => u.includes('Howell Fire District No. 1'))).toBe(true);
    expect(built.unread.some((u) => u.includes('Colts Neck'))).toBe(true);
    // Zero ward seats or committee-chosen mayors emitted
    expect(built.rows.every((r) => r.seat === null)).toBe(true);
    expect(built.rows.every((r) => r.termStart === null && r.termEnd === null)).toBe(true);
    expect(built.rows.every((r) => r.asOf === '2026-04-30')).toBe(true);
  });

  it('enforces April 2026 turnover guard: certified Nov 3, 2026 winners win and uncertified Nov 2026 seats stay held', () => {
    expect(njFdsTurnoverDate('Westfield', 'town')).toBe(NJ_MUNICIPAL_TURNOVER_DATE);
    expect(njFdsTurnoverDate('Jackson', 'township')).toBe(NJ_NONPARTISAN_NOV_TURNOVER_DATE);

    const alpineKey = njFdsOfficeKey('Alpine', 'borough', 'Bergen', 'Council Member');
    const glenRidgeKey = njFdsOfficeKey('Glen Ridge', 'borough', 'Essex', 'Council Member');

    const records = [
      {
        name: 'Carlos Rivera',
        agency: 'Alpine Borough - County of Bergen',
        board: 'Borough of Alpine',
        position: 'Councilmember',
        year: 2026,
      },
      {
        name: 'Defeated Incumbent',
        agency: 'Alpine Borough - County of Bergen',
        board: 'Borough of Alpine',
        position: 'Councilmember',
        year: 2026,
      },
      {
        name: 'Priya Patel',
        agency: 'Glen Ridge Borough Township - County of Essex',
        board: 'Borough of Glen Ridge',
        position: 'Council Person',
        year: 2026,
      },
    ];

    const turnover = {
      today: '2027-01-05',
      nov2026UpOffices: new Set([alpineKey, glenRidgeKey]),
      certifiedNov2026Winners: new Map([[alpineKey, ['Carlos Rivera', 'New Certifiedwinner']]]),
    };

    // Before Jan 1, 2027 turnover, April 2026 rows remain active.
    expect(
      evaluateNjFdsTurnoverGuard({
        filingYear: 2026,
        today: '2026-12-28',
        unitName: 'Glen Ridge',
        unitKind: 'borough',
        county: 'Essex',
        officeTitle: 'Council Member',
        holderFullName: 'Priya Patel',
        turnover: { ...turnover, today: '2026-12-28' },
      }),
    ).toEqual({ action: 'keep' });

    // After Jan 1, 2027:
    // - Alpine: Carlos Rivera matches certified winner (kept); Defeated Incumbent yields to certified winner.
    // - Glen Ridge: up in Nov 2026 with no certified winner loaded -> held!
    const postTurnover = buildNjFdsDirectoryRows(records, {
      sourceUrl: NJ_DCA_FDS_URL,
      readOn: '2027-01-05',
      filingYear: 2026,
      turnover,
    });
    expect(postTurnover.rows.map((r) => [r.unit.name, r.holder?.full])).toEqual([
      ['Alpine', 'Carlos Rivera'],
    ]);
    expect(postTurnover.unread.some((u) => u.includes('certified Nov 3, 2026 winner'))).toBe(true);
    expect(
      postTurnover.unread.some((u) => u.includes('Glen Ridge') && u.includes('2026-11-03')),
    ).toBe(true);

    // Nonpartisan Nov 2026 town (Jackson) keeps sitting council through Jan 14, holds on Jan 15.
    const jacksonKey = njFdsOfficeKey('Jackson', 'township', 'Ocean', 'Council Member');
    expect(
      evaluateNjFdsTurnoverGuard({
        filingYear: 2026,
        today: '2027-01-14',
        unitName: 'Jackson',
        unitKind: 'township',
        county: 'Ocean',
        officeTitle: 'Council Member',
        holderFullName: 'Sam Council',
        turnover: { today: '2027-01-14', nov2026UpOffices: new Set([jacksonKey]) },
      }),
    ).toEqual({ action: 'keep' });
    expect(
      evaluateNjFdsTurnoverGuard({
        filingYear: 2026,
        today: '2027-01-15',
        unitName: 'Jackson',
        unitKind: 'township',
        county: 'Ocean',
        officeTitle: 'Council Member',
        holderFullName: 'Sam Council',
        turnover: { today: '2027-01-15', nov2026UpOffices: new Set([jacksonKey]) },
      }).action,
    ).toBe('hold_nov_2026_seat');
  });

  it('streams WebForms GET, %County of <X> POST, and Page$2 postback with transientStream: true and zero statement fetches', async () => {
    const bucket = createMemoryBucket();
    const requests: { url: string; method: string; body: string }[] = [];
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(req, consume) {
        expect(req.transientStream).toBe(true);
        // Must NEVER open individual ViewFDS statement links or PDFs!
        expect(req.url).toBe(NJ_DCA_FDS_URL);
        expect(req.url).not.toContain('ViewFDS');
        const method = req.method ?? 'GET';
        const bodyText = req.body ? Buffer.from(req.body).toString('utf8') : '';
        requests.push({ url: req.url, method, body: bodyText });

        let html = LANDING_HTML;
        if (method === 'POST' && bodyText.includes('Page%242')) {
          html = LIVE_GRID_PAGE_2_HTML;
        } else if (method === 'POST') {
          html = LIVE_GRID_PAGE_1_HTML;
        }
        const bytes = Buffer.from(html, 'utf8');
        await consume(Readable.from([bytes]), {
          status: 200,
          contentType: 'text/html',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: bytes.length,
        });
        return {
          kind: 'streamed',
          finalUrl: req.url,
          status: 200,
          bytes: bytes.length,
          aborted: false,
        };
      },
    };

    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-24T12:00:00Z') });
    const res = await readNjDcaFds(ctx, {
      filingYear: 2026,
      agencyQueries: ['%County of Union'],
    });
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;

    expect(res.directory).toBe(NJ_DCA_FDS.key);
    expect(requests.map((r) => r.method)).toEqual(['GET', 'POST', 'POST']);
    expect(requests[1]?.body).toContain('txtAgency=%25County+of+Union');
    expect(requests[1]?.body).toContain('ddYear=2026');
    expect(requests[2]?.body).toContain('__EVENTTARGET=ctl00%24ContentPlaceHolder1%24gvFDSSearch');
    expect(requests[2]?.body).toContain('__EVENTARGUMENT=Page%242');

    expect(
      res.rows.map((r) => [r.unit.name, r.unit.kind, r.unit.county, r.officeTitle, r.holder?.full]),
    ).toEqual([
      ['Alpine', 'borough', 'Bergen', 'Council Member', 'Carlos Rivera'],
      ['Glen Ridge', 'borough', 'Essex', 'Council Member', 'Priya Patel'],
      ['Hanover', 'township', null, 'Township Committee Member', 'Maria Alvarez'],
      ['Harding', 'township', 'Morris', 'Township Committee Member', "Liam O'Connor"],
      ['Union', 'county', 'Union', 'County Commissioner', 'Nadia Chen'],
      ['Union', 'county', 'Union', 'Sheriff', 'Robert Brooks'],
      ['Westfield', 'town', 'Union', 'Mayor', 'Jane Smith'],
      [
        'Woodbridge Fire District No. 1',
        'special_district',
        'Middlesex',
        'Fire Commissioner',
        'Sam Firefighter',
      ],
    ]);
    expect(res.rows.every((r) => r.asOf === '2026-04-30')).toBe(true);
  });

  it('keeps 2026 filings on Jan 1 rollover until 2027 reaches at least 80% as many filers', async () => {
    const empty2027Html = `<!doctype html><html><body>
      <form method="post" action="fdssearch.aspx">
        <input type="hidden" name="__VIEWSTATE" value="VS_2027" />
        <span>Showing Records 1 to 1 of 1</span>
        <table id="ContentPlaceHolder1_gvFDSSearch">
          <tr class="headerclass"><th>Statement</th><th>Last Name</th><th>First Name</th><th>Entity</th><th>Board</th><th>Position</th><th>Year</th></tr>
          <tr class="rowclass"><td>View</td><td>Filer</td><td>Early</td><td>Westfield Town - County of Union</td><td>Governing Body</td><td>Mayor</td><td>2027</td></tr>
        </table>
      </form>
    </body></html>`;
    const full2027Html = LIVE_GRID_PAGE_1_HTML.replaceAll('2026', '2027');
    const makeCtx = (html2027: string) => {
      const bucket = createMemoryBucket();
      const fetcher: Fetcher = {
        ...fakeFetcher(bucket, {}),
        async stream(req, consume) {
          const method = req.method ?? 'GET';
          const bodyText = req.body ? Buffer.from(req.body).toString('utf8') : '';
          let html = LANDING_HTML;
          if (method === 'POST' && bodyText.includes('ddYear=2027')) {
            html = bodyText.includes('Page%242')
              ? LIVE_GRID_PAGE_2_HTML.replaceAll('2026', '2027')
              : html2027;
          } else if (method === 'POST' && bodyText.includes('ddYear=2026')) {
            html = bodyText.includes('Page%242') ? LIVE_GRID_PAGE_2_HTML : LIVE_GRID_PAGE_1_HTML;
          }
          const bytes = Buffer.from(html, 'utf8');
          await consume(Readable.from([bytes]), {
            status: 200,
            contentType: 'text/html',
            etag: null,
            lastModified: null,
            contentRange: null,
            contentLength: bytes.length,
          });
          return {
            kind: 'streamed',
            finalUrl: req.url,
            status: 200,
            bytes: bytes.length,
            aborted: false,
          };
        },
      };
      return fixtureContext({ bucket, fetcher, now: new Date('2027-01-01T12:00:00Z') });
    };

    const keptPrior = await readNjDcaFds(makeCtx(empty2027Html), {
      agencyQueries: ['%County of Union'],
    });
    expect(keptPrior.kind).toBe('ok');
    if (keptPrior.kind !== 'ok') return;
    expect(keptPrior.rows).toHaveLength(8);
    expect(keptPrior.rows.every((r) => r.asOf === '2026-04-30')).toBe(true);

    const rolledOver = await readNjDcaFds(makeCtx(full2027Html), {
      agencyQueries: ['%County of Union'],
    });
    expect(rolledOver.kind).toBe('ok');
    if (rolledOver.kind !== 'ok') return;
    expect(rolledOver.rows).toHaveLength(8);
    expect(rolledOver.rows.every((r) => r.asOf === '2027-04-30')).toBe(true);
  });

  it('activates Ocean County ArcGIS second-proof layer ONLY when edit date is >= 2027-01-08', async () => {
    expect(NJ_OCEAN_ARCGIS_MIN_EDIT_DATE).toBe('2027-01-08');
    expect(isNjOceanArcgisEditDateActive('2026-10-26')).toBe(false);
    expect(isNjOceanArcgisEditDateActive('2027-01-07')).toBe(false);
    expect(isNjOceanArcgisEditDateActive('2027-01-08')).toBe(true);
    expect(isNjOceanArcgisEditDateActive('2027-01-15')).toBe(true);
    expect(
      parseNjOceanArcgisEditDate({
        editingInfo: { lastEditDate: Date.parse('2026-10-26T14:00:00Z') },
      }),
    ).toBe('2026-10-26');
    expect(
      parseNjOceanArcgisFeatures(
        {
          features: [
            {
              attributes: {
                electedoffice: 'Borough Council',
                district: 'Bay Head Borough',
                districtid: '1502',
                repname1: 'Elena Vance',
                repname2: 'Marcus Holt',
                repname3: '',
              },
            },
          ],
        },
        { readOn: '2027-01-05', editDate: '2026-10-26' },
      ).rows,
    ).toEqual([]);

    const makeArcgisCtx = (editIso: string) => {
      const bucket = createMemoryBucket();
      const urls: string[] = [];
      const fetcher: Fetcher = {
        ...fakeFetcher(bucket, {}),
        async stream(req, consume) {
          expect(req.transientStream).toBe(true);
          urls.push(req.url);
          const payload =
            req.url === NJ_OCEAN_ARCGIS_METADATA_URL
              ? { editingInfo: { lastEditDate: Date.parse(editIso) } }
              : {
                  features: [
                    {
                      attributes: {
                        electedoffice: 'Borough Council',
                        district: 'Bay Head Borough',
                        districtid: '1502',
                        repname1: 'Elena Vance',
                        repname2: 'Marcus Holt',
                        repname3: null,
                      },
                    },
                    {
                      attributes: {
                        electedoffice: 'Township Committee',
                        district: 'Barnegat Township',
                        districtid: '1501',
                        repname1: 'Avery Brooks',
                        repname2: '',
                        repname3: '',
                      },
                    },
                    {
                      attributes: {
                        electedoffice: 'Mayor',
                        district: 'Beach Haven Borough',
                        districtid: '1503',
                        repname1: 'Council Picked',
                        repname2: '',
                        repname3: '',
                      },
                    },
                  ],
                };
          const bytes = Buffer.from(JSON.stringify(payload), 'utf8');
          await consume(Readable.from([bytes]), {
            status: 200,
            contentType: 'application/json',
            etag: null,
            lastModified: null,
            contentRange: null,
            contentLength: bytes.length,
          });
          return {
            kind: 'streamed',
            finalUrl: req.url,
            status: 200,
            bytes: bytes.length,
            aborted: false,
          };
        },
      };
      return {
        urls,
        ctx: fixtureContext({ bucket, fetcher, now: new Date('2027-01-10T12:00:00Z') }),
      };
    };

    // Pre-2027-01-08 edit date -> inactive, NEVER fetches feature query URL!
    const stale = makeArcgisCtx('2026-10-26T15:00:00Z');
    const staleRes = await readNjOceanArcgisLayer(stale.ctx);
    expect(staleRes).toEqual({
      kind: 'inactive',
      editDate: '2026-10-26',
      minEditDate: '2027-01-08',
      rows: [],
      documents: 1,
    });
    expect(stale.urls).toEqual([NJ_OCEAN_ARCGIS_METADATA_URL]);

    // Post-2027-01-08 edit date -> active second proof, excludes committee/council-chosen mayors!
    const fresh = makeArcgisCtx('2027-01-08T15:00:00Z');
    const freshRes = await readNjOceanArcgisLayer(fresh.ctx, {
      includeMayorsForConfirmation: true,
    });
    expect(freshRes.kind).toBe('active');
    if (freshRes.kind !== 'active') return;
    expect(fresh.urls).toEqual([NJ_OCEAN_ARCGIS_METADATA_URL, NJ_OCEAN_ARCGIS_QUERY_URL]);
    expect(freshRes.rows.every((r) => r.directory === NJ_OCEAN_ARCGIS_OFFICIALS.key)).toBe(true);
    expect(freshRes.rows.every((r) => r.sourceUrl === NJ_OCEAN_ARCGIS_LAYER_URL)).toBe(true);
    expect(
      freshRes.rows.map((r) => [r.unit.name, r.unit.county, r.officeTitle, r.holder?.full]),
    ).toEqual([
      ['Barnegat', 'Ocean', 'Township Committee Member', 'Avery Brooks'],
      ['Bay Head', 'Ocean', 'Council Member', 'Elena Vance'],
      ['Bay Head', 'Ocean', 'Council Member', 'Marcus Holt'],
    ]);

    // Second-proof reconciliation against NJ FDS rows
    const fdsOcean = buildNjFdsDirectoryRows(
      [
        {
          name: 'Elena Vance',
          agency: 'Bay Head Borough - County of Ocean',
          board: 'Borough of Bay Head',
          position: 'Councilmember',
          year: 2026,
        },
        {
          name: 'Departed Member',
          agency: 'Bay Head Borough - County of Ocean',
          board: 'Borough of Bay Head',
          position: 'Councilmember',
          year: 2026,
        },
      ],
      { sourceUrl: NJ_DCA_FDS_URL, readOn: '2027-01-10', filingYear: 2026 },
    );
    const compared = confirmNjFdsWithOceanArcgis(fdsOcean.rows, freshRes.rows);
    expect(compared.confirmed.map((r) => r.holder?.full)).toEqual(['Elena Vance']);
    expect(compared.fdsOnly.map((r) => r.holder?.full)).toEqual(['Departed Member']);
    expect(compared.oceanOnly.map((r) => r.holder?.full)).toEqual(['Avery Brooks', 'Marcus Holt']);
  });

  it('supports A-Z fallback for county-less filings and strips any personal contact data', async () => {
    const countyHtml = `<!doctype html><html><body>
      <form method="post" action="fdssearch.aspx">
        <input type="hidden" name="__VIEWSTATE" value="VS_C" />
        <span>Showing Records 1 to 2 of 2</span>
        <table id="ContentPlaceHolder1_gvFDSSearch">
          <tr class="headerclass"><th>Statement</th><th>Last Name</th><th>First Name</th><th>Entity</th><th>Board</th><th>Position</th><th>Year</th></tr>
          <tr class="rowclass"><td>View</td><td>Rivera</td><td>Carlos</td><td>Alpine Borough - County of Bergen</td><td>Borough of Alpine</td><td>Councilmember</td><td>2026</td></tr>
          <tr class="altrowclass"><td>View</td><td>Pii 123 Main St</td><td>Leak</td><td>Alpine Borough - County of Bergen</td><td>Borough of Alpine</td><td>Councilmember</td><td>2026</td></tr>
        </table>
      </form>
    </body></html>`;
    const letterHHtml = `<!doctype html><html><body>
      <form method="post" action="fdssearch.aspx">
        <input type="hidden" name="__VIEWSTATE" value="VS_H" />
        <span>Showing Records 1 to 2 of 2</span>
        <table id="ContentPlaceHolder1_gvFDSSearch">
          <tr class="headerclass"><th>Statement</th><th>Last Name</th><th>First Name</th><th>Entity</th><th>Board</th><th>Position</th><th>Year</th></tr>
          <tr class="rowclass"><td>View</td><td>Alvarez</td><td>Maria</td><td>Hanover Township</td><td>Township Committee</td><td>Committeewoman</td><td>2026</td></tr>
          <tr class="altrowclass"><td>View</td><td>Rivera</td><td>Carlos</td><td>Alpine Borough - County of Bergen</td><td>Borough of Alpine</td><td>Councilmember</td><td>2026</td></tr>
        </table>
      </form>
    </body></html>`;
    const emptyLetterHtml = `<!doctype html><html><body>
      <form method="post" action="fdssearch.aspx">
        <input type="hidden" name="__VIEWSTATE" value="VS_E" />
        <span>Showing Records 0 to 0 of 0</span>
        <table id="ContentPlaceHolder1_gvFDSSearch">
          <tr class="headerclass"><th>Statement</th><th>Last Name</th><th>First Name</th><th>Entity</th><th>Board</th><th>Position</th><th>Year</th></tr>
        </table>
      </form>
    </body></html>`;

    const bucket = createMemoryBucket();
    const seenQueries: string[] = [];
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(req, consume) {
        expect(req.transientStream).toBe(true);
        const method = req.method ?? 'GET';
        const bodyText = req.body ? Buffer.from(req.body).toString('utf8') : '';
        let html = LANDING_HTML;
        if (method === 'POST') {
          const params = new URLSearchParams(bodyText);
          const q = params.get('ctl00$ContentPlaceHolder1$txtAgency') ?? '';
          seenQueries.push(q);
          if (q === '%County of Bergen') html = countyHtml;
          else if (q === 'H') html = letterHHtml;
          else html = emptyLetterHtml;
        }
        const bytes = Buffer.from(html, 'utf8');
        await consume(Readable.from([bytes]), {
          status: 200,
          contentType: 'text/html',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: bytes.length,
        });
        return {
          kind: 'streamed',
          finalUrl: req.url,
          status: 200,
          bytes: bytes.length,
          aborted: false,
        };
      },
    };

    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-24T12:00:00Z') });
    const res = await readNjDcaFds(ctx, {
      filingYear: 2026,
      agencyQueries: ['%County of Bergen'],
      includeAlphabetFallback: true,
    });
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;

    expect(seenQueries[0]).toBe('%County of Bergen');
    expect(seenQueries.slice(1)).toEqual(NJ_ALPHABET_AGENCY_QUERIES);
    // County row + county-less Hanover row both kept cleanly without duplicates; PII row rejected.
    expect(
      res.rows.map((r) => [r.unit.name, r.unit.county, r.officeTitle, r.holder?.full]),
    ).toEqual([
      ['Alpine', 'Bergen', 'Council Member', 'Carlos Rivera'],
      ['Hanover', null, 'Township Committee Member', 'Maria Alvarez'],
    ]);
  });
});
