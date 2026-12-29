import { describe, expect, it } from 'vitest';
import type { ContestOffice, ParseContext } from '../../../filings/types.ts';
import { contestRow } from '../contest.ts';
import { ndArea } from '../nd.ts';
import type { ContestTally } from '../types.ts';
import { ndContestText, ndRuleOf, resolveOffice } from './nd.ts';

const GENERAL_2026 = '2026-11-03';
const ENR_URL = 'https://resultsnd.sos.nd.gov/#election=348';

function office(
  slug: string,
  title: string,
  officeTypeId: string,
  jurisdictionKey: string,
  districtKey: string,
  seats = 1,
): ContestOffice {
  return { slug, title, jurisdictionKey, districtKey, officeTypeId, seats, placeholder: false };
}

function rowOf(
  name: string,
  area: string,
  overrides: Partial<Pick<ContestTally, 'districtText' | 'jurisdictionText'>> = {},
) {
  const parsed = ndArea(area);
  const tally: ContestTally = {
    contestName: name,
    districtText:
      overrides.districtText !== undefined ? overrides.districtText : parsed.districtText,
    jurisdictionText:
      overrides.jurisdictionText !== undefined
        ? overrides.jurisdictionText
        : parsed.jurisdictionText,
    partyText: null,
    electionLabel: 'General',
    magnitude: 1,
    candidates: [{ name: 'Fixture Candidate', partyText: null, votes: 500, writeIn: false }],
    writeInTotal: 0,
  };
  return contestRow('ND', tally, GENERAL_2026, ENR_URL);
}

