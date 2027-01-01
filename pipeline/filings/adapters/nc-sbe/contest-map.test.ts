import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { normaliseOfficeText } from '../../filing-key.ts';
import type { ParseContext } from '../../types.ts';
import { ncParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { NC_CONTEST_RULES, ncDistrictText, resolveOffice } from './contest-map.ts';
import { NC_LIST_PAGE } from './fetch.ts';

/** A row of the contest as the file writes it; only the contest, county and date steer the map. */
function row(contest: string, county: string | null, electionDate: string): AllowedFilingRow {
  return {
    name: 'Fixture Person',
    first_name: 'Fixture',
    middle_name: null,
    last_name: 'Person',
    suffix: null,
    office_text: contest,
    district_text: ncDistrictText(contest),
    jurisdiction_text: county,
    party: null,
    filed_on: null,
    status: 'filed',
    election_date: electionDate,
    source_url: NC_LIST_PAGE,
  };
}

function ruleOf(contest: string): string | null {
  const text = normaliseOfficeText(contest);
  return NC_CONTEST_RULES.find((rule) => rule.test.test(text))?.id ?? null;
}

// Contest names and counties from the State Board's 2026 file; slugs from ncParseContext.
const CASES: readonly {
  rule: string;
  contest: string;
  county: string;
  date: string;
  slug: string;
}[] = [
  {
    rule: 'us-senate',
    contest: 'US SENATE',
    county: 'DURHAM',
    date: '2026-11-03',
    slug: 'nc-north-carolina-u-s-senator-class-2',
  },
  {
    rule: 'us-house',
    contest: 'US HOUSE OF REPRESENTATIVES DISTRICT 04',
    county: 'DURHAM',
    date: '2026-03-03',
    slug: 'nc-north-carolina-u-s-representative-congressional-district-4',
  },
  {
    rule: 'state-senate',
    contest: 'NC STATE SENATE DISTRICT 23',
    county: 'ORANGE',
    date: '2026-11-03',
    slug: 'nc-north-carolina-state-senate-district-23',
  },
  {
    rule: 'state-house',
    contest: 'NC HOUSE OF REPRESENTATIVES DISTRICT 030',
    county: 'DURHAM',
    date: '2026-11-03',
    slug: 'nc-north-carolina-state-house-district-30',
  },
  {
    rule: 'county-row-office',
    contest: 'DURHAM COUNTY SHERIFF',
    county: 'DURHAM',
    date: '2026-03-03',
    slug: 'nc-durham-county-sheriff',
  },
  {
    rule: 'county-row-office',
    contest: 'DURHAM COUNTY CLERK OF SUPERIOR COURT',
    county: 'DURHAM',
    date: '2026-11-03',
    slug: 'nc-durham-county-clerk-of-superior-court',
  },
  {
    rule: 'county-row-office',
    contest: 'ORANGE COUNTY REGISTER OF DEEDS',
    county: 'ORANGE',
    date: '2026-11-03',
    slug: 'nc-orange-county-register-of-deeds',
  },
  {
    // The 2026 file holds no Durham commissioners' contest; this is the file's form for the body
    // (`<COUNTY> COUNTY BOARD OF COMMISSIONERS`) with the one county whose board the outputs hold.
    rule: 'county-commission',
    contest: 'DURHAM COUNTY BOARD OF COMMISSIONERS',
    county: 'DURHAM',
    date: '2026-11-03',
    slug: 'nc-durham-county-board-of-commissioners',
  },
  {
    rule: 'school-board',
    contest: 'ORANGE COUNTY SCHOOLS BOARD OF EDUCATION',
    county: 'ORANGE',
    date: '2026-03-03',
    slug: 'nc-orange-county-schools',
  },
  {
    // The county's one school system, whose name the contest does not spell out.
    rule: 'school-board',
    contest: 'DURHAM COUNTY BOARD OF EDUCATION DISTRICT 01',
    county: 'DURHAM',
    date: '2026-03-03',
    slug: 'nc-durham-public-schools',
  },
  {
    rule: 'municipal',
    contest: 'CITY OF RALEIGH MAYOR',
    county: 'DURHAM',
    date: '2026-11-03',
    slug: 'nc-raleigh-city-mayor-of-raleigh',
  },
  {
    rule: 'municipal',
    contest: 'CITY OF RALEIGH CITY COUNCIL AT-LARGE',
    county: 'DURHAM',
    date: '2026-11-03',
    slug: 'nc-raleigh-city-council-at-large',
  },
  {
    rule: 'municipal',
    contest: 'CITY OF RALEIGH CITY COUNCIL DISTRICT E',
    county: 'DURHAM',
    date: '2026-11-03',
    slug: 'nc-raleigh-city-council-district-e',
  },
  {
    rule: 'municipal',
    contest: 'TOWN OF DOBSON COMMISSIONER',
    county: 'SURRY',
    date: '2026-11-03',
    slug: 'nc-dobson-town',
  },
  {
    rule: 'soil-water',
    contest: 'ANSON - BROWN CREEK SOIL AND WATER CONSERVATION DISTRICT',
    county: 'ANSON',
    date: '2026-11-03',
    slug: 'nc-brown-creek-soil-and-water-conservation-district-board-of-supervisors',
  },
  {
    rule: 'soil-water',
    contest: 'ALBEMARLE-CAMDEN SOIL AND WATER CONSERVATION DISTRICT',
    county: 'CAMDEN',
    date: '2026-11-03',
    slug: 'nc-camden-soil-and-water-conservation-district-board-of-supervisors',
  },
  {
    rule: 'sanitary-district',
    contest: 'HAYWOOD - JUNALUSKA SANITARY DISTRICT',
    county: 'HAYWOOD',
    date: '2026-11-03',
    slug: 'nc-junaluska-sanitary-district',
  },
];

describe('the North Carolina contest map', () => {
  it('has a case for every rule', () => {
    const covered = new Set([
      ...CASES.map((c) => c.rule),
      'statewide',
      'trial-judge',
      'district-attorney',
      'hospital-district',
      'water-sewer-district',
    ]);
    expect(NC_CONTEST_RULES.map((rule) => rule.id).filter((id) => !covered.has(id))).toEqual([]);
  });

  it('places NC statewide Council of State offices, archived US Senate seats, and municipal alderman/councilmen forms', () => {
    const statewideCtx: ParseContext = {
      ...ncParseContext,
      offices: [
        ...ncParseContext.offices,
        {
          slug: 'nc-governor',
          jurisdictionKey: 'state:NC',
          districtKey: 'tiger:state:37',
          officeTypeId: 'governor',
          title: 'Governor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nc-state-auditor',
          jurisdictionKey: 'state:NC',
          districtKey: 'tiger:state:37',
          officeTypeId: 'statewide-executive-other',
          title: 'State Auditor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nc-state-treasurer',
          jurisdictionKey: 'state:NC',
          districtKey: 'tiger:state:37',
          officeTypeId: 'state-treasurer',
          title: 'State Treasurer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nc-commissioner-of-labor',
          jurisdictionKey: 'state:NC',
          districtKey: 'tiger:state:37',
          officeTypeId: 'labor-commissioner',
          title: 'Commissioner of Labor',
          seats: 1,
          placeholder: false,
        },
      ],
    };
    expect(resolveOffice(row('NC GOVERNOR', 'DURHAM', '2024-11-05'), statewideCtx)).toBe(
      'nc-governor',
    );
    expect(resolveOffice(row('NC AUDITOR', 'DURHAM', '2024-11-05'), statewideCtx)).toBe(
      'nc-state-auditor',
    );
    expect(resolveOffice(row('NC TREASURER', 'DURHAM', '2024-11-05'), statewideCtx)).toBe(
      'nc-state-treasurer',
    );
    expect(
      resolveOffice(row('NC COMMISSIONER OF LABOR', 'DURHAM', '2024-11-05'), statewideCtx),
    ).toBe('nc-commissioner-of-labor');
    // Archived US Senate general resolves by class year.
    expect(resolveOffice(row('US SENATE', 'DURHAM', '2022-11-08'), ncParseContext)).toBe(
      'nc-north-carolina-u-s-senator-class-3',
    );
    expect(resolveOffice(row('US SENATE', 'DURHAM', '2020-11-03'), ncParseContext)).toBe(
      'nc-north-carolina-u-s-senator-class-2',
    );
    // Singular ALDERMAN, plural COUNCILMEN, and special district forms match their rules.
    expect(ruleOf('TOWN OF DALLAS ALDERMAN')).toBe('municipal');
    expect(ruleOf('CITY OF CLAREMONT COUNCILMEN')).toBe('municipal');
    expect(ruleOf('CHATHAM - GOLDSTON GULF SANITARY DIST BOARD MEMBER')).toBe('sanitary-district');
    expect(ruleOf('BUNCOMBE - WOODFIN SANITARY WATER AND SEWER DISTRICT TRUSTEE')).toBe(
      'sanitary-district',
    );
    expect(ruleOf('BRUNSWICK - DOSHER HOSPITAL BOARD OF TRUSTEES')).toBe('hospital-district');
    expect(ruleOf('CLEVELAND COUNTY WATER BOARD COMMISSIONER')).toBe('water-sewer-district');
    expect(ruleOf('BRUNSWICK WATER AND SEWER H2GO COMMISSIONER DISTRICT 02')).toBe(
      'water-sewer-district',
    );
    const specialCtx: ParseContext = {
      ...ncParseContext,
      jurisdictions: [
        ...ncParseContext.jurisdictions,
        {
          key: 'census:999801',
          kind: 'special_district',
          name: 'Dosher Hospital',
          parentKey: null,
        },
        {
          key: 'census:999802',
          kind: 'special_district',
          name: 'Cleveland County Water Board',
          parentKey: null,
        },
        {
          key: 'census:999803',
          kind: 'special_district',
          name: 'Woodfin Sanitary Water and Sewer District',
          parentKey: null,
        },
      ],
      offices: [
        ...ncParseContext.offices,
        {
          slug: 'nc-dosher-hospital-trustees',
          jurisdictionKey: 'census:999801',
          districtKey: 'special:nc:dosher',
          officeTypeId: 'hospital-district-board',
          title: 'Dosher Hospital Board of Trustees',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'nc-cleveland-water-board',
          jurisdictionKey: 'census:999802',
          districtKey: 'special:nc:cleveland-water',
          officeTypeId: 'water-district-board',
          title: 'Cleveland County Water Board Commissioner',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'nc-woodfin-sanitary-water',
          jurisdictionKey: 'census:999803',
          districtKey: 'special:nc:woodfin',
          officeTypeId: 'water-district-board',
          title: 'Woodfin Sanitary Water and Sewer District Trustee',
          seats: 3,
          placeholder: false,
        },
      ],
    };
    expect(
      resolveOffice(
        row('BRUNSWICK - DOSHER HOSPITAL BOARD OF TRUSTEES', 'BRUNSWICK', '2025-11-04'),
        specialCtx,
      ),
    ).toBe('nc-dosher-hospital-trustees');
    expect(
      resolveOffice(
        row('CLEVELAND COUNTY WATER BOARD COMMISSIONER', 'CLEVELAND', '2025-11-04'),
        specialCtx,
      ),
    ).toBe('nc-cleveland-water-board');
    expect(
      resolveOffice(
        row(
          'BUNCOMBE - WOODFIN SANITARY WATER AND SEWER DISTRICT TRUSTEE',
          'BUNCOMBE',
          '2025-11-04',
        ),
        specialCtx,
      ),
    ).toBe('nc-woodfin-sanitary-water');
    // Pre-2014 party suffix markers resolve statewide, legislative, and county row contests.
    expect(resolveOffice(row('NC GOVERNOR - DEM', 'DURHAM', '2012-05-08'), statewideCtx)).toBe(
      'nc-governor',
    );
    expect(
      resolveOffice(row('DURHAM COUNTY SHERIFF - REP', 'DURHAM', '2012-05-08'), ncParseContext),
    ).toBe('nc-durham-county-sheriff');
    expect(
      resolveOffice(
        row('US HOUSE OF REPRESENTATIVES DISTRICT 04 - DEM', 'DURHAM', '2012-05-08'),
        ncParseContext,
      ),
    ).toBe('nc-north-carolina-u-s-representative-congressional-district-4');
  });

  it('places municipal commissioners, aldermen, ordinal wards, city-ending names, and graded school boards', () => {
    const commissioners = inventoryContext(
      'city',
      'Angier town',
      'city-council',
      'Board of Commissioners',
      'tiger:place:3701420',
    );
    expect(
      resolveOffice(
        row('TOWN OF ANGIER BOARD OF COMMISSIONERS WARD 02', 'HARNETT', '2025-11-04'),
        commissioners,
      ),
    ).toBe('seat-002');
    const aldermen = inventoryContext(
      'city',
      'Henderson city',
      'city-council',
      'Alderman',
      'tiger:place:3730660',
    );
    expect(
      resolveOffice(row('CITY OF HENDERSON ALDERMAN 4TH WARD', 'VANCE', '2025-11-04'), aldermen),
    ).toBe('seat-004');
    // Henderson's AT-LARGE 1ST WARD is a separate seat and must never collide with 1ST WARD (seat-001).
    expect(
      resolveOffice(row('CITY OF HENDERSON ALDERMAN 1ST WARD', 'VANCE', '2025-11-04'), aldermen),
    ).toBe('seat-001');
    expect(
      resolveOffice(
        row('CITY OF HENDERSON ALDERMAN AT-LARGE 1ST WARD', 'VANCE', '2025-11-04'),
        aldermen,
      ),
    ).toBeNull();
    const bessemer = inventoryContext(
      'city',
      'Bessemer City city',
      'city-council',
      'Council',
      'tiger:place:3705560',
    );
    expect(
      resolveOffice(
        row('CITY OF BESSEMER CITY COUNCIL MEMBER WARD 02', 'GASTON', '2025-11-04'),
        bessemer,
      ),
    ).toBe('seat-002');
    const graded = inventoryContext(
      'school_district',
      'Mooresville Graded School District',
      'school-board',
      'Board of Education',
      'tiger:unsd:3702910',
    );
    const wholeGraded = {
      ...graded,
      offices: graded.offices.filter((o) => o.slug === 'whole-unit'),
    };
    expect(
      resolveOffice(
        row('MOORESVILLE GRADED SCHOOL BOARD OF EDUCATION', 'IREDELL', '2025-11-04'),
        wholeGraded,
      ),
    ).toBe('whole-unit');
  });

  it('matches county commissioner, bare county board, and bare school board ENRS variants via jurisdiction_text', () => {
    expect(
      resolveOffice(row('DURHAM COUNTY COMMISSIONERS', 'DURHAM', '2026-11-03'), ncParseContext),
    ).toBe('nc-durham-county-board-of-commissioners');
    expect(
      resolveOffice(row('BOARD OF COMMISSIONERS', 'DURHAM', '2026-11-03'), ncParseContext),
    ).toBe('nc-durham-county-board-of-commissioners');
    expect(resolveOffice(row('COUNTY COMMISSIONER', 'DURHAM', '2026-11-03'), ncParseContext)).toBe(
      'nc-durham-county-board-of-commissioners',
    );
    expect(resolveOffice(row('BOARD OF EDUCATION', 'DURHAM', '2026-03-03'), ncParseContext)).toBe(
      'nc-durham-public-schools',
    );
    expect(
      resolveOffice(row('DURHAM COUNTY SCHOOL BOARD', 'DURHAM', '2026-03-03'), ncParseContext),
    ).toBe('nc-durham-public-schools');
    expect(
      resolveOffice(
        row('DURHAM COUNTY CLERK SUPERIOR COURT', 'DURHAM', '2026-11-03'),
        ncParseContext,
      ),
    ).toBe('nc-durham-county-clerk-of-superior-court');
    expect(ruleOf('TOWN OF DALLAS BOARD OF ALDERMEN')).toBe('municipal');
    expect(ruleOf('CITY OF CLAREMONT BOARD OF COUNCILMEN')).toBe('municipal');
  });

  it.each(CASES)('$rule places $contest', (c) => {
    expect(ruleOf(c.contest)).toBe(c.rule);
    expect(resolveOffice(row(c.contest, c.county, c.date), ncParseContext)).toBe(c.slug);
  });

  it('gives null for a contest no rule places', () => {
    const appellate = 'NC COURT OF APPEALS JUDGE SEAT 01';
    expect(ruleOf(appellate)).toBeNull();
    expect(resolveOffice(row(appellate, 'DURHAM', '2026-11-03'), ncParseContext)).toBeNull();
    // A rule that matches but finds no office: Orange County's commissioners are not in the outputs.
    const orange = 'ORANGE COUNTY BOARD OF COMMISSIONERS DISTRICT 01';
    expect(ruleOf(orange)).toBe('county-commission');
    expect(resolveOffice(row(orange, 'ORANGE', '2026-11-03'), ncParseContext)).toBeNull();
  });

  it('gives null on a tie', () => {
    // Both Senate seats qualify, and neither has an election on this date.
    expect(resolveOffice(row('US SENATE', 'DURHAM', '2027-01-05'), ncParseContext)).toBeNull();
    // Two offices with one title in one county, on a date neither has an election.
    const sheriff = ncParseContext.offices.find((o) => o.slug === 'nc-durham-county-sheriff');
    if (sheriff === undefined) {
      expect.fail('the context holds the Durham County sheriff');
    }
    const doubled: ParseContext = {
      ...ncParseContext,
      offices: [...ncParseContext.offices, { ...sheriff, slug: 'fixture-second-sheriff' }],
    };
    expect(resolveOffice(row('DURHAM COUNTY SHERIFF', 'DURHAM', '2027-01-05'), doubled)).toBeNull();
    // On a date the real office has an election, that office is the one that qualifies.
    expect(resolveOffice(row('DURHAM COUNTY SHERIFF', 'DURHAM', '2026-11-03'), doubled)).toBe(
      'nc-durham-county-sheriff',
    );
  });

  it('picks the seat by its election date when a body has several', () => {
    expect(resolveOffice(row('US SENATE', 'DURHAM', '2028-11-07'), ncParseContext)).toBe(
      'nc-north-carolina-u-s-senator-class-3',
    );
  });

  it('reads the district, ward or seat label as the file writes it', () => {
    expect(ncDistrictText('US HOUSE OF REPRESENTATIVES DISTRICT 04')).toBe('DISTRICT 04');
    expect(ncDistrictText('CITY OF ARCHDALE CITY COUNCIL WARD 04')).toBe('WARD 04');
    expect(ncDistrictText('ROWAN-SALISBURY BOARD OF EDUCATION SEAT 04 (WEST)')).toBe('SEAT 04');
    expect(ncDistrictText('DURHAM COUNTY BOARD OF EDUCATION DISTRICT 01')).toBe('DISTRICT 01');
    expect(ncDistrictText('US SENATE')).toBeNull();
    expect(ncDistrictText('DURHAM COUNTY SHERIFF')).toBeNull();
    expect(ncDistrictText('CITY OF RALEIGH CITY COUNCIL AT-LARGE')).toBeNull();
    // Named, directional, ordinal, and cardinal municipal wards, plus Henderson's AT-LARGE 1ST WARD distinction.
    for (const ward of [
      'NORTH WARD',
      'NORTHEAST WARD',
      'EAST WARD',
      'SOUTHEAST WARD',
      'SOUTH WARD',
      'SOUTHWEST WARD',
      'WEST WARD',
      'NORTHWEST WARD',
    ]) {
      expect(ncDistrictText(`CITY OF WINSTON-SALEM CITY COUNCIL ${ward}`)).toBe(ward);
    }
    expect(ncDistrictText('CITY OF LINCOLNTON COUNCILMAN WARD ONE')).toBe('WARD ONE');
    expect(ncDistrictText('CITY OF LINCOLNTON COUNCILMAN WARD THREE')).toBe('WARD THREE');
    expect(ncDistrictText('TOWN OF EDENTON COUNCILMAN FIRST WARD')).toBe('FIRST WARD');
    expect(ncDistrictText('TOWN OF BELHAVEN ALDERMAN EAST END')).toBe('EAST END');
    expect(ncDistrictText('CITY OF MOUNT AIRY BOARD OF COMMISSIONERS NORTH WARD')).toBe(
      'NORTH WARD',
    );
    expect(ncDistrictText('TOWN OF BADIN COUNCIL EAST WARD')).toBe('EAST WARD');
    expect(ncDistrictText('CITY OF HENDERSON ALDERMAN 1ST WARD')).toBe('1ST WARD');
    expect(ncDistrictText('CITY OF HENDERSON ALDERMAN AT-LARGE 1ST WARD')).toBe(
      'AT-LARGE 1ST WARD',
    );
  });
});

// Contests from the State Board's 2026 list. The inventory labels a numbered seat with
// three digits and gives a whole-unit seat the same title without the suffix.
function inventoryContext(
  kind: string,
  unit: string,
  officeTypeId: string,
  body: string,
  whole: string,
): ParseContext {
  const key = 'census:123456';
  const title = `${unit} ${body}`;
  const seats = ['', '001', '002', '004'].map((code) => ({
    code,
    districtKey: code === '' ? whole : `parent_fallback:${key}:${code}`,
  }));
  return {
    ...ncParseContext,
    jurisdictions: [{ key, name: unit, kind, parentKey: null }],
    districts: seats.map(({ code, districtKey }) => ({
      key: districtKey,
      jurisdictionKey: key,
      name: code === '' ? unit : `${unit} ${code}`,
    })),
    offices: seats.map(({ code, districtKey }) => ({
      slug: code === '' ? 'whole-unit' : `seat-${code}`,
      jurisdictionKey: key,
      districtKey,
      officeTypeId,
      title: code === '' ? title : `${title}, ${code}`,
      seats: 1,
      placeholder: false,
    })),
    elections: [],
  };
}

describe('North Carolina local contest inventory', () => {
  const county = inventoryContext(
    'county',
    'Cumberland County',
    'county-commission',
    'Board of Commissioners',
    'tiger:county:37051',
  );
  const school = inventoryContext(
    'school_district',
    'Anson County Schools',
    'school-board',
    'Board of Education',
    'tiger:unsd:3700180',
  );
  const city = inventoryContext(
    'city',
    'Archdale city',
    'city-council',
    'Council',
    'tiger:place:3701720',
  );
  const contest = 'CUMBERLAND COUNTY BOARD OF COMMISSIONERS';
  const first = row(`${contest} DISTRICT 01`, 'CUMBERLAND', '2026-11-03');

  it('distinguishes the whole county from its numbered seats', () => {
    expect(resolveOffice(first, county)).toBe('seat-001');
    expect(resolveOffice(row(`${contest} AT-LARGE`, 'CUMBERLAND', '2026-03-03'), county)).toBe(
      'whole-unit',
    );
  });

  it('places a school board district and the at-large contest on separate offices', () => {
    expect(
      resolveOffice(row('ANSON COUNTY BOARD OF EDUCATION AT-LARGE', 'ANSON', '2026-11-03'), school),
    ).toBe('whole-unit');
    expect(
      resolveOffice(
        row('ANSON COUNTY BOARD OF EDUCATION DISTRICT 02', 'ANSON', '2026-03-03'),
        school,
      ),
    ).toBe('seat-002');
  });

  it('places a city ward across county lines and recognises council member wording', () => {
    expect(
      resolveOffice(row('CITY OF ARCHDALE CITY COUNCIL WARD 04', null, '2026-11-03'), city),
    ).toBe('seat-004');
    const council = inventoryContext(
      'city',
      'Albemarle city',
      'city-council',
      'Council',
      'tiger:place:3700680',
    );
    expect(
      resolveOffice(
        row('CITY OF ALBEMARLE CITY COUNCIL MEMBER DISTRICT 02', 'STANLY', '2026-11-03'),
        council,
      ),
    ).toBe('seat-002');
    expect(
      resolveOffice(
        row('CITY OF ALBEMARLE CITY COUNCIL MEMBER AT-LARGE', 'STANLY', '2026-11-03'),
        council,
      ),
    ).toBe('whole-unit');
  });

  it('matches abbreviations without dropping the county, seat or body', () => {
    const countyRow = row(
      'CUMBERLAND COUNTY BD OF COMMISSIONERS DIST 2',
      'CUMBERLAND COUNTY',
      '2026-03-03',
    );
    expect(resolveOffice(countyRow, county)).toBe('seat-002');
    expect(resolveOffice({ ...countyRow, district_text: 'DIST 1' }, county)).toBeNull();
    for (const body of ['BD OF EDUCATION', 'BOARD OF ED', 'BD OF ED']) {
      const filing = row(`ANSON COUNTY SCHOOLS ${body} DIST 02`, 'ANSON', '2026-11-03');
      expect(resolveOffice(filing, school)).toBe('seat-002');
      expect(resolveOffice({ ...filing, jurisdiction_text: 'OTHER' }, school)).toBeNull();
    }
  });

  it('requires the label in the district key, name and official title to agree', () => {
    const [district] = school.districts.filter((d) => d.key.endsWith(':002'));
    const [office] = school.offices.filter((o) => o.slug === 'seat-002');
    if (district === undefined || office === undefined) {
      expect.fail('a numbered school board seat is required');
    }
    const filing = (seat: string) =>
      row(`ANSON COUNTY BOARD OF EDUCATION ${seat}`, 'ANSON', '2026-11-03');
    for (const [key, label, contestLabel] of [
      ['2', '2', 'DIST 02'],
      ['02', '02', 'DISTRICT 2'],
      ['district-2', 'District 2', 'DISTRICT 002'],
      ['seat-02', 'Seat 02', 'SEAT 2'],
      ['area-2', 'Area 2', 'AREA 02'],
    ] as const) {
      const districtKey = `parent_fallback:${office.jurisdictionKey}:${key}`;
      const replacement = {
        ...office,
        slug: 'labelled-seat',
        districtKey,
        title: `Anson County Schools Board of Education, ${label}`,
      };
      const districts = [{ ...district, key: districtKey, name: `Anson County Schools ${label}` }];
      const single = { ...school, offices: [replacement], districts };
      expect(resolveOffice(filing(contestLabel), single)).toBe(replacement.slug);
      expect(resolveOffice(filing('DISTRICT 1'), single)).toBeNull();
      expect(resolveOffice(filing('AT LARGE'), single)).toBeNull();
      expect(resolveOffice(filing(contestLabel), { ...single, districts: [district] })).toBeNull();
      if (contestLabel.startsWith('DIST')) {
        expect(
          resolveOffice(filing(contestLabel), {
            ...school,
            offices: [office, replacement],
            districts: [district, ...districts],
          }),
        ).toBeNull();
      } else {
        expect(resolveOffice(filing('DISTRICT 2'), single)).toBeNull();
        expect(resolveOffice(filing(contestLabel), school)).toBeNull();
      }
    }
  });

  it('does not turn a lone whole-county office into a named district or chair', () => {
    const whole = { ...county, offices: county.offices.filter((o) => o.slug === 'whole-unit') };
    const filing = (tail: string) => row(`${contest} ${tail}`, 'CUMBERLAND', '2026-11-03');
    expect(resolveOffice(filing('AT LARGE'), whole)).toBe('whole-unit');
    expect(resolveOffice(filing(''), whole)).toBe('whole-unit');
    expect(resolveOffice(filing(''), county)).toBeNull();
    for (const tail of ['DISTRICT 02', 'CHAIRMAN', 'AT-LARGE (UNEXPIRED)', 'SEAT 1']) {
      expect(resolveOffice(filing(tail), whole)).toBeNull();
    }
    expect(
      resolveOffice(filing('AT LARGE'), {
        ...whole,
        offices: whole.offices.map((o) => ({
          ...o,
          title: 'Cumberland County Commissioners Chair',
        })),
      }),
    ).toBeNull();
    expect(
      resolveOffice(filing('AT LARGE'), {
        ...whole,
        jurisdictions: [
          ...whole.jurisdictions,
          { key: 'other', kind: 'county', name: 'Cumberland County', parentKey: null },
        ],
      }),
    ).toBeNull();
  });

  it('cannot infer the county school system from one office among two child districts', () => {
    const more = {
      ...ncParseContext,
      jurisdictions: [
        ...ncParseContext.jurisdictions,
        {
          key: 'other',
          kind: 'school_district',
          name: 'Other Schools',
          parentKey: 'census:171094',
        },
      ],
    };
    expect(
      resolveOffice(
        row('DURHAM COUNTY BOARD OF EDUCATION DISTRICT 01', 'DURHAM', '2026-03-03'),
        more,
      ),
    ).toBeNull();
  });

  it('leaves ambiguous, conflicting and incomplete evidence unresolved', () => {
    const [office] = county.offices.filter((o) => o.slug === 'seat-001');
    if (office === undefined) {
      expect.fail('the context has a first district');
    }
    expect(resolveOffice(first, { ...county, offices: [office] })).toBe('seat-001');
    expect(
      resolveOffice(first, { ...county, offices: [office, { ...office, slug: 'duplicate' }] }),
    ).toBeNull();
    expect(
      resolveOffice(first, { ...county, offices: [{ ...office, placeholder: true }] }),
    ).toBeNull();
    expect(
      resolveOffice(first, {
        ...county,
        offices: [{ ...office, title: 'Cumberland County Board of Commissioners, 004' }],
      }),
    ).toBeNull();
    expect(resolveOffice(first, { ...county, districts: [] })).toBeNull();
    expect(
      resolveOffice(first, {
        ...county,
        districts: county.districts.map((d) => ({ ...d, jurisdictionKey: 'other' })),
      }),
    ).toBeNull();
    expect(resolveOffice({ ...first, jurisdiction_text: 'ANSON' }, county)).toBeNull();
    for (const tail of [
      'DISTRICT 03',
      'DISTRICT 00',
      'DISTRICT 01 SEAT 01',
      'DISTRICT 01 (UNEXPIRED)',
      'CHAIRMAN',
      'AT-LARGE',
      '',
    ]) {
      expect(
        resolveOffice(row(`${contest} ${tail}`, 'CUMBERLAND', '2026-11-03'), {
          ...county,
          offices: [office],
        }),
      ).toBeNull();
    }
  });

  it('resolves NC District Attorney prosecutorial districts and Clerk of Superior Court variants', () => {
    const daCtx: ParseContext = {
      ...ncParseContext,
      offices: [
        ...ncParseContext.offices,
        {
          slug: 'nc-da-1',
          jurisdictionKey: 'state:NC',
          districtKey: 'county_union:NC:district-court-district-1',
          officeTypeId: 'district-attorney',
          title: 'District Attorney, Prosecutorial District 1',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nc-da-10',
          jurisdictionKey: 'state:NC',
          districtKey: 'county_union:NC:district-court-district-10',
          officeTypeId: 'district-attorney',
          title: 'District Attorney, Prosecutorial District 10',
          seats: 1,
          placeholder: false,
        },
      ],
    };

    expect(
      resolveOffice(row('NC DISTRICT ATTORNEY DISTRICT 01', 'CAMDEN', '2026-11-03'), daCtx),
    ).toBe('nc-da-1');
    expect(resolveOffice(row('DISTRICT ATTORNEY DISTRICT 10', 'WAKE', '2026-11-03'), daCtx)).toBe(
      'nc-da-10',
    );
    expect(
      resolveOffice(
        row('DISTRICT ATTORNEY PROSECUTORIAL DISTRICT 10', 'WAKE', '2026-11-03'),
        daCtx,
      ),
    ).toBe('nc-da-10');
    expect(
      resolveOffice(
        row('PROSECUTORIAL DISTRICT 1 DISTRICT ATTORNEY', 'CAMDEN', '2026-11-03'),
        daCtx,
      ),
    ).toBe('nc-da-1');
    expect(
      resolveOffice(row('NC DISTRICT ATTORNEY DISTRICT 99', 'WAKE', '2026-11-03'), daCtx),
    ).toBeNull();

    // Clerk of Superior Court with optional "the" or county in jurisdiction_text.
    expect(
      resolveOffice(
        row('DURHAM COUNTY CLERK OF THE SUPERIOR COURT', 'DURHAM', '2026-11-03'),
        ncParseContext,
      ),
    ).toBe('nc-durham-county-clerk-of-superior-court');
    expect(
      resolveOffice(row('CLERK OF SUPERIOR COURT', 'DURHAM', '2026-11-03'), ncParseContext),
    ).toBe('nc-durham-county-clerk-of-superior-court');
    expect(
      resolveOffice(row('CLERK OF SUPERIOR COURT', null, '2026-11-03'), ncParseContext),
    ).toBeNull();
  });

  it('resolves 2024 and 2026 NC Superior and District Court judge contests by district and seat number while rejecting pre-2024 renumbered districts', () => {
    const judgeCtx: ParseContext = {
      ...ncParseContext,
      offices: [
        ...ncParseContext.offices,
        {
          slug: 'nc-district-1-seat-1',
          jurisdictionKey: 'state:NC',
          districtKey: 'parent_fallback:state:NC:district-court-district-1-seat-1',
          officeTypeId: 'trial-judge',
          title: 'District Court Judge, District Court District 1, Seat 1',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nc-district-1-seat-4',
          jurisdictionKey: 'state:NC',
          districtKey: 'parent_fallback:state:NC:district-court-district-1-seat-4',
          officeTypeId: 'trial-judge',
          title: 'District Court Judge, District Court District 1, Seat 4',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nc-district-10a-seat-1',
          jurisdictionKey: 'state:NC',
          districtKey: 'parent_fallback:state:NC:district-court-district-10a-seat-1',
          officeTypeId: 'trial-judge',
          title: 'District Court Judge, District Court District 10A, Seat 1',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nc-district-32-seat-6',
          jurisdictionKey: 'state:NC',
          districtKey: 'parent_fallback:state:NC:district-court-district-32-seat-6',
          officeTypeId: 'trial-judge',
          title: 'District Court Judge, District Court District 32, Seat 6',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nc-superior-6a-seat-1',
          jurisdictionKey: 'state:NC',
          districtKey: 'parent_fallback:state:NC:superior-court-district-6a-seat-1',
          officeTypeId: 'trial-judge',
          title: 'Superior Court Judge, Superior Court District 6A, Seat 1',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nc-superior-16b-seat-2',
          jurisdictionKey: 'state:NC',
          districtKey: 'parent_fallback:state:NC:superior-court-district-16b-seat-2',
          officeTypeId: 'trial-judge',
          title: 'Superior Court Judge, Superior Court District 16B, Seat 2',
          seats: 1,
          placeholder: false,
        },
      ],
    };

    expect(ruleOf('NC DISTRICT COURT JUDGE DISTRICT 01 SEAT 01')).toBe('trial-judge');
    expect(ncDistrictText('NC DISTRICT COURT JUDGE DISTRICT 01 SEAT 04 (UNEXPIRED)')).toBe(
      'DISTRICT 01 SEAT 04',
    );
    expect(
      resolveOffice(
        row('NC DISTRICT COURT JUDGE DISTRICT 01 SEAT 01', 'CAMDEN', '2026-11-03'),
        judgeCtx,
      ),
    ).toBe('nc-district-1-seat-1');
    expect(
      resolveOffice(
        row('NC DISTRICT COURT JUDGE DISTRICT 01 SEAT 04 (UNEXPIRED)', 'CAMDEN', '2026-11-03'),
        judgeCtx,
      ),
    ).toBe('nc-district-1-seat-4');
    expect(
      resolveOffice(
        row('NC DISTRICT COURT JUDGE DISTRICT 10A SEAT 01 (REP)', 'WAKE', '2026-03-03'),
        judgeCtx,
      ),
    ).toBe('nc-district-10a-seat-1');
    expect(
      resolveOffice(
        row(
          'NC DISTRICT COURT JUDGE DISTRICT 32 SEAT 06 (UNEXPIRED) (REP)',
          'IREDELL',
          '2026-03-03',
        ),
        judgeCtx,
      ),
    ).toBe('nc-district-32-seat-6');
    expect(
      resolveOffice(
        row('NC SUPERIOR COURT JUDGE DISTRICT 06A SEAT 01', 'NEW HANOVER', '2024-11-05'),
        judgeCtx,
      ),
    ).toBe('nc-superior-6a-seat-1');
    expect(
      resolveOffice(
        row('NC SUPERIOR COURT JUDGE DISTRICT 16B SEAT 02 (DEM)', 'DURHAM', '2026-03-03'),
        judgeCtx,
      ),
    ).toBe('nc-superior-16b-seat-2');

    // Pre-2024 files carry pre-renumbering district numbers and must never match post-2023 seats.
    expect(
      resolveOffice(
        row('NC DISTRICT COURT JUDGE DISTRICT 01 SEAT 01', 'CAMDEN', '2020-11-03'),
        judgeCtx,
      ),
    ).toBeNull();
    expect(
      resolveOffice(
        row('NC SUPERIOR COURT JUDGE DISTRICT 16B SEAT 02', 'DURHAM', '2022-11-08'),
        judgeCtx,
      ),
    ).toBeNull();
    // Unmodeled seat numbers stay null.
    expect(
      resolveOffice(
        row('NC DISTRICT COURT JUDGE DISTRICT 01 SEAT 99', 'CAMDEN', '2026-11-03'),
        judgeCtx,
      ),
    ).toBeNull();
  });
});
