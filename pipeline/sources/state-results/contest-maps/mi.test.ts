import type { AllowedFilingRow } from '@citizenrun/shared';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadClarityElections } from '../clarity.ts';
import { extractOhMiContestTerm } from '../oh-mi-local-terms.ts';
import { repoRoot } from '../../../stages/shared/repo.ts';
import type { ContestOffice, ParseContext } from '../../../filings/types.ts';
import { resolveOffice } from './mi.ts';

function office(
  officeTypeId: string,
  title: string,
  districtKey = 'tiger:state:26',
): ContestOffice {
  return {
    slug: 'fixture-' + officeTypeId,
    title,
    districtKey,
    officeTypeId,
    jurisdictionKey: 'state:MI',
    placeholder: false,
    seats: null,
  };
}

function context(...offices: ContestOffice[]): ParseContext {
  return {
    state: 'MI',
    today: '2026-12-01',
    checkedAt: '2026-12-01T00:00:00.000Z',
    jurisdictions: [],
    districts: [],
    offices,
    elections: [],
    tracks: [],
    officeholders: [],
  };
}

function row(title: string, district: string | null = null): AllowedFilingRow {
  return {
    name: 'Fixture Candidate',
    first_name: null,
    middle_name: null,
    last_name: null,
    suffix: null,
    office_text: title,
    district_text: district,
    jurisdiction_text: null,
    party: null,
    filed_on: null,
    status: 'filed',
    election_date: '2026-11-03',
    source_url: 'https://example.test/results',
  };
}

