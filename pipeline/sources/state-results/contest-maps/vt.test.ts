import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestOffice, ParseContext } from '../../../filings/types.ts';
import { VT_RESULTS_CONTEST_RULES, resolveOffice, vtContestText, vtResultsRuleOf } from './vt.ts';

function office(
  slug: string,
  title: string,
  officeTypeId: string,
  jurisdictionKey: string,
  districtKey: string,
  seats = 1,
  placeholder = false,
): ContestOffice {
  return { slug, title, jurisdictionKey, districtKey, officeTypeId, seats, placeholder };
}

function row(
  officeText: string,
  districtText: string | null = null,
  jurisdictionText: string | null = null,
  date = '2024-11-05',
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
    source_url: 'https://example.test/vt-results.csv',
  };
}

const vtContext: ParseContext = {
  state: 'VT',
  today: '2026-12-20',
  checkedAt: '2026-12-20T00:00:00.000Z',
  jurisdictions: [
    { key: 'state:VT', kind: 'state', name: 'Vermont', parentKey: null },
    { key: 'census:500001', kind: 'county', name: 'Addison County', parentKey: null },
    { key: 'census:500007', kind: 'county', name: 'Chittenden County', parentKey: null },
    { key: 'census:500101', kind: 'township', name: 'Middlebury town', parentKey: null },
    { key: 'census:500102', kind: 'township', name: 'Barre town', parentKey: null },
    { key: 'census:500103', kind: 'city', name: 'Barre city', parentKey: null },
    { key: 'census:500104', kind: 'city', name: 'Burlington city', parentKey: null },
    { key: 'census:500105', kind: 'township', name: 'St. Albans town', parentKey: null },
    { key: 'census:500106', kind: 'city', name: 'St. Albans city', parentKey: null },
    { key: 'census:500107', kind: 'township', name: 'Victory town', parentKey: null },
    { key: 'census:500108', kind: 'city', name: 'Bellows Falls village', parentKey: null },
    { key: 'census:500109', kind: 'township', name: 'Alburgh town', parentKey: null },
    { key: 'census:500110', kind: 'city', name: 'Rutland city', parentKey: null },
    {
      key: 'census:500201',
      kind: 'school_district',
      name: 'South Burlington School District',
      parentKey: null,
    },
  ],
  districts: [
    {
      key: 'tiger:sldu:50CHS',
      jurisdictionKey: 'state:VT',
      name: 'Chittenden South East Senatorial District',
    },
    {
      key: 'tiger:sldu:50GDI',
      jurisdictionKey: 'state:VT',
      name: 'Grand Isle Senatorial District',
    },
    {
      key: 'tiger:sldl:50B-2',
      jurisdictionKey: 'state:VT',
      name: 'Bennington-2 State House District',
    },
    {
      key: 'tiger:sldl:50A-R',
      jurisdictionKey: 'state:VT',
      name: 'Addison-Rutland State House District',
    },
  ],
  offices: [
    office('vt-us-senate-1', 'U.S. Senator, Class 1', 'us-senate', 'state:VT', 'tiger:state:50'),
    office('vt-us-senate-3', 'U.S. Senator, Class 3', 'us-senate', 'state:VT', 'tiger:state:50'),
    office('vt-us-house', 'U.S. Representative, At Large', 'us-house', 'state:VT', 'tiger:cd:5000'),
    office('vt-governor', 'Governor of Vermont', 'governor', 'state:VT', 'tiger:state:50'),
    office(
      'vt-lt-gov',
      'Lieutenant Governor of Vermont',
      'statewide-executive-other',
      'state:VT',
      'tiger:state:50',
    ),
    office(
      'vt-sos',
      'Secretary of State of Vermont',
      'secretary-of-state',
      'state:VT',
      'tiger:state:50',
    ),
    office(
      'vt-treasurer',
      'State Treasurer of Vermont',
      'state-treasurer',
      'state:VT',
      'tiger:state:50',
    ),
    office(
      'vt-auditor',
      'Auditor of Accounts of Vermont',
      'statewide-executive-other',
      'state:VT',
      'tiger:state:50',
    ),
    office(
      'vt-ag',
      'Attorney General of Vermont',
      'attorney-general',
      'state:VT',
      'tiger:state:50',
    ),
    office(
      'vt-senate-chs',
      'State Senator, District CHS',
      'state-senate',
      'state:VT',
      'tiger:sldu:50CHS',
      3,
    ),
    office(
      'vt-senate-gdi',
      'State Senator, District GDI',
      'state-senate',
      'state:VT',
      'tiger:sldu:50GDI',
      1,
    ),
    office(
      'vt-house-b2',
      'State Representative, District B-2',
      'state-house',
      'state:VT',
      'tiger:sldl:50B-2',
      2,
    ),
    office(
      'vt-house-ar',
      'State Representative, District A-R',
      'state-house',
      'state:VT',
      'tiger:sldl:50A-R',
      1,
    ),
    office(
      'vt-addison-sheriff',
      'Addison County Sheriff',
      'sheriff',
      'census:500001',
      'tiger:county:50001',
    ),
    office(
      'vt-addison-sa',
      "Addison County State's Attorney",
      'district-attorney',
      'census:500001',
      'tiger:county:50001',
    ),
    office(
      'vt-addison-hb',
      'Addison County High Bailiff',
      'county-row-other',
      'census:500001',
      'tiger:county:50001',
    ),
    office(
      'vt-addison-aj',
      'Addison County Assistant Judge',
      'trial-judge',
      'census:500001',
      'tiger:county:50001',
      2,
    ),
    office(
      'vt-chittenden-probate',
      'Chittenden County Probate Judge',
      'trial-judge',
      'census:500007',
      'tiger:county:50007',
    ),
    office(
      'vt-middlebury-jp',
      'Justice of the peace, Middlebury town',
      'trial-judge',
      'census:500101',
      'tiger:cousub:5000144350',
      15,
    ),
    office(
      'vt-barre-city-jp',
      'Justice of the peace, Barre city',
      'trial-judge',
      'census:500103',
      'tiger:place:5003175',
      15,
    ),
    office(
      'vt-barre-town-jp',
      'Justice of the peace, Barre town',
      'trial-judge',
      'census:500102',
      'tiger:cousub:5002303250',
      15,
    ),
    office(
      'vt-st-albans-city-jp',
      'Justice of the peace, St. Albans city',
      'trial-judge',
      'census:500106',
      'tiger:place:5061675',
      15,
    ),
    // Small town under 1,000 population has a placeholder JP office that must never be placed.
    office(
      'vt-victory-jp-placeholder',
      'Justice of the peace, Victory town',
      'trial-judge',
      'census:500107',
      'tiger:cousub:5000975100',
      1,
      true,
    ),
    office(
      'vt-burlington-mayor',
      'Mayor, Burlington city',
      'mayor',
      'census:500104',
      'tiger:place:5010675',
    ),
    office(
      'vt-burlington-ward-3',
      'City Councilor, Burlington city Ward 3',
      'city-council',
      'census:500104',
      'parent_fallback:census:500104:ward-3',
    ),
    office(
      'vt-middlebury-selectboard',
      'Selectboard member, Middlebury town',
      'township-board',
      'census:500101',
      'tiger:cousub:5000144350',
      3,
    ),
    office(
      'vt-middlebury-clerk',
      'Town clerk, Middlebury town',
      'township-officer',
      'census:500101',
      'tiger:cousub:5000144350',
    ),
    office(
      'vt-middlebury-auditor',
      'Auditor, Middlebury town',
      'township-officer',
      'census:500101',
      'tiger:cousub:5000144350',
      3,
    ),
    office(
      'vt-burlington-treasurer',
      'City treasurer, Burlington city',
      'city-officer',
      'census:500104',
      'tiger:place:5010675',
    ),
    office(
      'vt-bf-trustee',
      'Village trustee, Bellows Falls village',
      'city-council',
      'census:500108',
      'tiger:place:5004225',
      5,
    ),
    office(
      'vt-alburgh-selectboard',
      'Selectboard member, Alburgh town',
      'township-board',
      'census:500109',
      'tiger:cousub:5001300850',
      5,
    ),
    office(
      'vt-rutland-alderman-even',
      'Alderman at large, Rutland city (even-year seats)',
      'city-council',
      'census:500110',
      'tiger:place:5061225',
      5,
    ),
    office(
      'vt-rutland-alderman-odd',
      'Alderman at large, Rutland city (odd-year seats)',
      'city-council',
      'census:500110',
      'tiger:place:5061225',
      6,
    ),
    office(
      'vt-sb-school',
      'South Burlington School District Board of School Directors',
      'school-board',
      'census:500201',
      'tiger:unsd:5000001',
      7,
    ),
  ],
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('Vermont results contest map', () => {
  it('covers every rule in VT_RESULTS_CONTEST_RULES', () => {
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
        office: 'U.S. Senator',
        district: null,
        jurisdiction: null,
        slug: 'vt-us-senate-1',
      },
      {
        rule: 'us-house',
        office: 'Representative to Congress',
        district: null,
        jurisdiction: null,
        slug: 'vt-us-house',
      },
      {
        rule: 'governor',
        office: 'Governor',
        district: null,
        jurisdiction: null,
        slug: 'vt-governor',
      },
      {
        rule: 'lieutenant-governor',
        office: 'Lieutenant Governor',
        district: null,
        jurisdiction: null,
        slug: 'vt-lt-gov',
      },
      {
        rule: 'secretary-of-state',
        office: 'Secretary of State',
        district: null,
        jurisdiction: null,
        slug: 'vt-sos',
      },
      {
        rule: 'state-treasurer',
        office: 'State Treasurer',
        district: null,
        jurisdiction: null,
        slug: 'vt-treasurer',
      },
      {
        rule: 'auditor-of-accounts',
        office: 'Auditor of Accounts',
        district: null,
        jurisdiction: null,
        slug: 'vt-auditor',
      },
      {
        rule: 'attorney-general',
        office: 'Attorney General',
        district: null,
        jurisdiction: null,
        slug: 'vt-ag',
      },
      {
        rule: 'state-senate',
        office: 'State Senate',
        district: 'Chittenden Southeast',
        jurisdiction: null,
        slug: 'vt-senate-chs',
      },
      {
        rule: 'state-house',
        office: 'State Representative',
        district: 'Bennington 2',
        jurisdiction: 'Bennington',
        slug: 'vt-house-b2',
      },
      {
        rule: 'county-office',
        office: 'Assistant Judge',
        district: 'Addison',
        jurisdiction: null,
        slug: 'vt-addison-aj',
      },
      {
        rule: 'justice-of-the-peace',
        office: 'Justice of the Peace',
        district: 'Middlebury',
        jurisdiction: 'Middlebury',
        slug: 'vt-middlebury-jp',
      },
      {
        rule: 'municipal-mayor',
        office: 'Mayor',
        district: 'Burlington',
        jurisdiction: 'Burlington',
        slug: 'vt-burlington-mayor',
      },
      {
        rule: 'village-trustee',
        office: 'Village Trustee',
        district: 'Village of Bellows Falls',
        jurisdiction: 'Bellows Falls',
        slug: 'vt-bf-trustee',
      },
      {
        rule: 'municipal-council',
        office: 'City Councilor',
        district: 'Ward 3',
        jurisdiction: 'Burlington',
        slug: 'vt-burlington-ward-3',
      },
      {
        rule: 'town-selectboard',
        office: 'Selectboard',
        district: 'Middlebury',
        jurisdiction: 'Middlebury',
        slug: 'vt-middlebury-selectboard',
      },
      {
        rule: 'town-officer',
        office: 'Town Clerk',
        district: 'Middlebury',
        jurisdiction: 'Middlebury',
        slug: 'vt-middlebury-clerk',
      },
      {
        rule: 'city-officer',
        office: 'City Treasurer',
        district: 'Burlington',
        jurisdiction: 'Burlington',
        slug: 'vt-burlington-treasurer',
      },
      {
        rule: 'school-board',
        office: 'School Director',
        district: 'South Burlington',
        jurisdiction: 'South Burlington',
        slug: 'vt-sb-school',
      },
    ];
    expect(cases.map((c) => c.rule)).toEqual(VT_RESULTS_CONTEST_RULES.map((r) => r.id));
    for (const c of cases) {
      expect(vtResultsRuleOf(c.office)?.rule.id, c.rule).toBe(c.rule);
      expect(
        resolveOffice(row(c.office, c.district, c.jurisdiction, c.date), vtContext),
        c.rule,
      ).toBe(c.slug);
    }
  });

  it('handles county judicial variants, paired city/town disambiguation, and Senate class fallback', () => {
    expect(resolveOffice(row("State's Attorney", 'Addison County'), vtContext)).toBe(
      'vt-addison-sa',
    );
    expect(resolveOffice(row('Sheriff', 'Addison'), vtContext)).toBe('vt-addison-sheriff');
    expect(resolveOffice(row('High Bailiff', 'Addison'), vtContext)).toBe('vt-addison-hb');
    expect(resolveOffice(row('Judge of Probate', 'Chittenden Probate District'), vtContext)).toBe(
      'vt-chittenden-probate',
    );
    expect(resolveOffice(row('Probate Judge', 'Chittenden'), vtContext)).toBe(
      'vt-chittenden-probate',
    );
    // Paired city/town names resolve when city or town is explicit (both prefix and suffix), and stay null when ambiguous.
    expect(resolveOffice(row('Justice of the Peace', 'Barre City'), vtContext)).toBe(
      'vt-barre-city-jp',
    );
    expect(resolveOffice(row('Justice of the Peace', 'City of Barre'), vtContext)).toBe(
      'vt-barre-city-jp',
    );
    expect(resolveOffice(row('Justice of the Peace', 'Barre Town'), vtContext)).toBe(
      'vt-barre-town-jp',
    );
    expect(resolveOffice(row('Justice of the Peace', 'Town of Barre'), vtContext)).toBe(
      'vt-barre-town-jp',
    );
    expect(resolveOffice(row('Justice of the Peace', 'Barre'), vtContext)).toBeNull();
    // Village trustees, Alburg/Alburgh spelling, term/vote-for/party modifiers, word wards, and Rutland parity seats.
    expect(
      resolveOffice(
        row('Village Trustee - 3 Years (Vote for 2)', 'Bellows Falls Village'),
        vtContext,
      ),
    ).toBe('vt-bf-trustee');
    expect(resolveOffice(row('Selectboard - 3 Year Term (Vote for 2)', 'Alburg'), vtContext)).toBe(
      'vt-alburgh-selectboard',
    );
    expect(resolveOffice(row('City Councilor Ward Three', null, 'Burlington'), vtContext)).toBe(
      'vt-burlington-ward-3',
    );
    expect(
      resolveOffice(
        row('Alderman at Large', 'Rutland City', 'Rutland City', '2024-03-05'),
        vtContext,
      ),
    ).toBe('vt-rutland-alderman-even');
    expect(
      resolveOffice(
        row('Alderman at Large', 'Rutland City', 'Rutland City', '2025-03-04'),
        vtContext,
      ),
    ).toBe('vt-rutland-alderman-odd');
    expect(resolveOffice(row('School Director', 'South Burlington USD'), vtContext)).toBe(
      'vt-sb-school',
    );
    // Negative precision checks: City of <village> does not match a village; Second Constable stays unmapped.
    expect(resolveOffice(row('Mayor', 'City of Bellows Falls'), vtContext)).toBeNull();
    expect(resolveOffice(row('Second Constable', 'Middlebury'), vtContext)).toBeNull();
    // St./Saint normalisation.
    expect(resolveOffice(row('Justice of the Peace', 'Saint Albans City'), vtContext)).toBe(
      'vt-st-albans-city-jp',
    );
    // Cross-county hyphenated House district and archived U.S. Senate class 3 (2022).
    expect(
      resolveOffice(row('State Representative', 'Addison-Rutland', null, '2022-11-08'), vtContext),
    ).toBe('vt-house-ar');
    expect(resolveOffice(row('U.S. Senator', null, null, '2022-11-08'), vtContext)).toBe(
      'vt-us-senate-3',
    );
    expect(vtContestText('Sheriff (Unexpired Term)')).toBe('sheriff');
    expect(vtContestText('Assistant Judge (4 Year Term)')).toBe('assistant judge');
    expect(resolveOffice(row('Addison County Sheriff', null), vtContext)).toBe(
      'vt-addison-sheriff',
    );
    expect(resolveOffice(row('Town Auditor', 'Middlebury', 'Middlebury'), vtContext)).toBe(
      'vt-middlebury-auditor',
    );
  });

  it('rejects placeholders, pre-2022 legislative maps, presidential races, and other states', () => {
    // Small-town placeholder JP must not map.
    expect(resolveOffice(row('Justice of the Peace', 'Victory', 'Victory'), vtContext)).toBeNull();
    // Pre-2022 legislative district contests must not map to post-2021 districts.
    expect(
      resolveOffice(row('State Senate', 'Grand Isle', null, '2020-11-03'), vtContext),
    ).toBeNull();
    expect(
      resolveOffice(row('State Representative', 'Bennington 2', null, '2018-11-06'), vtContext),
    ).toBeNull();
    // Town treasurer with a district/town must not collide with State Treasurer.
    expect(resolveOffice(row('Treasurer', 'Middlebury', 'Middlebury'), vtContext)).toBeNull();
    // Presidential tickets and ballot measures stay null.
    expect(resolveOffice(row('President and Vice President'), vtContext)).toBeNull();
    expect(resolveOffice(row('Proposal 2'), vtContext)).toBeNull();
    expect(resolveOffice(row('Governor'), { ...vtContext, state: 'NH' })).toBeNull();
  });
});
