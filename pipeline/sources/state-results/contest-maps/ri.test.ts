import { describe, expect, it } from 'vitest';
import type { ContestOffice, ParseContext } from '../../../filings/types.ts';
import type { ContestTally } from '../types.ts';
import { resolveOffice, resolveRiGeneral } from './ri.ts';

const house: ContestOffice = {
  slug: 'fixture-house',
  title: 'State Representative, District 1',
  jurisdictionKey: 'state:RI',
  districtKey: 'tiger:sldl:44001',
  officeTypeId: 'state-house',
  seats: 1,
  placeholder: false,
};
const senate: ContestOffice = {
  ...house,
  slug: 'fixture-senate',
  title: 'State Senator, District 1',
  districtKey: 'tiger:sldu:44001',
  officeTypeId: 'state-senate',
};
const parse: ParseContext = {
  state: 'RI',
  today: '2026-12-18',
  checkedAt: '2026-12-18T00:00:00.000Z',
  districts: [],
  jurisdictions: [],
  tracks: [],
  officeholders: [],
  elections: [],
  offices: [house, senate],
};
const tally: ContestTally = {
  contestName: 'Representative in General Assembly District 1',
  districtText: 'District 1',
  jurisdictionText: 'Providence',
  partyText: null,
  electionLabel: 'General Election',
  magnitude: 1,
  writeInTotal: 0,
  candidates: [{ name: 'Fixture Candidate', partyText: null, votes: 5, writeIn: false }],
};
const day = '2024-11-05';

