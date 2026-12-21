import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ContestOffice, ParseContext } from '../../../filings/types.ts';
import { SOURCE as nmSource } from '../nm.ts';
import { resolveResultContest } from '../contest.ts';
import type { InventoryResolveContext } from '../contest.ts';
import { resolveOffice } from './nm.ts';

const DIR = join(import.meta.dirname, '../../__fixtures__/state-results-2/nm');
const URL_OF = 'https://nm.elstats.civera.com/api/download_search.csv';
const EMPTY_INVENTORY: InventoryResolveContext = { rules: [], units: [], offices: [] };

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'nm-us-house-2',
    title: 'U.S. Representative, Congressional District 2',
    jurisdictionKey: 'state:NM',
    districtKey: 'tiger:cd:3502',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nm-us-senator-class-1',
    title: 'U.S. Senator, Class 1',
    jurisdictionKey: 'state:NM',
    districtKey: 'tiger:state:35',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nm-governor',
    title: 'Governor of New Mexico',
    jurisdictionKey: 'state:NM',
    districtKey: 'tiger:state:35',
    officeTypeId: 'governor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nm-bernalillo-commissioner-2',
    title: 'Bernalillo County Board of County Commissioners, District 2',
    jurisdictionKey: 'census:170355',
    districtKey: 'parent_fallback:census:170355:district-2',
    officeTypeId: 'county-commission',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nm-chaves-commissioner-2',
    title: 'Chaves County Board of County Commissioners, District 2',
    jurisdictionKey: 'census:170358',
    districtKey: 'parent_fallback:census:170358:district-2',
    officeTypeId: 'county-commission',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'nm-bernalillo-clerk',
    title: 'Bernalillo County Clerk',
    jurisdictionKey: 'census:170355',
    districtKey: 'tiger:county:35001',
    officeTypeId: 'county-clerk',
    seats: 1,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  state: 'NM',
  today: '2026-12-21',
  checkedAt: '2026-12-21T00:00:00Z',
  jurisdictions: [
    { key: 'census:170355', kind: 'county', name: 'Bernalillo County', parentKey: 'state:NM' },
    { key: 'census:170358', kind: 'county', name: 'Chaves County', parentKey: 'state:NM' },
  ],
  districts: [],
  offices: [...OFFICES],
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('New Mexico results contest map', () => {
  it('places measured 2024 primary congressional and county commission contests', async () => {
    const primary = await nmSource.parse(
      new Uint8Array(readFileSync(join(DIR, 'download_search-2024-06-04.csv'))),
      '2024-06-04',
    );
    const find = (name: string, district: string | null, party: string | null) => {
      const tally = primary.find(
        (t) => t.contestName === name && t.districtText === district && t.partyText === party,
      );
      if (tally === undefined) throw new Error(`missing tally ${name} ${district ?? ''}`);
      return tally;
    };

    expect(
      resolveResultContest(
        'NM',
        find('United States Representative', '2', 'Democratic'),
        '2024-06-04',
        URL_OF,
        PARSE,
        nmSource,
        EMPTY_INVENTORY,
      ),
    ).toEqual({
      officeSlug: 'nm-us-house-2',
      kind: 'primary',
      party: 'democratic',
      electionKey: null,
    });
    expect(
      resolveResultContest(
        'NM',
        find('United States Representative', '2', 'Republican'),
        '2024-06-04',
        URL_OF,
        PARSE,
        nmSource,
        EMPTY_INVENTORY,
      ),
    ).toEqual({
      officeSlug: 'nm-us-house-2',
      kind: 'primary',
      party: 'republican',
      electionKey: null,
    });
    expect(
      resolveResultContest(
        'NM',
        find('County Commissioner', 'Bernalillo - 2', 'Democratic'),
        '2024-06-04',
        URL_OF,
        PARSE,
        nmSource,
        EMPTY_INVENTORY,
      ),
    ).toEqual({
      officeSlug: 'nm-bernalillo-commissioner-2',
      kind: 'primary',
      party: 'democratic',
      electionKey: null,
    });
    expect(
      resolveResultContest(
        'NM',
        find('County Commissioner', 'Chaves - 2', 'Republican'),
        '2024-06-04',
        URL_OF,
        PARSE,
        nmSource,
        EMPTY_INVENTORY,
      ),
    ).toEqual({
      officeSlug: 'nm-chaves-commissioner-2',
      kind: 'primary',
      party: 'republican',
      electionKey: null,
    });
  });

  it('refuses pre-2022 districts, mismatched counties, and leaves legislative contests to southern-contest.ts', () => {
    const row = {
      name: 'Fixture',
      first_name: null,
      middle_name: null,
      last_name: null,
      suffix: null,
      office_text: 'United States Representative',
      district_text: '2',
      jurisdiction_text: null,
      party: 'democratic',
      filed_on: null,
      status: 'filed' as const,
      election_date: '2024-06-04',
      source_url: URL_OF,
    };
    expect(resolveOffice({ ...row, election_date: '2020-06-02' }, PARSE)).toBeNull();
    expect(
      resolveOffice(
        {
          ...row,
          office_text: 'County Commissioner',
          district_text: 'Bernalillo - 2',
          jurisdiction_text: 'Chaves',
        },
        PARSE,
      ),
    ).toBeNull();
    expect(
      resolveOffice(
        {
          ...row,
          office_text: 'County Commissioner',
          district_text: 'Bernalillo - 2',
          jurisdiction_text: 'Bernalillo',
          election_date: '2020-06-02',
        },
        PARSE,
      ),
    ).toBeNull();
    expect(
      resolveOffice({ ...row, office_text: 'State Representative', district_text: '8' }, PARSE),
    ).toBeNull();
    expect(
      resolveOffice(
        {
          ...row,
          office_text: 'County Clerk',
          district_text: null,
          jurisdiction_text: 'Bernalillo',
        },
        PARSE,
      ),
    ).toBe('nm-bernalillo-clerk');
    expect(resolveOffice({ ...row, office_text: 'Governor', district_text: null }, PARSE)).toBe(
      'nm-governor',
    );
    expect(
      resolveOffice({ ...row, office_text: 'United States Senator', district_text: null }, PARSE),
    ).toBe('nm-us-senator-class-1');
  });
});
