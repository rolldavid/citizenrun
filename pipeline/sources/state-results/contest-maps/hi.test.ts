import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestOffice, ParseContext } from '../../../filings/types.ts';
import { resolveResultContest } from '../contest.ts';
import type { InventoryResolveContext } from '../contest.ts';
import { SOURCE as hiSource } from '../hi.ts';
import type { ContestTally } from '../types.ts';
import { HI_RESULTS_CONTEST_RULES, hiResultsRuleOf, resolveOffice } from './hi.ts';

function office(
  slug: string,
  officeTypeId: string,
  title: string,
  jurisdictionKey = 'state:HI',
  districtKey = 'tiger:state:15',
  placeholder = false,
): ContestOffice {
  return { slug, title, officeTypeId, jurisdictionKey, districtKey, seats: 1, placeholder };
}

const PARSE: ParseContext = {
  state: 'HI',
  today: '2026-12-22',
  checkedAt: '2026-12-22T00:00:00Z',
  jurisdictions: [
    { key: 'state:HI', name: 'Hawaii', kind: 'state', parentKey: null },
    { key: 'census:15001', name: 'Hawaii County', kind: 'county', parentKey: 'state:HI' },
    { key: 'census:15003', name: 'Honolulu city', kind: 'city', parentKey: 'state:HI' },
    { key: 'census:15007', name: 'Kauai County', kind: 'county', parentKey: 'state:HI' },
    { key: 'census:15009', name: 'Maui County', kind: 'county', parentKey: 'state:HI' },
  ],
  districts: [],
  offices: [
    office('hi-us-senator-class-1', 'us-senate', 'U.S. Senator, Class 1'),
    office('hi-us-senator-class-3', 'us-senate', 'U.S. Senator, Class 3'),
    office(
      'hi-us-house-1',
      'us-house',
      'U.S. Representative, Congressional District 1',
      'state:HI',
      'tiger:cd:1501',
    ),
    office(
      'hi-us-house-2',
      'us-house',
      'U.S. Representative, Congressional District 2',
      'state:HI',
      'tiger:cd:1502',
    ),
    office('hi-governor', 'governor', 'Governor of Hawaii'),
    office('hi-lt-governor', 'statewide-executive-other', 'Lieutenant Governor of Hawaii'),
    office(
      'hi-senate-12',
      'state-senate',
      'State Senator, District 12',
      'state:HI',
      'tiger:sldu:15012',
    ),
    office(
      'hi-house-51',
      'state-house',
      'State Representative, District 51',
      'state:HI',
      'tiger:sldl:15051',
    ),
    office(
      'hi-oha-hawaii',
      'statewide-executive-other',
      'Office of Hawaiian Affairs Trustee, Hawaii Resident',
    ),
    office(
      'hi-oha-at-large-2024',
      'statewide-executive-other',
      'Office of Hawaiian Affairs Trustee, At-Large',
    ),
    office(
      'hi-oha-at-large-2026',
      'statewide-executive-other',
      'Office of Hawaiian Affairs Trustee, At-Large',
    ),
    office(
      'hi-honolulu-mayor',
      'mayor',
      'Mayor of the City and County of Honolulu',
      'census:15003',
      'tiger:place:1517000',
    ),
    office(
      'hi-kauai-mayor',
      'county-executive',
      'Kauai County Mayor',
      'census:15007',
      'tiger:county:15007',
    ),
    office(
      'hi-hawaii-mayor',
      'county-executive',
      'Hawaii County Mayor',
      'census:15001',
      'tiger:county:15001',
    ),
    office(
      'hi-honolulu-pa',
      'district-attorney',
      'Prosecuting Attorney of the City and County of Honolulu',
      'census:15003',
      'tiger:county:15003',
    ),
    office(
      'hi-kauai-pa',
      'district-attorney',
      'Kauai County Prosecuting Attorney',
      'census:15007',
      'tiger:county:15007',
    ),
    office(
      'hi-honolulu-council-4',
      'city-council',
      'Honolulu City Council Member, District IV',
      'census:15003',
      'parent_fallback:census:15003:district-iv',
    ),
    office(
      'hi-hawaii-council-3',
      'county-commission',
      'Hawaii County Council Member, District 3',
      'census:15001',
      'parent_fallback:census:15001:district-3',
    ),
    office(
      'hi-maui-council-east',
      'county-commission',
      'Maui County Council Member, East Maui Residency Seat',
      'census:15009',
      'tiger:county:15009',
    ),
    office(
      'hi-maui-council-wailuku',
      'county-commission',
      'Maui County Council Member, Wailuku-Waihee-Waikapu Residency Seat',
      'census:15009',
      'tiger:county:15009',
    ),
    office(
      'hi-kauai-council',
      'county-commission',
      'Kauai County Council Member',
      'census:15007',
      'tiger:county:15007',
    ),
    office(
      'hi-placeholder-house',
      'state-house',
      'State Representative, District 1',
      'state:HI',
      'tiger:sldl:15001',
      true,
    ),
  ],
  elections: [
    {
      key: 'hi-oha-at-large-2024|2024-11-05|general|',
      officeSlug: 'hi-oha-at-large-2024',
      date: '2024-11-05',
      kind: 'general',
      party: null,
    },
  ],
  tracks: [],
  officeholders: [],
};

