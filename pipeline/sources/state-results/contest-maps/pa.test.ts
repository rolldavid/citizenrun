import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { isPaMunicipalLabelWinner, reconcilePaSchoolBoardCycles, resolveOffice } from './pa.ts';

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
    source_url: 'https://www.electionreturns.pa.gov/',
    ...overrides,
  };
}

const JURISDICTIONS: readonly ContestJurisdiction[] = [
  { key: 'state:PA', kind: 'state', name: 'Pennsylvania', parentKey: null },
  { key: 'census:420001', kind: 'county', name: 'Allegheny County', parentKey: null },
  { key: 'census:420100', kind: 'city', name: 'Pittsburgh city', parentKey: null },
  { key: 'census:420200', kind: 'township', name: 'Lower Merion township', parentKey: null },
  {
    key: 'census:420300',
    kind: 'school_district',
    name: 'Lower Merion School District',
    parentKey: null,
  },
];

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'pa-us-sen-c1',
    title: 'U.S. Senator, Class 1',
    jurisdictionKey: 'state:PA',
    districtKey: 'tiger:state:42',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'pa-cd-12',
    title: 'U.S. Representative, Congressional District 12',
    jurisdictionKey: 'state:PA',
    districtKey: 'tiger:cd:4212',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'pa-gov',
    title: 'Governor of Pennsylvania',
    jurisdictionKey: 'state:PA',
    districtKey: 'tiger:state:42',
    officeTypeId: 'governor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'pa-ltgov',
    title: 'Lieutenant Governor of Pennsylvania',
    jurisdictionKey: 'state:PA',
    districtKey: 'tiger:state:42',
    officeTypeId: 'statewide-executive-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'pa-ag',
    title: 'Attorney General of Pennsylvania',
    jurisdictionKey: 'state:PA',
    districtKey: 'tiger:state:42',
    officeTypeId: 'attorney-general',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'pa-audgen',
    title: 'Auditor General of Pennsylvania',
    jurisdictionKey: 'state:PA',
    districtKey: 'tiger:state:42',
    officeTypeId: 'statewide-executive-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'pa-treas',
    title: 'State Treasurer of Pennsylvania',
    jurisdictionKey: 'state:PA',
    districtKey: 'tiger:state:42',
    officeTypeId: 'state-treasurer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'pa-sen-43',
    title: 'State Senator, District 43',
    jurisdictionKey: 'state:PA',
    districtKey: 'tiger:sldu:42043',
    officeTypeId: 'state-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'pa-house-23',
    title: 'State Representative, District 23',
    jurisdictionKey: 'state:PA',
    districtKey: 'tiger:sldl:42023',
    officeTypeId: 'state-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'pa-sc',
    title: 'Justice of the Supreme Court of Pennsylvania',
    jurisdictionKey: 'state:PA',
    districtKey: 'tiger:state:42',
    officeTypeId: 'state-appellate-judge',
    seats: 7,
    placeholder: false,
  },
  {
    slug: 'pa-sup',
    title: 'Judge of the Superior Court of Pennsylvania',
    jurisdictionKey: 'state:PA',
    districtKey: 'tiger:state:42',
    officeTypeId: 'state-appellate-judge',
    seats: 15,
    placeholder: false,
  },
  {
    slug: 'pa-comm-ct',
    title: 'Judge of the Commonwealth Court of Pennsylvania',
    jurisdictionKey: 'state:PA',
    districtKey: 'tiger:state:42',
    officeTypeId: 'state-appellate-judge',
    seats: 9,
    placeholder: false,
  },
  {
    slug: 'pa-phila-muni',
    title: 'Judge of the Philadelphia Municipal Court',
    jurisdictionKey: 'state:PA',
    districtKey: 'county_union:PA:court-district-1',
    officeTypeId: 'trial-judge',
    seats: 27,
    placeholder: false,
  },
  {
    slug: 'pa-cp-5',
    title: 'Judge of the Court of Common Pleas of Allegheny County',
    jurisdictionKey: 'state:PA',
    districtKey: 'county_union:PA:court-district-5',
    officeTypeId: 'trial-judge',
    seats: 43,
    placeholder: false,
  },
  {
    slug: 'pa-cp-17',
    title: 'Judge of the Court of Common Pleas of the Seventeenth Judicial District',
    jurisdictionKey: 'state:PA',
    districtKey: 'county_union:PA:court-district-17',
    officeTypeId: 'trial-judge',
    seats: 2,
    placeholder: false,
  },
  {
    slug: 'pa-phila-da',
    title: 'Philadelphia District Attorney',
    jurisdictionKey: 'census:420101',
    districtKey: 'tiger:county:42101',
    officeTypeId: 'district-attorney',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'pa-allegheny-da',
    title: 'Allegheny County District Attorney',
    jurisdictionKey: 'census:420001',
    districtKey: 'tiger:county:42003',
    officeTypeId: 'district-attorney',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'pa-allegheny-proth',
    title: 'Allegheny County Prothonotary',
    jurisdictionKey: 'census:420001',
    districtKey: 'tiger:county:42003',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'pa-pgh-mayor',
    title: 'Pittsburgh city Mayor',
    jurisdictionKey: 'census:420100',
    districtKey: 'tiger:place:4261000',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'pa-pgh-council-8',
    title: 'Pittsburgh city Council Member, District 8',
    jurisdictionKey: 'census:420100',
    districtKey: 'parent_fallback:census:420100:district-8',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'pa-lm-sup',
    title: 'Lower Merion township Board of Supervisors',
    jurisdictionKey: 'census:420200',
    districtKey: 'tiger:cousub:4209144976',
    officeTypeId: 'township-board',
    seats: 3,
    placeholder: false,
  },
  {
    slug: 'pa-lm-sd',
    title: 'Lower Merion School District Board of School Directors',
    jurisdictionKey: 'census:420300',
    districtKey: 'tiger:unsd:4214040',
    officeTypeId: 'school-board',
    seats: 9,
    placeholder: false,
  },
  {
    slug: 'pa-allegheny-judge-swissvale-d-2',
    title: 'Allegheny County Judge of Elections, Precinct SWISSVALE D 2',
    jurisdictionKey: 'census:420001',
    districtKey: 'precinct:PA:42003:00F750',
    officeTypeId: 'county-clerk',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'pa-allegheny-inspector-swissvale-d-2',
    title: 'Allegheny County Inspector of Elections, Precinct SWISSVALE D 2',
    jurisdictionKey: 'census:420001',
    districtKey: 'precinct:PA:42003:00F750',
    officeTypeId: 'county-clerk',
    seats: 2,
    placeholder: false,
  },
  {
    slug: 'pa-phila-judge-w-1-p-1',
    title: 'Philadelphia Judge of Elections, Precinct PHILADELPHIA W 1 P 1',
    jurisdictionKey: 'census:420101',
    districtKey: 'precinct:PA:42101:000101',
    officeTypeId: 'county-clerk',
    seats: 1,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  state: 'PA',
  today: '2026-12-01',
  checkedAt: '2026-12-01T00:00:00Z',
  jurisdictions: JURISDICTIONS,
  districts: [],
  offices: OFFICES,
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('PA results contest map', () => {
  it('resolves federal, statewide executive, and legislative contests', () => {
    expect(resolveOffice(row('United States Senator'), PARSE)).toBe('pa-us-sen-c1');
    expect(resolveOffice(row('Representative in Congress, 12th District'), PARSE)).toBe('pa-cd-12');
    expect(resolveOffice(row('Governor'), PARSE)).toBe('pa-gov');
    expect(resolveOffice(row('Lieutenant Governor'), PARSE)).toBe('pa-ltgov');
    expect(resolveOffice(row('Attorney General'), PARSE)).toBe('pa-ag');
    expect(resolveOffice(row('Auditor General'), PARSE)).toBe('pa-audgen');
    expect(resolveOffice(row('State Treasurer'), PARSE)).toBe('pa-treas');
    expect(resolveOffice(row('Senator in the General Assembly, 43rd District'), PARSE)).toBe(
      'pa-sen-43',
    );
    expect(resolveOffice(row('Representative in the General Assembly, 23rd District'), PARSE)).toBe(
      'pa-house-23',
    );
  });

  it('resolves statewide appellate, Common Pleas, and Philadelphia Municipal courts', () => {
    expect(resolveOffice(row('Justice of the Supreme Court'), PARSE)).toBe('pa-sc');
    expect(resolveOffice(row('Judge of the Superior Court'), PARSE)).toBe('pa-sup');
    expect(resolveOffice(row('Judge of the Commonwealth Court'), PARSE)).toBe('pa-comm-ct');
    expect(resolveOffice(row('Judge of the Philadelphia Municipal Court'), PARSE)).toBe(
      'pa-phila-muni',
    );
    expect(
      resolveOffice(row('Judge of the Court of Common Pleas of Allegheny County'), PARSE),
    ).toBe('pa-cp-5');
    expect(
      resolveOffice(row('Judge of the Court of Common Pleas, 17th Judicial District'), PARSE),
    ).toBe('pa-cp-17');
  });

  it('resolves county row officers, municipal, township, and school director contests', () => {
    expect(resolveOffice(row('Philadelphia District Attorney'), PARSE)).toBe('pa-phila-da');
    expect(resolveOffice(row('Allegheny County District Attorney'), PARSE)).toBe('pa-allegheny-da');
    expect(resolveOffice(row('Allegheny County Prothonotary'), PARSE)).toBe('pa-allegheny-proth');
    expect(resolveOffice(row('Pittsburgh Mayor'), PARSE)).toBe('pa-pgh-mayor');
    expect(resolveOffice(row('Pittsburgh City Council, District 8'), PARSE)).toBe(
      'pa-pgh-council-8',
    );
    expect(resolveOffice(row('Township Supervisor Lower Merion'), PARSE)).toBe('pa-lm-sup');
    expect(resolveOffice(row('School Director Lower Merion'), PARSE)).toBe('pa-lm-sd');
  });

  it('rejects presidential, amendments, election inspectors, and wrong state', () => {
    expect(resolveOffice(row('President of the United States'), PARSE)).toBeNull();
    expect(resolveOffice(row('Proposed Constitutional Amendment 1'), PARSE)).toBeNull();
    expect(resolveOffice(row('Inspector of Election'), PARSE)).toBeNull();
    expect(resolveOffice(row('Constable'), PARSE)).toBeNull();
    expect(resolveOffice(row('Governor'), { ...PARSE, state: 'NJ' })).toBeNull();
  });

  it('handles Vote for N, Full Term, Twp/SD abbreviations, township commissioners, and post-office municipal names', () => {
    expect(
      resolveOffice(row('Township Commissioner Lower Merion Twp (Full Term) (Vote for 2)'), PARSE),
    ).toBe('pa-lm-sup');
    expect(resolveOffice(row('School Director Lower Merion SD (Vote for 4)'), PARSE)).toBe(
      'pa-lm-sd',
    );
    expect(resolveOffice(row('District Attorney of Allegheny County (Vote for 1)'), PARSE)).toBe(
      'pa-allegheny-da',
    );
    expect(resolveOffice(row('Member of Council Pittsburgh District 8 (4 Yr Term)'), PARSE)).toBe(
      'pa-pgh-council-8',
    );
    expect(resolveOffice(row('Township Commissioner Unknown Twp'), PARSE)).toBeNull();
  });

  it('resolves precinct Judge of Elections and Inspector of Elections contests', () => {
    expect(
      resolveOffice(
        row('Swissvale District 02 Judge of Elections', { jurisdiction_text: 'Allegheny County' }),
        PARSE,
      ),
    ).toBe('pa-allegheny-judge-swissvale-d-2');
    expect(
      resolveOffice(
        row('Majority Inspector of Elections Swissvale D 2', {
          jurisdiction_text: 'Allegheny County',
        }),
        PARSE,
      ),
    ).toBe('pa-allegheny-inspector-swissvale-d-2');
    expect(
      resolveOffice(
        row('Judge of Elections', {
          jurisdiction_text: 'Philadelphia',
          district_text: 'Philadelphia Ward 01 Division 01',
        }),
        PARSE,
      ),
    ).toBe('pa-phila-judge-w-1-p-1');
  });

  it('matches PA school districts anywhere in the title, with short forms/abbreviations and county disambiguation', () => {
    const schoolJurisdictions: readonly ContestJurisdiction[] = [
      { key: 'state:PA', kind: 'state', name: 'Pennsylvania', parentKey: null },
      { key: 'census:42005', kind: 'county', name: 'Armstrong County', parentKey: null },
      { key: 'census:42011', kind: 'county', name: 'Berks County', parentKey: null },
      { key: 'census:42041', kind: 'county', name: 'Cumberland County', parentKey: null },
      { key: 'census:42047', kind: 'county', name: 'Elk County', parentKey: null },
      { key: 'census:42055', kind: 'county', name: 'Franklin County', parentKey: null },
      { key: 'census:42081', kind: 'county', name: 'Lycoming County', parentKey: null },
      { key: 'census:42095', kind: 'county', name: 'Northampton County', parentKey: null },
      { key: 'census:42097', kind: 'county', name: 'Northumberland County', parentKey: null },
      {
        key: 'census:182506',
        kind: 'school_district',
        name: 'Armstrong School District',
        parentKey: 'census:42005',
      },
      {
        key: 'census:182519',
        kind: 'school_district',
        name: 'Wilson School District',
        parentKey: 'census:42011',
      },
      {
        key: 'census:118539',
        kind: 'school_district',
        name: 'Wilson Area School District',
        parentKey: 'census:42095',
      },
      {
        key: 'census:118478',
        kind: 'school_district',
        name: 'Carlisle Area School District',
        parentKey: 'census:42041',
      },
      {
        key: 'census:118493',
        kind: 'school_district',
        name: 'Chambersburg Area School District',
        parentKey: 'census:42055',
      },
      {
        key: 'census:182634',
        kind: 'school_district',
        name: 'Williamsport Area School District',
        parentKey: 'census:42081',
      },
      {
        key: 'census:112769',
        kind: 'school_district',
        name: 'Waynesboro Area School District',
        parentKey: 'census:42055',
      },
      {
        key: 'census:182644',
        kind: 'school_district',
        name: 'Mount Carmel Area School District',
        parentKey: 'census:42097',
      },
      {
        key: 'census:210889',
        kind: 'school_district',
        name: 'St. Marys Area School District',
        parentKey: 'census:42047',
      },
    ];
    const schoolOffices: readonly ContestOffice[] = [
      {
        slug: 'pa-armstrong-sd',
        title: 'Armstrong School District Board of School Directors',
        jurisdictionKey: 'census:182506',
        districtKey: 'tiger:unsd:4201001',
        officeTypeId: 'school-board',
        seats: 9,
        placeholder: false,
      },
      {
        slug: 'pa-wilson-berks-sd',
        title: 'Wilson School District Board of School Directors',
        jurisdictionKey: 'census:182519',
        districtKey: 'tiger:unsd:4201002',
        officeTypeId: 'school-board',
        seats: 9,
        placeholder: false,
      },
      {
        slug: 'pa-wilson-northampton-sd',
        title: 'Wilson Area School District Board of School Directors',
        jurisdictionKey: 'census:118539',
        districtKey: 'tiger:unsd:4201003',
        officeTypeId: 'school-board',
        seats: 9,
        placeholder: false,
      },
      {
        slug: 'pa-carlisle-sd',
        title: 'Carlisle Area School District Board of School Directors',
        jurisdictionKey: 'census:118478',
        districtKey: 'tiger:unsd:4201004',
        officeTypeId: 'school-board',
        seats: 9,
        placeholder: false,
      },
      {
        slug: 'pa-chambersburg-sd',
        title: 'Chambersburg Area School District Board of School Directors',
        jurisdictionKey: 'census:118493',
        districtKey: 'tiger:unsd:4201005',
        officeTypeId: 'school-board',
        seats: 9,
        placeholder: false,
      },
      {
        slug: 'pa-williamsport-sd',
        title: 'Williamsport Area School District Board of School Directors',
        jurisdictionKey: 'census:182634',
        districtKey: 'tiger:unsd:4201006',
        officeTypeId: 'school-board',
        seats: 9,
        placeholder: false,
      },
      {
        slug: 'pa-waynesboro-sd',
        title: 'Waynesboro Area School District Board of School Directors',
        jurisdictionKey: 'census:112769',
        districtKey: 'tiger:unsd:4201007',
        officeTypeId: 'school-board',
        seats: 9,
        placeholder: false,
      },
      {
        slug: 'pa-mcasd',
        title: 'Mount Carmel Area School District Board of School Directors',
        jurisdictionKey: 'census:182644',
        districtKey: 'tiger:unsd:4201008',
        officeTypeId: 'school-board',
        seats: 9,
        placeholder: false,
      },
      {
        slug: 'pa-sma',
        title: 'St. Marys Area School District Board of School Directors',
        jurisdictionKey: 'census:210889',
        districtKey: 'tiger:unsd:4201009',
        officeTypeId: 'school-board',
        seats: 9,
        placeholder: false,
      },
    ];
    const schoolParse: ParseContext = {
      ...PARSE,
      jurisdictions: schoolJurisdictions,
      offices: schoolOffices,
    };

    // Short forms and district names embedded anywhere in the heading.
    expect(
      resolveOffice(
        row('School Director - Region 1 - Wmspt Area SD (4 Year Term)', {
          jurisdiction_text: 'Lycoming County',
        }),
        schoolParse,
      ),
    ).toBe('pa-williamsport-sd');
    expect(
      resolveOffice(
        row('MCASD School Director 4 Yr (Vote for 5)', {
          jurisdiction_text: 'Northumberland County',
        }),
        schoolParse,
      ),
    ).toBe('pa-mcasd');
    expect(
      resolveOffice(
        row('Region II - School Director SMA - At Large', {
          jurisdiction_text: 'Elk County',
        }),
        schoolParse,
      ),
    ).toBe('pa-sma');
    expect(
      resolveOffice(
        row('School Director ASD (4 Year Term)', {
          jurisdiction_text: 'Armstrong County',
        }),
        schoolParse,
      ),
    ).toBe('pa-armstrong-sd');

    // Same acronym or identical district name disambiguated by the county of the results file.
    expect(
      resolveOffice(
        row('School Director CASD', { jurisdiction_text: 'Cumberland County' }),
        schoolParse,
      ),
    ).toBe('pa-carlisle-sd');
    expect(
      resolveOffice(
        row('School Director CASD', { jurisdiction_text: 'Franklin County' }),
        schoolParse,
      ),
    ).toBe('pa-chambersburg-sd');
    expect(
      resolveOffice(
        row('School Director WASD - 2 Year Term', { jurisdiction_text: 'Lycoming County' }),
        schoolParse,
      ),
    ).toBe('pa-williamsport-sd');
    expect(
      resolveOffice(
        row('School Director WASD - 4 Year Term', { jurisdiction_text: 'Franklin County' }),
        schoolParse,
      ),
    ).toBe('pa-waynesboro-sd');
    expect(
      resolveOffice(
        row('School Director - Wilson SD', { jurisdiction_text: 'Berks County' }),
        schoolParse,
      ),
    ).toBe('pa-wilson-berks-sd');
    expect(
      resolveOffice(
        row('School Director - Wilson SD', { jurisdiction_text: 'Northampton County' }),
        schoolParse,
      ),
    ).toBe('pa-wilson-northampton-sd');
    // Without county, ambiguous identical district names fail closed.
    expect(resolveOffice(row('School Director - Wilson SD'), schoolParse)).toBeNull();
    expect(resolveOffice(row('School Director CASD'), schoolParse)).toBeNull();
  });

  it('rejects any winner containing Township, Borough, or Ward', () => {
    expect(isPaMunicipalLabelWinner('Tunkhannock Township')).toBe(true);
    expect(isPaMunicipalLabelWinner('Meshoppen Borough')).toBe(true);
    expect(isPaMunicipalLabelWinner('First Ward')).toBe(true);
    expect(isPaMunicipalLabelWinner('Alice Mercer')).toBe(false);

    expect(
      resolveOffice(row('School Director Lower Merion SD', { name: 'Eaton Township' }), PARSE),
    ).toBeNull();
    expect(
      resolveOffice(
        row('School Director Lower Merion SD', { name: 'Factoryville Borough' }),
        PARSE,
      ),
    ).toBeNull();
    expect(
      resolveOffice(row('School Director Lower Merion SD', { name: 'Second Ward' }), PARSE),
    ).toBeNull();
  });

  it('holds 2-year unexpired 2025 winners when the departed 2023 seat is ambiguous, and seats them when explicit', () => {
    const winners2023 = [
      'Alice Mercer',
      'Brian Patel',
      'Carla Gomez',
      'Devon Brooks',
      'Elena Sato',
    ];
    const winners2025Full = ['Frank Lin', 'Grace Okafor', 'Henry Alvarez', 'Iris Chen'];

    // Without a 2-year unexpired race, 5 (2023) + 4 (2025) = 9 seats cleanly.
    const clean = reconcilePaSchoolBoardCycles({
      seats: 9,
      winners2023,
      winners2025Full,
      winners2025Unexpired: [],
    });
    expect(clean.status).toBe('resolved');
    expect(clean.seated).toHaveLength(9);

    // With a 2-year unexpired winner in 2025 and no record of which 2023 winner vacated, hold both
    // cohorts rather than guessing who left.
    const held = reconcilePaSchoolBoardCycles({
      seats: 9,
      winners2023,
      winners2025Full,
      winners2025Unexpired: ['Jordan Kim'],
    });
    expect(held.status).toBe('held_ambiguous_unexpired');
    expect(held.seated).toEqual(winners2025Full);
    expect(held.held2023).toEqual(winners2023);
    expect(held.heldUnexpired2025).toEqual(['Jordan Kim']);

    // When the vacated 2023 seat is explicitly known, the unexpired winner replaces that seat cleanly.
    const replaced = reconcilePaSchoolBoardCycles({
      seats: 9,
      winners2023,
      winners2025Full,
      winners2025Unexpired: ['Jordan Kim'],
      departed2023: ['Devon Brooks'],
    });
    expect(replaced.status).toBe('resolved');
    expect(replaced.seated).toHaveLength(9);
    expect(replaced.seated).toContain('Jordan Kim');
    expect(replaced.seated).not.toContain('Devon Brooks');

    // Municipal label winners are rejected before reconciliation.
    const filtered = reconcilePaSchoolBoardCycles({
      seats: 9,
      winners2023: ['Tunkhannock Township', 'Alice Mercer'],
      winners2025Full: ['Meshoppen Borough', 'Frank Lin'],
      winners2025Unexpired: ['Third Ward'],
    });
    expect(filtered.status).toBe('resolved');
    expect(filtered.seated).toEqual(['Frank Lin', 'Alice Mercer']);
    expect(filtered.rejectedMunicipalLabels).toEqual([
      'Meshoppen Borough',
      'Tunkhannock Township',
      'Third Ward',
    ]);
  });

  it('resolves city, borough, township, ward, and high constable contests while enforcing legal type words and county scoping', () => {
    const constableJurisdictions: readonly ContestJurisdiction[] = [
      { key: 'state:PA', kind: 'state', name: 'Pennsylvania', parentKey: null },
      { key: 'census:42095', kind: 'county', name: 'Northampton County', parentKey: null },
      { key: 'census:42049', kind: 'county', name: 'Erie County', parentKey: null },
      { key: 'census:42007', kind: 'county', name: 'Beaver County', parentKey: null },
      { key: 'census:42101', kind: 'city', name: 'Philadelphia city', parentKey: null },
      { key: 'census:420951', kind: 'city', name: 'Bethlehem city', parentKey: 'census:42095' },
      {
        key: 'census:420952',
        kind: 'township',
        name: 'Bethlehem township',
        parentKey: 'census:42095',
      },
      { key: 'census:420071', kind: 'city', name: 'Darlington borough', parentKey: 'census:42007' },
      {
        key: 'census:420072',
        kind: 'township',
        name: 'Darlington township',
        parentKey: 'census:42007',
      },
      { key: 'census:420491', kind: 'city', name: 'Girard borough', parentKey: 'census:42049' },
      {
        key: 'census:420492',
        kind: 'township',
        name: 'Girard township',
        parentKey: 'census:42049',
      },
    ];

    const constableOffices: readonly ContestOffice[] = [
      {
        slug: 'pa-bethlehem-city-constable-ward-1',
        title: 'Bethlehem city Constable, Ward 1',
        jurisdictionKey: 'census:420951',
        districtKey: 'parent_fallback:census:420951:ward-1',
        officeTypeId: 'county-row-other',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'pa-bethlehem-city-constable-ward-2',
        title: 'Bethlehem city Constable, Ward 2',
        jurisdictionKey: 'census:420951',
        districtKey: 'parent_fallback:census:420951:ward-2',
        officeTypeId: 'county-row-other',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'pa-bethlehem-township-constable',
        title: 'Bethlehem township Constable',
        jurisdictionKey: 'census:420952',
        districtKey: 'tiger:cousub:4209506096',
        officeTypeId: 'county-row-other',
        seats: 2,
        placeholder: false,
      },
      {
        slug: 'pa-darlington-borough-high-constable',
        title: 'Darlington borough High Constable',
        jurisdictionKey: 'census:420071',
        districtKey: 'tiger:place:4218224',
        officeTypeId: 'county-row-other',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'pa-darlington-borough-constable',
        title: 'Darlington borough Constable',
        jurisdictionKey: 'census:420071',
        districtKey: 'tiger:place:4218224',
        officeTypeId: 'county-row-other',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'pa-girard-township-constable',
        title: 'Girard township Constable',
        jurisdictionKey: 'census:420492',
        districtKey: 'tiger:cousub:4204929544',
        officeTypeId: 'county-row-other',
        seats: 1,
        placeholder: false,
      },
    ];

    const parseCtx: ParseContext = {
      state: 'PA',
      today: '2027-11-15',
      checkedAt: '2027-11-15T12:00:00Z',
      jurisdictions: constableJurisdictions,
      districts: [],
      offices: constableOffices,
      elections: [],
      tracks: [],
      officeholders: [],
    };

    // Ward-specific city constable and township constable resolve cleanly.
    expect(
      resolveOffice(
        row('Constable Bethlehem City Ward 1', {
          jurisdiction_text: 'Northampton County',
          election_date: '2027-11-02',
        }),
        parseCtx,
      ),
    ).toBe('pa-bethlehem-city-constable-ward-1');

    expect(
      resolveOffice(
        row('Bethlehem Township Constable (6 Year Term)', {
          jurisdiction_text: 'Northampton County',
          election_date: '2027-11-02',
        }),
        parseCtx,
      ),
    ).toBe('pa-bethlehem-township-constable');

    // High Constable resolves to the high-constable seat distinct from regular constable.
    expect(
      resolveOffice(
        row('High Constable Darlington Borough', {
          jurisdiction_text: 'Beaver County',
          election_date: '2027-11-02',
        }),
        parseCtx,
      ),
    ).toBe('pa-darlington-borough-high-constable');

    expect(
      resolveOffice(
        row('Constable Darlington Borough', {
          jurisdiction_text: 'Beaver County',
          election_date: '2027-11-02',
        }),
        parseCtx,
      ),
    ).toBe('pa-darlington-borough-constable');

    // Bare collision-prone municipality names without legal type words fail closed (return null).
    expect(
      resolveOffice(
        row('Constable Bethlehem', {
          jurisdiction_text: 'Northampton County',
          election_date: '2027-11-02',
        }),
        parseCtx,
      ),
    ).toBeNull();

    expect(
      resolveOffice(
        row('Constable Girard', {
          jurisdiction_text: 'Erie County',
          election_date: '2027-11-02',
        }),
        parseCtx,
      ),
    ).toBeNull();

    // Explicit type word in Erie County resolves cleanly.
    expect(
      resolveOffice(
        row('Constable Girard Township', {
          jurisdiction_text: 'Erie County',
          election_date: '2027-11-02',
        }),
        parseCtx,
      ),
    ).toBe('pa-girard-township-constable');

    // Deputy constable and Philadelphia are rejected cleanly.
    expect(
      resolveOffice(
        row('Deputy Constable Bethlehem Township', {
          jurisdiction_text: 'Northampton County',
          election_date: '2027-11-02',
        }),
        parseCtx,
      ),
    ).toBeNull();
    expect(
      resolveOffice(
        row('Constable Philadelphia City', {
          jurisdiction_text: 'Philadelphia County',
          election_date: '2027-11-02',
        }),
        parseCtx,
      ),
    ).toBeNull();
  });
});