describe('Michigan county result placement', () => {
  const cd = office('us-house', 'U.S. Representative, Congressional District 11', 'tiger:cd:2611');
  const senate = office('state-senate', 'State Senator, District 3', 'tiger:sldu:26003');
  const house = office('state-house', 'State Representative, District 101', 'tiger:sldl:26101');
  const congressional = row(
    '11TH DISTRICT REPRESENTATIVE IN CONGRESS 2 YEAR TERM (1) POSITION',
    '11',
  );
  const lower = row(
    '101st District Representative in State Legislature 2 Year Term (1) Position',
    '101',
  );

  it('checks the ordinal and TIGER layer, allowing single-county districts', () => {
    const parse = context(cd, senate, house);
    expect(resolveOffice(congressional, parse)).toBe(cd.slug);
    expect(resolveOffice({ ...lower, jurisdiction_text: 'Fixture County' }, parse)).toBe(
      house.slug,
    );
    expect(
      resolveOffice(row('3RD DISTRICT STATE SENATOR 4 YEAR TERM (1) POSITION', '03'), parse),
    ).toBe(senate.slug);
    expect(
      resolveOffice(
        row('3RD DISTRICT STATE SENATOR PARTIAL TERM ENDING 1/1/2027 (1) POSITION', '03'),
        parse,
      ),
    ).toBe(senate.slug);
    expect(
      resolveOffice(
        row(
          '11TH DISTRICT REPRESENTATIVE IN CONGRESS - PARTIAL TERM ENDING 1/3/2027 (1) POSITION',
          '11',
        ),
        parse,
      ),
    ).toBe(cd.slug);
    expect(
      resolveOffice(
        row(
          '101ST DISTRICT REPRESENTATIVE IN STATE LEGISLATURE PARTIAL TERM ENDING 1/1/2027 (1) POSITION',
          '101',
        ),
        parse,
      ),
    ).toBe(house.slug);
    expect(resolveOffice({ ...lower, district_text: null }, parse)).toBe(house.slug);
    expect(resolveOffice({ ...lower, district_text: '100' }, parse)).toBeNull();
    expect(resolveOffice({ ...lower, district_text: '01A' }, parse)).toBeNull();
    expect(
      resolveOffice(
        { ...congressional, office_text: congressional.office_text.replace('11TH', '11ST') },
        parse,
      ),
    ).toBeNull();
    expect(resolveOffice(lower, context({ ...house, districtKey: 'tiger:sldu:26101' }))).toBeNull();
  });

  it('requires one non-placeholder Michigan office with the exact type, district and title', () => {
    for (const change of [
      { title: 'Other office' },
      { placeholder: true },
      { jurisdictionKey: 'state:MN' },
      { officeTypeId: 'us-house' },
      { districtKey: 'tiger:sldl:27101' },
    ]) {
      expect(resolveOffice(lower, context({ ...house, ...change }))).toBeNull();
    }
    expect(resolveOffice(lower, context(house, { ...house, slug: 'ambiguous' }))).toBeNull();
    expect(resolveOffice(lower, { ...context(house), state: 'MN' })).toBeNull();
    expect(resolveOffice({ ...lower, election_date: '2026-08-04' }, context(house))).toBeNull();
  });

  it('distinguishes a joint ticket and the university boards, refusing partial or local contests', () => {
    const governor = office('governor', 'Governor of Michigan');
    const regent = office('university-regent', 'Regent of the University of Michigan');
    const trustee = {
      ...office('university-regent', 'Trustee of Michigan State University'),
      slug: 'fixture-trustee',
    };
    const board = {
      ...office('university-regent', 'Governor of Wayne State University'),
      slug: 'fixture-board',
    };
    const parse = context(governor, regent, trustee, board);
    expect(
      resolveOffice(row('Governor and Lieutenant Governor 4 Year Term (1) Position'), parse),
    ).toBe(governor.slug);
    for (const seat of [regent, trustee, board]) {
      const contest = row(seat.title + ' 8 Year Terms (2) Positions');
      expect(resolveOffice(contest, parse)).toBe(seat.slug);
      expect(resolveOffice({ ...contest, jurisdiction_text: 'Fixture' }, parse)).toBeNull();
      expect(resolveOffice(row(seat.title + ' 8 Year Term (1) Position'), parse)).toBeNull();
    }
  });

  it('places only the regular senate class and refuses a conflicting election', () => {
    const one = { ...office('us-senate', 'U.S. Senator, Class 1'), slug: 'one' };
    const two = { ...office('us-senate', 'U.S. Senator, Class 2'), slug: 'two' };
    const contest = row('United States Senator 6 Year Term (1) Position');
    const parse = context(one, two);
    expect(resolveOffice(contest, parse)).toBe(two.slug);
    expect(resolveOffice({ ...contest, election_date: '2024-11-05' }, parse)).toBe(one.slug);
    expect(resolveOffice({ ...contest, election_date: '2028-11-07' }, parse)).toBeNull();
    expect(
      resolveOffice(contest, {
        ...parse,
        elections: [
          {
            key: 'fixture',
            officeSlug: one.slug,
            kind: 'special',
            date: contest.election_date,
            party: null,
          },
        ],
      }),
    ).toBeNull();
  });

  it('only matches the statewide full Supreme Court term among judicial contests', () => {
    const seat = office('state-appellate-judge', 'Justice of the Supreme Court');
    const parse = context(seat, office('trial-judge', 'Judge of Probate, Fixture County'));
    expect(resolveOffice(row('Justice of Supreme Court 8 Year Terms (2) Positions'), parse)).toBe(
      seat.slug,
    );
    for (const title of [
      'Justice of Supreme Court - Partial Term Ending 1/1/2027 (1) Position',
      'Fixture County Probate Court Judge of Probate Court Incumbent 6 Year Term (1) Position',
      'Proposal 24-9',
    ]) {
      expect(resolveOffice(row(title), parse)).toBeNull();
    }
  });

  it('resolves Michigan local county, city, township, and school board contests with term qualifiers', () => {
    const parse: ParseContext = {
      ...context(
        {
          slug: 'mi-oakland-comm-1',
          title: 'Oakland County Board of Commissioners, District 1',
          districtKey: 'parent_fallback:census:26125:district-1',
          officeTypeId: 'county-commission',
          jurisdictionKey: 'census:26125',
          placeholder: false,
          seats: 1,
        },
        {
          slug: 'mi-oakland-sheriff',
          title: 'Oakland County Sheriff',
          districtKey: 'census:26125',
          officeTypeId: 'sheriff',
          jurisdictionKey: 'census:26125',
          placeholder: false,
          seats: 1,
        },
        {
          slug: 'mi-ann-arbor-mayor',
          title: 'Mayor of Ann Arbor',
          districtKey: 'census:2603000',
          officeTypeId: 'mayor',
          jurisdictionKey: 'census:2603000',
          placeholder: false,
          seats: 1,
        },
        {
          slug: 'mi-ann-arbor-w1',
          title: 'Ann Arbor City Council, Ward 1',
          districtKey: 'parent_fallback:census:2603000:ward-1',
          officeTypeId: 'city-council',
          jurisdictionKey: 'census:2603000',
          placeholder: false,
          seats: 2,
        },
        {
          slug: 'mi-canton-trustees',
          title: 'Canton Charter Township Board of Trustees',
          districtKey: 'census:2613120',
          officeTypeId: 'town-board',
          jurisdictionKey: 'census:2613120',
          placeholder: false,
          seats: 4,
        },
        {
          slug: 'mi-detroit-school-board',
          title: 'Detroit Public Schools Community District Board of Education',
          districtKey: 'census:2612000',
          officeTypeId: 'school-board',
          jurisdictionKey: 'census:2612000',
          placeholder: false,
          seats: 7,
        },
      ),
      jurisdictions: [
        { key: 'census:26125', kind: 'county', name: 'Oakland County', parentKey: null },
        { key: 'census:2603000', kind: 'city', name: 'Ann Arbor city', parentKey: null },
        {
          key: 'census:2613120',
          kind: 'township',
          name: 'Canton charter township',
          parentKey: null,
        },
        {
          key: 'census:2612000',
          kind: 'school_district',
          name: 'Detroit Public Schools Community District',
          parentKey: null,
        },
      ],
    };

    expect(
      resolveOffice(
        row('OAKLAND COUNTY COMMISSIONER 1ST DISTRICT 2 YEAR TERM (1) POSITION'),
        parse,
      ),
    ).toBe('mi-oakland-comm-1');
    expect(
      resolveOffice(
        {
          ...row('COUNTY SHERIFF 4 YEAR TERM (1) POSITION'),
          jurisdiction_text: 'Oakland County',
        },
        parse,
      ),
    ).toBe('mi-oakland-sheriff');
    expect(resolveOffice(row('CITY OF ANN ARBOR MAYOR 4 YEAR TERM (1) POSITION'), parse)).toBe(
      'mi-ann-arbor-mayor',
    );
    expect(
      resolveOffice(
        row('CITY OF ANN ARBOR COUNCIL MEMBER WARD 1 PARTIAL TERM ENDING 11/20/2026 (1) POSITION'),
        parse,
      ),
    ).toBe('mi-ann-arbor-w1');
    expect(
      resolveOffice(row('CHARTER TOWNSHIP OF CANTON TRUSTEE 4 YEAR TERM (4) POSITIONS'), parse),
    ).toBe('mi-canton-trustees');
    expect(
      resolveOffice(
        row(
          'DETROIT PUBLIC SCHOOLS COMMUNITY DISTRICT BOARD MEMBER 6 YEAR TERMS (2) POSITIONS FILES IN WAYNE COUNTY',
        ),
        parse,
      ),
    ).toBe('mi-detroit-school-board');
    // Millages and proposals are refused even with matching unit names.
    expect(resolveOffice(row('CITY OF ANN ARBOR OPERATING MILLAGE 4 YEAR TERM'), parse)).toBeNull();
  });

  it('resolves Michigan Dominion SOVC and Marquette archive school, city, and village titles', () => {
    const parse: ParseContext = {
      ...context(
        {
          slug: 'mi-alpena-schools',
          title: 'Alpena Public Schools Board of Education',
          districtKey: 'census:2602370',
          officeTypeId: 'school-board',
          jurisdictionKey: 'census:2602370',
          placeholder: false,
          seats: 7,
        },
        {
          slug: 'mi-cadillac-schools',
          title: 'Cadillac Area Public Schools Board of Education',
          districtKey: 'census:2607260',
          officeTypeId: 'school-board',
          jurisdictionKey: 'census:2607260',
          placeholder: false,
          seats: 7,
        },
        {
          slug: 'mi-marquette-schools',
          title: 'Marquette Area Public Schools Board of Education',
          districtKey: 'census:2622710',
          officeTypeId: 'school-board',
          jurisdictionKey: 'census:2622710',
          placeholder: false,
          seats: 7,
        },
        {
          slug: 'mi-shelby-village-trustee',
          title: 'Shelby Village Council',
          districtKey: 'census:2673120',
          officeTypeId: 'city-council',
          jurisdictionKey: 'census:2673120',
          placeholder: false,
          seats: 6,
        },
        {
          slug: 'mi-alpena-mayor',
          title: 'Mayor of Alpena',
          districtKey: 'census:2601740',
          officeTypeId: 'mayor',
          jurisdictionKey: 'census:2601740',
          placeholder: false,
          seats: 1,
        },
      ),
      jurisdictions: [
        {
          key: 'census:2602370',
          kind: 'school_district',
          name: 'Alpena Public Schools',
          parentKey: null,
        },
        {
          key: 'census:2607260',
          kind: 'school_district',
          name: 'Cadillac Area Public Schools',
          parentKey: null,
        },
        {
          key: 'census:2622710',
          kind: 'school_district',
          name: 'Marquette Area Public Schools',
          parentKey: null,
        },
        { key: 'census:2673120', kind: 'city', name: 'Shelby village', parentKey: null },
        { key: 'census:2601740', kind: 'city', name: 'Alpena city', parentKey: null },
      ],
    };

    expect(
      resolveOffice(
        row('Local School District Board Member for Alpena Public Schools 6 Year Term'),
        parse,
      ),
    ).toBe('mi-alpena-schools');
    expect(resolveOffice(row('Sch Bd Member for Alpena Public Schools Partial Term'), parse)).toBe(
      'mi-alpena-schools',
    );
    expect(resolveOffice(row('Board Member School District of the City of Cadillac'), parse)).toBe(
      'mi-cadillac-schools',
    );
    expect(resolveOffice(row('Cadillac Area Public Schools Brd. Mem.'), parse)).toBe(
      'mi-cadillac-schools',
    );
    expect(resolveOffice(row('School Board Member', 'Marquette Area Public Schools'), parse)).toBe(
      'mi-marquette-schools',
    );
    expect(resolveOffice(row('Village Trustee for Village of Shelby'), parse)).toBe(
      'mi-shelby-village-trustee',
    );
    expect(resolveOffice(row('Mayor City of Alpena'), parse)).toBe('mi-alpena-mayor');
  });

  it('prevents cross-county bleed and disambiguates namesake townships using reporting county', () => {
    const parse: ParseContext = {
      ...context(
        {
          slug: 'mi-wexford-liberty-clerk',
          title: 'Liberty Township Clerk',
          districtKey: 'census:2647340',
          officeTypeId: 'city-officer',
          jurisdictionKey: 'census:2647340',
          placeholder: false,
          seats: 1,
        },
        {
          slug: 'mi-jackson-liberty-clerk',
          title: 'Liberty Township Clerk',
          districtKey: 'census:2647320',
          officeTypeId: 'city-officer',
          jurisdictionKey: 'census:2647320',
          placeholder: false,
          seats: 1,
        },
        {
          slug: 'mi-alpena-city-council',
          title: 'Alpena City Council',
          districtKey: 'census:2601740',
          officeTypeId: 'city-council',
          jurisdictionKey: 'census:2601740',
          placeholder: false,
          seats: 4,
        },
        {
          slug: 'mi-hart-schools',
          title: 'Hart Public School District Board of Education',
          districtKey: 'census:2617640',
          officeTypeId: 'school-board',
          jurisdictionKey: 'census:2617640',
          placeholder: false,
          seats: 7,
        },
        {
          slug: 'mi-detroit-mayor',
          title: 'Mayor of Detroit',
          districtKey: 'census:2622000',
          officeTypeId: 'mayor',
          jurisdictionKey: 'census:2622000',
          placeholder: false,
          seats: 1,
        },
        {
          slug: 'mi-detroit-council-d1',
          title: 'Detroit City Council, District 1',
          districtKey: 'parent_fallback:census:2622000:district-1',
          officeTypeId: 'city-council',
          jurisdictionKey: 'census:2622000',
          placeholder: false,
          seats: 1,
        },
      ),
      jurisdictions: [
        { key: 'census:26165', kind: 'county', name: 'Wexford County', parentKey: null },
        { key: 'census:26075', kind: 'county', name: 'Jackson County', parentKey: null },
        { key: 'census:26007', kind: 'county', name: 'Alpena County', parentKey: null },
        { key: 'census:26127', kind: 'county', name: 'Oceana County', parentKey: null },
        { key: 'census:26163', kind: 'county', name: 'Wayne County', parentKey: null },
        {
          key: 'census:2647340',
          kind: 'township',
          name: 'Liberty township',
          parentKey: 'census:26165',
        },
        {
          key: 'census:2647320',
          kind: 'township',
          name: 'Liberty township',
          parentKey: 'census:26075',
        },
        {
          key: 'census:2601740',
          kind: 'city',
          name: 'Alpena city',
          parentKey: 'census:26007',
        },
        {
          key: 'census:2617640',
          kind: 'school_district',
          name: 'Hart Public School District',
          parentKey: 'census:26127',
        },
        {
          key: 'census:2622000',
          kind: 'city',
          name: 'Detroit city',
          parentKey: 'census:26163',
        },
      ],
    };

    // Disambiguates namesake townships strictly by reporting county.
    expect(
      resolveOffice(
        {
          ...row('Liberty Township Clerk Partial Term Ending 12/01/2028'),
          jurisdiction_text: 'Wexford County',
        },
        parse,
      ),
    ).toBe('mi-wexford-liberty-clerk');
    expect(
      resolveOffice(
        { ...row('Liberty Township Clerk'), jurisdiction_text: 'Jackson County' },
        parse,
      ),
    ).toBe('mi-jackson-liberty-clerk');
    // Without reporting county, ambiguous namesake townships stay null.
    expect(resolveOffice(row('Liberty Township Clerk'), parse)).toBeNull();
    // Out-of-county unit is refused (zero cross-county bleed).
    expect(
      resolveOffice(
        { ...row('City Council Member for City of Alpena'), jurisdiction_text: 'Wexford County' },
        parse,
      ),
    ).toBeNull();
    // Oceana short term qualifier ("4 Yr") and Detroit odd-year dash-separated municipal titles.
    expect(
      resolveOffice(
        { ...row('Hart School Board Member 4 Yr'), jurisdiction_text: 'Oceana County' },
        parse,
      ),
    ).toBe('mi-hart-schools');
    expect(
      resolveOffice(
        {
          ...row('Mayor - City of Detroit'),
          election_date: '2025-11-04',
          jurisdiction_text: 'Wayne County',
        },
        parse,
      ),
    ).toBe('mi-detroit-mayor');
    expect(
      resolveOffice(
        {
          ...row('City Council - Detroit District 1'),
          election_date: '2025-11-04',
          jurisdiction_text: 'Wayne County',
        },
        parse,
      ),
    ).toBe('mi-detroit-council-d1');
  });

  it('resolves abbreviated Twp. and reversed Michigan township titles', () => {
    const parse: ParseContext = {
      ...context(
        {
          slug: 'mi-canton-clerk',
          title: 'Canton charter township Clerk',
          districtKey: 'tiger:cousub:2616313120',
          officeTypeId: 'city-officer',
          jurisdictionKey: 'census:2613120',
          placeholder: false,
          seats: 1,
        },
        {
          slug: 'mi-canton-supervisor',
          title: 'Canton charter township Supervisor',
          districtKey: 'tiger:cousub:2616313120',
          officeTypeId: 'town-executive',
          jurisdictionKey: 'census:2613120',
          placeholder: false,
          seats: 1,
        },
        {
          slug: 'mi-canton-trustee',
          title: 'Canton charter township Trustee',
          districtKey: 'tiger:cousub:2616313120',
          officeTypeId: 'town-board',
          jurisdictionKey: 'census:2613120',
          placeholder: false,
          seats: 4,
        },
      ),
      jurisdictions: [
        {
          key: 'census:2613120',
          kind: 'township',
          name: 'Canton charter township',
          parentKey: null,
        },
      ],
    };

    expect(resolveOffice(row('Township Clerk for Canton Twp'), parse)).toBe('mi-canton-clerk');
    expect(resolveOffice(row('Canton Twp. Supervisor 4 Year Term'), parse)).toBe(
      'mi-canton-supervisor',
    );
    expect(resolveOffice(row('Township Trustee for Canton Charter Twp.'), parse)).toBe(
      'mi-canton-trustee',
    );
  });

  it('resolves Village of Howard City, McBride, and Pierson officers including full and short terms', () => {
    const parse: ParseContext = {
      ...context(
        {
          slug: 'mi-howard-city-president',
          title: 'Howard City Village President',
          districtKey: 'census:2639560',
          officeTypeId: 'mayor',
          jurisdictionKey: 'census:2639560',
          placeholder: false,
          seats: 1,
        },
        {
          slug: 'mi-howard-city-trustee',
          title: 'Howard City Village Council',
          districtKey: 'census:2639560',
          officeTypeId: 'city-council',
          jurisdictionKey: 'census:2639560',
          placeholder: false,
          seats: 6,
        },
        {
          slug: 'mi-mcbride-clerk',
          title: 'McBride Village Clerk',
          districtKey: 'census:2650080',
          officeTypeId: 'city-officer',
          jurisdictionKey: 'census:2650080',
          placeholder: false,
          seats: 1,
        },
        {
          slug: 'mi-mcbride-treasurer',
          title: 'McBride Village Treasurer',
          districtKey: 'census:2650080',
          officeTypeId: 'city-officer',
          jurisdictionKey: 'census:2650080',
          placeholder: false,
          seats: 1,
        },
        {
          slug: 'mi-pierson-trustee',
          title: 'Pierson Village Council',
          districtKey: 'census:2664020',
          officeTypeId: 'city-council',
          jurisdictionKey: 'census:2664020',
          placeholder: false,
          seats: 6,
        },
      ),
      jurisdictions: [
        { key: 'census:26117', kind: 'county', name: 'Montcalm County', parentKey: null },
        {
          key: 'census:2639560',
          kind: 'city',
          name: 'Howard City village',
          parentKey: 'census:26117',
        },
        { key: 'census:2650080', kind: 'city', name: 'McBride village', parentKey: 'census:26117' },
        { key: 'census:2664020', kind: 'city', name: 'Pierson village', parentKey: 'census:26117' },
      ],
    };

    const countyRow = (officeText: string) => ({
      ...row(officeText),
      jurisdiction_text: 'Montcalm County',
    });

    expect(resolveOffice(countyRow('Village of Howard City President'), parse)).toBe(
      'mi-howard-city-president',
    );
    expect(resolveOffice(countyRow('Village of Howard City Trustee 4 Year Term'), parse)).toBe(
      'mi-howard-city-trustee',
    );
    expect(resolveOffice(countyRow('Village of McBride Clerk'), parse)).toBe('mi-mcbride-clerk');
    expect(resolveOffice(countyRow('Treasurer, Village of McBride'), parse)).toBe(
      'mi-mcbride-treasurer',
    );
    expect(
      resolveOffice(countyRow('Village of Pierson Trustee 4 Year Term (2) Positions'), parse),
    ).toBe('mi-pierson-trustee');
    expect(
      resolveOffice(
        countyRow('Village of Pierson Trustee 2 Year Partial Term (4) Positions'),
        parse,
      ),
    ).toBe('mi-pierson-trustee');

    // Verify full (2 seats, 4 years) and short/partial (4 seats, 2 years) term extraction for Pierson.
    expect(
      extractOhMiContestTerm('Village of Pierson Trustee 4 Year Term (2) Positions'),
    ).toMatchObject({ kind: 'full', years: 4, positions: 2 });
    expect(
      extractOhMiContestTerm('Village of Pierson Trustee 2 Year Partial Term (4) Positions'),
    ).toMatchObject({ kind: 'short', years: 2, positions: 4 });
  });

  it('registers all 17 Michigan Enhanced Voting counties and cities in clarity-elections.yaml', async () => {
    const entries = await loadClarityElections(join(repoRoot(), 'data'));
    const miUrls = new Set(entries.filter((e) => e.state === 'MI').map((e) => e.site_url));
    const expectedTenants = [
      'berrien-county-mi',
      'branch-county-mi',
      'cass-county-mi',
      'city-detroit-mi',
      'clare-county-mi',
      'delta-county-mi',
      'gratiot-county-mi',
      'ingham-county-mi',
      'iosco-county-mi',
      'isabella-county-mi',
      'lake-county-mi',
      'leelanau-county-mi',
      'midland-county-mi',
      'newaygo-county-mi',
      'osceola-county-mi',
      'shiawassee-county-mi',
      'van-buren-county-mi',
    ];
    for (const tenant of expectedTenants) {
      const hasTenant = [...miUrls].some((url) => url.includes(`/results/public/${tenant}/`));
      expect(hasTenant, tenant).toBe(true);
    }
    // Check specific newly added 2024/2026 elections are registered without raw duplicate lines.
    expect(
      miUrls.has(
        'https://app.enhancedvoting.com/results/public/berrien-county-mi/elections/NovemberGeneral11052024',
      ),
    ).toBe(true);
    expect(
      miUrls.has(
        'https://app.enhancedvoting.com/results/public/city-detroit-mi/elections/_20261027152933',
      ),
    ).toBe(true);
    const rawText = readFileSync(join(repoRoot(), 'data', 'clarity-elections.yaml'), 'utf8');
    expect(rawText).toContain('iosco-county-mi/elections/NovemberGeneral2026');
  });

  it('binds Michigan county road commission contests cleanly and NEVER falls back to Register of Deeds, Drain Commissioner, or Surveyor', () => {
    const algerCounty = {
      key: 'census:26003',
      kind: 'county' as const,
      name: 'Alger County',
      parentKey: null,
    };
    const menomineeCounty = {
      key: 'census:26109',
      kind: 'county' as const,
      name: 'Menominee County',
      parentKey: null,
    };
    const deeds: ContestOffice = {
      slug: 'mi-alger-register-of-deeds',
      title: 'Alger County Register of Deeds',
      districtKey: 'tiger:county:26003',
      officeTypeId: 'county-row-other',
      jurisdictionKey: 'census:26003',
      placeholder: false,
      seats: 1,
    };
    const drain: ContestOffice = {
      slug: 'mi-alger-drain-commissioner',
      title: 'Alger County Drain Commissioner',
      districtKey: 'tiger:county:26003',
      officeTypeId: 'county-row-other',
      jurisdictionKey: 'census:26003',
      placeholder: false,
      seats: 1,
    };
    const surveyor: ContestOffice = {
      slug: 'mi-alger-surveyor',
      title: 'Alger County Surveyor',
      districtKey: 'tiger:county:26003',
      officeTypeId: 'county-row-other',
      jurisdictionKey: 'census:26003',
      placeholder: false,
      seats: 1,
    };
    const road: ContestOffice = {
      slug: 'mi-alger-road-commissioner',
      title: 'Alger County Road Commissioner',
      districtKey: 'tiger:county:26003',
      officeTypeId: 'county-row-other',
      jurisdictionKey: 'census:26003',
      placeholder: false,
      seats: 3,
    };

    const roadRow = {
      ...row('Road Commissioner 6 Year Term (1) Position'),
      jurisdiction_text: 'Alger County',
    };
    const countyRoadRow = {
      ...row('County Road Commissioner 6 Year Term (1) Position'),
      jurisdiction_text: 'Alger County',
    };
    const prefixedRoadRow = {
      ...row('Alger County Road Commissioner Partial Term Ending 12/31/2028 (1) Position'),
      jurisdiction_text: 'Alger County',
    };

    // 1. All three non-road roles, no calendar, no road seat -> abstain (null).
    expect(
      resolveOffice(roadRow, {
        ...context(deeds, drain, surveyor),
        jurisdictions: [algerCounty, menomineeCounty],
      }),
    ).toBeNull();

    // 2. Only Register of Deeds remains -> MUST NEVER fall back to Register of Deeds!
    expect(
      resolveOffice(roadRow, {
        ...context(deeds),
        jurisdictions: [algerCounty],
      }),
    ).toBeNull();

    // 3. All three non-road roles present and ONLY Register of Deeds / Drain / Surveyor has a dated election -> MUST NEVER cross-bind!
    for (const datedSlug of [deeds.slug, drain.slug, surveyor.slug]) {
      expect(
        resolveOffice(roadRow, {
          ...context(deeds, drain, surveyor),
          jurisdictions: [algerCounty],
          elections: [
            {
              key: `elec-${datedSlug}`,
              officeSlug: datedSlug,
              kind: 'general',
              date: '2026-11-03',
              party: null,
            },
          ],
        }),
        datedSlug,
      ).toBeNull();
    }

    // 4. All three non-road roles + Road Commissioner (same broad office_type_id) -> binds cleanly to Road Commissioner!
    const fullCtx: ParseContext = {
      ...context(deeds, drain, surveyor, road),
      jurisdictions: [algerCounty, menomineeCounty],
    };
    expect(resolveOffice(roadRow, fullCtx)).toBe(road.slug);
    expect(resolveOffice(countyRoadRow, fullCtx)).toBe(road.slug);
    expect(resolveOffice(prefixedRoadRow, fullCtx)).toBe(road.slug);
    expect(
      resolveOffice(
        { ...row('Board of County Road Commissioners'), jurisdiction_text: 'Alger County' },
        fullCtx,
      ),
    ).toBe(road.slug);

    // 5. Conflicting county prefix is a hard hold (returns null).
    expect(
      resolveOffice(
        { ...row('Menominee County Road Commissioner'), jurisdiction_text: 'Alger County' },
        fullCtx,
      ),
    ).toBeNull();

    // 6. Road millage and highway staff are rejected.
    expect(
      resolveOffice(
        { ...row('Alger County Road Millage'), jurisdiction_text: 'Alger County' },
        fullCtx,
      ),
    ).toBeNull();
    expect(
      resolveOffice(
        { ...row('Alger County Road Manager'), jurisdiction_text: 'Alger County' },
        fullCtx,
      ),
    ).toBeNull();

    // 7. Ambiguous duplicate road commission offices on the same county without unique date -> abstain.
    const roadSeat2: ContestOffice = {
      ...road,
      slug: 'mi-alger-road-commissioner-partial',
      title: 'Alger County Road Commissioner',
    };
    expect(
      resolveOffice(roadRow, {
        ...context(deeds, road, roadSeat2),
        jurisdictions: [algerCounty],
      }),
    ).toBeNull();

    // 8. Register of Deeds, Drain Commissioner, and Surveyor each bind strictly to their own role.
    expect(
      resolveOffice({ ...row('Register of Deeds'), jurisdiction_text: 'Alger County' }, fullCtx),
    ).toBe(deeds.slug);
    expect(
      resolveOffice({ ...row('Drain Commissioner'), jurisdiction_text: 'Alger County' }, fullCtx),
    ).toBe(drain.slug);
    expect(
      resolveOffice({ ...row('County Surveyor'), jurisdiction_text: 'Alger County' }, fullCtx),
    ).toBe(surveyor.slug);
  });
});
