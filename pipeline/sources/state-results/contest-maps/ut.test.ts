import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { resolveOffice } from './ut.ts';

function row(officeText: string, overrides: Partial<AllowedFilingRow> = {}): AllowedFilingRow {
  return {
    name: 'Fixture One',
    first_name: null,
    middle_name: null,
    last_name: null,
    suffix: null,
    office_text: officeText,
    district_text: null,
    jurisdiction_text: null,
    party: null,
    filed_on: null,
    status: 'filed',
    election_date: '2024-11-05',
    source_url: 'https://electionresults.utah.gov/',
    ...overrides,
  };
}

const JURISDICTIONS: readonly ContestJurisdiction[] = [
  { key: 'state:UT', kind: 'state', name: 'Utah', parentKey: null },
  { key: 'census:490001', kind: 'county', name: 'Salt Lake County', parentKey: null },
  { key: 'census:490002', kind: 'county', name: 'Utah County', parentKey: null },
  { key: 'census:490003', kind: 'county', name: 'Davis County', parentKey: null },
  { key: 'census:490004', kind: 'county', name: 'Weber County', parentKey: null },
  { key: 'census:490005', kind: 'county', name: 'Piute County', parentKey: null },
  { key: 'census:490006', kind: 'county', name: 'Cache County', parentKey: null },
  { key: 'census:490007', kind: 'county', name: 'Carbon County', parentKey: null },
  { key: 'census:490008', kind: 'county', name: 'Beaver County', parentKey: null },
  { key: 'census:490100', kind: 'city', name: 'Salt Lake City city', parentKey: null },
  { key: 'census:490101', kind: 'city', name: 'West Jordan city', parentKey: null },
  { key: 'census:490102', kind: 'city', name: 'Ogden city', parentKey: null },
  { key: 'census:490103', kind: 'city', name: 'Beaver city', parentKey: null },
  { key: 'census:490104', kind: 'city', name: 'Alta town', parentKey: null },
  { key: 'census:490200', kind: 'school_district', name: 'Davis School District', parentKey: null },
];

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'ut-us-sen-c1',
    title: 'U.S. Senator, Class 1',
    jurisdictionKey: 'state:UT',
    districtKey: 'tiger:state:49',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ut-cd-2',
    title: 'U.S. Representative, Congressional District 2',
    jurisdictionKey: 'state:UT',
    districtKey: 'tiger:cd:4902',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ut-gov',
    title: 'Governor of Utah',
    jurisdictionKey: 'state:UT',
    districtKey: 'tiger:state:49',
    officeTypeId: 'governor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ut-ag',
    title: 'Utah Attorney General',
    jurisdictionKey: 'state:UT',
    districtKey: 'tiger:state:49',
    officeTypeId: 'attorney-general',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ut-aud',
    title: 'Utah State Auditor',
    jurisdictionKey: 'state:UT',
    districtKey: 'tiger:state:49',
    officeTypeId: 'statewide-executive-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ut-treas',
    title: 'Utah State Treasurer',
    jurisdictionKey: 'state:UT',
    districtKey: 'tiger:state:49',
    officeTypeId: 'state-treasurer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ut-sboe-8',
    title: 'State Board of Education, District 8',
    jurisdictionKey: 'state:UT',
    districtKey: 'parent_fallback:state:UT:district-8',
    officeTypeId: 'state-education-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ut-sen-10',
    title: 'Utah State Senator, District 10',
    jurisdictionKey: 'state:UT',
    districtKey: 'tiger:sldu:49010',
    officeTypeId: 'state-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ut-house-32',
    title: 'Utah State Representative, District 32',
    jurisdictionKey: 'state:UT',
    districtKey: 'tiger:sldl:49032',
    officeTypeId: 'state-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ut-sc',
    title: 'Justice of the Utah Supreme Court',
    jurisdictionKey: 'state:UT',
    districtKey: 'tiger:state:49',
    officeTypeId: 'state-appellate-judge',
    seats: 7,
    placeholder: false,
  },
  {
    slug: 'ut-coa',
    title: 'Judge of the Utah Court of Appeals',
    jurisdictionKey: 'state:UT',
    districtKey: 'tiger:state:49',
    officeTypeId: 'state-appellate-judge',
    seats: 9,
    placeholder: false,
  },
  {
    slug: 'ut-bcc',
    title: 'Judge of the Utah Business and Chancery Court',
    jurisdictionKey: 'state:UT',
    districtKey: 'tiger:state:49',
    officeTypeId: 'trial-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ut-dist-3',
    title: 'Judge of the District Court, Third Judicial District',
    jurisdictionKey: 'state:UT',
    districtKey: 'county_union:UT:court-judicial-district-3',
    officeTypeId: 'trial-judge',
    seats: 33,
    placeholder: false,
  },
  {
    slug: 'ut-juv-3',
    title: 'Judge of the Juvenile Court, Third Judicial District',
    jurisdictionKey: 'state:UT',
    districtKey: 'county_union:UT:court-judicial-district-3',
    officeTypeId: 'trial-judge',
    seats: 10,
    placeholder: false,
  },
  {
    slug: 'ut-slc-exec',
    title: 'Salt Lake County Executive',
    jurisdictionKey: 'census:490001',
    districtKey: 'tiger:county:49035',
    officeTypeId: 'county-executive',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ut-slc-da',
    title: 'Salt Lake County District Attorney',
    jurisdictionKey: 'census:490001',
    districtKey: 'tiger:county:49035',
    officeTypeId: 'district-attorney',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ut-utah-comm',
    title: 'Utah County Commission',
    jurisdictionKey: 'census:490002',
    districtKey: 'tiger:county:49049',
    officeTypeId: 'county-commission',
    seats: 3,
    placeholder: false,
  },
  {
    slug: 'ut-utah-clerk',
    title: 'Utah County Clerk',
    jurisdictionKey: 'census:490002',
    districtKey: 'tiger:county:49049',
    officeTypeId: 'county-clerk',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ut-davis-controller',
    title: 'Davis County Controller',
    jurisdictionKey: 'census:490003',
    districtKey: 'tiger:county:49011',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ut-weber-clerk-auditor',
    title: 'Weber County Clerk/Auditor',
    jurisdictionKey: 'census:490004',
    districtKey: 'tiger:county:49057',
    officeTypeId: 'county-clerk',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ut-weber-rec-surv',
    title: 'Weber County Recorder/Surveyor',
    jurisdictionKey: 'census:490004',
    districtKey: 'tiger:county:49057',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ut-piute-rec-treas',
    title: 'Piute County Recorder/Treasurer',
    jurisdictionKey: 'census:490005',
    districtKey: 'tiger:county:49031',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ut-cache-exec-surv',
    title: 'Cache County Executive/Surveyor',
    jurisdictionKey: 'census:490006',
    districtKey: 'tiger:county:49005',
    officeTypeId: 'county-executive',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ut-carbon-comm',
    title: 'Carbon County Commission',
    jurisdictionKey: 'census:490007',
    districtKey: 'tiger:county:49007',
    officeTypeId: 'county-commission',
    seats: 3,
    placeholder: false,
  },
  {
    slug: 'ut-slc-city-mayor',
    title: 'Salt Lake City city Mayor',
    jurisdictionKey: 'census:490100',
    districtKey: 'tiger:place:4967000',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ut-slc-city-council-4',
    title: 'Salt Lake City city Council, District 4',
    jurisdictionKey: 'census:490100',
    districtKey: 'parent_fallback:census:490100:district-4',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ut-west-jordan-city-mayor',
    title: 'West Jordan city Mayor',
    jurisdictionKey: 'census:490101',
    districtKey: 'tiger:place:4982950',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ut-west-jordan-city-council',
    title: 'West Jordan city Council',
    jurisdictionKey: 'census:490101',
    districtKey: 'tiger:place:4982950',
    officeTypeId: 'city-council',
    seats: 7,
    placeholder: false,
  },
  {
    slug: 'ut-ogden-city-council',
    title: 'Ogden city Council',
    jurisdictionKey: 'census:490102',
    districtKey: 'tiger:place:4955980',
    officeTypeId: 'city-council',
    seats: 7,
    placeholder: false,
  },
  {
    slug: 'ut-beaver-city-mayor',
    title: 'Beaver city Mayor',
    jurisdictionKey: 'census:490103',
    districtKey: 'tiger:place:4904060',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ut-alta-town-council',
    title: 'Alta town Council',
    jurisdictionKey: 'census:490104',
    districtKey: 'tiger:place:4900650',
    officeTypeId: 'city-council',
    seats: 4,
    placeholder: false,
  },
  {
    slug: 'ut-davis-school-board',
    title: 'Davis School District Board of Education',
    jurisdictionKey: 'census:490200',
    districtKey: 'tiger:unsd:4900240',
    officeTypeId: 'school-board',
    seats: 7,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  state: 'UT',
  today: '2026-12-01',
  checkedAt: '2026-12-01T00:00:00Z',
  jurisdictions: JURISDICTIONS,
  districts: [],
  offices: OFFICES,
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('UT results contest map', () => {
  it('resolves federal, statewide executive, State Board of Education, and legislative contests', () => {
    expect(resolveOffice(row('U.S. Senate'), PARSE)).toBe('ut-us-sen-c1');
    expect(resolveOffice(row('U.S. House District 2 (Multi-County)'), PARSE)).toBe('ut-cd-2');
    expect(resolveOffice(row('Governor and Lieutenant Governor'), PARSE)).toBe('ut-gov');
    expect(resolveOffice(row('Attorney General'), PARSE)).toBe('ut-ag');
    expect(resolveOffice(row('State Auditor'), PARSE)).toBe('ut-aud');
    expect(resolveOffice(row('State Treasurer'), PARSE)).toBe('ut-treas');
    expect(resolveOffice(row('State School Board District 8'), PARSE)).toBe('ut-sboe-8');
    expect(resolveOffice(row('State Senate District 10'), PARSE)).toBe('ut-sen-10');
    expect(resolveOffice(row('State House District 32'), PARSE)).toBe('ut-house-32');
  });

  it('resolves Supreme, Appeals, Business & Chancery, District, and Juvenile courts', () => {
    expect(resolveOffice(row('Justice of the Supreme Court of Utah'), PARSE)).toBe('ut-sc');
    expect(resolveOffice(row('Judge of the Court of Appeals of Utah'), PARSE)).toBe('ut-coa');
    expect(resolveOffice(row('Judge of the Utah Business and Chancery Court'), PARSE)).toBe(
      'ut-bcc',
    );
    expect(
      resolveOffice(row('Judge of the District Court of the Third Judicial District'), PARSE),
    ).toBe('ut-dist-3');
    expect(
      resolveOffice(row('Judge of the Juvenile Court of the Third Juvenile Court District'), PARSE),
    ).toBe('ut-juv-3');
  });

  it('resolves county officers and municipal offices', () => {
    expect(
      resolveOffice(row('County Mayor', { jurisdiction_text: 'Salt Lake County' }), PARSE),
    ).toBe('ut-slc-exec');
    expect(resolveOffice(row('Salt Lake County District Attorney'), PARSE)).toBe('ut-slc-da');
    expect(resolveOffice(row('Utah County Commission, Seat A'), PARSE)).toBe('ut-utah-comm');
    expect(
      resolveOffice(row('County Clerk/Auditor', { jurisdiction_text: 'Utah County' }), PARSE),
    ).toBe('ut-utah-clerk');
    expect(
      resolveOffice(row('County Clerk County', { jurisdiction_text: 'Utah County' }), PARSE),
    ).toBe('ut-utah-clerk');
    expect(
      resolveOffice(row('COUNTY CONTROLLER', { jurisdiction_text: 'Davis County' }), PARSE),
    ).toBe('ut-davis-controller');
    expect(
      resolveOffice(row('COUNTY CLERK/AUDITOR', { jurisdiction_text: 'Weber County' }), PARSE),
    ).toBe('ut-weber-clerk-auditor');
    expect(
      resolveOffice(
        row('COUNTY RECORDER / SURVEYOR', { jurisdiction_text: 'Weber County' }),
        PARSE,
      ),
    ).toBe('ut-weber-rec-surv');
    expect(
      resolveOffice(row('Recorder/Treasurer', { jurisdiction_text: 'Piute County' }), PARSE),
    ).toBe('ut-piute-rec-treas');
    expect(
      resolveOffice(row('Treasurer/Recorder', { jurisdiction_text: 'Piute County' }), PARSE),
    ).toBe('ut-piute-rec-treas');
    expect(
      resolveOffice(row('County Executive/Surveyor', { jurisdiction_text: 'Cache County' }), PARSE),
    ).toBe('ut-cache-exec-surv');
    expect(
      resolveOffice(row('Commissioner/Surveyor', { jurisdiction_text: 'Carbon County' }), PARSE),
    ).toBe('ut-carbon-comm');
    expect(resolveOffice(row('Salt Lake City Mayor'), PARSE)).toBe('ut-slc-city-mayor');
    expect(resolveOffice(row('Salt Lake City Council, District 4'), PARSE)).toBe(
      'ut-slc-city-council-4',
    );
  });

  it('resolves municipal district, ward, seat, at-large, and term-suffixed titles while skipping unnamed county-level municipal titles', () => {
    expect(resolveOffice(row('West Jordan City Mayor (4 Year Term)'), PARSE)).toBe(
      'ut-west-jordan-city-mayor',
    );
    expect(resolveOffice(row('West Jordan City Council District 2'), PARSE)).toBe(
      'ut-west-jordan-city-council',
    );
    expect(resolveOffice(row('West Jordan City Council At-Large (4 Year)'), PARSE)).toBe(
      'ut-west-jordan-city-council',
    );
    expect(resolveOffice(row('Ogden City Council Municipal Ward 1'), PARSE)).toBe(
      'ut-ogden-city-council',
    );
    expect(resolveOffice(row('Ogden City Council At Large Seat C'), PARSE)).toBe(
      'ut-ogden-city-council',
    );
    expect(resolveOffice(row('Town of Alta Council Member 2 Year'), PARSE)).toBe(
      'ut-alta-town-council',
    );
    // Salt Lake City models per-district offices: an unmodeled district number stays null.
    expect(resolveOffice(row('Salt Lake City Council District 6'), PARSE)).toBeNull();
    // Beaver County 2023 contests that omit the city name must never misplace onto Beaver city.
    expect(resolveOffice(row('Mayor', { jurisdiction_text: 'Beaver County' }), PARSE)).toBeNull();
    expect(resolveOffice(row('Davis School Board Precinct 3'), PARSE)).toBe(
      'ut-davis-school-board',
    );
  });

  it('rejects presidential, amendments, and wrong state', () => {
    expect(resolveOffice(row('President and Vice President'), PARSE)).toBeNull();
    expect(resolveOffice(row('Constitutional Amendment A'), PARSE)).toBeNull();
    expect(resolveOffice(row('Governor'), { ...PARSE, state: 'CO' })).toBeNull();
  });
});
