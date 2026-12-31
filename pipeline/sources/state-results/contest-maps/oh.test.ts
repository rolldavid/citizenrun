import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { resolveOffice } from './oh.ts';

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
    source_url: 'https://www.ohiosos.gov/elections/election-results-and-data/',
    ...overrides,
  };
}

const JURISDICTIONS: readonly ContestJurisdiction[] = [
  { key: 'state:OH', kind: 'state', name: 'Ohio', parentKey: null },
  { key: 'census:390001', kind: 'county', name: 'Franklin County', parentKey: null },
  { key: 'census:390002', kind: 'county', name: 'Cuyahoga County', parentKey: null },
  { key: 'census:390003', kind: 'county', name: 'Summit County', parentKey: null },
  { key: 'census:390004', kind: 'county', name: 'Hamilton County', parentKey: null },
  { key: 'census:390005', kind: 'county', name: 'Jefferson County', parentKey: null },
  { key: 'census:390100', kind: 'city', name: 'Columbus city', parentKey: null },
  { key: 'census:390101', kind: 'city', name: 'Cleveland city', parentKey: null },
  { key: 'census:390102', kind: 'city', name: 'Minerva village', parentKey: null },
  { key: 'census:390103', kind: 'city', name: 'Bucyrus city', parentKey: null },
  { key: 'census:390104', kind: 'city', name: 'Geneva-on-the-Lake village', parentKey: null },
  { key: 'census:390200', kind: 'township', name: 'Bath township', parentKey: null },
  { key: 'census:390201', kind: 'township', name: 'Cherry Valley township', parentKey: null },
  { key: 'census:390202', kind: 'township', name: 'Texas township', parentKey: null },
  {
    key: 'census:390300',
    kind: 'school_district',
    name: 'Batavia Local School District',
    parentKey: null,
  },
  {
    key: 'census:390301',
    kind: 'school_district',
    name: 'Upper Sandusky Exempted Village School District',
    parentKey: null,
  },
  {
    key: 'census:390302',
    kind: 'school_district',
    name: 'Wynford Local School District',
    parentKey: null,
  },
];

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'oh-us-sen-c1',
    title: 'U.S. Senator, Class 1',
    jurisdictionKey: 'state:OH',
    districtKey: 'tiger:state:39',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'oh-us-sen-c3',
    title: 'U.S. Senator, Class 3',
    jurisdictionKey: 'state:OH',
    districtKey: 'tiger:state:39',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'oh-cd-3',
    title: 'U.S. Representative, Ohio District 3',
    jurisdictionKey: 'state:OH',
    districtKey: 'tiger:cd:3903',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'oh-gov',
    title: 'Governor of Ohio',
    jurisdictionKey: 'state:OH',
    districtKey: 'tiger:state:39',
    officeTypeId: 'governor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'oh-sos',
    title: 'Ohio Secretary of State',
    jurisdictionKey: 'state:OH',
    districtKey: 'tiger:state:39',
    officeTypeId: 'secretary-of-state',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'oh-ag',
    title: 'Ohio Attorney General',
    jurisdictionKey: 'state:OH',
    districtKey: 'tiger:state:39',
    officeTypeId: 'attorney-general',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'oh-treas',
    title: 'Ohio Treasurer of State',
    jurisdictionKey: 'state:OH',
    districtKey: 'tiger:state:39',
    officeTypeId: 'state-treasurer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'oh-aud',
    title: 'Ohio Auditor of State',
    jurisdictionKey: 'state:OH',
    districtKey: 'tiger:state:39',
    officeTypeId: 'statewide-executive-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'oh-sen-15',
    title: 'State Senator, District 15',
    jurisdictionKey: 'state:OH',
    districtKey: 'tiger:sldu:39015',
    officeTypeId: 'state-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'oh-rep-24',
    title: 'State Representative, District 24',
    jurisdictionKey: 'state:OH',
    districtKey: 'tiger:sldl:39024',
    officeTypeId: 'state-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'oh-sc-chief',
    title: 'Chief Justice of the Supreme Court of Ohio',
    jurisdictionKey: 'state:OH',
    districtKey: 'tiger:state:39',
    officeTypeId: 'state-appellate-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'oh-sc-j',
    title: 'Justice of the Supreme Court of Ohio',
    jurisdictionKey: 'state:OH',
    districtKey: 'tiger:state:39',
    officeTypeId: 'state-appellate-judge',
    seats: 6,
    placeholder: false,
  },
  {
    slug: 'oh-coa-10',
    title: 'Judge of the Tenth District Court of Appeals',
    jurisdictionKey: 'state:OH',
    districtKey: 'county_union:OH:tenth-appellate-district',
    officeTypeId: 'state-appellate-judge',
    seats: 8,
    placeholder: false,
  },
  {
    slug: 'oh-frk-cp-gen',
    title: 'Franklin County Court of Common Pleas, General Division Judge',
    jurisdictionKey: 'census:390001',
    districtKey: 'census:390001',
    officeTypeId: 'trial-judge',
    seats: 17,
    placeholder: false,
  },
  {
    slug: 'oh-frk-cp-dr',
    title: 'Franklin County Court of Common Pleas, Domestic Relations Division Judge',
    jurisdictionKey: 'census:390001',
    districtKey: 'census:390001',
    officeTypeId: 'trial-judge',
    seats: 7,
    placeholder: false,
  },
  {
    slug: 'oh-frk-comm',
    title: 'Franklin County Board of Commissioners',
    jurisdictionKey: 'census:390001',
    districtKey: 'census:390001',
    officeTypeId: 'county-commission',
    seats: 3,
    placeholder: false,
  },
  {
    slug: 'oh-frk-pa',
    title: 'Franklin County Prosecuting Attorney',
    jurisdictionKey: 'census:390001',
    districtKey: 'census:390001',
    officeTypeId: 'district-attorney',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'oh-cuy-exec',
    title: 'Cuyahoga County Executive',
    jurisdictionKey: 'census:390002',
    districtKey: 'census:390002',
    officeTypeId: 'county-executive',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'oh-cuy-c7',
    title: 'Cuyahoga County Council, District 7',
    jurisdictionKey: 'census:390002',
    districtKey: 'parent_fallback:census:390002:district-7',
    officeTypeId: 'county-commission',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'oh-sum-fo',
    title: 'Summit County Fiscal Officer',
    jurisdictionKey: 'census:390003',
    districtKey: 'census:390003',
    officeTypeId: 'county-treasurer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'oh-cuy-cp-juv',
    title: 'Cuyahoga County Court of Common Pleas, Juvenile Court Division Judge',
    jurisdictionKey: 'census:390002',
    districtKey: 'census:390002',
    officeTypeId: 'trial-judge',
    seats: 6,
    placeholder: false,
  },
  {
    slug: 'oh-ham-cp-drug',
    title: 'Hamilton County Court of Common Pleas Drug Court Judge',
    jurisdictionKey: 'census:390004',
    districtKey: 'census:390004',
    officeTypeId: 'trial-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'oh-jef-cc',
    title: 'Jefferson County County Court Judge',
    jurisdictionKey: 'census:390005',
    districtKey: 'census:390005',
    officeTypeId: 'trial-judge',
    seats: 3,
    placeholder: false,
  },
  {
    slug: 'oh-col-mayor',
    title: 'Columbus city Mayor',
    jurisdictionKey: 'census:390100',
    districtKey: 'census:390100',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'oh-col-d4',
    title: 'Columbus city Council, District 4',
    jurisdictionKey: 'census:390100',
    districtKey: 'parent_fallback:census:390100:district-4',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'oh-clev-w11',
    title: 'Cleveland city Council, Ward 11',
    jurisdictionKey: 'census:390101',
    districtKey: 'parent_fallback:census:390101:ward-11',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'oh-minerva-mayor',
    title: 'Minerva village Mayor',
    jurisdictionKey: 'census:390102',
    districtKey: 'census:390102',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'oh-minerva-council',
    title: 'Minerva village Council',
    jurisdictionKey: 'census:390102',
    districtKey: 'census:390102',
    officeTypeId: 'city-council',
    seats: 6,
    placeholder: false,
  },
  {
    slug: 'oh-bath-twp-trustee',
    title: 'Bath township Board of Trustees',
    jurisdictionKey: 'census:390200',
    districtKey: 'census:390200',
    officeTypeId: 'township-board',
    seats: 3,
    placeholder: false,
  },
  {
    slug: 'oh-bath-twp-fo',
    title: 'Bath township Fiscal Officer',
    jurisdictionKey: 'census:390200',
    districtKey: 'census:390200',
    officeTypeId: 'township-officer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'oh-bucyrus-pres',
    title: 'Bucyrus city President of Council',
    jurisdictionKey: 'census:390103',
    districtKey: 'census:390103',
    officeTypeId: 'city-officer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'oh-bucyrus-aud',
    title: 'Bucyrus city Auditor',
    jurisdictionKey: 'census:390103',
    districtKey: 'census:390103',
    officeTypeId: 'city-officer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'oh-bucyrus-treas',
    title: 'Bucyrus city Treasurer',
    jurisdictionKey: 'census:390103',
    districtKey: 'census:390103',
    officeTypeId: 'city-officer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'oh-bucyrus-law',
    title: 'Bucyrus city Director of Law',
    jurisdictionKey: 'census:390103',
    districtKey: 'census:390103',
    officeTypeId: 'city-officer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'oh-bucyrus-w1',
    title: 'Bucyrus city Council, Ward 1',
    jurisdictionKey: 'census:390103',
    districtKey: 'parent_fallback:census:390103:ward-1',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'oh-bucyrus-al',
    title: 'Bucyrus city Council, At Large',
    jurisdictionKey: 'census:390103',
    districtKey: 'census:390103',
    officeTypeId: 'city-council',
    seats: 3,
    placeholder: false,
  },
  {
    slug: 'oh-gotl-council',
    title: 'Geneva-on-the-Lake village Council',
    jurisdictionKey: 'census:390104',
    districtKey: 'census:390104',
    officeTypeId: 'city-council',
    seats: 6,
    placeholder: false,
  },
  {
    slug: 'oh-minerva-clerk',
    title: 'Minerva village Clerk',
    jurisdictionKey: 'census:390102',
    districtKey: 'census:390102',
    officeTypeId: 'city-officer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'oh-cherry-valley-fo',
    title: 'Cherry Valley township Fiscal Officer',
    jurisdictionKey: 'census:390201',
    districtKey: 'census:390201',
    officeTypeId: 'township-officer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'oh-texas-twp-trustee',
    title: 'Texas township Board of Trustees',
    jurisdictionKey: 'census:390202',
    districtKey: 'census:390202',
    officeTypeId: 'township-board',
    seats: 3,
    placeholder: false,
  },
  {
    slug: 'oh-batavia-lsd-boe',
    title: 'Batavia Local School District Board of Education',
    jurisdictionKey: 'census:390300',
    districtKey: 'census:390300',
    officeTypeId: 'school-board',
    seats: 5,
    placeholder: false,
  },
  {
    slug: 'oh-upper-sandusky-evsd-boe',
    title: 'Upper Sandusky Exempted Village School District Board of Education',
    jurisdictionKey: 'census:390301',
    districtKey: 'census:390301',
    officeTypeId: 'school-board',
    seats: 5,
    placeholder: false,
  },
  {
    slug: 'oh-wynford-lsd-boe',
    title: 'Wynford Local School District Board of Education',
    jurisdictionKey: 'census:390302',
    districtKey: 'census:390302',
    officeTypeId: 'school-board',
    seats: 5,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  today: '2026-12-20',
  checkedAt: '2026-12-20T00:00:00Z',
  state: 'OH',
  jurisdictions: JURISDICTIONS,
  districts: [],
  offices: OFFICES,
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('OH results contest map', () => {
  it('resolves federal, statewide, legislative, and appellate judicial contests with Ohio term-commencing suffixes', () => {
    expect(resolveOffice(row('For U.S. Senator'), PARSE)).toBe('oh-us-sen-c1');
    expect(
      resolveOffice(row('United States Senator', { election_date: '2022-11-08' }), PARSE),
    ).toBe('oh-us-sen-c3');
    expect(resolveOffice(row('Representative to Congress District 3 (DEM)'), PARSE)).toBe(
      'oh-cd-3',
    );
    expect(resolveOffice(row('Governor and Lieutenant Governor'), PARSE)).toBe('oh-gov');
    expect(resolveOffice(row('Secretary of State'), PARSE)).toBe('oh-sos');
    expect(resolveOffice(row('Attorney General'), PARSE)).toBe('oh-ag');
    expect(resolveOffice(row('Treasurer of State'), PARSE)).toBe('oh-treas');
    expect(resolveOffice(row('Auditor of State'), PARSE)).toBe('oh-aud');
    expect(resolveOffice(row('State Senator District 15'), PARSE)).toBe('oh-sen-15');
    expect(resolveOffice(row('State Representative District 24'), PARSE)).toBe('oh-rep-24');
    expect(
      resolveOffice(
        row('Chief Justice of the Supreme Court Full Term Commencing 01/01/2023'),
        PARSE,
      ),
    ).toBe('oh-sc-chief');
    expect(
      resolveOffice(row('Justice of the Supreme Court Unexpired Term Ending 12/31/2026'), PARSE),
    ).toBe('oh-sc-j');
    expect(
      resolveOffice(
        row('Judge of the 10th District Court of Appeals Full Term Commencing 02/09/2025'),
        PARSE,
      ),
    ).toBe('oh-coa-10');
  });

  it('resolves Common Pleas divisions, county charter/row officers, and city offices', () => {
    expect(
      resolveOffice(
        row(
          'Franklin County Court of Common Pleas General Division Judge Term Commencing 01/03/2025',
        ),
        PARSE,
      ),
    ).toBe('oh-frk-cp-gen');
    expect(
      resolveOffice(
        row('Franklin County Court of Common Pleas Domestic Relations Division Judge'),
        PARSE,
      ),
    ).toBe('oh-frk-cp-dr');
    expect(
      resolveOffice(
        row('County Commissioner Term Commencing 01/02/2025', {
          jurisdiction_text: 'Franklin County',
        }),
        PARSE,
      ),
    ).toBe('oh-frk-comm');
    expect(
      resolveOffice(row('Prosecuting Attorney', { jurisdiction_text: 'Franklin County' }), PARSE),
    ).toBe('oh-frk-pa');
    expect(resolveOffice(row('Cuyahoga County Executive'), PARSE)).toBe('oh-cuy-exec');
    expect(resolveOffice(row('Cuyahoga County Council District 7'), PARSE)).toBe('oh-cuy-c7');
    expect(resolveOffice(row('Summit County Fiscal Officer'), PARSE)).toBe('oh-sum-fo');
    expect(resolveOffice(row('Mayor, City of Columbus'), PARSE)).toBe('oh-col-mayor');
    expect(resolveOffice(row('Columbus City Council District 4'), PARSE)).toBe('oh-col-d4');
    expect(resolveOffice(row('Cleveland City Council Ward 11'), PARSE)).toBe('oh-clev-w11');
    expect(
      resolveOffice(
        row('County Commissioner - Franklin County FTC 01/02/2027 (Vote for 1)', {
          jurisdiction_text: 'Franklin County',
        }),
        PARSE,
      ),
    ).toBe('oh-frk-comm');
    expect(
      resolveOffice(
        row('Columbus City Council District 4 UTE 12/31/2027 (Vote for not more than 1)'),
        PARSE,
      ),
    ).toBe('oh-col-d4');
  });

  it('resolves Ohio SOS county-suffixed and Court of Appeals District-N spreadsheet headings', () => {
    expect(
      resolveOffice(
        row('Judge of the Court of Appeals - District 10 Term Commencing 02/09/2025'),
        PARSE,
      ),
    ).toBe('oh-coa-10');
    expect(
      resolveOffice(
        row('County Commissioner - Franklin County Term Commencing 01/02/2025', {
          jurisdiction_text: 'Franklin County',
        }),
        PARSE,
      ),
    ).toBe('oh-frk-comm');
    expect(resolveOffice(row('Prosecuting Attorney - Franklin County'), PARSE)).toBe('oh-frk-pa');
    expect(resolveOffice(row('County Executive - Cuyahoga County'), PARSE)).toBe('oh-cuy-exec');
    expect(resolveOffice(row('County Council District 7 - Cuyahoga County'), PARSE)).toBe(
      'oh-cuy-c7',
    );
    expect(resolveOffice(row('County Fiscal Officer - Summit County'), PARSE)).toBe('oh-sum-fo');
    expect(
      resolveOffice(
        row(
          'Judge of the Court of Common Pleas - General Division - Franklin County Term Commencing 01/03/2025',
        ),
        PARSE,
      ),
    ).toBe('oh-frk-cp-gen');
    expect(
      resolveOffice(
        row(
          'Judge of the Court of Common Pleas - Juvenile Division - Cuyahoga County Term Commencing 01/02/2025',
        ),
        PARSE,
      ),
    ).toBe('oh-cuy-cp-juv');
    expect(
      resolveOffice(
        row(
          'Judge of the Court of Common Pleas - Drug Court - Hamilton County Term Commencing 01/01/2027',
        ),
        PARSE,
      ),
    ).toBe('oh-ham-cp-drug');
    expect(
      resolveOffice(
        row(
          'Judge of the County Court - No Division Listed - Jefferson County Term Commencing 01/02/2025',
        ),
        PARSE,
      ),
    ).toBe('oh-jef-cc');
  });

  it('rejects issues, levies, party central committees, presidential tickets, out-of-range districts, and wrong state', () => {
    for (const label of [
      'President and Vice President',
      'President (at-large)',
      'President (district) - District 01',
      'State Issue 1',
      'Member of State Central Committee',
      'Representative to Congress District 16',
      'State Senator District 34',
      'State Representative District 100',
      'Judge of the 13th District Court of Appeals',
    ]) {
      expect(resolveOffice(row(label), PARSE), label).toBeNull();
    }
    expect(resolveOffice(row('Governor'), { ...PARSE, state: 'PA' })).toBeNull();
  });

  it('resolves Ohio village mayor, village council, Member of Council, township trustee, and township fiscal officer headings', () => {
    expect(resolveOffice(row('Mayor - Village of Minerva (Vote for 1)'), PARSE)).toBe(
      'oh-minerva-mayor',
    );
    expect(resolveOffice(row('Village of Minerva Mayor'), PARSE)).toBe('oh-minerva-mayor');
    expect(resolveOffice(row('Member of Council - Village of Minerva (Vote for 4)'), PARSE)).toBe(
      'oh-minerva-council',
    );
    expect(resolveOffice(row('Minerva Village Council At-Large'), PARSE)).toBe(
      'oh-minerva-council',
    );
    expect(resolveOffice(row('Member of Council Ward 11 - City of Cleveland'), PARSE)).toBe(
      'oh-clev-w11',
    );
    expect(resolveOffice(row('Bath Township Trustee (Vote for 2)'), PARSE)).toBe(
      'oh-bath-twp-trustee',
    );
    expect(resolveOffice(row('Township Trustee - Bath Township FTC 01/01/2024'), PARSE)).toBe(
      'oh-bath-twp-trustee',
    );
    expect(resolveOffice(row('Trustee - Bath Twp.'), PARSE)).toBe('oh-bath-twp-trustee');
    expect(
      resolveOffice(
        row('Bath Township Fiscal Officer', { jurisdiction_text: 'Summit County' }),
        PARSE,
      ),
    ).toBe('oh-bath-twp-fo');
    expect(resolveOffice(row('Township Fiscal Officer - Bath Township'), PARSE)).toBe(
      'oh-bath-twp-fo',
    );
  });

  it('resolves Ohio city officers, school boards, inline UTE qualifiers, and refuses ESC/Public Affairs/missing wards', () => {
    expect(resolveOffice(row('For President of Council City of Bucyrus'), PARSE)).toBe(
      'oh-bucyrus-pres',
    );
    expect(resolveOffice(row('For Auditor City of Bucyrus'), PARSE)).toBe('oh-bucyrus-aud');
    expect(resolveOffice(row('For Treasurer City of Bucyrus'), PARSE)).toBe('oh-bucyrus-treas');
    expect(resolveOffice(row('For Director of Law UTE 12-31-27 City of Bucyrus'), PARSE)).toBe(
      'oh-bucyrus-law',
    );
    expect(resolveOffice(row('Clerk-Treasurer Village of Minerva'), PARSE)).toBe(
      'oh-minerva-clerk',
    );
    expect(resolveOffice(row('For Member of Council (Ward 1) - City of Bucyrus'), PARSE)).toBe(
      'oh-bucyrus-w1',
    );
    // A missing ward number must NEVER fall back onto at-large council.
    expect(
      resolveOffice(row('For Member of Council (Ward 5) - City of Bucyrus'), PARSE),
    ).toBeNull();
    // Hyphenated Census village name matches unhyphenated ballot text.
    expect(resolveOffice(row('For Member of Council VILLAGE OF GENEVA ON THE LAKE'), PARSE)).toBe(
      'oh-gotl-council',
    );
    // Inline UTE qualifiers and ballot spelling typos.
    expect(resolveOffice(row('Mayor UTE 12-31-27 Minerva Village'), PARSE)).toBe(
      'oh-minerva-mayor',
    );
    expect(resolveOffice(row('Township Fiscal Officer TOWNSHIP OFCHERRY VALLEY'), PARSE)).toBe(
      'oh-cherry-valley-fo',
    );
    expect(resolveOffice(row('For Township Trustees Texas Towship'), PARSE)).toBe(
      'oh-texas-twp-trustee',
    );
    // School boards with LSD, EVSD, and ballot typo DIstrct.
    expect(resolveOffice(row('For Member of Board of Education Batavia LSD'), PARSE)).toBe(
      'oh-batavia-lsd-boe',
    );
    expect(
      resolveOffice(row('Member of Board of Education UTE 12-31-27 Upper Sandusky EVSD'), PARSE),
    ).toBe('oh-upper-sandusky-evsd-boe');
    expect(
      resolveOffice(row('For Member of Board of Education Wynford Local School DIstrct'), PARSE),
    ).toBe('oh-wynford-lsd-boe');
    // Refusals: ESC governing boards, Municipal Court clerks, Board of Public Affairs.
    expect(
      resolveOffice(
        row('For Member of Governing Board - Franklin County Educational Service Center', {
          jurisdiction_text: 'Franklin County',
        }),
        PARSE,
      ),
    ).toBeNull();
    expect(
      resolveOffice(
        row('Member of ESC FRANKLIN CO. ESC', { jurisdiction_text: 'Franklin County' }),
        PARSE,
      ),
    ).toBeNull();
    expect(
      resolveOffice(
        row('Clerk of Municipal Court City of Columbus', { jurisdiction_text: 'Franklin County' }),
        PARSE,
      ),
    ).toBeNull();
    expect(
      resolveOffice(
        row('For Member of Board of Trustees of Public Affairs Minerva Village'),
        PARSE,
      ),
    ).toBeNull();
  });

  it('resolves Ohio State Board of Education Districts 1 through 11 and rejects out-of-range districts', () => {
    const sboeCtx: ParseContext = {
      ...PARSE,
      offices: [
        ...PARSE.offices,
        {
          slug: 'oh-sboe-d6',
          title: 'Ohio State Board of Education, District 6',
          jurisdictionKey: 'state:OH',
          districtKey: 'tiger:state:39',
          officeTypeId: 'state-education-board',
          seats: 1,
          placeholder: false,
        },
      ],
    };
    expect(resolveOffice(row('Member of State Board of Education, District 6'), sboeCtx)).toBe(
      'oh-sboe-d6',
    );
    expect(resolveOffice(row('State Board of Education 6th District'), sboeCtx)).toBe('oh-sboe-d6');
    expect(
      resolveOffice(row('Member of State Board of Education, District 12'), sboeCtx),
    ).toBeNull();
  });

  it('resolves expanded Ohio county ballot title patterns while refusing cross-county ambiguity', () => {
    const extendedParse: ParseContext = {
      ...PARSE,
      jurisdictions: [
        ...PARSE.jurisdictions,
        { key: 'census:391101', kind: 'city', name: 'Ashland city', parentKey: null },
        { key: 'census:391102', kind: 'city', name: 'St. Marys city', parentKey: null },
        { key: 'census:391103', kind: 'city', name: 'Martins Ferry city', parentKey: null },
        { key: 'census:391104', kind: 'city', name: 'Chillicothe city', parentKey: null },
        { key: 'census:391105', kind: 'city', name: 'Urbana city', parentKey: null },
        { key: 'census:391106', kind: 'city', name: 'Eaton city', parentKey: null },
        { key: 'census:391107', kind: 'city', name: 'Coshocton city', parentKey: null },
        { key: 'census:391108', kind: 'city', name: 'Findlay city', parentKey: null },
        { key: 'census:391109', kind: 'city', name: 'Gallipolis village', parentKey: null },
        { key: 'census:391110', kind: 'city', name: 'Reynoldsburg city', parentKey: null },
        { key: 'census:391111', kind: 'city', name: 'Brooklyn Heights village', parentKey: null },
        { key: 'census:391112', kind: 'city', name: 'Lodi village', parentKey: null },
        { key: 'census:391113', kind: 'city', name: 'Mingo Junction village', parentKey: null },
        { key: 'census:391114', kind: 'city', name: 'Otway village', parentKey: null },
        { key: 'census:391201', kind: 'township', name: 'Bennington township', parentKey: null },
        { key: 'census:391202', kind: 'township', name: 'Dorset township', parentKey: null },
        { key: 'census:391203', kind: 'township', name: 'Brushcreek township', parentKey: null },
        { key: 'census:391204', kind: 'township', name: 'Anderson township', parentKey: null },
        { key: 'census:391205', kind: 'township', name: 'Swancreek township', parentKey: null },
        // Identically named townships across two counties: must refuse when unscoped!
        { key: 'census:391206', kind: 'township', name: 'Liberty township', parentKey: null },
        { key: 'census:391207', kind: 'township', name: 'Liberty township', parentKey: null },
        {
          key: 'census:391301',
          kind: 'school_district',
          name: 'Bright Local School District',
          parentKey: null,
        },
        {
          key: 'census:391302',
          kind: 'school_district',
          name: 'Barnesville Exempted Village School District',
          parentKey: null,
        },
        {
          key: 'census:391303',
          kind: 'school_district',
          name: 'Blanchester Local School District',
          parentKey: null,
        },
        {
          key: 'census:391304',
          kind: 'school_district',
          name: 'East Knox Local School District',
          parentKey: null,
        },
        {
          key: 'census:391305',
          kind: 'school_district',
          name: 'Bexley City School District',
          parentKey: null,
        },
      ],
      offices: [
        ...PARSE.offices,
        {
          slug: 'oh-ashland-w1',
          title: 'Ashland city Council, Ward 1',
          jurisdictionKey: 'census:391101',
          districtKey: 'parent_fallback:census:391101:ward-1',
          officeTypeId: 'city-council',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'oh-ashland-aud',
          title: 'Ashland city Auditor',
          jurisdictionKey: 'census:391101',
          districtKey: 'census:391101',
          officeTypeId: 'city-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'oh-stmarys-w3',
          title: 'St. Marys city Council, Ward 3',
          jurisdictionKey: 'census:391102',
          districtKey: 'parent_fallback:census:391102:ward-3',
          officeTypeId: 'city-council',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'oh-stmarys-pres',
          title: 'St. Marys city President of Council',
          jurisdictionKey: 'census:391102',
          districtKey: 'census:391102',
          officeTypeId: 'city-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'oh-martins-ferry-w1',
          title: 'Martins Ferry city Council, Ward 1',
          jurisdictionKey: 'census:391103',
          districtKey: 'parent_fallback:census:391103:ward-1',
          officeTypeId: 'city-council',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'oh-chillicothe-w4',
          title: 'Chillicothe city Council, Ward 4',
          jurisdictionKey: 'census:391104',
          districtKey: 'parent_fallback:census:391104:ward-4',
          officeTypeId: 'city-council',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'oh-urbana-w2',
          title: 'Urbana city Council, Ward 2',
          jurisdictionKey: 'census:391105',
          districtKey: 'parent_fallback:census:391105:ward-2',
          officeTypeId: 'city-council',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'oh-eaton-council',
          title: 'Eaton city Council',
          jurisdictionKey: 'census:391106',
          districtKey: 'census:391106',
          officeTypeId: 'city-council',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'oh-coshocton-al',
          title: 'Coshocton city Council, At Large',
          jurisdictionKey: 'census:391107',
          districtKey: 'census:391107',
          officeTypeId: 'city-council',
          seats: 3,
          placeholder: false,
        },
        {
          slug: 'oh-findlay-al',
          title: 'Findlay city Council, At Large',
          jurisdictionKey: 'census:391108',
          districtKey: 'census:391108',
          officeTypeId: 'city-council',
          seats: 3,
          placeholder: false,
        },
        {
          slug: 'oh-findlay-aud',
          title: 'Findlay city Auditor',
          jurisdictionKey: 'census:391108',
          districtKey: 'census:391108',
          officeTypeId: 'city-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'oh-gallipolis-council',
          title: 'Gallipolis village Council',
          jurisdictionKey: 'census:391109',
          districtKey: 'census:391109',
          officeTypeId: 'city-council',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'oh-reynoldsburg-w1',
          title: 'Reynoldsburg city Council, Ward 1',
          jurisdictionKey: 'census:391110',
          districtKey: 'parent_fallback:census:391110:ward-1',
          officeTypeId: 'city-council',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'oh-reynoldsburg-law',
          title: 'Reynoldsburg city Director of Law',
          jurisdictionKey: 'census:391110',
          districtKey: 'census:391110',
          officeTypeId: 'city-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'oh-brooklyn-hts-clerk',
          title: 'Brooklyn Heights village Clerk',
          jurisdictionKey: 'census:391111',
          districtKey: 'census:391111',
          officeTypeId: 'city-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'oh-lodi-clerk',
          title: 'Lodi village Clerk',
          jurisdictionKey: 'census:391112',
          districtKey: 'census:391112',
          officeTypeId: 'city-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'oh-mingo-jct-clerk',
          title: 'Mingo Junction village Clerk',
          jurisdictionKey: 'census:391113',
          districtKey: 'census:391113',
          officeTypeId: 'city-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'oh-otway-clerk',
          title: 'Otway village Clerk',
          jurisdictionKey: 'census:391114',
          districtKey: 'census:391114',
          officeTypeId: 'city-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'oh-bennington-tr',
          title: 'Bennington township Board of Trustees',
          jurisdictionKey: 'census:391201',
          districtKey: 'census:391201',
          officeTypeId: 'township-board',
          seats: 3,
          placeholder: false,
        },
        {
          slug: 'oh-dorset-fo',
          title: 'Dorset township Fiscal Officer',
          jurisdictionKey: 'census:391202',
          districtKey: 'census:391202',
          officeTypeId: 'township-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'oh-brushcreek-tr',
          title: 'Brushcreek township Board of Trustees',
          jurisdictionKey: 'census:391203',
          districtKey: 'census:391203',
          officeTypeId: 'township-board',
          seats: 3,
          placeholder: false,
        },
        {
          slug: 'oh-brushcreek-fo',
          title: 'Brushcreek township Fiscal Officer',
          jurisdictionKey: 'census:391203',
          districtKey: 'census:391203',
          officeTypeId: 'township-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'oh-anderson-tr',
          title: 'Anderson township Board of Trustees',
          jurisdictionKey: 'census:391204',
          districtKey: 'census:391204',
          officeTypeId: 'township-board',
          seats: 3,
          placeholder: false,
        },
        {
          slug: 'oh-swancreek-tr',
          title: 'Swancreek township Board of Trustees',
          jurisdictionKey: 'census:391205',
          districtKey: 'census:391205',
          officeTypeId: 'township-board',
          seats: 3,
          placeholder: false,
        },
        {
          slug: 'oh-liberty-a-tr',
          title: 'Liberty township Board of Trustees',
          jurisdictionKey: 'census:391206',
          districtKey: 'census:391206',
          officeTypeId: 'township-board',
          seats: 3,
          placeholder: false,
        },
        {
          slug: 'oh-liberty-b-tr',
          title: 'Liberty township Board of Trustees',
          jurisdictionKey: 'census:391207',
          districtKey: 'census:391207',
          officeTypeId: 'township-board',
          seats: 3,
          placeholder: false,
        },
        {
          slug: 'oh-bright-lsd',
          title: 'Bright Local School District Board of Education',
          jurisdictionKey: 'census:391301',
          districtKey: 'census:391301',
          officeTypeId: 'school-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'oh-barnesville-evsd',
          title: 'Barnesville Exempted Village School District Board of Education',
          jurisdictionKey: 'census:391302',
          districtKey: 'census:391302',
          officeTypeId: 'school-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'oh-blanchester-lsd',
          title: 'Blanchester Local School District Board of Education',
          jurisdictionKey: 'census:391303',
          districtKey: 'census:391303',
          officeTypeId: 'school-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'oh-east-knox-lsd',
          title: 'East Knox Local School District Board of Education',
          jurisdictionKey: 'census:391304',
          districtKey: 'census:391304',
          officeTypeId: 'school-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'oh-bexley-csd',
          title: 'Bexley City School District Board of Education',
          jurisdictionKey: 'census:391305',
          districtKey: 'census:391305',
          officeTypeId: 'school-board',
          seats: 5,
          placeholder: false,
        },
      ],
    };

    expect(resolveOffice(row('Member of Council,1st Ward, City of Ashland'), extendedParse)).toBe(
      'oh-ashland-w1',
    );
    expect(resolveOffice(row('For Member of Council - St Marys (3rd Ward)'), extendedParse)).toBe(
      'oh-stmarys-w3',
    );
    expect(resolveOffice(row('President of Council - City of St Marys'), extendedParse)).toBe(
      'oh-stmarys-pres',
    );
    expect(resolveOffice(row('First Ward Council - Martins Ferry'), extendedParse)).toBe(
      'oh-martins-ferry-w1',
    );
    expect(
      resolveOffice(row('Chillicothe - Fourth Ward For Member of Council'), extendedParse),
    ).toBe('oh-chillicothe-w4');
    expect(resolveOffice(row('C-Urbana 2nd Ward'), extendedParse)).toBe('oh-urbana-w2');
    expect(resolveOffice(row('Member of Council-Eaton City'), extendedParse)).toBe(
      'oh-eaton-council',
    );
    expect(resolveOffice(row('For Member of Coshocton City Council At Large'), extendedParse)).toBe(
      'oh-coshocton-al',
    );
    expect(resolveOffice(row('Council-at-Large for Findlay City'), extendedParse)).toBe(
      'oh-findlay-al',
    );
    expect(resolveOffice(row('Auditor for Findlay City'), extendedParse)).toBe('oh-findlay-aud');
    expect(resolveOffice(row('Gallipolis City Commission'), extendedParse)).toBe(
      'oh-gallipolis-council',
    );
    expect(
      resolveOffice(
        row('RE For Member of Council (1st Ward) City of Reynoldsburg Council'),
        extendedParse,
      ),
    ).toBe('oh-reynoldsburg-w1');
    expect(resolveOffice(row('RE For City Attorney City of Reynoldsburg'), extendedParse)).toBe(
      'oh-reynoldsburg-law',
    );
    expect(resolveOffice(row('Brooklyn Hts Village Clerk-Treasurer'), extendedParse)).toBe(
      'oh-brooklyn-hts-clerk',
    );
    expect(resolveOffice(row('Clerk-Treasurer Lodi Vig'), extendedParse)).toBe('oh-lodi-clerk');
    expect(resolveOffice(row('CLERK MINGO JCT VILLAGE'), extendedParse)).toBe('oh-mingo-jct-clerk');
    expect(resolveOffice(row('OTWAY VILLAGE FISCAL OFFICER'), extendedParse)).toBe(
      'oh-otway-clerk',
    );
    expect(resolveOffice(row('Director of Finance, City of Ashland'), extendedParse)).toBe(
      'oh-ashland-aud',
    );
    expect(resolveOffice(row('Trustee - Township of Bennington'), extendedParse)).toBe(
      'oh-bennington-tr',
    );
    expect(resolveOffice(row('For Fiscal Officer Township of Dorset'), extendedParse)).toBe(
      'oh-dorset-fo',
    );
    expect(resolveOffice(row('Brushcreek Trustee UET 12-31-2025'), extendedParse)).toBe(
      'oh-brushcreek-tr',
    );
    expect(resolveOffice(row('Brushcreek Fiscal Officer'), extendedParse)).toBe('oh-brushcreek-fo');
    expect(resolveOffice(row('TOWNSHIP OF ANDERSON For Township Trustee'), extendedParse)).toBe(
      'oh-anderson-tr',
    );
    expect(resolveOffice(row('Township Trustee, Swancreek'), extendedParse)).toBe(
      'oh-swancreek-tr',
    );
    expect(resolveOffice(row('Bright Local School District'), extendedParse)).toBe('oh-bright-lsd');
    expect(resolveOffice(row('Barnesville Exempted Village School Dist'), extendedParse)).toBe(
      'oh-barnesville-evsd',
    );
    expect(
      resolveOffice(row('Member of Board of Education - Blanchester Local School'), extendedParse),
    ).toBe('oh-blanchester-lsd');
    expect(
      resolveOffice(
        row('For Member of East Knox Local School District Board of Education'),
        extendedParse,
      ),
    ).toBe('oh-east-knox-lsd');
    expect(
      resolveOffice(
        row('BE For Member of Board of Education Bexley City School District'),
        extendedParse,
      ),
    ).toBe('oh-bexley-csd');
    // Unscoped identically named townships across two counties MUST return null (zero cross-county bleed).
    expect(resolveOffice(row('Trustee - Township of Liberty'), extendedParse)).toBeNull();
  });
});
