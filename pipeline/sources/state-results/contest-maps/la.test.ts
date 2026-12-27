import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestOffice, ParseContext } from '../../../filings/types.ts';
import { LA_RESULTS_CONTEST_RULES, laContestText, laResultsRuleOf, resolveOffice } from './la.ts';

function office(
  slug: string,
  title: string,
  officeTypeId: string,
  jurisdictionKey: string,
  districtKey: string,
  placeholder = false,
): ContestOffice {
  return { slug, title, jurisdictionKey, districtKey, officeTypeId, seats: 1, placeholder };
}

function row(
  officeText: string,
  districtText: string | null = null,
  jurisdictionText: string | null = null,
  date = '2026-06-27',
): AllowedFilingRow {
  return {
    name: 'Fixture Candidate',
    first_name: null,
    middle_name: null,
    last_name: null,
    suffix: null,
    office_text: officeText,
    district_text: districtText,
    jurisdiction_text: jurisdictionText,
    party: null,
    filed_on: null,
    status: 'filed',
    election_date: date,
    source_url: 'https://example.test/la-results.xlsx',
  };
}

const laContext: ParseContext = {
  state: 'LA',
  today: '2026-12-20',
  checkedAt: '2026-12-20T00:00:00.000Z',
  jurisdictions: [
    { key: 'state:LA', kind: 'state', name: 'Louisiana', parentKey: null },
    { key: 'census:204580', kind: 'county', name: 'Jackson Parish', parentKey: null },
    { key: 'census:127793', kind: 'county', name: 'Acadia Parish', parentKey: null },
    { key: 'census:204590', kind: 'county', name: 'De Soto Parish', parentKey: null },
    { key: 'census:204591', kind: 'county', name: 'St. Tammany Parish', parentKey: null },
    { key: 'census:166054', kind: 'city', name: 'Baton Rouge city', parentKey: null },
    { key: 'census:166055', kind: 'city', name: 'Lafayette city', parentKey: null },
    { key: 'census:208195', kind: 'city', name: 'Tallulah city', parentKey: null },
    { key: 'census:208196', kind: 'city', name: 'Abbeville city', parentKey: null },
    {
      key: 'census:105811',
      kind: 'school_district',
      name: 'Acadia Parish School District',
      parentKey: null,
    },
    {
      key: 'census:105812',
      kind: 'school_district',
      name: 'Zachary Community School District',
      parentKey: null,
    },
    {
      key: 'census:300001',
      kind: 'special_district',
      name: 'Acadia Soil and Water Conservation District',
      parentKey: null,
    },
    {
      key: 'party:LA:22001:democratic',
      kind: 'party',
      name: 'Acadia Parish Democratic Party',
      parentKey: null,
    },
    {
      key: 'party:LA:22001:republican',
      kind: 'party',
      name: 'Acadia Parish Republican Party',
      parentKey: null,
    },
  ],
  districts: [],
  offices: [
    office('la-us-senate-2', 'U.S. Senator, Class 2', 'us-senate', 'state:LA', 'tiger:state:22'),
    office('la-us-senate-3', 'U.S. Senator, Class 3', 'us-senate', 'state:LA', 'tiger:state:22'),
    office(
      'la-us-house-1',
      'U.S. Representative, Congressional District 1',
      'us-house',
      'state:LA',
      'tiger:cd:2201',
    ),
    office(
      'la-senate-14',
      'State Senator, District 14',
      'state-senate',
      'state:LA',
      'tiger:sldu:22014',
    ),
    office(
      'la-house-32',
      'State Representative, District 32',
      'state-house',
      'state:LA',
      'tiger:sldl:22032',
    ),
    office('la-governor', 'Governor', 'governor', 'state:LA', 'tiger:state:22'),
    office(
      'la-lt-gov',
      'Lieutenant Governor',
      'statewide-executive-other',
      'state:LA',
      'tiger:state:22',
    ),
    office('la-sos', 'Secretary of State', 'secretary-of-state', 'state:LA', 'tiger:state:22'),
    office('la-ag', 'Attorney General', 'attorney-general', 'state:LA', 'tiger:state:22'),
    office('la-treasurer', 'State Treasurer', 'state-treasurer', 'state:LA', 'tiger:state:22'),
    office(
      'la-insurance',
      'Commissioner of Insurance',
      'insurance-commissioner',
      'state:LA',
      'tiger:state:22',
    ),
    office(
      'la-psc-1',
      'Public Service Commission, District 1',
      'utility-commission',
      'state:LA',
      'parent_fallback:state:LA:district-1',
    ),
    office(
      'la-bese-1',
      'State Board of Elementary and Secondary Education, District 1',
      'state-education-board',
      'state:LA',
      'parent_fallback:state:LA:district-1',
    ),
    office(
      'la-sc-1',
      'Justice of the Supreme Court, District 1',
      'state-appellate-judge',
      'state:LA',
      'parent_fallback:state:LA:district-1',
    ),
    office(
      'la-jdc-14-mag',
      'Magistrate Judge, Fourteenth Judicial District Court',
      'trial-judge',
      'state:LA',
      'county_union:LA:district-court-14',
    ),
    office(
      'la-jdc-19-div-b',
      'Judge, Nineteenth Judicial District Court, Division B',
      'trial-judge',
      'state:LA',
      'county_union:LA:district-court-19',
    ),
    office(
      'la-jdc-21',
      'Judge, Twenty-First Judicial District Court',
      'trial-judge',
      'state:LA',
      'county_union:LA:district-court-21',
    ),
    office(
      'la-ebr-mayor-president',
      'Mayor-President of the City of Baton Rouge and Parish of East Baton Rouge',
      'mayor',
      'census:166054',
      'county_union:LA:east-baton-rouge-parish',
    ),
    office(
      'la-ebr-metro-5',
      'Metropolitan Council of the Parish of East Baton Rouge and the City of Baton Rouge, District 5',
      'city-council',
      'census:166054',
      'parent_fallback:census:166054:district-5',
    ),
    office(
      'la-ebr-sheriff',
      'East Baton Rouge Parish Sheriff',
      'sheriff',
      'census:166054',
      'county_union:LA:east-baton-rouge-parish',
    ),
    office(
      'la-lafayette-assessor',
      'Lafayette Parish Assessor',
      'county-assessor',
      'census:166055',
      'county_union:LA:lafayette-parish',
    ),
    office(
      'la-jackson-sheriff',
      'Jackson Parish Sheriff',
      'sheriff',
      'census:204580',
      'tiger:county:22049',
    ),
    office(
      'la-desoto-clerk',
      'De Soto Parish Clerk of Court',
      'county-clerk',
      'census:204590',
      'tiger:county:22031',
    ),
    office(
      'la-st-tammany-coroner',
      'St. Tammany Parish Coroner',
      'county-row-other',
      'census:204591',
      'tiger:county:22103',
    ),
    office(
      'la-acadia-pj-3',
      'Acadia Parish Police Jury, District 3',
      'county-commission',
      'census:127793',
      'parent_fallback:census:127793:district-3',
    ),
    office(
      'la-st-tammany-president',
      'St. Tammany Parish President',
      'county-executive',
      'census:204591',
      'tiger:county:22103',
    ),
    office(
      'la-acadia-dpec-at-large',
      'Acadia Parish Democratic Party Executive Committee, Member at Large',
      'party-committee',
      'party:LA:22001:democratic',
      'county_approx:party:LA:22001:democratic',
    ),
    office(
      'la-acadia-rpec-at-large',
      'Acadia Parish Republican Party Executive Committee, Member at Large',
      'party-committee',
      'party:LA:22001:republican',
      'county_approx:party:LA:22001:republican',
    ),
    office(
      'la-acadia-school-5',
      'Acadia Parish School Board, District 5',
      'school-board',
      'census:105811',
      'parent_fallback:census:105811:district-5',
    ),
    office(
      'la-zachary-school',
      'Zachary Community School Board',
      'school-board',
      'census:105812',
      'tiger:unsd:2200099',
    ),
    office(
      'la-acadia-swcd',
      'Acadia Soil and Water Conservation District Supervisor',
      'soil-water-conservation-board',
      'census:300001',
      'census:300001',
    ),
    office(
      'la-acadia-jp-ward-2',
      'Acadia Parish Justice of the Peace, Ward 2',
      'justice-of-the-peace',
      'census:127793',
      'parent_fallback:census:127793:ward-2',
    ),
    office(
      'la-acadia-constable-ward-2',
      'Acadia Parish Constable, Ward 2',
      'county-row-other',
      'census:127793',
      'parent_fallback:census:127793:ward-2',
    ),
    office(
      'la-ebr-jp-ward-2-district-1',
      'East Baton Rouge Parish Justice of the Peace, Ward 2, District 1',
      'justice-of-the-peace',
      'census:166054',
      'parent_fallback:census:166054:ward-2-district-1',
    ),
    office(
      'la-tallulah-city-judge',
      'Tallulah City Judge',
      'trial-judge',
      'census:208195',
      'tiger:place:2274690',
    ),
    office(
      'la-st-tammany-jp-ward-3',
      'St. Tammany Parish Justice of the Peace, Ward 3',
      'trial-judge',
      'census:204591',
      'parent_fallback:census:204591:ward-3',
    ),
    office(
      'la-st-tammany-constable-ward-3',
      'St. Tammany Parish Constable, Ward 3',
      'county-row-other',
      'census:204591',
      'parent_fallback:census:204591:ward-3',
    ),
    office(
      'la-tallulah-city-judge-main',
      'Tallulah City Court Judge',
      'trial-judge',
      'census:208195',
      'tiger:place:2274690',
    ),
    office(
      'la-tallulah-mayor',
      'Tallulah city Mayor',
      'mayor',
      'census:208195',
      'tiger:place:2274690',
    ),
    office(
      'la-tallulah-council-2',
      'Tallulah city Council, District 2',
      'city-council',
      'census:208195',
      'parent_fallback:census:208195:district-2',
    ),
    // Placeholder office must never be placed.
    office(
      'la-abbeville-placeholder',
      'Abbeville city',
      'city-council',
      'census:208196',
      'tiger:place:2200100',
      true,
    ),
  ],
  elections: [
    {
      key: 'la-us-senate-2|2026-06-27|primary_runoff|republican',
      officeSlug: 'la-us-senate-2',
      date: '2026-06-27',
      kind: 'primary_runoff',
      party: 'republican',
    },
  ],
  tracks: [],
  officeholders: [],
};