const context: ParseContext = {
  state: 'ND',
  today: '2026-12-26',
  checkedAt: '2026-12-26T00:00:00.000Z',
  jurisdictions: [
    { key: 'state:ND', kind: 'state', name: 'North Dakota', parentKey: null },
    { key: 'census:nd-burleigh', kind: 'county', name: 'Burleigh County', parentKey: null },
    { key: 'census:nd-cass', kind: 'county', name: 'Cass County', parentKey: null },
    { key: 'census:nd-traill', kind: 'county', name: 'Traill County', parentKey: null },
    {
      key: 'census:nd-bottineau-park',
      kind: 'special_district',
      name: 'Bottineau Park District',
      parentKey: null,
    },
    {
      key: 'census:nd-bottineau-scd',
      kind: 'special_district',
      name: 'Bottineau County Soil Conservation District',
      parentKey: null,
    },
    {
      key: 'census:nd-cass-scd',
      kind: 'special_district',
      name: 'Cass County Soil Conservation District',
      parentKey: null,
    },
    {
      key: 'census:nd-north-burleigh-scd',
      kind: 'special_district',
      name: 'North Burleigh Soil Conservation District',
      parentKey: null,
    },
    {
      key: 'census:nd-south-burleigh-scd',
      kind: 'special_district',
      name: 'South Burleigh Soil Conservation District',
      parentKey: null,
    },
    {
      key: 'census:nd-garrison-diversion',
      kind: 'special_district',
      name: 'Garrison Diversion Conservancy District',
      parentKey: null,
    },
    {
      key: 'census:nd-garrison-max-amb',
      kind: 'special_district',
      name: 'Garrison-Max Ambulance Service District',
      parentKey: null,
    },
  ],
  districts: [],
  offices: [
    office(
      'nd-burleigh-commission',
      'Burleigh County Board of Commissioners',
      'county-commission',
      'census:nd-burleigh',
      'tiger:county:38015',
      5,
    ),
    office(
      'nd-cass-commission-2',
      'Cass County Board of Commissioners, District 2',
      'county-commission',
      'census:nd-cass',
      'parent_fallback:census:nd-cass:district-2',
      1,
    ),
    office(
      'nd-traill-commission-5',
      'Traill County Board of Commissioners, District 5',
      'county-commission',
      'census:nd-traill',
      'parent_fallback:census:nd-traill:district-5',
      1,
    ),
    office(
      'nd-burleigh-aud-treas',
      'Burleigh County Auditor/Treasurer',
      'county-clerk',
      'census:nd-burleigh',
      'tiger:county:38015',
    ),
    office(
      'nd-traill-clerk',
      'Traill County Clerk of District Court',
      'county-row-other',
      'census:nd-traill',
      'tiger:county:38097',
    ),
    office(
      'nd-bottineau-park-board',
      'Bottineau Park District Board',
      'special-district-other',
      'census:nd-bottineau-park',
      'county_approx:census:nd-bottineau-park',
    ),
    office(
      'nd-bottineau-soil',
      'Bottineau County Soil Conservation District Supervisor',
      'soil-water-conservation-board',
      'census:nd-bottineau-scd',
      'county_approx:census:nd-bottineau-scd',
      3,
    ),
    office(
      'nd-cass-soil',
      'Cass County Soil Conservation District Supervisor',
      'soil-water-conservation-board',
      'census:nd-cass-scd',
      'county_approx:census:nd-cass-scd',
      3,
    ),
    office(
      'nd-north-burleigh-soil',
      'North Burleigh Soil Conservation District Supervisor',
      'soil-water-conservation-board',
      'census:nd-north-burleigh-scd',
      'county_approx:census:nd-north-burleigh-scd',
      3,
    ),
    office(
      'nd-south-burleigh-soil',
      'South Burleigh Soil Conservation District Supervisor',
      'soil-water-conservation-board',
      'census:nd-south-burleigh-scd',
      'county_approx:census:nd-south-burleigh-scd',
      3,
    ),
    office(
      'nd-garrison-cass',
      'Garrison Diversion Conservancy District Director, Cass County',
      'special-district-other',
      'census:nd-garrison-diversion',
      'county_approx:census:nd-garrison-diversion',
    ),
    office(
      'nd-garrison-traill',
      'Garrison Diversion Conservancy District Director, Traill County',
      'water-district-board',
      'census:nd-garrison-diversion',
      'county_approx:census:nd-garrison-diversion',
    ),
    office(
      'nd-garrison-max-ambulance',
      'Garrison-Max Ambulance Service District Board',
      'special-district-other',
      'census:nd-garrison-max-amb',
      'county_approx:census:nd-garrison-max-amb',
    ),
  ],
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('North Dakota results contest map (Nov 2026 county, soil, and Garrison Diversion)', () => {
  it('places county commissioners across at-large, by-district, county-suffixed, and comma-unexpired titles', () => {
    expect(ndContestText('County Commissioner, Unexpired 2-Year Term')).toBe('county commissioner');
    expect(ndContestText('Supervisor, Soil Conservation District, 6-Year Term')).toBe(
      'supervisor, soil conservation district',
    );
    expect(resolveOffice(rowOf('County Commissioner At Large', 'Burleigh'), context)).toBe(
      'nd-burleigh-commission',
    );
    expect(
      resolveOffice(rowOf('County Commissioner By District At-Large', 'Burleigh'), context),
    ).toBe('nd-burleigh-commission');
    expect(
      resolveOffice(
        rowOf('County Commissioner Cass', '', {
          districtText: 'District 2',
          jurisdictionText: 'Cass',
        }),
        context,
      ),
    ).toBe('nd-cass-commission-2');
    expect(
      resolveOffice(
        rowOf('County Commissioner By District', '', {
          districtText: 'District 5',
          jurisdictionText: 'Traill',
        }),
        context,
      ),
    ).toBe('nd-traill-commission-5');
    expect(resolveOffice(rowOf('County Auditor/Treasurer', 'Burleigh'), context)).toBe(
      'nd-burleigh-aud-treas',
    );
    expect(resolveOffice(rowOf('County Clerk of District Court', 'Traill'), context)).toBe(
      'nd-traill-clerk',
    );
  });

  it('places soil conservation supervisors without colliding with same-name park districts or guessing split counties', () => {
    // Bottineau shares its stem with Bottineau Park District; office-type filtering prevents collision.
    expect(
      resolveOffice(rowOf('Supervisor, Soil Conservation District', 'Bottineau'), context),
    ).toBe('nd-bottineau-soil');
    expect(
      resolveOffice(
        rowOf('Supervisor, Soil Conservation District, Unexpired 2-Year Term', 'Cass'),
        context,
      ),
    ).toBe('nd-cass-soil');
    expect(
      resolveOffice(
        rowOf('Supervisor, Soil Conservation', 'Cass County Soil Conservation District'),
        context,
      ),
    ).toBe('nd-cass-soil');
    expect(
      resolveOffice(
        rowOf(
          'Supervisor, Soil Conservation District',
          'North Burleigh Soil Conservation District',
        ),
        context,
      ),
    ).toBe('nd-north-burleigh-soil');
    // Burleigh has two distinct SCDs (North and South); bare "Burleigh" must not guess.
    expect(
      resolveOffice(rowOf('Supervisor, Soil Conservation District', 'Burleigh'), context),
    ).toBeNull();
  });

  it('places Garrison Diversion Conservancy District directors by county or district-wide board and rejects ambulance districts', () => {
    expect(ndRuleOf('Director, Garrison Diversion Conservancy')?.id).toBe(
      'garrison-diversion-conservancy',
    );
    expect(
      ndRuleOf('Director, Garrison Diversion Conservancy District Unexpired 2-Year Term')?.id,
    ).toBe('garrison-diversion-conservancy');
    expect(ndRuleOf('Garrison Diversion Conservancy District Director')?.id).toBe(
      'garrison-diversion-conservancy',
    );

    expect(resolveOffice(rowOf('Director, Garrison Diversion Conservancy', 'Cass'), context)).toBe(
      'nd-garrison-cass',
    );
    expect(
      resolveOffice(rowOf('Director, Garrison Diversion Conservancy Cass', 'Cass'), context),
    ).toBe('nd-garrison-cass');
    expect(
      resolveOffice(
        rowOf('Garrison Diversion Conservancy District Director', 'Traill County'),
        context,
      ),
    ).toBe('nd-garrison-traill');
    // County with no matching county director seat must NOT fall back onto another county's seat.
    expect(
      resolveOffice(rowOf('Director, Garrison Diversion Conservancy', 'Burleigh'), context),
    ).toBeNull();

    // When the parse context holds the single district-wide board office, Garrison Diversion resolves cleanly
    // and never collides with Garrison-Max Ambulance Service District.
    const boardOnlyContext: ParseContext = {
      ...context,
      offices: [
        ...context.offices.filter((o) => !o.slug.startsWith('nd-garrison-')),
        office(
          'nd-garrison-board',
          'Garrison Diversion Conservancy District Board',
          'special-district-other',
          'census:nd-garrison-diversion',
          'county_approx:census:nd-garrison-diversion',
        ),
        office(
          'nd-garrison-max-ambulance',
          'Garrison-Max Ambulance Service District Board',
          'special-district-other',
          'census:nd-garrison-max-amb',
          'county_approx:census:nd-garrison-max-amb',
        ),
      ],
    };
    expect(
      resolveOffice(rowOf('Director, Garrison Diversion Conservancy', 'Cass'), boardOnlyContext),
    ).toBe('nd-garrison-board');
  });

  it('places June city commissions, commission presidents, alderpersons, City-named cities, park districts, and school abbreviations with zero cross-county misplacement', () => {
    const juneContext: ParseContext = {
      ...context,
      jurisdictions: [
        ...context.jurisdictions,
        { key: 'census:nd-valley-city', kind: 'city', name: 'Valley City city', parentKey: null },
        { key: 'census:nd-watford-city', kind: 'city', name: 'Watford City city', parentKey: null },
        { key: 'census:nd-st-john', kind: 'city', name: 'St. John city', parentKey: null },
        {
          key: 'census:nd-reiles-acres',
          kind: 'city',
          name: "Reile's Acres city",
          parentKey: null,
        },
        {
          key: 'census:nd-canton',
          kind: 'city',
          name: 'Canton City (Hensel) city',
          parentKey: null,
        },
        { key: 'census:nd-hague', kind: 'city', name: 'Hague city', parentKey: null },
        { key: 'census:nd-bismarck', kind: 'city', name: 'Bismarck city', parentKey: null },
        {
          key: 'census:nd-arnegard-park',
          kind: 'special_district',
          name: 'Arnegard City Park District',
          parentKey: null,
        },
        {
          key: 'census:nd-arthur-park',
          kind: 'special_district',
          name: 'Arthur Park District',
          parentKey: null,
        },
        {
          key: 'census:nd-west-fargo-sd',
          kind: 'school_district',
          name: 'West Fargo Public School District 6',
          parentKey: null,
        },
        {
          key: 'census:nd-bottineau-sd',
          kind: 'school_district',
          name: 'Bottineau Public School District 1',
          parentKey: null,
        },
        {
          key: 'census:nd-center-stanton-sd',
          kind: 'school_district',
          name: 'Center-Stanton Public School District 1',
          parentKey: null,
        },
        {
          key: 'census:nd-may-port-sd',
          kind: 'school_district',
          name: 'May-Port CG Public School District 14',
          parentKey: null,
        },
        {
          key: 'census:nd-hazen-sd',
          kind: 'school_district',
          name: 'Hazen Public School District 3',
          parentKey: null,
        },
        {
          key: 'census:nd-mckenzie-sd',
          kind: 'school_district',
          name: 'McKenzie County Public School District 1',
          parentKey: null,
        },
        {
          key: 'census:nd-adams-city',
          kind: 'city',
          name: 'Adams city',
          parentKey: null,
        },
        {
          key: 'census:nd-adams-county',
          kind: 'county',
          name: 'Adams County',
          parentKey: null,
        },
      ],
      offices: [
        ...context.offices,
        office(
          'nd-valley-city-council',
          'Valley City city Governing Body',
          'city-council',
          'census:nd-valley-city',
          'tiger:place:3881180',
          4,
        ),
        office(
          'nd-watford-city-mayor',
          'Watford City city Mayor',
          'mayor',
          'census:nd-watford-city',
          'tiger:place:3883860',
          1,
        ),
        office(
          'nd-st-john-council',
          'St. John city Governing Body',
          'city-council',
          'census:nd-st-john',
          'tiger:place:3869740',
          4,
        ),
        office(
          'nd-reiles-acres-council',
          "Reile's Acres city Governing Body",
          'city-council',
          'census:nd-reiles-acres',
          'tiger:place:3866060',
          4,
        ),
        office(
          'nd-canton-council',
          'Canton City (Hensel) city Governing Body',
          'city-council',
          'census:nd-canton',
          'tiger:place:3811980',
          4,
        ),
        office(
          'nd-hague-council',
          'Hague city Governing Body',
          'city-council',
          'census:nd-hague',
          'tiger:place:3834300',
          4,
        ),
        office(
          'nd-bismarck-mayor',
          'Bismarck city Mayor',
          'mayor',
          'census:nd-bismarck',
          'tiger:place:3807200',
          1,
        ),
        office(
          'nd-arnegard-park',
          'Arnegard City Park District Board',
          'special-district-other',
          'census:nd-arnegard-park',
          'county_approx:census:nd-arnegard-park',
        ),
        office(
          'nd-arthur-park',
          'Arthur Park District Board',
          'special-district-other',
          'census:nd-arthur-park',
          'county_approx:census:nd-arthur-park',
        ),
        office(
          'nd-west-fargo-school',
          'West Fargo Public School District 6 School Board',
          'school-board',
          'census:nd-west-fargo-sd',
          'tiger:unsd:3820340',
          7,
        ),
        office(
          'nd-bottineau-school',
          'Bottineau Public School District 1 School Board',
          'school-board',
          'census:nd-bottineau-sd',
          'tiger:unsd:3802820',
        ),
        office(
          'nd-center-stanton-school',
          'Center-Stanton Public School District 1 School Board',
          'school-board',
          'census:nd-center-stanton-sd',
          'tiger:unsd:3803660',
        ),
        office(
          'nd-may-port-school',
          'May-Port CG Public School District 14 School Board',
          'school-board',
          'census:nd-may-port-sd',
          'tiger:unsd:3811670',
        ),
        office(
          'nd-hazen-school',
          'Hazen Public School District 3 School Board',
          'school-board',
          'census:nd-hazen-sd',
          'tiger:unsd:3808790',
        ),
        office(
          'nd-mckenzie-school',
          'McKenzie County Public School District 1 School Board',
          'school-board',
          'census:nd-mckenzie-sd',
          'tiger:unsd:3811970',
        ),
        office(
          'nd-adams-city-council',
          'Adams city Governing Body',
          'city-council',
          'census:nd-adams-city',
          'tiger:place:3800340',
        ),
        office(
          'nd-adams-county-commission',
          'Adams County Board of Commissioners',
          'county-commission',
          'census:nd-adams-county',
          'tiger:county:38001',
          3,
        ),
      ],
    };

    // Cities: Mayor, Commission President, bare Commissioner, Alderperson, and tricky city names.
    expect(resolveOffice(rowOf('Mayor', 'Watford City'), juneContext)).toBe(
      'nd-watford-city-mayor',
    );
    expect(resolveOffice(rowOf('Commission President', 'Bismarck'), juneContext)).toBe(
      'nd-bismarck-mayor',
    );
    expect(resolveOffice(rowOf('Commissioner', 'Valley City'), juneContext)).toBe(
      'nd-valley-city-council',
    );
    expect(resolveOffice(rowOf('Alderperson', 'Hague City'), juneContext)).toBe('nd-hague-council');
    expect(resolveOffice(rowOf('Council Member', 'St John'), juneContext)).toBe(
      'nd-st-john-council',
    );
    expect(resolveOffice(rowOf('Council Member', 'Reiles Acres'), juneContext)).toBe(
      'nd-reiles-acres-council',
    );
    expect(resolveOffice(rowOf('Council Member', 'Canton'), juneContext)).toBe('nd-canton-council');

    // Bare "Commissioner" is a city commission, never misplaced onto a same-name county commission.
    expect(resolveOffice(rowOf('Commissioner', 'Adams'), juneContext)).toBe(
      'nd-adams-city-council',
    );
    expect(resolveOffice(rowOf('County Commissioner', 'Adams'), juneContext)).toBe(
      'nd-adams-county-commission',
    );

    // Park districts with/without "City" in Census vs ballot name.
    expect(resolveOffice(rowOf('Park Board Member', 'Arnegard Park'), juneContext)).toBe(
      'nd-arnegard-park',
    );
    expect(resolveOffice(rowOf('Park Board Member', 'Arthur City Park'), juneContext)).toBe(
      'nd-arthur-park',
    );

    // School districts: abbreviations, glued SD, slashes, hyphens, embedded numbers, county stems.
    expect(
      resolveOffice(rowOf('School Board Member', 'West Fargo School Dist #6'), juneContext),
    ).toBe('nd-west-fargo-school');
    expect(
      resolveOffice(
        rowOf('School Board Member Unexpired 1-Year Term', 'BottineauSD1'),
        juneContext,
      ),
    ).toBe('nd-bottineau-school');
    expect(
      resolveOffice(
        rowOf('School Board Member - Center Seat', 'Center/Stanton School District'),
        juneContext,
      ),
    ).toBe('nd-center-stanton-school');
    expect(
      resolveOffice(
        rowOf('School Board Member Zone 8 & 9 Clifford-Galesburg', 'Mayport CG School Dist #14'),
        juneContext,
      ),
    ).toBe('nd-may-port-school');
    expect(
      resolveOffice(rowOf('School Board Member', 'Hazen #3 School District'), juneContext),
    ).toBe('nd-hazen-school');
    expect(resolveOffice(rowOf('School Board Member Area 1', 'McKenzie SD#1'), juneContext)).toBe(
      'nd-mckenzie-school',
    );

    // School measures/minutes never match school-board rule.
    expect(
      resolveOffice(
        rowOf('Publication of School Board Minutes', 'Center/Stanton School District'),
        juneContext,
      ),
    ).toBeNull();
  });
});
