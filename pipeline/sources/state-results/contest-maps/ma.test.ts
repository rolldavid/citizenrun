import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { resolveOffice } from './ma.ts';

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
    source_url: 'https://electionstats.state.ma.us/',
    ...overrides,
  };
}

const JURISDICTIONS: readonly ContestJurisdiction[] = [
  { key: 'state:MA', kind: 'state', name: 'Massachusetts', parentKey: null },
  { key: 'census:250001', kind: 'county', name: 'Norfolk County', parentKey: null },
  { key: 'census:250100', kind: 'city', name: 'Boston city', parentKey: null },
  { key: 'census:250200', kind: 'township', name: 'Brookline town', parentKey: null },
];

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'ma-us-sen-c1',
    title: 'U.S. Senator, Class 1',
    jurisdictionKey: 'state:MA',
    districtKey: 'tiger:state:25',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ma-cd-7',
    title: 'U.S. Representative, Congressional District 7',
    jurisdictionKey: 'state:MA',
    districtKey: 'tiger:cd:2507',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ma-gov',
    title: 'Governor of Massachusetts',
    jurisdictionKey: 'state:MA',
    districtKey: 'tiger:state:25',
    officeTypeId: 'governor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ma-sec',
    title: 'Secretary of the Commonwealth of Massachusetts',
    jurisdictionKey: 'state:MA',
    districtKey: 'tiger:state:25',
    officeTypeId: 'secretary-of-state',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ma-ag',
    title: 'Attorney General of Massachusetts',
    jurisdictionKey: 'state:MA',
    districtKey: 'tiger:state:25',
    officeTypeId: 'attorney-general',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ma-treas',
    title: 'Treasurer and Receiver-General of Massachusetts',
    jurisdictionKey: 'state:MA',
    districtKey: 'tiger:state:25',
    officeTypeId: 'state-treasurer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ma-aud',
    title: 'State Auditor of Massachusetts',
    jurisdictionKey: 'state:MA',
    districtKey: 'tiger:state:25',
    officeTypeId: 'statewide-executive-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ma-councillor-4',
    title: "Governor's Councillor, District 4",
    jurisdictionKey: 'state:MA',
    districtKey: 'parent_fallback:state:MA:district-4',
    officeTypeId: 'statewide-executive-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ma-sen-1-suffolk',
    title: 'State Senator, First Suffolk',
    jurisdictionKey: 'state:MA',
    districtKey: 'tiger:sldu:25D30',
    officeTypeId: 'state-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ma-sen-bfh',
    title: 'State Senator, Berkshire, Hampden, Franklin and Hampshire',
    jurisdictionKey: 'state:MA',
    districtKey: 'tiger:sldu:25D01',
    officeTypeId: 'state-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ma-house-10-bristol',
    title: 'State Representative, 10th Bristol',
    jurisdictionKey: 'state:MA',
    districtKey: 'tiger:sldl:25019',
    officeTypeId: 'state-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ma-da-suffolk',
    title: 'District Attorney, Suffolk District',
    jurisdictionKey: 'state:MA',
    districtKey: 'county_union:MA:ma-da-suffolk',
    officeTypeId: 'district-attorney',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ma-suffolk-sheriff',
    title: 'Suffolk County Sheriff',
    jurisdictionKey: 'state:MA',
    districtKey: 'county_union:MA:ma-county-suffolk',
    officeTypeId: 'sheriff',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ma-suffolk-probate',
    title: 'Suffolk County Register of Probate',
    jurisdictionKey: 'state:MA',
    districtKey: 'county_union:MA:ma-county-suffolk',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ma-deeds-mid-south',
    title: 'Register of Deeds, Middlesex Southern District',
    jurisdictionKey: 'state:MA',
    districtKey: 'county_union:MA:ma-registry-middlesex-southern',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ma-norfolk-comm',
    title: 'Norfolk County Commissioner',
    jurisdictionKey: 'census:250001',
    districtKey: 'tiger:county:25021',
    officeTypeId: 'county-commission',
    seats: 3,
    placeholder: false,
  },
  {
    slug: 'ma-boston-mayor',
    title: 'Boston city Mayor',
    jurisdictionKey: 'census:250100',
    districtKey: 'tiger:place:2507000',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ma-boston-council-al',
    title: 'Boston city City Council, At Large',
    jurisdictionKey: 'census:250100',
    districtKey: 'tiger:place:2507000',
    officeTypeId: 'city-council',
    seats: 4,
    placeholder: false,
  },
  {
    slug: 'ma-boston-council-3',
    title: 'Boston city City Council, District 3',
    jurisdictionKey: 'census:250100',
    districtKey: 'parent_fallback:census:250100:district-3',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ma-brookline-clerk',
    title: 'Brookline town Town Clerk',
    jurisdictionKey: 'census:250200',
    districtKey: 'tiger:cousub:2502109210',
    officeTypeId: 'township-officer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ma-worcester-sc-a',
    title: 'Worcester School Committee District A',
    jurisdictionKey: 'census:250300',
    districtKey: 'parent_fallback:census:250300:district-a',
    officeTypeId: 'school-board',
    seats: 1,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  state: 'MA',
  today: '2026-12-01',
  checkedAt: '2026-12-01T00:00:00Z',
  jurisdictions: JURISDICTIONS,
  districts: [],
  offices: OFFICES,
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('MA results contest map', () => {
  it('resolves federal, statewide executive, and Governor Council contests', () => {
    expect(resolveOffice(row('United States Senator'), PARSE)).toBe('ma-us-sen-c1');
    expect(resolveOffice(row('Representative in Congress', { district_text: '7th' }), PARSE)).toBe(
      'ma-cd-7',
    );
    expect(resolveOffice(row('Governor'), PARSE)).toBe('ma-gov');
    expect(resolveOffice(row('Secretary of the Commonwealth'), PARSE)).toBe('ma-sec');
    expect(resolveOffice(row('Attorney General'), PARSE)).toBe('ma-ag');
    expect(resolveOffice(row('Treasurer'), PARSE)).toBe('ma-treas');
    expect(resolveOffice(row('Auditor'), PARSE)).toBe('ma-aud');
    expect(resolveOffice(row('Councillor, Fourth District'), PARSE)).toBe('ma-councillor-4');
  });

  it('resolves named Massachusetts General Court districts in word and numeric ordinal forms', () => {
    expect(resolveOffice(row('Senator in General Court, First Suffolk'), PARSE)).toBe(
      'ma-sen-1-suffolk',
    );
    expect(resolveOffice(row('State Senator', { district_text: '1st Suffolk' }), PARSE)).toBe(
      'ma-sen-1-suffolk',
    );
    expect(
      resolveOffice(
        row('Senator in General Court, Berkshire-Hampden-Franklin-Hampshire District'),
        PARSE,
      ),
    ).toBe('ma-sen-bfh');
    expect(resolveOffice(row('Representative in General Court, Tenth Bristol'), PARSE)).toBe(
      'ma-house-10-bristol',
    );
    expect(resolveOffice(row('State Representative, 10th Bristol District'), PARSE)).toBe(
      'ma-house-10-bristol',
    );
  });

  it('resolves district attorneys, county row officers, municipal, town, and school committee contests', () => {
    expect(resolveOffice(row('District Attorney, Suffolk District'), PARSE)).toBe('ma-da-suffolk');
    expect(resolveOffice(row('Suffolk County Sheriff'), PARSE)).toBe('ma-suffolk-sheriff');
    expect(resolveOffice(row('Suffolk County Register of Probate'), PARSE)).toBe(
      'ma-suffolk-probate',
    );
    expect(resolveOffice(row('Register of Deeds, Middlesex Southern District'), PARSE)).toBe(
      'ma-deeds-mid-south',
    );
    expect(resolveOffice(row('Norfolk County Commissioner'), PARSE)).toBe('ma-norfolk-comm');
    expect(resolveOffice(row('Boston Mayor'), PARSE)).toBe('ma-boston-mayor');
    expect(resolveOffice(row('Boston City Councillor At-Large'), PARSE)).toBe(
      'ma-boston-council-al',
    );
    expect(resolveOffice(row('Boston City Council, District 3'), PARSE)).toBe(
      'ma-boston-council-3',
    );
    expect(resolveOffice(row('Brookline Town Clerk'), PARSE)).toBe('ma-brookline-clerk');
    expect(resolveOffice(row('Worcester School Committee, District A'), PARSE)).toBe(
      'ma-worcester-sc-a',
    );
  });

  it('rejects presidential, ballot questions, party committees, and wrong state', () => {
    expect(resolveOffice(row('President and Vice President'), PARSE)).toBeNull();
    expect(resolveOffice(row('Question 1'), PARSE)).toBeNull();
    expect(resolveOffice(row('State Committee Man'), PARSE)).toBeNull();
    expect(resolveOffice(row('Governor'), { ...PARSE, state: 'CT' })).toBeNull();
  });

  it('repairs all four PD43+ title faults across 2022, 2024, and 2026 county and council seats', () => {
    const counties = [
      'Barnstable',
      'Berkshire',
      'Bristol',
      'Dukes',
      'Essex',
      'Franklin',
      'Hampden',
      'Hampshire',
      'Middlesex',
      'Nantucket',
      'Norfolk',
      'Plymouth',
      'Suffolk',
      'Worcester',
    ] as const;

    const fullJurisdictions: ContestJurisdiction[] = [
      { key: 'state:MA', kind: 'state', name: 'Massachusetts', parentKey: null },
      ...counties.map((name, i) => ({
        key: `census:250${String(i + 1).padStart(3, '0')}`,
        kind: 'county' as const,
        name: `${name} County`,
        parentKey: null,
      })),
    ];

    const countyKeyOf = (name: string): string => {
      const found = fullJurisdictions.find((j) => j.name === `${name} County`);
      if (found === undefined) throw new Error(`missing county ${name}`);
      return found.key;
    };

    const fullOffices: ContestOffice[] = [
      // 8 Governor's Council seats
      ...Array.from({ length: 8 }, (_, idx) => ({
        slug: `ma-councillor-${String(idx + 1)}`,
        title: `Governor's Councillor, District ${String(idx + 1)}`,
        jurisdictionKey: 'state:MA',
        districtKey: `parent_fallback:state:MA:district-${String(idx + 1)}`,
        officeTypeId: 'statewide-executive-other',
        seats: 1,
        placeholder: false,
      })),
      // 14 Sheriffs + 14 Registers of Probate + 13 non-Suffolk Clerks
      ...counties.flatMap((name) => {
        const low = name.toLowerCase();
        const list: ContestOffice[] = [
          {
            slug: `ma-${low}-sheriff`,
            title: `${name} County Sheriff`,
            jurisdictionKey: 'state:MA',
            districtKey: `county_union:MA:ma-county-${low}`,
            officeTypeId: 'sheriff',
            seats: 1,
            placeholder: false,
          },
          {
            slug: `ma-${low}-probate`,
            title: `${name} County Register of Probate`,
            jurisdictionKey: 'state:MA',
            districtKey: `county_union:MA:ma-county-${low}`,
            officeTypeId: 'county-row-other',
            seats: 1,
            placeholder: false,
          },
        ];
        if (name !== 'Suffolk') {
          list.push({
            slug: `ma-${low}-clerk`,
            title: `${name} County Clerk of Courts`,
            jurisdictionKey: 'state:MA',
            districtKey: `county_union:MA:ma-county-${low}`,
            officeTypeId: 'county-row-other',
            seats: 1,
            placeholder: false,
          });
        }
        return list;
      }),
      // 3 Suffolk County Clerks
      {
        slug: 'ma-suffolk-clerk-sjc',
        title: 'Clerk of the Supreme Judicial Court for Suffolk County',
        jurisdictionKey: 'state:MA',
        districtKey: 'county_union:MA:ma-county-suffolk',
        officeTypeId: 'county-row-other',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ma-suffolk-clerk-civil',
        title: 'Clerk of the Superior Court for Civil Business, Suffolk County',
        jurisdictionKey: 'state:MA',
        districtKey: 'county_union:MA:ma-county-suffolk',
        officeTypeId: 'county-row-other',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ma-suffolk-clerk-criminal',
        title: 'Clerk of the Superior Court for Criminal Business, Suffolk County',
        jurisdictionKey: 'state:MA',
        districtKey: 'county_union:MA:ma-county-suffolk',
        officeTypeId: 'county-row-other',
        seats: 1,
        placeholder: false,
      },
      // 3 County Treasurers + 4 County Commissioners (+ Barnstable Assembly Delegates sharing type)
      ...(['Bristol', 'Norfolk', 'Plymouth'] as const).flatMap((name) => [
        {
          slug: `ma-${name.toLowerCase()}-treasurer`,
          title: `${name} County Treasurer`,
          jurisdictionKey: countyKeyOf(name),
          districtKey: `tiger:county:${name.toLowerCase()}`,
          officeTypeId: 'county-treasurer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: `ma-${name.toLowerCase()}-commissioner`,
          title: `${name} County Commissioner`,
          jurisdictionKey: countyKeyOf(name),
          districtKey: `tiger:county:${name.toLowerCase()}`,
          officeTypeId: 'county-commission',
          seats: 3,
          placeholder: false,
        },
      ]),
      {
        slug: 'ma-barnstable-regional-commissioner',
        title: 'Barnstable County Regional Commissioner',
        jurisdictionKey: countyKeyOf('Barnstable'),
        districtKey: 'tiger:county:25001',
        officeTypeId: 'county-commission',
        seats: 3,
        placeholder: false,
      },
      {
        slug: 'ma-barnstable-delegate-bourne',
        title: 'Barnstable County Assembly Delegate, Bourne',
        jurisdictionKey: countyKeyOf('Barnstable'),
        districtKey: 'tiger:cousub:2500107175',
        officeTypeId: 'county-commission',
        seats: 1,
        placeholder: false,
      },
      // 9 single-county Registers of Deeds (4 county-scoped, 5 state-scoped) + Bristol Fall River
      ...(['Barnstable', 'Dukes', 'Norfolk', 'Plymouth'] as const).map((name) => ({
        slug: `ma-${name.toLowerCase()}-deeds`,
        title: `${name} County Register of Deeds`,
        jurisdictionKey: countyKeyOf(name),
        districtKey: `tiger:county:${name.toLowerCase()}`,
        officeTypeId: 'county-row-other',
        seats: 1,
        placeholder: false,
      })),
      ...(['Franklin', 'Hampden', 'Hampshire', 'Nantucket', 'Suffolk'] as const).map((name) => ({
        slug: `ma-${name.toLowerCase()}-deeds`,
        title: `${name} County Register of Deeds`,
        jurisdictionKey: 'state:MA',
        districtKey: `county_union:MA:ma-county-${name.toLowerCase()}`,
        officeTypeId: 'county-row-other',
        seats: 1,
        placeholder: false,
      })),
      {
        slug: 'ma-bristol-fall-river-deeds',
        title: 'Register of Deeds, Bristol Fall River District',
        jurisdictionKey: 'state:MA',
        districtKey: 'county_union:MA:ma-registry-bristol-fall-river',
        officeTypeId: 'county-row-other',
        seats: 1,
        placeholder: false,
      },
      // All 3 distinct Berkshire Registry of Deeds districts (Northern, Middle, Southern)
      {
        slug: 'ma-berkshire-northern-deeds',
        title: 'Register of Deeds, Berkshire Northern District',
        jurisdictionKey: 'state:MA',
        districtKey: 'county_union:MA:ma-registry-berkshire-northern',
        officeTypeId: 'county-row-other',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ma-berkshire-middle-deeds',
        title: 'Register of Deeds, Berkshire Middle District',
        jurisdictionKey: 'state:MA',
        districtKey: 'county_union:MA:ma-registry-berkshire-middle',
        officeTypeId: 'county-row-other',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ma-berkshire-southern-deeds',
        title: 'Register of Deeds, Berkshire Southern District',
        jurisdictionKey: 'state:MA',
        districtKey: 'county_union:MA:ma-registry-berkshire-southern',
        officeTypeId: 'county-row-other',
        seats: 1,
        placeholder: false,
      },
    ];

    const fullParse: ParseContext = {
      ...PARSE,
      jurisdictions: fullJurisdictions,
      offices: fullOffices,
    };

    // 1. All 8 Governor's Council seats ("Governor's Council" heading + ordinal district_text)
    const ordinals = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th'] as const;
    for (const [idx, ord] of ordinals.entries()) {
      expect(
        resolveOffice(
          row("Governor's Council", { district_text: ord, election_date: '2026-11-03' }),
          fullParse,
        ),
      ).toBe(`ma-councillor-${String(idx + 1)}`);
    }

    // 2. All 14 Sheriffs (2022 regular + 2026 Franklin vacancy vote) using district_text as county
    for (const name of counties) {
      expect(
        resolveOffice(
          row('Sheriff', { district_text: name, election_date: '2022-11-08' }),
          fullParse,
        ),
      ).toBe(`ma-${name.toLowerCase()}-sheriff`);
    }
    expect(
      resolveOffice(
        row('Sheriff (To Fill Vacancy)', {
          district_text: 'Franklin',
          election_date: '2026-11-03',
        }),
        fullParse,
      ),
    ).toBe('ma-franklin-sheriff');

    // 3. All 14 Registers of Probate using district_text
    for (const name of counties) {
      expect(
        resolveOffice(
          row('Register of Probate', { district_text: name, election_date: '2026-11-03' }),
          fullParse,
        ),
      ).toBe(`ma-${name.toLowerCase()}-probate`);
    }

    // 4. All 13 county Clerks of Courts + 3 Suffolk Clerks
    for (const name of counties.filter((c) => c !== 'Suffolk')) {
      expect(
        resolveOffice(
          row('Clerk of Courts', { district_text: name, election_date: '2024-11-05' }),
          fullParse,
        ),
      ).toBe(`ma-${name.toLowerCase()}-clerk`);
    }
    expect(
      resolveOffice(
        row('Clerk of Supreme Judicial Court', {
          district_text: 'Suffolk',
          election_date: '2024-11-05',
        }),
        fullParse,
      ),
    ).toBe('ma-suffolk-clerk-sjc');
    expect(
      resolveOffice(
        row('Clerk of Superior Court - Civil', {
          district_text: 'Suffolk',
          election_date: '2024-11-05',
        }),
        fullParse,
      ),
    ).toBe('ma-suffolk-clerk-civil');
    expect(
      resolveOffice(
        row('Clerk of Superior Court - Criminal', {
          district_text: 'Suffolk',
          election_date: '2024-11-05',
        }),
        fullParse,
      ),
    ).toBe('ma-suffolk-clerk-criminal');

    // 5. All 10 newly repaired Registers of Deeds (9 single-county + Fall River -> Bristol Fall River)
    for (const name of [
      'Barnstable',
      'Dukes',
      'Norfolk',
      'Plymouth',
      'Franklin',
      'Hampden',
      'Hampshire',
      'Nantucket',
      'Suffolk',
    ] as const) {
      expect(
        resolveOffice(
          row('Register of Deeds', { district_text: name, election_date: '2024-11-05' }),
          fullParse,
        ),
      ).toBe(`ma-${name.toLowerCase()}-deeds`);
    }
    expect(
      resolveOffice(
        row('Register of Deeds', { district_text: 'Fall River', election_date: '2024-11-05' }),
        fullParse,
      ),
    ).toBe('ma-bristol-fall-river-deeds');

    // All three Berkshire registry districts resolve distinctly (21 registry districts total).
    expect(
      resolveOffice(
        row('Register of Deeds', {
          district_text: 'Berkshire Northern',
          election_date: '2024-11-05',
        }),
        fullParse,
      ),
    ).toBe('ma-berkshire-northern-deeds');
    expect(
      resolveOffice(
        row('Register of Deeds', {
          district_text: 'Berkshire Middle',
          election_date: '2024-11-05',
        }),
        fullParse,
      ),
    ).toBe('ma-berkshire-middle-deeds');
    expect(
      resolveOffice(
        row('Register of Deeds', {
          district_text: 'Berkshire Southern',
          election_date: '2024-11-05',
        }),
        fullParse,
      ),
    ).toBe('ma-berkshire-southern-deeds');

    // 6. All 3 County Treasurers + 4 County Commissioners (Barnstable excludes Assembly Delegates)
    for (const name of ['Bristol', 'Norfolk', 'Plymouth'] as const) {
      expect(
        resolveOffice(
          row('County Treasurer', { district_text: name, election_date: '2026-11-03' }),
          fullParse,
        ),
      ).toBe(`ma-${name.toLowerCase()}-treasurer`);
      expect(
        resolveOffice(
          row('County Commissioner', { district_text: name, election_date: '2026-11-03' }),
          fullParse,
        ),
      ).toBe(`ma-${name.toLowerCase()}-commissioner`);
    }
    expect(
      resolveOffice(
        row('County Commissioner', { district_text: 'Barnstable', election_date: '2026-11-03' }),
        fullParse,
      ),
    ).toBe('ma-barnstable-regional-commissioner');
  });
});
