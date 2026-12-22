import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ContestOffice, ParseContext } from '../../../filings/types.ts';
import { loadLocalContestRules } from '../../../stages/contests/rules.ts';
import { SOURCE as deSource } from '../de.ts';
import { resolveResultContest } from '../contest.ts';
import type { InventoryResolveContext } from '../contest.ts';
import { resolveOffice } from './de.ts';

const DIR = join(import.meta.dirname, '../../__fixtures__/state-results-3/de');
const URL_OF = 'https://elections.delaware.gov/results/data/GE2024.csv';
const EMPTY_INVENTORY: InventoryResolveContext = { rules: [], units: [], offices: [] };

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'de-us-senator-class-1',
    title: 'U.S. Senator, Class 1',
    jurisdictionKey: 'state:DE',
    districtKey: 'tiger:state:10',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'de-us-senator-class-2',
    title: 'U.S. Senator, Class 2',
    jurisdictionKey: 'state:DE',
    districtKey: 'tiger:state:10',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'de-us-house',
    title: 'U.S. Representative, Congressional District At-Large',
    jurisdictionKey: 'state:DE',
    districtKey: 'tiger:cd:1000',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'de-governor',
    title: 'Governor of Delaware',
    jurisdictionKey: 'state:DE',
    districtKey: 'tiger:state:10',
    officeTypeId: 'governor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'de-lt-governor',
    title: 'Lieutenant Governor of Delaware',
    jurisdictionKey: 'state:DE',
    districtKey: 'tiger:state:10',
    officeTypeId: 'statewide-executive-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'de-insurance-commissioner',
    title: 'Insurance Commissioner of Delaware',
    jurisdictionKey: 'state:DE',
    districtKey: 'tiger:state:10',
    officeTypeId: 'insurance-commissioner',
    seats: 1,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  state: 'DE',
  today: '2026-12-21',
  checkedAt: '2026-12-21T00:00:00Z',
  jurisdictions: [],
  districts: [],
  offices: [...OFFICES],
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('Delaware results contest map', () => {
  it('places measured 2024 general and 2020 primary federal and statewide contests', async () => {
    const general = await deSource.parse(
      new Uint8Array(readFileSync(join(DIR, 'GE2024.csv'))),
      '2024-11-05',
    );
    const find = (list: typeof general, name: string, party: string | null = null) => {
      const tally = list.find((t) => t.contestName === name && t.partyText === party);
      if (tally === undefined) throw new Error(`missing tally ${name} ${party ?? ''}`);
      return tally;
    };

    expect(
      resolveResultContest(
        'DE',
        find(general, 'Governor'),
        '2024-11-05',
        URL_OF,
        PARSE,
        deSource,
        EMPTY_INVENTORY,
      ),
    ).toEqual({ officeSlug: 'de-governor', kind: 'general', party: null, electionKey: null });
    expect(
      resolveResultContest(
        'DE',
        find(general, 'Lieutenant Governor'),
        '2024-11-05',
        URL_OF,
        PARSE,
        deSource,
        EMPTY_INVENTORY,
      ),
    ).toEqual({ officeSlug: 'de-lt-governor', kind: 'general', party: null, electionKey: null });
    expect(
      resolveResultContest(
        'DE',
        find(general, 'Insurance Commissioner'),
        '2024-11-05',
        URL_OF,
        PARSE,
        deSource,
        EMPTY_INVENTORY,
      ),
    ).toEqual({
      officeSlug: 'de-insurance-commissioner',
      kind: 'general',
      party: null,
      electionKey: null,
    });
    expect(
      resolveResultContest(
        'DE',
        find(general, 'U.S. Representative In Congress'),
        '2024-11-05',
        URL_OF,
        PARSE,
        deSource,
        EMPTY_INVENTORY,
      ),
    ).toEqual({ officeSlug: 'de-us-house', kind: 'general', party: null, electionKey: null });
    expect(
      resolveResultContest(
        'DE',
        find(general, 'U.S. Senator'),
        '2024-11-05',
        URL_OF,
        PARSE,
        deSource,
        EMPTY_INVENTORY,
      ),
    ).toEqual({
      officeSlug: 'de-us-senator-class-1',
      kind: 'general',
      party: null,
      electionKey: null,
    });

    const primary = await deSource.parse(
      new Uint8Array(readFileSync(join(DIR, 'PR2020.csv'))),
      '2020-09-15',
    );
    expect(
      resolveResultContest(
        'DE',
        find(primary, 'Representative in Congress', 'Republican'),
        '2020-09-15',
        URL_OF,
        PARSE,
        deSource,
        EMPTY_INVENTORY,
      ),
    ).toEqual({
      officeSlug: 'de-us-house',
      kind: 'primary',
      party: 'republican',
      electionKey: null,
    });
    expect(
      resolveResultContest(
        'DE',
        find(primary, 'U.S. Senator', 'Democratic'),
        '2020-09-15',
        URL_OF,
        PARSE,
        deSource,
        EMPTY_INVENTORY,
      ),
    ).toEqual({
      officeSlug: 'de-us-senator-class-2',
      kind: 'primary',
      party: 'democratic',
      electionKey: null,
    });
  });

  it('leaves legislative and local contests to their own resolvers', () => {
    const baseRow = {
      name: 'Fixture',
      first_name: null,
      middle_name: null,
      last_name: null,
      suffix: null,
      office_text: 'State Representative District 1',
      district_text: null,
      jurisdiction_text: null,
      party: null,
      filed_on: null,
      status: 'filed' as const,
      election_date: '2024-11-05',
      source_url: URL_OF,
    };
    expect(resolveOffice(baseRow, PARSE)).toBeNull();
    expect(
      resolveOffice({ ...baseRow, office_text: 'Kent County Register of Wills' }, PARSE),
    ).toBeNull();
    // Federal and statewide phrasing aliases resolve cleanly.
    expect(resolveOffice({ ...baseRow, office_text: 'United States Senator' }, PARSE)).toBe(
      'de-us-senator-class-1',
    );
    expect(resolveOffice({ ...baseRow, office_text: 'United States Representative' }, PARSE)).toBe(
      'de-us-house',
    );
    expect(resolveOffice({ ...baseRow, office_text: 'Lt. Governor' }, PARSE)).toBe(
      'de-lt-governor',
    );
  });

  it('places measured Wilmington council at-large, council president, and full county row offices via inventory', async () => {
    const rules = await loadLocalContestRules();
    const general = await deSource.parse(
      new Uint8Array(readFileSync(join(DIR, 'GE2024.csv'))),
      '2024-11-05',
    );
    const primary = await deSource.parse(
      new Uint8Array(readFileSync(join(DIR, 'PR2020.csv'))),
      '2020-09-15',
    );
    const inventory: InventoryResolveContext = {
      rules,
      units: [
        {
          key: 'census:101811',
          kind: 'county',
          name: 'New Castle County',
          folded: 'new castle county',
          countyGeoids: ['10003'],
          active: true,
        },
        {
          key: 'census:124143',
          kind: 'county',
          name: 'Kent County',
          folded: 'kent county',
          countyGeoids: ['10001'],
          active: true,
        },
        {
          key: 'census:193140',
          kind: 'county',
          name: 'Sussex County',
          folded: 'sussex county',
          countyGeoids: ['10005'],
          active: true,
        },
        {
          key: 'census:161529',
          kind: 'city',
          name: 'Wilmington city',
          folded: 'wilmington city',
          countyGeoids: ['10003'],
          active: true,
        },
      ],
      offices: [
        {
          slug: 'de-wilmington-council-president',
          identity: 'census:161529|wilmington-council-president|tiger:place:1077580',
          jurisdiction_key: 'census:161529',
          office_type_id: 'city-council',
          district_key: 'tiger:place:1077580',
          title: 'President of City Council, Wilmington city',
        },
        {
          slug: 'de-wilmington-council-at-large',
          identity: 'census:161529|wilmington-council-at-large|tiger:place:1077580',
          jurisdiction_key: 'census:161529',
          office_type_id: 'city-council',
          district_key: 'tiger:place:1077580',
          title: 'City Council member at large, Wilmington city',
        },
        {
          slug: 'de-ncc-sheriff',
          identity: 'census:101811|new-castle-county-sheriff|tiger:county:10003',
          jurisdiction_key: 'census:101811',
          office_type_id: 'sheriff',
          district_key: 'tiger:county:10003',
          title: 'New Castle County Sheriff',
        },
        {
          slug: 'de-kent-recorder',
          identity: 'census:124143|kent-county-recorder-of-deeds|tiger:county:10001',
          jurisdiction_key: 'census:124143',
          office_type_id: 'county-row-other',
          district_key: 'tiger:county:10001',
          title: 'Kent County Recorder of Deeds',
        },
        {
          slug: 'de-kent-levy-at-large',
          identity: 'census:124143|kent-county-levy-court-at-large|tiger:county:10001',
          jurisdiction_key: 'census:124143',
          office_type_id: 'county-commission',
          district_key: 'tiger:county:10001',
          title: 'Kent County Levy Court Commissioner, At-Large',
        },
        {
          slug: 'de-sussex-register-of-wills',
          identity: 'census:193140|sussex-county-register-of-wills|tiger:county:10005',
          jurisdiction_key: 'census:193140',
          office_type_id: 'county-row-other',
          district_key: 'tiger:county:10005',
          title: 'Sussex County Register of Wills',
        },
      ],
    };
    const find = (list: typeof general, name: string, party: string | null = null) => {
      const tally = list.find((t) => t.contestName === name && t.partyText === party);
      if (tally === undefined) throw new Error(`missing tally ${name} ${party ?? ''}`);
      return tally;
    };
    expect(
      resolveResultContest(
        'DE',
        find(general, 'City of Wilmington President of City Council'),
        '2024-11-05',
        URL_OF,
        PARSE,
        deSource,
        inventory,
      ),
    ).toEqual({
      officeSlug: 'de-wilmington-council-president',
      kind: 'general',
      party: null,
      electionKey: null,
    });
    expect(
      resolveResultContest(
        'DE',
        find(general, 'City of Wilmington City Council Member At-Large'),
        '2024-11-05',
        URL_OF,
        PARSE,
        deSource,
        inventory,
      ),
    ).toEqual({
      officeSlug: 'de-wilmington-council-at-large',
      kind: 'general',
      party: null,
      electionKey: null,
    });
    expect(
      resolveResultContest(
        'DE',
        find(primary, 'Wilmington City President of City Council', 'Democratic'),
        '2020-09-15',
        URL_OF,
        PARSE,
        deSource,
        inventory,
      ),
    ).toEqual({
      officeSlug: 'de-wilmington-council-president',
      kind: 'primary',
      party: 'democratic',
      electionKey: null,
    });
    expect(
      resolveResultContest(
        'DE',
        find(primary, 'Wilmington City Council at Large', 'Democratic'),
        '2020-09-15',
        URL_OF,
        PARSE,
        deSource,
        inventory,
      ),
    ).toEqual({
      officeSlug: 'de-wilmington-council-at-large',
      kind: 'primary',
      party: 'democratic',
      electionKey: null,
    });
    for (const [contestName, jurisdictionText, expectedSlug] of [
      ['New Castle County Sheriff', 'New Castle', 'de-ncc-sheriff'],
      ['Kent County Recorder of Deeds', 'Kent', 'de-kent-recorder'],
      ['Kent County Levy Court At-Large', 'Kent', 'de-kent-levy-at-large'],
      ['Sussex County Register of Wills', 'Sussex', 'de-sussex-register-of-wills'],
    ] as const) {
      expect(
        resolveResultContest(
          'DE',
          {
            contestName,
            jurisdictionText,
            districtText: null,
            partyText: null,
            electionLabel: '2024 General Election',
            magnitude: 1,
            writeInTotal: 0,
            candidates: [{ name: 'Alex Fixture', partyText: null, votes: 100, writeIn: false }],
          },
          '2024-11-05',
          URL_OF,
          PARSE,
          deSource,
          inventory,
        )?.officeSlug,
        contestName,
      ).toBe(expectedSlug);
    }
  });
});