function row(officeText: string, date = '2024-11-05'): AllowedFilingRow {
  return {
    name: 'Alex Fixture',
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
    election_date: date,
    source_url: 'https://elections.hawaii.gov/wp-content/results/2024%20General/media.txt',
  };
}

const CASES: readonly { rule: string; office: string; date?: string; slug: string }[] = [
  { rule: 'us-senate', office: 'U.S. Senator', date: '2024-11-05', slug: 'hi-us-senator-class-1' },
  { rule: 'us-house', office: 'U.S. Representative, Dist II', slug: 'hi-us-house-2' },
  {
    rule: 'governor',
    office: 'Governor and Lieutenant Governor',
    date: '2026-11-03',
    slug: 'hi-governor',
  },
  {
    rule: 'lieutenant-governor',
    office: 'Lieutenant Governor',
    date: '2026-08-08',
    slug: 'hi-lt-governor',
  },
  { rule: 'state-senate', office: 'State Senator, Dist 12', slug: 'hi-senate-12' },
  { rule: 'state-house', office: 'State Representative, Dist 51', slug: 'hi-house-51' },
  {
    rule: 'oha-trustee',
    office: 'Office of Hawaiian Affairs - Hawaii Resident',
    slug: 'hi-oha-hawaii',
  },
  {
    rule: 'honolulu-mayor',
    office: 'Mayor, City and County of Honolulu',
    slug: 'hi-honolulu-mayor',
  },
  { rule: 'county-mayor', office: 'Mayor, County of Kauai', slug: 'hi-kauai-mayor' },
  {
    rule: 'honolulu-prosecuting-attorney',
    office: 'Prosecuting Attorney, City and County of Honolulu',
    slug: 'hi-honolulu-pa',
  },
  {
    rule: 'county-prosecuting-attorney',
    office: 'Prosecuting Attorney, County of Kauai',
    slug: 'hi-kauai-pa',
  },
  {
    rule: 'honolulu-council',
    office: 'Councilmember, City and County of Honolulu, Dist IV',
    slug: 'hi-honolulu-council-4',
  },
  {
    rule: 'hawaii-county-council',
    office: 'Councilmember, County of Hawaii, Dist 3',
    slug: 'hi-hawaii-council-3',
  },
  {
    rule: 'maui-county-council',
    office: 'Councilmember (East Maui)',
    slug: 'hi-maui-council-east',
  },
  {
    rule: 'kauai-county-council',
    office: 'Councilmember, County of Kauai',
    slug: 'hi-kauai-council',
  },
];

