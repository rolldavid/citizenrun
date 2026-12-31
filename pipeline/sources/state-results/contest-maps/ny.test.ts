import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { parseNyContestMeta, resolveOffice } from './ny.ts';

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
    source_url: 'https://elections.ny.gov/',
    ...overrides,
  };
}

const JURISDICTIONS: readonly ContestJurisdiction[] = [
  { key: 'state:NY', kind: 'state', name: 'New York', parentKey: null },
  { key: 'census:360001', kind: 'county', name: 'Albany County', parentKey: null },
  { key: 'census:360002', kind: 'county', name: 'Orange County', parentKey: null },
  { key: 'census:194805', kind: 'city', name: 'New York city', parentKey: null },
  { key: 'census:360100', kind: 'city', name: 'Buffalo city', parentKey: null },
  { key: 'census:360200', kind: 'township', name: 'Copake town', parentKey: null },
];

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'ny-us-sen-c1',
    title: 'U.S. Senator, Class 1',
    jurisdictionKey: 'state:NY',
    districtKey: 'tiger:state:36',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ny-us-sen-c3',
    title: 'U.S. Senator, Class 3',
    jurisdictionKey: 'state:NY',
    districtKey: 'tiger:state:36',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ny-cd-14',
    title: 'U.S. Representative, New York District 14',
    jurisdictionKey: 'state:NY',
    districtKey: 'tiger:cd:3614',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ny-gov',
    title: 'Governor of New York',
    jurisdictionKey: 'state:NY',
    districtKey: 'tiger:state:36',
    officeTypeId: 'governor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ny-ag',
    title: 'Attorney General of New York',
    jurisdictionKey: 'state:NY',
    districtKey: 'tiger:state:36',
    officeTypeId: 'attorney-general',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ny-comp',
    title: 'New York State Comptroller',
    jurisdictionKey: 'state:NY',
    districtKey: 'tiger:state:36',
    officeTypeId: 'state-treasurer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ny-sen-45',
    title: 'State Senator, District 45',
    jurisdictionKey: 'state:NY',
    districtKey: 'tiger:sldu:36045',
    officeTypeId: 'state-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ny-asm-106',
    title: 'Member of the Assembly, District 106',
    jurisdictionKey: 'state:NY',
    districtKey: 'tiger:sldl:36106',
    officeTypeId: 'state-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ny-sc-jd9',
    title: 'Justice of the Supreme Court, Ninth Judicial District',
    jurisdictionKey: 'state:NY',
    districtKey: 'county_union:NY:court-jd-9',
    officeTypeId: 'trial-judge',
    seats: 34,
    placeholder: false,
  },
  {
    slug: 'ny-nyc-mayor',
    title: 'New York city Mayor',
    jurisdictionKey: 'census:194805',
    districtKey: 'tiger:place:3651000',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ny-nyc-pa',
    title: 'New York city Public Advocate',
    jurisdictionKey: 'census:194805',
    districtKey: 'tiger:place:3651000',
    officeTypeId: 'city-officer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ny-nyc-c39',
    title: 'New York city Council Member, District 39',
    jurisdictionKey: 'census:194805',
    districtKey: 'ward:3651000:district-39',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ny-nyc-bp-kings',
    title: 'Kings Borough President',
    jurisdictionKey: 'census:194805',
    districtKey: 'county_union:NY:nyc-borough-kings',
    officeTypeId: 'county-executive',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ny-nyc-da-ny',
    title: 'New York County District Attorney',
    jurisdictionKey: 'census:194805',
    districtKey: 'county_union:NY:nyc-borough-new-york',
    officeTypeId: 'district-attorney',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ny-alb-exec',
    title: 'Albany County Executive',
    jurisdictionKey: 'census:360001',
    districtKey: 'census:360001',
    officeTypeId: 'county-executive',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ny-alb-comp',
    title: 'Albany County Comptroller',
    jurisdictionKey: 'census:360001',
    districtKey: 'census:360001',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ny-org-fam',
    title: 'Orange County Family Court Judge',
    jurisdictionKey: 'census:360002',
    districtKey: 'census:360002',
    officeTypeId: 'trial-judge',
    seats: 4,
    placeholder: false,
  },
  {
    slug: 'ny-copake-sup',
    title: 'Copake town Supervisor',
    jurisdictionKey: 'census:360200',
    districtKey: 'census:360200',
    officeTypeId: 'township-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ny-copake-clk',
    title: 'Copake town Clerk',
    jurisdictionKey: 'census:360200',
    districtKey: 'census:360200',
    officeTypeId: 'township-officer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ny-copake-just',
    title: 'Town Justice of Copake town',
    jurisdictionKey: 'census:360200',
    districtKey: 'census:360200',
    officeTypeId: 'trial-judge',
    seats: 2,
    placeholder: false,
  },
  {
    slug: 'ny-buf-mayor',
    title: 'Buffalo city Mayor',
    jurisdictionKey: 'census:360100',
    districtKey: 'census:360100',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  today: '2026-12-20',
  checkedAt: '2026-12-20T00:00:00Z',
  state: 'NY',
  jurisdictions: JURISDICTIONS,
  districts: [],
  offices: OFFICES,
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('NY results contest map', () => {
  it('resolves federal, statewide, legislative, and Supreme Court judicial district contests', () => {
    expect(resolveOffice(row('U.S. Senator'), PARSE)).toBe('ny-us-sen-c1');
    expect(
      resolveOffice(row('United States Senator', { election_date: '2022-11-08' }), PARSE),
    ).toBe('ny-us-sen-c3');
    expect(
      resolveOffice(row('Representative in Congress - 14th Congressional District'), PARSE),
    ).toBe('ny-cd-14');
    expect(resolveOffice(row('14th Congressional District'), PARSE)).toBe('ny-cd-14');
    expect(resolveOffice(row('Governor and Lieutenant Governor'), PARSE)).toBe('ny-gov');
    expect(resolveOffice(row('Attorney General (WFP)'), PARSE)).toBe('ny-ag');
    expect(resolveOffice(row('State Comptroller'), PARSE)).toBe('ny-comp');
    expect(resolveOffice(row('State Senator District 45'), PARSE)).toBe('ny-sen-45');
    expect(resolveOffice(row('Member of Assembly District 106'), PARSE)).toBe('ny-asm-106');
    expect(resolveOffice(row('Justice of the Supreme Court, 9th Judicial District'), PARSE)).toBe(
      'ny-sc-jd9',
    );
  });

  it('resolves NYC offices, county courts/executives, towns, and upstate cities', () => {
    expect(resolveOffice(row('New York City Mayor'), PARSE)).toBe('ny-nyc-mayor');
    expect(resolveOffice(row('Public Advocate'), PARSE)).toBe('ny-nyc-pa');
    expect(resolveOffice(row('Member of the City Council 39th Council District'), PARSE)).toBe(
      'ny-nyc-c39',
    );
    expect(resolveOffice(row('Brooklyn Borough President'), PARSE)).toBe('ny-nyc-bp-kings');
    expect(resolveOffice(row('Manhattan District Attorney'), PARSE)).toBe('ny-nyc-da-ny');
    expect(resolveOffice(row('Albany County Executive TFV'), PARSE)).toBe('ny-alb-exec');
    expect(resolveOffice(row('Albany County Comptroller'), PARSE)).toBe('ny-alb-comp');
    expect(
      resolveOffice(row('County Comptroller', { jurisdiction_text: 'Albany County' }), PARSE),
    ).toBe('ny-alb-comp');
    expect(resolveOffice(row('Orange County Family Court Judge'), PARSE)).toBe('ny-org-fam');
    expect(resolveOffice(row('Town of Copake Town Supervisor'), PARSE)).toBe('ny-copake-sup');
    expect(resolveOffice(row('Town of Copake Town Clerk'), PARSE)).toBe('ny-copake-clk');
    expect(resolveOffice(row('Town of Copake Town Justice'), PARSE)).toBe('ny-copake-just');
    expect(resolveOffice(row('Mayor, City of Buffalo'), PARSE)).toBe('ny-buf-mayor');
  });

  it('rejects proposals, judicial conventions, presidential tickets, out-of-range districts, and wrong state', () => {
    for (const label of [
      'President and Vice President',
      'Proposal 1: Equal Rights Amendment',
      'Proposal One, Town of Ancram',
      'Orleans Proposition',
      'Delegate to Judicial Convention',
      '27th Congressional District',
      'State Senator District 64',
      'Member of Assembly District 151',
      'Justice of the Supreme Court, 14th Judicial District',
    ]) {
      expect(resolveOffice(row(label), PARSE), label).toBeNull();
    }
    expect(resolveOffice(row('Governor'), { ...PARSE, state: 'NJ' })).toBeNull();
  });

  it('resolves New York Enhanced Voting town, village, city, and county title forms', () => {
    const localParse: ParseContext = {
      ...PARSE,
      jurisdictions: [
        ...JURISDICTIONS,
        { key: 'census:360009', kind: 'county', name: 'Cattaraugus County', parentKey: null },
        { key: 'census:360019', kind: 'county', name: 'Clinton County', parentKey: null },
        { key: 'census:360021', kind: 'county', name: 'Columbia County', parentKey: null },
        { key: 'census:360045', kind: 'county', name: 'Jefferson County', parentKey: null },
        { key: 'census:360053', kind: 'county', name: 'Madison County', parentKey: null },
        { key: 'census:360079', kind: 'county', name: 'Putnam County', parentKey: null },
        { key: 'census:360105', kind: 'county', name: 'Sullivan County', parentKey: null },
        { key: 'census:361001', kind: 'township', name: 'Ancram town', parentKey: 'census:360021' },
        {
          key: 'census:361002',
          kind: 'township',
          name: 'Allegany town',
          parentKey: 'census:360009',
        },
        { key: 'census:361003', kind: 'township', name: 'Carmel town', parentKey: 'census:360079' },
        {
          key: 'census:361004',
          kind: 'township',
          name: 'De Ruyter town',
          parentKey: 'census:360053',
        },
        { key: 'census:361005', kind: 'township', name: 'Le Ray town', parentKey: 'census:360045' },
        {
          key: 'census:361006',
          kind: 'township',
          name: 'Au Sable town',
          parentKey: 'census:360019',
        },
        {
          key: 'census:361007',
          kind: 'township',
          name: 'Forestburgh town',
          parentKey: 'census:360105',
        },
        {
          key: 'census:361008',
          kind: 'township',
          name: 'Callicoon town',
          parentKey: 'census:360105',
        },
        {
          key: 'census:361009',
          kind: 'township',
          name: 'Putnam Valley town',
          parentKey: 'census:360079',
        },
        {
          key: 'census:361010',
          kind: 'city',
          name: 'Salamanca city',
          parentKey: 'census:360009',
        },
        {
          key: 'census:361011',
          kind: 'city',
          name: 'Woodridge village',
          parentKey: 'census:360105',
        },
        {
          key: 'census:361012',
          kind: 'city',
          name: 'Cold Spring village',
          parentKey: 'census:360079',
        },
        {
          key: 'census:361013',
          kind: 'city',
          name: 'Canastota village',
          parentKey: 'census:360053',
        },
        { key: 'census:361014', kind: 'city', name: 'Hudson city', parentKey: 'census:360021' },
        {
          key: 'census:361015',
          kind: 'township',
          name: 'Bloomingburg town',
          parentKey: 'census:360105',
        },
      ],
      offices: [
        ...OFFICES,
        {
          slug: 'ny-catt-judge',
          title: 'Cattaraugus County Court Judge',
          jurisdictionKey: 'census:360009',
          districtKey: 'tiger:county:36009',
          officeTypeId: 'trial-judge',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ny-clinton-surr',
          title: 'Clinton County Surrogate',
          jurisdictionKey: 'census:360019',
          districtKey: 'tiger:county:36019',
          officeTypeId: 'trial-judge',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ny-columbia-sheriff',
          title: 'Columbia County Sheriff',
          jurisdictionKey: 'census:360021',
          districtKey: 'tiger:county:36021',
          officeTypeId: 'sheriff',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ny-ancram-sup',
          title: 'Ancram town Supervisor',
          jurisdictionKey: 'census:361001',
          districtKey: 'census:361001',
          officeTypeId: 'township-board',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ny-ancram-council',
          title: 'Ancram town Council',
          jurisdictionKey: 'census:361001',
          districtKey: 'census:361001',
          officeTypeId: 'city-council',
          seats: 4,
          placeholder: false,
        },
        {
          slug: 'ny-ancram-just',
          title: 'Town Justice of Ancram town',
          jurisdictionKey: 'census:361001',
          districtKey: 'census:361001',
          officeTypeId: 'trial-judge',
          seats: 2,
          placeholder: false,
        },
        {
          slug: 'ny-allegany-sup',
          title: 'Allegany town Supervisor',
          jurisdictionKey: 'census:361002',
          districtKey: 'census:361002',
          officeTypeId: 'township-board',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ny-carmel-sup',
          title: 'Carmel town Supervisor',
          jurisdictionKey: 'census:361003',
          districtKey: 'census:361003',
          officeTypeId: 'township-board',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ny-deruyter-sup',
          title: 'De Ruyter town Supervisor',
          jurisdictionKey: 'census:361004',
          districtKey: 'census:361004',
          officeTypeId: 'township-board',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ny-leray-sup',
          title: 'Le Ray town Supervisor',
          jurisdictionKey: 'census:361005',
          districtKey: 'census:361005',
          officeTypeId: 'township-board',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ny-ausable-just',
          title: 'Town Justice of Au Sable town',
          jurisdictionKey: 'census:361006',
          districtKey: 'census:361006',
          officeTypeId: 'trial-judge',
          seats: 2,
          placeholder: false,
        },
        {
          slug: 'ny-forestburgh-clk',
          title: 'Forestburgh town Clerk',
          jurisdictionKey: 'census:361007',
          districtKey: 'census:361007',
          officeTypeId: 'township-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ny-callicoon-hwy',
          title: 'Callicoon town Superintendent of Highways',
          jurisdictionKey: 'census:361008',
          districtKey: 'census:361008',
          officeTypeId: 'township-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ny-pv-hwy',
          title: 'Putnam Valley town Superintendent of Highways',
          jurisdictionKey: 'census:361009',
          districtKey: 'census:361009',
          officeTypeId: 'township-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ny-pv-just',
          title: 'Town Justice of Putnam Valley town',
          jurisdictionKey: 'census:361009',
          districtKey: 'census:361009',
          officeTypeId: 'trial-judge',
          seats: 2,
          placeholder: false,
        },
        {
          slug: 'ny-salamanca-mayor',
          title: 'Salamanca city Mayor',
          jurisdictionKey: 'census:361010',
          districtKey: 'census:361010',
          officeTypeId: 'mayor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ny-woodridge-mayor',
          title: 'Woodridge village Mayor',
          jurisdictionKey: 'census:361011',
          districtKey: 'census:361011',
          officeTypeId: 'mayor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ny-woodridge-trustee',
          title: 'Woodridge village Trustee',
          jurisdictionKey: 'census:361011',
          districtKey: 'census:361011',
          officeTypeId: 'city-council',
          seats: 4,
          placeholder: false,
        },
        {
          slug: 'ny-cold-spring-trustee',
          title: 'Cold Spring village Trustee',
          jurisdictionKey: 'census:361012',
          districtKey: 'census:361012',
          officeTypeId: 'city-council',
          seats: 4,
          placeholder: false,
        },
        {
          slug: 'ny-canastota-trustee',
          title: 'Canastota village Trustee',
          jurisdictionKey: 'census:361013',
          districtKey: 'census:361013',
          officeTypeId: 'city-council',
          seats: 4,
          placeholder: false,
        },
        {
          slug: 'ny-bloomingburg-town-just',
          title: 'Town Justice of Bloomingburg town',
          jurisdictionKey: 'census:361015',
          districtKey: 'census:361015',
          officeTypeId: 'trial-judge',
          seats: 2,
          placeholder: false,
        },
      ],
    };

    expect(
      resolveOffice(
        row('Town Supervisor for Ancram', { jurisdiction_text: 'Columbia County' }),
        localParse,
      ),
    ).toBe('ny-ancram-sup');
    expect(
      resolveOffice(
        row('Town Supervisor for Ancram, Columbia County', {
          jurisdiction_text: 'Columbia County',
        }),
        localParse,
      ),
    ).toBe('ny-ancram-sup');
    expect(
      resolveOffice(
        row('Town Council Unexpired Term for Ancram', { jurisdiction_text: 'Columbia County' }),
        localParse,
      ),
    ).toBe('ny-ancram-council');
    expect(
      resolveOffice(
        row('Town Justice for Ancram', { jurisdiction_text: 'Columbia County' }),
        localParse,
      ),
    ).toBe('ny-ancram-just');
    expect(
      resolveOffice(
        row('Supervisor for Town of Allegany', { jurisdiction_text: 'Cattaraugus County' }),
        localParse,
      ),
    ).toBe('ny-allegany-sup');
    expect(
      resolveOffice(
        row('Supervisor - Town of Carmel', { jurisdiction_text: 'Putnam County' }),
        localParse,
      ),
    ).toBe('ny-carmel-sup');
    expect(
      resolveOffice(
        row('Supervisor (Unexpired Term) - Town of Carmel', { jurisdiction_text: 'Putnam County' }),
        localParse,
      ),
    ).toBe('ny-carmel-sup');
    expect(
      resolveOffice(
        row('DeRuyter Supervisor', { jurisdiction_text: 'Madison County' }),
        localParse,
      ),
    ).toBe('ny-deruyter-sup');
    expect(
      resolveOffice(
        row('Town of LeRay Supervisor', { jurisdiction_text: 'Jefferson County' }),
        localParse,
      ),
    ).toBe('ny-leray-sup');
    expect(
      resolveOffice(
        row('Town Justice - Town of AuSable', { jurisdiction_text: 'Clinton County' }),
        localParse,
      ),
    ).toBe('ny-ausable-just');
    expect(
      resolveOffice(
        row('Town of Forestburg Clerk/Tax Collector', { jurisdiction_text: 'Sullivan County' }),
        localParse,
      ),
    ).toBe('ny-forestburgh-clk');
    expect(
      resolveOffice(
        row('Town of Callicoon Superintedent of Highways', {
          jurisdiction_text: 'Sullivan County',
        }),
        localParse,
      ),
    ).toBe('ny-callicoon-hwy');
    expect(
      resolveOffice(
        row('Highway Superintendent - Town of Putnam Valley', {
          jurisdiction_text: 'Putnam County',
        }),
        localParse,
      ),
    ).toBe('ny-pv-hwy');
    expect(
      resolveOffice(
        row('Town Justice - Town of Putnam Valley', { jurisdiction_text: 'Putnam County' }),
        localParse,
      ),
    ).toBe('ny-pv-just');
    expect(
      resolveOffice(
        row('Mayor for City of Salamanca', { jurisdiction_text: 'Cattaraugus County' }),
        localParse,
      ),
    ).toBe('ny-salamanca-mayor');
    expect(
      resolveOffice(
        row('Village of Woodridge Mayor', { jurisdiction_text: 'Sullivan County' }),
        localParse,
      ),
    ).toBe('ny-woodridge-mayor');
    expect(
      resolveOffice(
        row('Village of Woodridge Trustee', { jurisdiction_text: 'Sullivan County' }),
        localParse,
      ),
    ).toBe('ny-woodridge-trustee');
    expect(
      resolveOffice(
        row('Village Trustee - Village Cold Spring', { jurisdiction_text: 'Putnam County' }),
        localParse,
      ),
    ).toBe('ny-cold-spring-trustee');
    expect(
      resolveOffice(
        row('Canastota Village Trustee', { jurisdiction_text: 'Madison County' }),
        localParse,
      ),
    ).toBe('ny-canastota-trustee');
    expect(
      resolveOffice(row('County Judge', { jurisdiction_text: 'Cattaraugus County' }), localParse),
    ).toBe('ny-catt-judge');
    expect(
      resolveOffice(
        row('Surrogate Court Judge', { jurisdiction_text: 'Clinton County' }),
        localParse,
      ),
    ).toBe('ny-clinton-surr');
    expect(
      resolveOffice(
        row('County Sheriff for Columbia County', { jurisdiction_text: 'Columbia County' }),
        localParse,
      ),
    ).toBe('ny-columbia-sheriff');

    // Ward supervisors, standalone tax collectors, and village justices never map onto town offices.
    expect(
      resolveOffice(
        row('Supervisor for 1st Ward for Hudson', { jurisdiction_text: 'Columbia County' }),
        localParse,
      ),
    ).toBeNull();
    expect(
      resolveOffice(
        row('Tax Collector for Town of Allegany', { jurisdiction_text: 'Cattaraugus County' }),
        localParse,
      ),
    ).toBeNull();
    expect(
      resolveOffice(
        row('Village of Bloomingburg Justice', { jurisdiction_text: 'Sullivan County' }),
        localParse,
      ),
    ).toBeNull();
  });

  it('resolves county legislators by district and holds when the requested district is not found', () => {
    const legParse: ParseContext = {
      ...PARSE,
      jurisdictions: [
        ...JURISDICTIONS,
        { key: 'census:360045', kind: 'county', name: 'Jefferson County', parentKey: null },
        { key: 'census:360079', kind: 'county', name: 'Putnam County', parentKey: null },
        { key: 'census:360009', kind: 'county', name: 'Cattaraugus County', parentKey: null },
      ],
      offices: [
        ...OFFICES,
        {
          slug: 'ny-jefferson-county-legislature-district-9',
          title: 'Jefferson County Legislature, District 9',
          jurisdictionKey: 'census:360045',
          districtKey: 'parent_fallback:census:360045:district-9',
          officeTypeId: 'county-commission',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ny-putnam-county-legislature-district-2',
          title: 'Putnam County Legislature, District 2',
          jurisdictionKey: 'census:360079',
          districtKey: 'parent_fallback:census:360079:district-2',
          officeTypeId: 'county-commission',
          seats: 1,
          placeholder: false,
        },
        // Cattaraugus only has an at-large county-legislature office (no district 2 seat yet).
        {
          slug: 'ny-cattaraugus-county-legislature',
          title: 'Cattaraugus County Legislature',
          jurisdictionKey: 'census:360009',
          districtKey: 'tiger:county:36009',
          officeTypeId: 'county-commission',
          seats: 15,
          placeholder: false,
        },
      ],
    };

    expect(
      resolveOffice(
        row('County Legislator D9', {
          jurisdiction_text: 'Jefferson County',
          election_date: '2026-11-03',
        }),
        legParse,
      ),
    ).toBe('ny-jefferson-county-legislature-district-9');
    expect(
      resolveOffice(
        row('County Legislator 2nd District', {
          jurisdiction_text: 'Putnam County',
          election_date: '2026-11-03',
        }),
        legParse,
      ),
    ).toBe('ny-putnam-county-legislature-district-2');
    expect(
      resolveOffice(
        row('County Legislator (2nd District)', {
          jurisdiction_text: 'Putnam County',
          election_date: '2025-11-04',
        }),
        legParse,
      ),
    ).toBe('ny-putnam-county-legislature-district-2');

    // Hold when the requested district number is absent rather than falling back to another seat.
    expect(
      resolveOffice(
        row('County Legislator D14', {
          jurisdiction_text: 'Jefferson County',
          election_date: '2026-11-03',
        }),
        legParse,
      ),
    ).toBeNull();
    expect(
      resolveOffice(
        row('Legislator District 2 (To fill one-year vacancy)', {
          jurisdiction_text: 'Cattaraugus County',
          election_date: '2026-11-03',
        }),
        legParse,
      ),
    ).toBeNull();
  });

  it('resolves Chemung and Otsego county legislators by district, executive, and treasurer', () => {
    const localParse: ParseContext = {
      ...PARSE,
      jurisdictions: [
        ...JURISDICTIONS,
        { key: 'census:360150', kind: 'county', name: 'Chemung County', parentKey: null },
        { key: 'census:360770', kind: 'county', name: 'Otsego County', parentKey: null },
      ],
      offices: [
        ...OFFICES,
        ...Array.from({ length: 15 }, (_, i) => ({
          slug: `ny-chemung-county-legislature-district-${String(i + 1)}`,
          title: `Chemung County Legislature, District ${String(i + 1)}`,
          jurisdictionKey: 'census:360150',
          districtKey: `parent_fallback:census:360150:district-${String(i + 1)}`,
          officeTypeId: 'county-commission',
          seats: 1,
          placeholder: false,
        })),
        {
          slug: 'ny-chemung-county-executive',
          title: 'Chemung County Executive',
          jurisdictionKey: 'census:360150',
          districtKey: 'tiger:county:36015',
          officeTypeId: 'county-executive',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ny-chemung-county-treasurer',
          title: 'Chemung County Treasurer',
          jurisdictionKey: 'census:360150',
          districtKey: 'tiger:county:36015',
          officeTypeId: 'county-treasurer',
          seats: 1,
          placeholder: false,
        },
        ...Array.from({ length: 14 }, (_, i) => ({
          slug: `ny-otsego-county-legislature-district-${String(i + 1)}`,
          title: `Otsego County Board of Representatives, District ${String(i + 1)}`,
          jurisdictionKey: 'census:360770',
          districtKey: `parent_fallback:census:360770:district-${String(i + 1)}`,
          officeTypeId: 'county-commission',
          seats: 1,
          placeholder: false,
        })),
      ],
    };

    for (let d = 1; d <= 15; d += 1) {
      expect(
        resolveOffice(
          row(`County Legislator District ${String(d)}`, {
            jurisdiction_text: 'Chemung County',
            election_date: '2026-11-03',
          }),
          localParse,
        ),
      ).toBe(`ny-chemung-county-legislature-district-${String(d)}`);
    }
    expect(
      resolveOffice(
        row('Chemung County Executive', {
          jurisdiction_text: 'Chemung County',
          election_date: '2026-11-03',
        }),
        localParse,
      ),
    ).toBe('ny-chemung-county-executive');
    expect(
      resolveOffice(
        row('Chemung County Treasurer', {
          jurisdiction_text: 'Chemung County',
          election_date: '2026-11-03',
        }),
        localParse,
      ),
    ).toBe('ny-chemung-county-treasurer');

    for (let d = 1; d <= 14; d += 1) {
      expect(
        resolveOffice(
          row(`County Representative District ${String(d)}`, {
            jurisdiction_text: 'Otsego County',
            election_date: '2026-11-03',
          }),
          localParse,
        ),
      ).toBe(`ny-otsego-county-legislature-district-${String(d)}`);
    }
  });

  it('places Oswego, Schoharie, and Seneca county, city, town, village, and vacancy headings', () => {
    const localParse: ParseContext = {
      ...PARSE,
      jurisdictions: [
        ...JURISDICTIONS,
        { key: 'census:360750', kind: 'county', name: 'Oswego County', parentKey: null },
        { key: 'census:360950', kind: 'county', name: 'Schoharie County', parentKey: null },
        { key: 'census:360990', kind: 'county', name: 'Seneca County', parentKey: null },
        { key: 'census:3655574', kind: 'city', name: 'Oswego city', parentKey: 'census:360750' },
        { key: 'census:3627815', kind: 'city', name: 'Fulton city', parentKey: 'census:360750' },
        {
          key: 'census:3660015',
          kind: 'city',
          name: 'Pulaski village',
          parentKey: 'census:360750',
        },
        {
          key: 'census:36075001',
          kind: 'township',
          name: 'Hannibal town',
          parentKey: 'census:360750',
        },
        {
          key: 'census:36095001',
          kind: 'township',
          name: 'Broome town',
          parentKey: 'census:360950',
        },
        {
          key: 'census:3624724',
          kind: 'city',
          name: 'Esperance village',
          parentKey: 'census:360950',
        },
        {
          key: 'census:36099001',
          kind: 'township',
          name: 'Fayette town',
          parentKey: 'census:360990',
        },
      ],
      offices: [
        ...OFFICES,
        ...Array.from({ length: 25 }, (_, i) => ({
          slug: `ny-oswego-county-legislature-district-${String(i + 1)}`,
          title: `Oswego County Legislature, District ${String(i + 1)}`,
          jurisdictionKey: 'census:360750',
          districtKey: `parent_fallback:census:360750:district-${String(i + 1)}`,
          officeTypeId: 'county-commission',
          seats: 1,
          placeholder: false,
        })),
        {
          slug: 'ny-oswego-city-council',
          title: 'Oswego city Council',
          jurisdictionKey: 'census:3655574',
          districtKey: 'census:3655574',
          officeTypeId: 'city-council',
          seats: 7,
          placeholder: false,
        },
        {
          slug: 'ny-fulton-city-council-ward-5',
          title: 'Fulton city Council, Ward 5',
          jurisdictionKey: 'census:3627815',
          districtKey: 'parent_fallback:census:3627815:ward-5',
          officeTypeId: 'city-council',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ny-pulaski-village-trustee',
          title: 'Pulaski village Trustee',
          jurisdictionKey: 'census:3660015',
          districtKey: 'census:3660015',
          officeTypeId: 'city-council',
          seats: 4,
          placeholder: false,
        },
        {
          slug: 'ny-hannibal-town-council',
          title: 'Hannibal town Council',
          jurisdictionKey: 'census:36075001',
          districtKey: 'census:36075001',
          officeTypeId: 'city-council',
          seats: 4,
          placeholder: false,
        },
        {
          slug: 'ny-broome-town-clerk',
          title: 'Broome town Clerk',
          jurisdictionKey: 'census:36095001',
          districtKey: 'census:36095001',
          officeTypeId: 'township-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ny-esperance-village-mayor',
          title: 'Esperance village Mayor',
          jurisdictionKey: 'census:3624724',
          districtKey: 'census:3624724',
          officeTypeId: 'mayor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ny-fayette-town-clerk',
          title: 'Fayette town Clerk',
          jurisdictionKey: 'census:36099001',
          districtKey: 'census:36099001',
          officeTypeId: 'township-officer',
          seats: 1,
          placeholder: false,
        },
      ],
    };

    expect(
      resolveOffice(
        row('LEGISLATIVE DISTRICT 1', {
          jurisdiction_text: 'Oswego County',
          election_date: '2026-11-03',
        }),
        localParse,
      ),
    ).toBe('ny-oswego-county-legislature-district-1');
    expect(
      resolveOffice(
        row('LEGISLATIVE DISTRICT 25', {
          jurisdiction_text: 'Oswego County',
          election_date: '2026-11-03',
        }),
        localParse,
      ),
    ).toBe('ny-oswego-county-legislature-district-25');
    expect(
      resolveOffice(
        row('OSWEGO CITY COUNCILOR WARD 6 (1 YR FILL VAC)', {
          jurisdiction_text: 'Oswego County',
          election_date: '2026-11-03',
        }),
        localParse,
      ),
    ).toBe('ny-oswego-city-council');
    expect(
      resolveOffice(
        row('FULTON CITY COUNCILOR WARD 5 (1 YR FILL VAC)', {
          jurisdiction_text: 'Oswego County',
          election_date: '2026-11-03',
        }),
        localParse,
      ),
    ).toBe('ny-fulton-city-council-ward-5');
    expect(
      resolveOffice(
        row('VILLAGE OF PULASKI TRUSTEE (1 YR FILL VACANCY)', {
          jurisdiction_text: 'Oswego County',
          election_date: '2026-11-03',
        }),
        localParse,
      ),
    ).toBe('ny-pulaski-village-trustee');
    expect(
      resolveOffice(
        row('HANNIBAL TOWN COUNCIL MEMBER (2Y FV)', {
          jurisdiction_text: 'Oswego County',
          election_date: '2025-11-04',
        }),
        localParse,
      ),
    ).toBe('ny-hannibal-town-council');
    expect(
      resolveOffice(
        row('Town Clerk/ Collector - Town of Broome', {
          jurisdiction_text: 'Schoharie County',
          election_date: '2026-11-03',
        }),
        localParse,
      ),
    ).toBe('ny-broome-town-clerk');
    expect(
      resolveOffice(
        row('Mayor - Village Esperance', {
          jurisdiction_text: 'Schoharie County',
          election_date: '2026-11-03',
        }),
        localParse,
      ),
    ).toBe('ny-esperance-village-mayor');
    expect(
      resolveOffice(
        row('Town Clerk (To Fill Vacancy) (1 Year Term) - Town of Fayette', {
          jurisdiction_text: 'Seneca County',
          election_date: '2026-11-03',
        }),
        localParse,
      ),
    ).toBe('ny-fayette-town-clerk');
  });

  it('resolves NY town council wards, village boards of trustees, city councils/wards, and parses vote-for and unexpired metadata', () => {
    const localParse: ParseContext = {
      ...PARSE,
      jurisdictions: [
        ...JURISDICTIONS,
        { key: 'census:360027', kind: 'county', name: 'Dutchess County', parentKey: null },
        {
          key: 'census:362701',
          kind: 'township',
          name: 'Hyde Park town',
          parentKey: 'census:360027',
        },
        {
          key: 'census:362702',
          kind: 'township',
          name: 'Rhinebeck town',
          parentKey: 'census:360027',
        },
        {
          key: 'census:362703',
          kind: 'city',
          name: 'Poughkeepsie city',
          parentKey: 'census:360027',
        },
        {
          key: 'census:362704',
          kind: 'city',
          name: 'Red Hook village',
          parentKey: 'census:360027',
        },
      ],
      offices: [
        ...OFFICES,
        {
          slug: 'ny-hyde-park-town-council-ward-1',
          title: 'Hyde Park town Council, Ward 1',
          jurisdictionKey: 'census:362701',
          districtKey: 'ward:3637198:ward-1',
          officeTypeId: 'city-council',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ny-rhinebeck-town-council',
          title: 'Rhinebeck town Council',
          jurisdictionKey: 'census:362702',
          districtKey: 'census:362702',
          officeTypeId: 'city-council',
          seats: 4,
          placeholder: false,
        },
        {
          slug: 'ny-rhinebeck-town-receiver-of-taxes',
          title: 'Rhinebeck town Receiver of Taxes',
          jurisdictionKey: 'census:362702',
          districtKey: 'census:362702',
          officeTypeId: 'township-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ny-poughkeepsie-city-council-ward-4',
          title: 'Poughkeepsie city Council, Ward 4',
          jurisdictionKey: 'census:362703',
          districtKey: 'ward:3659641:ward-4',
          officeTypeId: 'city-council',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ny-poughkeepsie-city-council-at-large',
          title: 'Poughkeepsie city Councilmember at Large',
          jurisdictionKey: 'census:362703',
          districtKey: 'census:362703',
          officeTypeId: 'city-council',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ny-red-hook-village-trustee',
          title: 'Red Hook village Trustee',
          jurisdictionKey: 'census:362704',
          districtKey: 'census:362704',
          officeTypeId: 'city-council',
          seats: 4,
          placeholder: false,
        },
      ],
    };

    expect(
      resolveOffice(
        row('Town of Hyde Park Council Member Ward 1 (2 Year Term)', {
          jurisdiction_text: 'Dutchess County',
          election_date: '2026-11-03',
        }),
        localParse,
      ),
    ).toBe('ny-hyde-park-town-council-ward-1');
    expect(
      resolveOffice(
        row('Member of Town Board - Town of Rhinebeck (Vote for 2) (4-Year Term)', {
          jurisdiction_text: 'Dutchess County',
          election_date: '2025-11-04',
        }),
        localParse,
      ),
    ).toBe('ny-rhinebeck-town-council');
    expect(
      resolveOffice(
        row('Town of Rhinebeck Receiver of Taxes (Unexpired 2 Year Term)', {
          jurisdiction_text: 'Dutchess County',
          election_date: '2025-11-04',
        }),
        localParse,
      ),
    ).toBe('ny-rhinebeck-town-receiver-of-taxes');
    expect(
      resolveOffice(
        row('City of Poughkeepsie Common Council Ward 4 (Rest of Term)', {
          jurisdiction_text: 'Dutchess County',
          election_date: '2025-11-04',
        }),
        localParse,
      ),
    ).toBe('ny-poughkeepsie-city-council-ward-4');
    expect(
      resolveOffice(
        row('City of Poughkeepsie Councilmember at Large', {
          jurisdiction_text: 'Dutchess County',
          election_date: '2025-11-04',
        }),
        localParse,
      ),
    ).toBe('ny-poughkeepsie-city-council-at-large');
    expect(
      resolveOffice(
        row('Board of Trustees - Village of Red Hook (Vote for 2)', {
          jurisdiction_text: 'Dutchess County',
          election_date: '2025-11-04',
        }),
        localParse,
      ),
    ).toBe('ny-red-hook-village-trustee');

    expect(
      parseNyContestMeta('Town of Rhinebeck Council Member (Vote for 2) (Rest of Term)'),
    ).toMatchObject({
      voteFor: 2,
      unexpired: true,
      wardOrDistrict: null,
    });
    expect(
      parseNyContestMeta('City of Mount Vernon City Council Ward 2 (2 Year Unexpired Term)'),
    ).toMatchObject({
      unexpired: true,
      termYears: 2,
      wardOrDistrict: 'Ward 2',
    });
  });

  it('keeps Ontario town clerks strictly off county-clerk and resolves Ontario 2023 group-heading & widened NY local forms', () => {
    const ontarioParse: ParseContext = {
      ...PARSE,
      jurisdictions: [
        ...JURISDICTIONS,
        { key: 'census:360069', kind: 'county', name: 'Ontario County', parentKey: null },
        {
          key: 'census:366901',
          kind: 'township',
          name: 'Bristol town',
          parentKey: 'census:360069',
        },
        {
          key: 'census:366902',
          kind: 'township',
          name: 'East Bloomfield town',
          parentKey: 'census:360069',
        },
        {
          key: 'census:366903',
          kind: 'township',
          name: 'South Bristol town',
          parentKey: 'census:360069',
        },
        {
          key: 'census:366904',
          kind: 'city',
          name: 'Geneva city',
          parentKey: 'census:360069',
        },
        {
          key: 'census:366905',
          kind: 'city',
          name: 'Victor village',
          parentKey: 'census:360069',
        },
      ],
      offices: [
        ...OFFICES,
        {
          slug: 'ny-ontario-county-clerk',
          title: 'Ontario County Clerk',
          jurisdictionKey: 'census:360069',
          districtKey: 'tiger:county:36069',
          officeTypeId: 'county-clerk',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ny-bristol-clerk',
          title: 'Bristol town Clerk',
          jurisdictionKey: 'census:366901',
          districtKey: 'census:366901',
          officeTypeId: 'township-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ny-bristol-sup',
          title: 'Bristol town Supervisor',
          jurisdictionKey: 'census:366901',
          districtKey: 'census:366901',
          officeTypeId: 'township-board',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ny-bristol-council',
          title: 'Bristol town Council',
          jurisdictionKey: 'census:366901',
          districtKey: 'census:366901',
          officeTypeId: 'city-council',
          seats: 4,
          placeholder: false,
        },
        {
          slug: 'ny-bristol-hwy',
          title: 'Bristol town Superintendent of Highways',
          jurisdictionKey: 'census:366901',
          districtKey: 'census:366901',
          officeTypeId: 'township-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ny-bristol-just',
          title: 'Town Justice of Bristol town',
          jurisdictionKey: 'census:366901',
          districtKey: 'census:366901',
          officeTypeId: 'trial-judge',
          seats: 2,
          placeholder: false,
        },
        {
          slug: 'ny-ebloom-clerk',
          title: 'East Bloomfield town Clerk',
          jurisdictionKey: 'census:366902',
          districtKey: 'census:366902',
          officeTypeId: 'township-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ny-sbristol-hwy',
          title: 'South Bristol town Superintendent of Highways',
          jurisdictionKey: 'census:366903',
          districtKey: 'census:366903',
          officeTypeId: 'township-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ny-geneva-alder-w2',
          title: 'Geneva city Council, Ward 2',
          jurisdictionKey: 'census:366904',
          districtKey: 'ward:366904:ward-2',
          officeTypeId: 'city-council',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ny-victor-trustee',
          title: 'Victor village Trustee',
          jurisdictionKey: 'census:366905',
          districtKey: 'census:366905',
          officeTypeId: 'city-council',
          seats: 4,
          placeholder: false,
        },
      ],
    };

    // Town clerk MUST land on town clerk, NEVER on Ontario County Clerk; even if the town lacks
    // an office, a title naming a town must return null rather than falling onto county-clerk.
    expect(
      resolveOffice(
        row('Clerk/Tax Collector Town of Bristol', {
          jurisdiction_text: 'Ontario County',
          election_date: '2025-11-04',
        }),
        ontarioParse,
      ),
    ).toBe('ny-bristol-clerk');
    expect(
      resolveOffice(
        row('Clerk/Tax Collector Town of Naples', {
          jurisdiction_text: 'Ontario County',
          election_date: '2025-11-04',
        }),
        ontarioParse,
      ),
    ).toBeNull();
    // Real County Clerk contest still resolves to Ontario County Clerk.
    expect(
      resolveOffice(
        row('County Clerk', { jurisdiction_text: 'Ontario County', election_date: '2025-11-04' }),
        ontarioParse,
      ),
    ).toBe('ny-ontario-county-clerk');
    expect(
      resolveOffice(
        row('Ontario County Clerk', {
          jurisdiction_text: 'Ontario County',
          election_date: '2025-11-04',
        }),
        ontarioParse,
      ),
    ).toBe('ny-ontario-county-clerk');

    // Ontario 2023 group-heading forms (bare role with town in `district_text` or `jurisdiction_text`).
    expect(
      resolveOffice(
        row('Supervisor (2 Year Term)', {
          district_text: 'Town of Bristol',
          jurisdiction_text: 'Ontario County',
          election_date: '2023-11-07',
        }),
        ontarioParse,
      ),
    ).toBe('ny-bristol-sup');
    expect(
      resolveOffice(
        row('Town Board Member (Vote for 2)', {
          district_text: 'Town of Bristol',
          jurisdiction_text: 'Ontario County',
          election_date: '2023-11-07',
        }),
        ontarioParse,
      ),
    ).toBe('ny-bristol-council');
    expect(
      resolveOffice(
        row('Supt. of Highways', {
          jurisdiction_text: 'Town of Bristol',
          election_date: '2023-11-07',
        }),
        ontarioParse,
      ),
    ).toBe('ny-bristol-hwy');
    expect(
      resolveOffice(
        row('Town Justice (4 Year Term)', {
          district_text: 'Town of Bristol',
          jurisdiction_text: 'Ontario County',
          election_date: '2023-11-07',
        }),
        ontarioParse,
      ),
    ).toBe('ny-bristol-just');

    // Widened local forms: abbreviations, `&` clerk/collector, `Hwy. Supt.`, city ward alderman, village trustee.
    expect(
      resolveOffice(
        row('E. Bloomfield Clerk & Tax Collector (4 Year Term)', {
          jurisdiction_text: 'Ontario County',
          election_date: '2025-11-04',
        }),
        ontarioParse,
      ),
    ).toBe('ny-ebloom-clerk');
    expect(
      resolveOffice(
        row('S. Bristol Hwy. Supt.', {
          jurisdiction_text: 'Ontario County',
          election_date: '2025-11-04',
        }),
        ontarioParse,
      ),
    ).toBe('ny-sbristol-hwy');
    expect(
      resolveOffice(
        row('City of Geneva Alderman Ward 2', {
          jurisdiction_text: 'Ontario County',
          election_date: '2025-11-04',
        }),
        ontarioParse,
      ),
    ).toBe('ny-geneva-alder-w2');
    expect(
      resolveOffice(
        row('Trustee (Vote for 2)', {
          district_text: 'Village of Victor',
          jurisdiction_text: 'Ontario County',
          election_date: '2025-11-04',
        }),
        ontarioParse,
      ),
    ).toBe('ny-victor-trustee');
  });

  it('keeps town clerk/tax collector contests off county clerk while preserving valid county clerk matches', () => {
    const ontarioParse: ParseContext = {
      ...PARSE,
      jurisdictions: [
        ...JURISDICTIONS,
        {
          key: 'census:360690',
          name: 'Ontario County',
          kind: 'county',
          parentKey: 'state:NY',
        },
        {
          key: 'census:360691',
          name: 'Bristol town',
          kind: 'township',
          parentKey: 'census:360690',
        },
      ],
      offices: [
        ...OFFICES,
        {
          slug: 'ny-ontario-county-clerk',
          title: 'Ontario County Clerk',
          jurisdictionKey: 'census:360690',
          districtKey: 'tiger:county:36069',
          officeTypeId: 'county-clerk',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ny-bristol-clerk',
          title: 'Bristol town Clerk',
          jurisdictionKey: 'census:360691',
          districtKey: 'census:360691',
          officeTypeId: 'township-officer',
          seats: 1,
          placeholder: false,
        },
      ],
    };

    expect(
      resolveOffice(
        row('Clerk/Tax Collector Town of Bristol', {
          jurisdiction_text: 'Ontario County',
          election_date: '2025-11-04',
        }),
        ontarioParse,
      ),
    ).toBe('ny-bristol-clerk');

    expect(
      resolveOffice(
        row('Ontario County Clerk', {
          jurisdiction_text: 'Ontario County',
          election_date: '2025-11-04',
        }),
        ontarioParse,
      ),
    ).toBe('ny-ontario-county-clerk');

    expect(
      resolveOffice(
        row('County Clerk', {
          jurisdiction_text: 'Ontario County',
          election_date: '2025-11-04',
        }),
        ontarioParse,
      ),
    ).toBe('ny-ontario-county-clerk');
  });
});