describe('Rhode Island General Assembly placement', () => {
  it('keeps identically numbered chambers separate even when precincts identify one city', () => {
    expect(resolveRiGeneral(tally, day, parse)).toEqual({
      officeSlug: house.slug,
      kind: 'general',
      party: null,
      electionKey: null,
    });
    expect(
      resolveRiGeneral(
        { ...tally, contestName: 'Senator in General Assembly District 1', jurisdictionText: null },
        '2022-11-08',
        parse,
      )?.officeSlug,
    ).toBe(senate.slug);
  });
  it('requires a matching BOE district, regular general election and one seat', () => {
    for (const change of [
      { contestName: 'Representative in Congress District 1' },
      { contestName: 'Representative District Committee District 1' },
      { contestName: 'Representative in General Assembly District 01' },
      { contestName: tally.contestName + ' unexpired term' },
      { districtText: null },
      { districtText: 'District 2' },
      { partyText: 'DEM' },
      { electionLabel: 'Statewide Primary' },
      { magnitude: null },
      { magnitude: 2 },
    ])
      expect(resolveRiGeneral({ ...tally, ...change }, day, parse)).toBeNull();
    for (const date of ['2023-11-07', '2024-11-06', '2024-09-10', '2020-11-03'])
      expect(resolveRiGeneral(tally, date, parse)).toBeNull();
  });
  it('requires one matching state office, verified by the RI TIGER layer and title', () => {
    for (const change of [
      { officeTypeId: 'state-senate' },
      { districtKey: 'tiger:sldu:44001' },
      { districtKey: 'tiger:sldl:09001' },
      { jurisdictionKey: 'state:CT' },
      { title: 'State Representative, District 2' },
      { placeholder: true },
      { seats: 2 },
    ])
      expect(
        resolveRiGeneral(tally, day, { ...parse, offices: [{ ...house, ...change }] }),
      ).toBeNull();
    expect(
      resolveRiGeneral(tally, day, { ...parse, offices: [house, { ...house, slug: 'other' }] }),
    ).toBeNull();
    expect(resolveRiGeneral(tally, day, { ...parse, state: 'CT' })).toBeNull();
  });

  it('places federal and statewide executive contests through the RI results contest map', () => {
    const swParse: ParseContext = {
      ...parse,
      offices: [
        ...parse.offices,
        {
          slug: 'ri-cd-1',
          title: 'U.S. Representative, Congressional District 1',
          jurisdictionKey: 'state:RI',
          districtKey: 'tiger:cd:4401',
          officeTypeId: 'us-house',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ri-us-senate-1',
          title: 'U.S. Senator, Class 1',
          jurisdictionKey: 'state:RI',
          districtKey: 'tiger:state:44',
          officeTypeId: 'us-senate',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ri-governor',
          title: 'Governor of Rhode Island',
          jurisdictionKey: 'state:RI',
          districtKey: 'tiger:state:44',
          officeTypeId: 'governor',
          seats: 1,
          placeholder: false,
        },
      ],
    };
    const row = (office: string, election_date = '2024-11-05') => ({
      name: 'Fixture',
      first_name: null,
      middle_name: null,
      last_name: null,
      suffix: null,
      office_text: office,
      district_text: null,
      jurisdiction_text: null,
      party: null,
      filed_on: null,
      status: 'filed' as const,
      election_date,
      source_url: 'https://example.test/ri',
    });
    expect(resolveOffice(row('Representative in Congress District 1'), swParse)).toBe('ri-cd-1');
    expect(
      resolveOffice(row('Representative in Congress District 1', '2020-11-03'), swParse),
    ).toBeNull();
    expect(resolveOffice(row('Senator in Congress'), swParse)).toBe('ri-us-senate-1');
    expect(resolveOffice(row('Governor', '2022-11-08'), swParse)).toBe('ri-governor');
    // Post-2021 General Assembly contests (e.g. special elections) resolve; pre-2022 stay null.
    expect(resolveOffice(row('Representative in General Assembly District 1'), swParse)).toBe(
      house.slug,
    );
    expect(
      resolveOffice(row('Senator in General Assembly District 1', '2020-11-03'), swParse),
    ).toBeNull();
  });

  it('places municipal councils in both word orders, town officers, school boards, and guards town mismatches', () => {
    const localParse: ParseContext = {
      ...parse,
      jurisdictions: [
        { key: 'census:440001', kind: 'city', name: 'Warwick city', parentKey: null },
        { key: 'census:440002', kind: 'city', name: 'Woonsocket city', parentKey: null },
        { key: 'census:440003', kind: 'township', name: 'Cumberland town', parentKey: null },
        { key: 'census:440004', kind: 'township', name: 'New Shoreham town', parentKey: null },
        { key: 'census:440005', kind: 'township', name: 'Tiverton town', parentKey: null },
        { key: 'census:440006', kind: 'township', name: 'West Warwick town', parentKey: null },
        {
          key: 'census:440101',
          kind: 'school_district',
          name: 'Providence School District',
          parentKey: null,
        },
        {
          key: 'census:440102',
          kind: 'school_district',
          name: 'Newport School District',
          parentKey: null,
        },
      ],
      offices: [
        ...parse.offices,
        {
          slug: 'ri-warwick-mayor',
          title: 'Mayor, Warwick city',
          jurisdictionKey: 'census:440001',
          districtKey: 'tiger:place:4474300',
          officeTypeId: 'mayor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ri-warwick-ward-8',
          title: 'City Council member, Warwick city, Ward 8',
          jurisdictionKey: 'census:440001',
          districtKey: 'parent_fallback:census:440001:ward-8',
          officeTypeId: 'city-council',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ri-woonsocket-council',
          title: 'City Council member, Woonsocket city',
          jurisdictionKey: 'census:440002',
          districtKey: 'tiger:place:4480780',
          officeTypeId: 'city-council',
          seats: 7,
          placeholder: false,
        },
        {
          slug: 'ri-cumberland-council-2',
          title: 'Town Council member, Cumberland town, District 2',
          jurisdictionKey: 'census:440003',
          districtKey: 'parent_fallback:census:440003:district-2',
          officeTypeId: 'township-board',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ri-cumberland-fire-2',
          title: 'Fire Committee member, Cumberland town, District 2',
          jurisdictionKey: 'census:440003',
          districtKey: 'parent_fallback:census:440003:district-2',
          officeTypeId: 'township-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ri-new-shoreham-first-warden',
          title: 'First Warden, New Shoreham town',
          jurisdictionKey: 'census:440004',
          districtKey: 'tiger:cousub:4400950400',
          officeTypeId: 'township-board',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ri-tiverton-probate',
          title: 'Judge of probate, Tiverton town',
          jurisdictionKey: 'census:440005',
          districtKey: 'tiger:cousub:4400570880',
          officeTypeId: 'trial-judge',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ri-providence-school-3',
          title: 'Providence School Board member, Region 3',
          jurisdictionKey: 'census:440101',
          districtKey: 'parent_fallback:census:440101:region-3',
          officeTypeId: 'school-board',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ri-newport-school',
          title: 'Newport School Committee',
          jurisdictionKey: 'census:440102',
          districtKey: 'tiger:unsd:4400720',
          officeTypeId: 'school-board',
          seats: 7,
          placeholder: false,
        },
        {
          slug: 'ri-west-warwick-placeholder',
          title: 'Town Council member, West Warwick town, Ward 2',
          jurisdictionKey: 'census:440006',
          districtKey: 'parent_fallback:census:440006:ward-2',
          officeTypeId: 'township-board',
          seats: 1,
          placeholder: true,
        },
      ],
    };
    const row = (office: string, jurisdiction: string | null = null) => ({
      name: 'Fixture Candidate',
      first_name: null,
      middle_name: null,
      last_name: null,
      suffix: null,
      office_text: office,
      district_text: null,
      jurisdiction_text: jurisdiction,
      party: null,
      filed_on: null,
      status: 'filed' as const,
      election_date: '2024-11-05',
      source_url: 'https://example.test/ri',
    });
    expect(resolveOffice(row('Council Ward 8 Warwick', 'Warwick'), localParse)).toBe(
      'ri-warwick-ward-8',
    );
    expect(resolveOffice(row('Non-Partisan Mayor City of Warwick', 'Warwick'), localParse)).toBe(
      'ri-warwick-mayor',
    );
    expect(resolveOffice(row('City Council CITY OF WOONSOCKET', 'Woonsocket'), localParse)).toBe(
      'ri-woonsocket-council',
    );
    expect(resolveOffice(row('Town Council District 2 Cumberland', 'Cumberland'), localParse)).toBe(
      'ri-cumberland-council-2',
    );
    expect(
      resolveOffice(row('Fire Committee Town of Cumberland District 2', 'Cumberland'), localParse),
    ).toBe('ri-cumberland-fire-2');
    expect(
      resolveOffice(row('First Warden Town of New Shoreham', 'New Shoreham'), localParse),
    ).toBe('ri-new-shoreham-first-warden');
    expect(resolveOffice(row('Probate Judge Tiverton', 'Tiverton'), localParse)).toBe(
      'ri-tiverton-probate',
    );
    expect(
      resolveOffice(row('Non-Partisan School Board Region 3 Providence', 'Providence'), localParse),
    ).toBe('ri-providence-school-3');
    expect(
      resolveOffice(row('Non-Partisan School Committee City of Newport', 'Newport'), localParse),
    ).toBe('ri-newport-school');
    // Council/Fire/School Member forms, bare `Council Town of ...`, and hyphenated school districts.
    expect(resolveOffice(row('City Council Member Ward 8 Warwick', 'Warwick'), localParse)).toBe(
      'ri-warwick-ward-8',
    );
    expect(
      resolveOffice(
        row('Fire Committee Member Town of Cumberland District 2', 'Cumberland'),
        localParse,
      ),
    ).toBe('ri-cumberland-fire-2');
    const hyphenParse: ParseContext = {
      ...localParse,
      jurisdictions: [
        ...localParse.jurisdictions,
        { key: 'census:440007', kind: 'township', name: 'Barrington town', parentKey: null },
        {
          key: 'census:440103',
          kind: 'school_district',
          name: 'Bristol-Warren Regional School District',
          parentKey: null,
        },
      ],
      offices: [
        ...localParse.offices,
        {
          slug: 'ri-barrington-council',
          title: 'Town Council member, Barrington town',
          jurisdictionKey: 'census:440007',
          districtKey: 'tiger:cousub:4400105140',
          officeTypeId: 'township-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'ri-bristol-warren-school',
          title: 'Bristol-Warren Regional School Committee',
          jurisdictionKey: 'census:440103',
          districtKey: 'census:440103',
          officeTypeId: 'school-board',
          seats: 9,
          placeholder: false,
        },
      ],
    };
    expect(resolveOffice(row('Council Town of Barrington', 'Barrington'), hyphenParse)).toBe(
      'ri-barrington-council',
    );
    expect(
      resolveOffice(row('Non-Partisan School Committee Bristol-Warren', null), hyphenParse),
    ).toBe('ri-bristol-warren-school');
    // Title names Warwick while precincts are West Warwick: must stay null.
    expect(
      resolveOffice(row('Town Council Ward 2 Warwick', 'West Warwick'), localParse),
    ).toBeNull();
    // Placeholder office and party committees must stay null.
    expect(
      resolveOffice(row('Town Council Ward 2 West Warwick', 'West Warwick'), localParse),
    ).toBeNull();
    expect(resolveOffice(row('Ward Committee Ward 8 Warwick', 'Warwick'), localParse)).toBeNull();
    expect(
      resolveOffice(row('Representative District Committee District 1', 'Providence'), localParse),
    ).toBeNull();
  });

  it('places bare municipal, school, fire, and town-officer titles via jurisdiction_text and Town: Office forms', () => {
    const cranstonParse: ParseContext = {
      ...parse,
      jurisdictions: [
        { key: 'census:440001', kind: 'city', name: 'Warwick city', parentKey: null },
        { key: 'census:440002', kind: 'city', name: 'Woonsocket city', parentKey: null },
        { key: 'census:440003', kind: 'township', name: 'Cumberland town', parentKey: null },
        { key: 'census:440004', kind: 'township', name: 'New Shoreham town', parentKey: null },
        { key: 'census:440005', kind: 'township', name: 'Tiverton town', parentKey: null },
        { key: 'census:440007', kind: 'township', name: 'Barrington town', parentKey: null },
        { key: 'census:440008', kind: 'city', name: 'Cranston city', parentKey: null },
        { key: 'census:440009', kind: 'city', name: 'Central Falls city', parentKey: null },
        {
          key: 'census:440101',
          kind: 'school_district',
          name: 'Providence School District',
          parentKey: null,
        },
        {
          key: 'census:440102',
          kind: 'school_district',
          name: 'Newport School District',
          parentKey: null,
        },
      ],
      offices: [
        ...parse.offices,
        {
          slug: 'ri-warwick-mayor',
          title: 'Mayor, Warwick city',
          jurisdictionKey: 'census:440001',
          districtKey: 'tiger:place:4474300',
          officeTypeId: 'mayor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ri-warwick-ward-8',
          title: 'City Council member, Warwick city, Ward 8',
          jurisdictionKey: 'census:440001',
          districtKey: 'parent_fallback:census:440001:ward-8',
          officeTypeId: 'city-council',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ri-woonsocket-council',
          title: 'City Council member, Woonsocket city',
          jurisdictionKey: 'census:440002',
          districtKey: 'tiger:place:4480780',
          officeTypeId: 'city-council',
          seats: 7,
          placeholder: false,
        },
        {
          slug: 'ri-cumberland-council-2',
          title: 'Town Council member, Cumberland town, District 2',
          jurisdictionKey: 'census:440003',
          districtKey: 'parent_fallback:census:440003:district-2',
          officeTypeId: 'township-board',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ri-cumberland-fire-at-large',
          title: 'Fire Committee member at large, Cumberland town',
          jurisdictionKey: 'census:440003',
          districtKey: 'tiger:cousub:4400720080',
          officeTypeId: 'township-officer',
          seats: 2,
          placeholder: false,
        },
        {
          slug: 'ri-cumberland-fire-2',
          title: 'Fire Committee member, Cumberland town, District 2',
          jurisdictionKey: 'census:440003',
          districtKey: 'parent_fallback:census:440003:district-2',
          officeTypeId: 'township-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ri-new-shoreham-first-warden',
          title: 'First Warden, New Shoreham town',
          jurisdictionKey: 'census:440004',
          districtKey: 'tiger:cousub:4400950400',
          officeTypeId: 'township-board',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ri-tiverton-probate',
          title: 'Judge of probate, Tiverton town',
          jurisdictionKey: 'census:440005',
          districtKey: 'tiger:cousub:4400570880',
          officeTypeId: 'trial-judge',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ri-barrington-council',
          title: 'Town Council member, Barrington town',
          jurisdictionKey: 'census:440007',
          districtKey: 'tiger:cousub:4400105140',
          officeTypeId: 'township-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'ri-barrington-moderator',
          title: 'Town Moderator, Barrington town',
          jurisdictionKey: 'census:440007',
          districtKey: 'tiger:cousub:4400105140',
          officeTypeId: 'township-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ri-cranston-council-at-large',
          title: 'City Council member at large, Cranston city',
          jurisdictionKey: 'census:440008',
          districtKey: 'tiger:place:4419180',
          officeTypeId: 'city-council',
          seats: 3,
          placeholder: false,
        },
        {
          slug: 'ri-central-falls-council-at-large',
          title: 'City Council member at large, Central Falls city',
          jurisdictionKey: 'census:440009',
          districtKey: 'tiger:place:4414140',
          officeTypeId: 'city-council',
          seats: 2,
          placeholder: false,
        },
        {
          slug: 'ri-central-falls-council-ward-1',
          title: 'City Council member, Central Falls city, Ward 1',
          jurisdictionKey: 'census:440009',
          districtKey: 'parent_fallback:census:440009:ward-1',
          officeTypeId: 'city-council',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ri-providence-school-3',
          title: 'Providence School Board member, Region 3',
          jurisdictionKey: 'census:440101',
          districtKey: 'parent_fallback:census:440101:region-3',
          officeTypeId: 'school-board',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ri-newport-school',
          title: 'Newport School Committee',
          jurisdictionKey: 'census:440102',
          districtKey: 'tiger:unsd:4400720',
          officeTypeId: 'school-board',
          seats: 7,
          placeholder: false,
        },
      ],
    };
    const row = (office: string, jurisdiction: string | null = null) => ({
      name: 'Fixture Candidate',
      first_name: null,
      middle_name: null,
      last_name: null,
      suffix: null,
      office_text: office,
      district_text: null,
      jurisdiction_text: jurisdiction,
      party: null,
      filed_on: null,
      status: 'filed' as const,
      election_date: '2026-11-03',
      source_url:
        'https://electionresults.ri.gov/results/public/api/elections/RhodeIsland/2026StatewideGeneralElection/data',
    });

    // Bare office titles with jurisdiction_text set from Town: Office splitting.
    expect(resolveOffice(row('Town Council', 'Barrington'), cranstonParse)).toBe(
      'ri-barrington-council',
    );
    expect(resolveOffice(row('Town Moderator', 'Barrington'), cranstonParse)).toBe(
      'ri-barrington-moderator',
    );
    expect(resolveOffice(row('City Council - City Wide', 'Cranston'), cranstonParse)).toBe(
      'ri-cranston-council-at-large',
    );
    expect(resolveOffice(row('City Council At-Large', 'Central Falls'), cranstonParse)).toBe(
      'ri-central-falls-council-at-large',
    );
    expect(resolveOffice(row('City Council Ward 1', 'Central Falls'), cranstonParse)).toBe(
      'ri-central-falls-council-ward-1',
    );
    expect(resolveOffice(row('City Council', 'Woonsocket'), cranstonParse)).toBe(
      'ri-woonsocket-council',
    );
    expect(resolveOffice(row('Mayor', 'Warwick'), cranstonParse)).toBe('ri-warwick-mayor');
    expect(resolveOffice(row('City Council Ward 8', 'Warwick'), cranstonParse)).toBe(
      'ri-warwick-ward-8',
    );
    expect(resolveOffice(row('Town Council District 2', 'Cumberland'), cranstonParse)).toBe(
      'ri-cumberland-council-2',
    );
    expect(resolveOffice(row('Fire Committee At-Large', 'Cumberland'), cranstonParse)).toBe(
      'ri-cumberland-fire-at-large',
    );
    expect(resolveOffice(row('Fire Committee District 2', 'Cumberland'), cranstonParse)).toBe(
      'ri-cumberland-fire-2',
    );
    expect(resolveOffice(row('First Warden', 'New Shoreham'), cranstonParse)).toBe(
      'ri-new-shoreham-first-warden',
    );
    expect(resolveOffice(row('Judge of Probate', 'Tiverton'), cranstonParse)).toBe(
      'ri-tiverton-probate',
    );
    expect(resolveOffice(row('School Committee', 'Newport'), cranstonParse)).toBe(
      'ri-newport-school',
    );
    expect(resolveOffice(row('School Board Region 3', 'Providence'), cranstonParse)).toBe(
      'ri-providence-school-3',
    );

    // Direct Town: Office titles also resolve, and bare titles without jurisdiction_text stay null.
    expect(resolveOffice(row('Barrington: Town Council', null), cranstonParse)).toBe(
      'ri-barrington-council',
    );
    expect(
      resolveOffice(row('Central Falls: Non-Partisan City Council Ward 1', null), cranstonParse),
    ).toBe('ri-central-falls-council-ward-1');
    expect(resolveOffice(row('Town Council', null), cranstonParse)).toBeNull();
    expect(resolveOffice(row('Mayor', null), cranstonParse)).toBeNull();
  });
});