describe('Hawaii results contest map', () => {
  it('has one case per rule', () => {
    expect(CASES.map((c) => c.rule)).toEqual(HI_RESULTS_CONTEST_RULES.map((r) => r.id));
  });

  it('places every Hawaii federal, statewide, OHA, and county-qualified local family', () => {
    for (const c of CASES) {
      expect(hiResultsRuleOf(c.office)?.rule.id, c.office).toBe(c.rule);
      expect(resolveOffice(row(c.office, c.date ?? '2024-11-05'), PARSE), c.office).toBe(c.slug);
    }
    // Archived Senate Class 3, Arabic Honolulu district, diacritic Maui residency, and dated OHA At-Large.
    expect(resolveOffice(row('U.S. Senator', '2022-11-08'), PARSE)).toBe('hi-us-senator-class-3');
    expect(resolveOffice(row('Honolulu City Council District 4'), PARSE)).toBe(
      'hi-honolulu-council-4',
    );
    expect(
      resolveOffice(row('Councilmember, County of Maui (Wailuku-Waiheʻe-Waikapū)'), PARSE),
    ).toBe('hi-maui-council-wailuku');
    expect(resolveOffice(row('OHA At-Large Trustee', '2024-11-05'), PARSE)).toBe(
      'hi-oha-at-large-2024',
    );
  });

  it('rejects bare unqualified county titles, presidential tickets, placeholders, and ambiguous At-Large OHA', () => {
    expect(resolveOffice(row('Mayor'), PARSE)).toBeNull();
    expect(resolveOffice(row('Prosecuting Attorney'), PARSE)).toBeNull();
    expect(resolveOffice(row('Councilmember, Dist 3'), PARSE)).toBeNull();
    expect(resolveOffice(row('President and Vice President'), PARSE)).toBeNull();
    expect(resolveOffice(row('State Representative, Dist 1'), PARSE)).toBeNull(); // placeholder
    expect(resolveOffice(row('OHA At-Large Trustee', '2022-11-08'), PARSE)).toBeNull(); // two staggered seats
    expect(resolveOffice(row('U.S. Representative, Dist 3'), PARSE)).toBeNull();
    expect(resolveOffice(row('Governor'), { ...PARSE, state: 'CA' })).toBeNull();
  });

  it('resolves archived Hawaii tallies via contest.ts using the statutory HI calendar', () => {
    const emptyInv: InventoryResolveContext = { rules: [], units: [], offices: [] };
    const tally: ContestTally = {
      contestName: 'U.S. Senator',
      jurisdictionText: null,
      districtText: null,
      partyText: 'D',
      electionLabel: null,
      magnitude: null,
      candidates: [
        { name: 'Alex Fixture', partyText: 'D', votes: 1200, writeIn: false },
        { name: 'Blair Fixture', partyText: 'D', votes: 800, writeIn: false },
      ],
      writeInTotal: 0,
    };
    const url = 'https://files.hawaii.gov/elections/files/results/2018/primary/media.txt';
    expect(resolveResultContest('HI', tally, '2018-08-11', url, PARSE, hiSource, emptyInv)).toEqual(
      {
        officeSlug: 'hi-us-senator-class-1',
        kind: 'primary',
        party: 'democratic',
        electionKey: null,
      },
    );
    expect(
      resolveResultContest(
        'HI',
        { ...tally, contestName: 'Governor and Lieutenant Governor', partyText: null },
        '2026-11-03',
        'https://elections.hawaii.gov/wp-content/results/2026%20General/media.txt',
        PARSE,
        hiSource,
        emptyInv,
      ),
    ).toEqual({
      officeSlug: 'hi-governor',
      kind: 'general',
      party: null,
      electionKey: null,
    });
    // Non-election date returns null when electionLabel is absent.
    expect(
      resolveResultContest('HI', tally, '2024-05-01', url, PARSE, hiSource, emptyInv),
    ).toBeNull();
  });
});
