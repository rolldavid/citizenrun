import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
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
});
