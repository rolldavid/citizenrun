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
});
