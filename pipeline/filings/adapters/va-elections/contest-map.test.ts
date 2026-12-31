import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { fixtureFilingRow } from '../../../testing/filings.ts';
import type { ParseContext } from '../../types.ts';
import { vaParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { VA_CONTEST_RULES, isLocalSpecial, resolveOffice } from './contest-map.ts';

/** A row whose office, district and locality texts are given, on the fixture's election date. */
function row(office: string, district: string | null, locality: string | null): AllowedFilingRow {
  return fixtureFilingRow({
    office_text: office,
    district_text: district,
    jurisdiction_text: locality,
    election_date: '2026-11-03',
  });
}

/**
 * One case per rule. The office, district and locality texts are those of the saved list (the
 * fixture's rows, or for a rule the fixture does not exercise, rows of the same saved pages); the
 * statewide, state senate and soil and water rules have no row on the 2026 pages and take the
 * office's title from the context.
 */
const CASES: readonly {
  rule: string;
  office: string;
  district: string | null;
  locality: string | null;
  slug: string;
}[] = [
  {
    rule: 'us-senate',
    office: 'Member, United States Senate',
    district: 'Statewide',
    locality: 'Virginia',
    slug: 'va-virginia-u-s-senator-class-2',
  },
  {
    rule: 'us-house',
    office: 'Member, House of Representatives',
    district: '11th District',
    locality: 'Virginia',
    slug: 'va-virginia-u-s-representative-congressional-district-11',
  },
  {
    rule: 'state-senate',
    office: 'Member, Senate of Virginia',
    district: '1st District',
    locality: 'Virginia',
    slug: 'va-virginia-state-senate-district-1',
  },
  {
    rule: 'state-house',
    office: 'Member, House of Delegates',
    district: '20th District',
    locality: 'Virginia',
    slug: 'va-virginia-state-house-district-20',
  },
  {
    rule: 'statewide',
    office: 'Lieutenant Governor',
    district: null,
    locality: 'Virginia',
    slug: 'va-virginia-lieutenant-governor',
  },
  {
    rule: 'constitutional-officer',
    office: 'Treasurer',
    district: 'Arlington County',
    locality: 'ARLINGTON COUNTY',
    slug: 'va-arlington-county-treasurer',
  },
  {
    rule: 'constitutional-officer',
    office: "Commonwealth's Attorney",
    district: 'Bedford County',
    locality: 'BEDFORD COUNTY',
    slug: 'va-bedford-county-commonwealth-s-attorney',
  },
  {
    rule: 'constitutional-officer',
    office: 'Commissioner of Revenue',
    district: 'Bland County',
    locality: 'BLAND COUNTY',
    slug: 'va-bland-county-commissioner-of-the-revenue',
  },
  {
    rule: 'constitutional-officer',
    office: 'Clerk of Court',
    district: 'Botetourt County',
    locality: 'BOTETOURT COUNTY',
    slug: 'va-botetourt-county-clerk-of-the-circuit-court',
  },
  {
    rule: 'board-of-supervisors',
    office: 'Member Board of Supervisors',
    district: 'Brookland District',
    locality: 'HENRICO COUNTY',
    slug: 'va-henrico-county-supervisor-brookland',
  },
  {
    rule: 'school-board',
    office: 'Member School Board',
    district: 'Arlington County',
    locality: 'ARLINGTON COUNTY',
    slug: 'va-arlington-county-public-schools',
  },
  {
    rule: 'city-council',
    office: 'Member City Council',
    district: 'District 3',
    locality: 'RICHMOND CITY',
    slug: 'va-richmond-city-council-member-district-3',
  },
  {
    rule: 'town-council',
    office: 'Member Town Council',
    district: 'Town of Jarratt',
    locality: 'GREENSVILLE COUNTY',
    slug: 'va-jarratt-town',
  },
  {
    rule: 'mayor',
    office: 'Mayor',
    district: 'Richmond City',
    locality: 'RICHMOND CITY',
    slug: 'va-richmond-city-mayor',
  },
  {
    rule: 'soil-water',
    office: 'Henricopolis Soil and Water Conservation District Director',
    district: null,
    locality: 'HENRICO COUNTY',
    slug: 'va-henricopolis-soil-and-water-conservation-district-director',
  },
];

describe('the Virginia contest map', () => {
  for (const c of CASES) {
    it(`contest map: ${c.rule} (${c.office})`, () => {
      expect(resolveOffice(row(c.office, c.district, c.locality), vaParseContext)).toBe(c.slug);
    });
  }

  it('every rule has a case', () => {
    expect(new Set(CASES.map((c) => c.rule))).toEqual(
      new Set(VA_CONTEST_RULES.map((rule) => rule.id)),
    );
  });

  it('an independent city resolves as a county-equivalent', () => {
    expect(
      resolveOffice(row('Sheriff', 'Galax City, Grayson County', 'GALAX CITY'), vaParseContext),
    ).toBe('va-galax-city-sheriff');
  });

  it('a town named in the office title, and a school division under its county', () => {
    expect(
      resolveOffice(
        row('Member Town Council - Jarratt', null, 'GREENSVILLE COUNTY'),
        vaParseContext,
      ),
    ).toBe('va-jarratt-town');
    expect(
      resolveOffice(
        row('Member Town Council, Port Royal', 'Town of Port Royal', 'CAROLINE COUNTY'),
        vaParseContext,
      ),
    ).toBe('va-port-royal-town');
    // Alleghany County's division is Alleghany Highlands Public Schools.
    expect(
      resolveOffice(row('Member School Board', null, 'ALLEGHANY COUNTY'), vaParseContext),
    ).toBe('va-alleghany-highlands-public-schools');
  });

  it('requires an explicit local special marker in the office title', () => {
    expect(isLocalSpecial('Member Town Council - Special - Jarratt')).toBe(true);
    expect(isLocalSpecial('Member Town Council, Jarratt -Special')).toBe(true);
    expect(isLocalSpecial('Member Board of Supervisors - Special')).toBe(true);
    expect(isLocalSpecial('Member School Board - Special')).toBe(true);
    expect(isLocalSpecial('Member Town Council - Special Place')).toBe(false);
    expect(isLocalSpecial('Special District Director')).toBe(false);
  });

  it('leaves conflicting or duplicate town labels unplaced', () => {
    const filing = row('Member Town Council - Jarratt', 'Town of Port Royal', 'GREENSVILLE COUNTY');
    expect(resolveOffice(filing, vaParseContext)).toBeNull();
    expect(
      resolveOffice(
        { ...filing, district_text: 'Town of Jarratt' },
        {
          ...vaParseContext,
          jurisdictions: [
            ...vaParseContext.jurisdictions,
            { key: 'fixture-town', kind: 'city', name: 'Jarratt town', parentKey: null },
          ],
        },
      ),
    ).toBeNull();
  });

  it('a missing District 1 cannot match District 11 by suffix', () => {
    const district = vaParseContext.offices.find(
      (o) => o.slug === 'va-richmond-city-council-member-district-3',
    );
    if (district === undefined) {
      throw new Error('missing council seat');
    }
    const offices = [
      district,
      { ...district, slug: 'fixture-seat', title: 'Council Member, District 11' },
    ];
    expect(
      resolveOffice(row('Member City Council', 'District 1', 'RICHMOND CITY'), {
        ...vaParseContext,
        offices,
      }),
    ).toBeNull();
  });

  it('two offices match gives null', () => {
    const galax = vaParseContext.offices.find((office) => office.slug === 'va-galax-city-sheriff');
    if (galax === undefined) {
      throw new Error('the context has no Galax sheriff');
    }
    const twice: ParseContext = {
      ...vaParseContext,
      offices: [...vaParseContext.offices, { ...galax, slug: 'zz-fixture-second-sheriff' }],
    };
    expect(resolveOffice(row('Sheriff', 'Galax City', 'GALAX CITY'), twice)).toBeNull();
    // A body of several seats and no seat label that names one.
    expect(
      resolveOffice(
        row('Member Board of Supervisors', 'At Large', 'HENRICO COUNTY'),
        vaParseContext,
      ),
    ).toBeNull();
  });

  it('places historical va-results office captions, bare district numbers, and archived Senate seats', () => {
    expect(
      resolveOffice(
        fixtureFilingRow({
          office_text: 'United States Senate',
          district_text: null,
          jurisdiction_text: null,
          election_date: '2024-11-05',
        }),
        vaParseContext,
      ),
    ).toBe('va-virginia-u-s-senator-class-1');
    expect(resolveOffice(row('U.S. House of Representatives', '11', null), vaParseContext)).toBe(
      'va-virginia-u-s-representative-congressional-district-11',
    );
    expect(resolveOffice(row('State Senate', '1', null), vaParseContext)).toBe(
      'va-virginia-state-senate-district-1',
    );
    expect(resolveOffice(row('House of Delegates', '20', null), vaParseContext)).toBe(
      'va-virginia-state-house-district-20',
    );
    expect(resolveOffice(row('City Council', 'District 3', 'RICHMOND CITY'), vaParseContext)).toBe(
      'va-richmond-city-council-member-district-3',
    );
    expect(
      resolveOffice(row('Town Council', 'Jarratt', 'GREENSVILLE COUNTY'), vaParseContext),
    ).toBe('va-jarratt-town');
    expect(
      resolveOffice(row('School Board', 'Arlington County', 'ARLINGTON COUNTY'), vaParseContext),
    ).toBe('va-arlington-county-public-schools');
    expect(resolveOffice(row('Mayor', 'Richmond City', null), vaParseContext)).toBe(
      'va-richmond-city-mayor',
    );
  });

  it('a row outside the rules, or in a locality with no such office, keeps a null hint', () => {
    expect(
      resolveOffice(row('Recorder', 'Town of Troutdale', 'GRAYSON COUNTY'), vaParseContext),
    ).toBeNull();
    expect(
      resolveOffice(
        row('Chairman Board of Supervisors', 'Frederick County', 'FREDERICK COUNTY'),
        vaParseContext,
      ),
    ).toBeNull();
    expect(
      resolveOffice(row('Sheriff', 'Nowhere County', 'NOWHERE COUNTY'), vaParseContext),
    ).toBeNull();
  });

  it('routes West Point and Colonial Beach town school board filings to their town divisions, never the county board', () => {
    const townSchoolContext: ParseContext = {
      ...vaParseContext,
      jurisdictions: [
        ...vaParseContext.jurisdictions,
        {
          key: 'census:king-william',
          kind: 'county',
          name: 'King William County',
          parentKey: 'state:VA',
        },
        {
          key: 'census:kw-schools',
          kind: 'school_district',
          name: 'King William County Public Schools',
          parentKey: 'census:king-william',
        },
        {
          key: 'census:wp-schools',
          kind: 'school_district',
          name: 'West Point Town Public Schools',
          parentKey: 'census:king-william',
        },
        {
          key: 'census:westmoreland',
          kind: 'county',
          name: 'Westmoreland County',
          parentKey: 'state:VA',
        },
        {
          key: 'census:wm-schools',
          kind: 'school_district',
          name: 'Westmoreland County Public Schools',
          parentKey: 'census:westmoreland',
        },
        {
          key: 'census:cb-schools',
          kind: 'school_district',
          name: 'Colonial Beach Town Public Schools',
          parentKey: 'census:westmoreland',
        },
      ],
      offices: [
        ...vaParseContext.offices,
        {
          slug: 'va-king-william-county-public-schools',
          officeTypeId: 'school-board',
          jurisdictionKey: 'census:kw-schools',
          districtKey: 'tiger:unsd:5100001',
          title: 'King William County Public Schools School Board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'va-west-point-town-public-schools',
          officeTypeId: 'school-board',
          jurisdictionKey: 'census:wp-schools',
          districtKey: 'tiger:unsd:5100002',
          title: 'West Point Town Public Schools School Board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'va-westmoreland-county-public-schools',
          officeTypeId: 'school-board',
          jurisdictionKey: 'census:wm-schools',
          districtKey: 'tiger:unsd:5100003',
          title: 'Westmoreland County Public Schools School Board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'va-colonial-beach-town-public-schools',
          officeTypeId: 'school-board',
          jurisdictionKey: 'census:cb-schools',
          districtKey: 'tiger:unsd:5100004',
          title: 'Colonial Beach Town Public Schools School Board',
          seats: 5,
          placeholder: false,
        },
      ],
    };

    expect(
      resolveOffice(
        row(
          'Member School Board (Town of West Point)',
          'Town of West Point',
          'KING WILLIAM COUNTY',
        ),
        townSchoolContext,
      ),
    ).toBe('va-west-point-town-public-schools');
    expect(
      resolveOffice(
        row(
          'Member School Board (Town of Colonial Beach)',
          'Town of Colonial Beach',
          'WESTMORELAND COUNTY',
        ),
        townSchoolContext,
      ),
    ).toBe('va-colonial-beach-town-public-schools');
    // Ordinary county school board filings still route to the county division.
    expect(
      resolveOffice(
        row('Member School Board', 'King William County', 'KING WILLIAM COUNTY'),
        townSchoolContext,
      ),
    ).toBe('va-king-william-county-public-schools');
  });

  it('resolves constitutional officers when historical results put the locality in district_text with null jurisdiction_text', () => {
    expect(resolveOffice(row('Treasurer', 'Arlington County', null), vaParseContext)).toBe(
      'va-arlington-county-treasurer',
    );
    expect(
      resolveOffice(row("Commonwealth's Attorney", 'Bedford County', null), vaParseContext),
    ).toBe('va-bedford-county-commonwealth-s-attorney');
  });
});