describe('Louisiana results contest map', () => {
  it('covers every rule in LA_RESULTS_CONTEST_RULES', () => {
    const cases: readonly {
      rule: string;
      office: string;
      district: string | null;
      jurisdiction: string | null;
      date?: string;
      slug: string;
    }[] = [
      {
        rule: 'us-senate',
        office: 'U. S. Senator',
        district: 'Republican Party',
        jurisdiction: null,
        slug: 'la-us-senate-2',
      },
      {
        rule: 'us-house',
        office: 'U. S. Representative',
        district: '1st Congressional District - Republican Party',
        jurisdiction: null,
        slug: 'la-us-house-1',
      },
      {
        rule: 'state-senate',
        office: 'State Senator',
        district: '14th Senatorial District',
        jurisdiction: null,
        slug: 'la-senate-14',
      },
      {
        rule: 'state-house',
        office: 'State Representative',
        district: '32nd Representative District',
        jurisdiction: null,
        slug: 'la-house-32',
      },
      {
        rule: 'statewide',
        office: 'Commissioner of Insurance',
        district: null,
        jurisdiction: null,
        slug: 'la-insurance',
      },
      {
        rule: 'public-service-commission',
        office: 'PSC',
        district: 'District 1 - Republican Party',
        jurisdiction: null,
        slug: 'la-psc-1',
      },
      {
        rule: 'state-education-board',
        office: 'BESE',
        district: 'District 1 - Republican Party',
        jurisdiction: null,
        slug: 'la-bese-1',
      },
      {
        rule: 'supreme-court',
        office: 'Associate Justice, Supreme Court',
        district: '1st Supreme Court District',
        jurisdiction: null,
        slug: 'la-sc-1',
      },
      {
        rule: 'district-court-magistrate',
        office: 'Magistrate Judge',
        district: '14th Judicial District Court',
        jurisdiction: 'Calcasieu',
        slug: 'la-jdc-14-mag',
      },
      {
        rule: 'district-court-judge',
        office: 'District Judge',
        district: '21st Judicial District Court, Division A',
        jurisdiction: null,
        slug: 'la-jdc-21',
      },
      {
        rule: 'ebr-mayor-president',
        office: 'Mayor-President',
        district: null,
        jurisdiction: 'East Baton Rouge',
        slug: 'la-ebr-mayor-president',
      },
      {
        rule: 'ebr-metropolitan-council',
        office: 'Metro Councilman',
        district: 'District 5',
        jurisdiction: 'East Baton Rouge',
        slug: 'la-ebr-metro-5',
      },
      {
        rule: 'parish-office',
        office: 'Sheriff',
        district: null,
        jurisdiction: 'Jackson',
        slug: 'la-jackson-sheriff',
      },
      {
        rule: 'parish-council',
        office: 'Police Juror',
        district: 'District 3',
        jurisdiction: 'Acadia',
        slug: 'la-acadia-pj-3',
      },
      {
        rule: 'parish-president',
        office: 'Parish President',
        district: null,
        jurisdiction: 'St. Tammany',
        slug: 'la-st-tammany-president',
      },
      {
        rule: 'parish-executive-committee',
        office: 'DPEC Member',
        district: 'At Large',
        jurisdiction: 'Acadia',
        slug: 'la-acadia-dpec-at-large',
      },
      {
        rule: 'school-board',
        office: 'Member, School Board',
        district: 'District 5',
        jurisdiction: 'Acadia',
        slug: 'la-acadia-school-5',
      },
      {
        rule: 'soil-water-conservation',
        office: 'Supervisor',
        district: null,
        jurisdiction: 'Acadia Soil and Water Conservation District',
        slug: 'la-acadia-swcd',
      },
      {
        rule: 'justice-of-the-peace',
        office: 'Justice(s) of the Peace',
        district: 'Justice of the Peace Ward 2 (2 to be elected)',
        jurisdiction: 'Acadia',
        slug: 'la-acadia-jp-ward-2',
      },
      {
        rule: 'constable',
        office: 'Constable(s)',
        district: 'Justice of the Peace Ward 2',
        jurisdiction: 'Acadia',
        slug: 'la-acadia-constable-ward-2',
      'trial-judge',
      'census:208195',
      'tiger:place:2274690',
    ),
    office(
        office: 'Justice of the Peace',
        district: 'Justice of the Peace Ward 3',
        jurisdiction: 'St. Tammany',
        slug: 'la-st-tammany-jp-ward-3',
      },
      {
        rule: 'constable',
        office: 'Constable',
        district: 'Justice of the Peace Ward 3',
        jurisdiction: 'St. Tammany',
        slug: 'la-st-tammany-constable-ward-3',
      },
      {
        rule: 'city-court',
        office: 'City Judge',
        district: 'City Court, City of Tallulah',
        jurisdiction: 'City of Tallulah',
        slug: 'la-tallulah-city-judge',
      },
      {
        rule: 'city-court',
        office: 'City Judge',
        district: 'City of Tallulah',
        jurisdiction: 'City of Tallulah',
        slug: 'la-tallulah-city-judge-main',
      },
      {
        rule: 'municipal',
        office: 'Mayor',
        district: 'City of Tallulah',
        jurisdiction: 'City of Tallulah',
        slug: 'la-tallulah-mayor',
      },
    ];
    expect(cases.map((c) => c.rule)).toEqual(LA_RESULTS_CONTEST_RULES.map((r) => r.id));
    for (const c of cases) {
      const r = row(c.office, c.district, c.jurisdiction, c.date);
      expect(laResultsRuleOf(r)?.rule.id, c.rule).toBe(c.rule);
      expect(resolveOffice(r, laContext), c.rule).toBe(c.slug);
    }
  });

  it('places consolidated city-parish offices, spelling variants, and judicial divisions', () => {
    // Consolidated parishes host parish row offices and justice-of-the-peace wards on the city unit.
    expect(resolveOffice(row('Sheriff', null, 'East Baton Rouge'), laContext)).toBe(
      'la-ebr-sheriff',
    );
    expect(
      resolveOffice(
        row('Justice of the Peace', 'JOP Ward 2, District 1', 'East Baton Rouge'),
        laContext,
      ),
    ).toBe('la-ebr-jp-ward-2-district-1');
    expect(resolveOffice(row('Assessor', null, 'Lafayette'), laContext)).toBe(
      'la-lafayette-assessor',
    );
    // DeSoto / De Soto and Saint / St. parish spellings.
    expect(resolveOffice(row('Clerk of Court', null, 'DeSoto'), laContext)).toBe('la-desoto-clerk');
    expect(resolveOffice(row('Coroner', null, 'Saint Tammany Parish'), laContext)).toBe(
      'la-st-tammany-coroner',
    );
    // 19th Judicial District only has Division B non-placeholder; Division A must stay null.
    expect(
      resolveOffice(
        row('District Judge', '19th Judicial District Court, Election Section 2, Division B', null),
        laContext,
      ),
    ).toBe('la-jdc-19-div-b');
    expect(
      resolveOffice(
        row('District Judge', '19th Judicial District Court, Election Section 2, Division A', null),
        laContext,
      ),
    ).toBeNull();
    // Archived U.S. Senate class fallback when no election is in parse.elections.
    expect(resolveOffice(row('U. S. Senator', null, null, '2022-11-08'), laContext)).toBe(
      'la-us-senate-3',
    );
    // Republican Parish Executive Committee at large resolves; districted PEC stays null.
    expect(
      resolveOffice(
        row('Republican Parish Executive Committee', 'At-Large', 'Acadia Parish'),
        laContext,
      ),
    ).toBe('la-acadia-rpec-at-large');
    expect(resolveOffice(row('RPEC Member', 'District 2', 'Acadia Parish'), laContext)).toBeNull();
    // Municipal council district and city school system.
    expect(
      resolveOffice(
        row('Council Member', 'District 2, City of Tallulah', 'City of Tallulah'),
        laContext,
      ),
    ).toBe('la-tallulah-council-2');
    expect(
      resolveOffice(row('School Board Member', 'City of Zachary', 'East Baton Rouge'), laContext),
    ).toBe('la-zachary-school');
    // Strips closed-primary party tails cleanly.
    expect(laContestText(row('PSC', 'District 1 - Democratic Party', null))).toBe('psc district 1');
    // Multi-part judicial qualifiers, parishwide PEC, home-rule parish council, and unexpired terms.
    expect(
      resolveOffice(
        row('District Judge', '19th Judicial District Court, ES 2, Subd. 1, Div. B', null),
        laContext,
      ),
    ).toBe('la-jdc-19-div-b');
    expect(resolveOffice(row('DPEC Member', 'Parishwide', 'Acadia'), laContext)).toBe(
      'la-acadia-dpec-at-large',
    );
    expect(resolveOffice(row('Councilman', 'District 3', 'Acadia'), laContext)).toBe(
      'la-acadia-pj-3',
    );
    expect(resolveOffice(row('Sheriff (Unexpired Term)', null, 'Jackson'), laContext)).toBe(
      'la-jackson-sheriff',
    );
    expect(
      resolveOffice(row('Member, School Board', 'Ward 1, District 5', 'Acadia'), laContext),
    ).toBe('la-acadia-school-5');
  });

  it('rejects placeholders, propositions, millages, bonds, presidential tickets, and other states', () => {
    // Placeholder municipal office must never be mapped.
    expect(
      resolveOffice(
        row('Councilman', 'District B, City of Abbeville', 'City of Abbeville'),
        laContext,
      ),
    ).toBeNull();
    // Ballot propositions, millages, bonds, taxes, charter amendments, presidential tickets.
    for (const [officeText, districtText, jurisdictionText] of [
      ['Presidential Electors', null, null],
      ['President and Vice President', null, null],
      ['School District No. 7', '6.19 Mills Renewal - SB - 10 Yrs.', null],
      ['PW School Board', '1/2% S&U Tax Renewal - SB - 25 Yrs.', 'Avoyelles'],
      ['Consolidated School District No. 12', '$23M Bond - SB - 20 Yrs.', 'Winn'],
      ['Parishwide Proposition No. 1 of 3', '2.07 Mills Ext. & Reded. - PJ - 10 Yrs.', 'Grant'],
      ['Town of Washington', 'HRC Amendment - M&TC', 'St. Landry'],
      ['Constable', 'Justice of the Peace Ward 1', 'Acadia'],
      ['U. S. Representative', '7th Congressional District', null],
      ['State Senator', '40th Senatorial District', null],
    ] as const) {
      expect(
        resolveOffice(row(officeText, districtText, jurisdictionText), laContext),
        officeText,
      ).toBeNull();
    }
    expect(
      resolveOffice(row('Sheriff', null, 'Jackson'), { ...laContext, state: 'TX' }),
    ).toBeNull();
  });

  it('resolves Justice of the Peace, Constable, City Court, Parish School Board, and Town Marshal offices', () => {
    const extended: ParseContext = {
      ...laContext,
      jurisdictions: [
        ...laContext.jurisdictions,
        {
          key: 'census:105899',
          kind: 'school_district',
          name: 'De Soto Parish School Board',
          parentKey: null,
        },
      ],
      offices: [
        ...laContext.offices,
        office(
          'la-acadia-jp-ward-2',
          'Acadia Parish Justice of the Peace, Ward 2',
          'trial-judge',
          'census:127793',
          'parent_fallback:census:127793:ward-2',
        ),
        office(
          'la-acadia-constable-ward-2',
          'Acadia Parish Constable, Ward 2',
          'county-row-other',
          'census:127793',
          'parent_fallback:census:127793:ward-2',
        ),
        office(
          'la-tallulah-marshal',
          'Tallulah Marshal',
          'city-officer',
          'census:208195',
          'tiger:place:2274690',
        ),
        office(
          'la-desoto-school-4',
          'De Soto Parish School Board, District 4',
          'school-board',
          'census:105899',
          'parent_fallback:census:105899:district-4',
        ),
      ],
    };

    expect(
      resolveOffice(row('Justice of the Peace', 'Justice of the Peace Ward 2', 'Acadia'), extended),
    ).toBe('la-acadia-jp-ward-2');
    expect(resolveOffice(row('Constable', 'Justice of the Peace Ward 2', 'Acadia'), extended)).toBe(
      'la-acadia-constable-ward-2',
    );
    expect(resolveOffice(row('City Judge', 'City of Tallulah', 'City of Tallulah'), extended)).toBe(
      'la-tallulah-city-judge-main',
    );
    expect(resolveOffice(row('Marshal', 'City of Tallulah', 'City of Tallulah'), extended)).toBe(
      'la-tallulah-marshal',
    );
    expect(resolveOffice(row('Member of School Board', 'District 4', 'De Soto'), extended)).toBe(
      'la-desoto-school-4',
    );
  });
});
