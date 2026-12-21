import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ContestOffice, ParseContext } from '../../../filings/types.ts';
import { SOURCE as caSource } from '../ca.ts';
import { resolveResultContest } from '../contest.ts';
import type { InventoryResolveContext } from '../contest.ts';
import { resolveOffice } from './ca.ts';

const DIR = join(import.meta.dirname, '../../__fixtures__/state-results-1/ca');
const URL_OF = 'https://elections.cdn.sos.ca.gov/sov/2024-general/sov/csv-all-candidates.xlsx';
const EMPTY_INVENTORY: InventoryResolveContext = { rules: [], units: [], offices: [] };

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'ca-us-senator-class-1',
    title: 'U.S. Senator, Class 1',
    jurisdictionKey: 'state:CA',
    districtKey: 'tiger:state:06',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ca-us-senator-class-3',
    title: 'U.S. Senator, Class 3',
    jurisdictionKey: 'state:CA',
    districtKey: 'tiger:state:06',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ca-us-house-3',
    title: 'U.S. Representative, Congressional District 3',
    jurisdictionKey: 'state:CA',
    districtKey: 'tiger:cd:0603',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ca-us-house-6',
    title: 'U.S. Representative, Congressional District 6',
    jurisdictionKey: 'state:CA',
    districtKey: 'tiger:cd:0606',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ca-state-senate-3',
    title: 'State Senator, District 3',
    jurisdictionKey: 'state:CA',
    districtKey: 'tiger:sldu:06003',
    officeTypeId: 'state-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ca-assembly-1',
    title: 'Member of the Assembly, District 1',
    jurisdictionKey: 'state:CA',
    districtKey: 'tiger:sldl:06001',
    officeTypeId: 'state-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ca-assembly-6',
    title: 'Member of the Assembly, District 6',
    jurisdictionKey: 'state:CA',
    districtKey: 'tiger:sldl:06006',
    officeTypeId: 'state-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ca-governor',
    title: 'Governor',
    jurisdictionKey: 'state:CA',
    districtKey: 'tiger:state:06',
    officeTypeId: 'governor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ca-controller',
    title: 'Controller',
    jurisdictionKey: 'state:CA',
    districtKey: 'tiger:state:06',
    officeTypeId: 'state-treasurer',
    seats: 1,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  state: 'CA',
  today: '2026-12-21',
  checkedAt: '2026-12-21T00:00:00Z',
  jurisdictions: [],
  districts: [],
  offices: [...OFFICES],
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('California Statement of Vote results contest map', () => {
  it('places measured 2024 general and top-two primary legislative and congressional contests', async () => {
    const general = await caSource.parse(
      new Uint8Array(readFileSync(join(DIR, 'csv-all-candidates-2024-11-05-cut.xlsx'))),
      '2024-11-05',
    );
    const resolve = (name: string, list = general, date = '2024-11-05') => {
      const tally = list.find((t) => t.contestName === name);
      if (tally === undefined) throw new Error(`missing tally ${name}`);
      return resolveResultContest('CA', tally, date, URL_OF, PARSE, caSource, EMPTY_INVENTORY);
    };

    expect(resolve('United States Representative District 3')).toEqual({
      officeSlug: 'ca-us-house-3',
      kind: 'general',
      party: null,
      electionKey: null,
    });
    expect(resolve('United States Representative District 6')).toEqual({
      officeSlug: 'ca-us-house-6',
      kind: 'general',
      party: null,
      electionKey: null,
    });
    expect(resolve('State Senate District 3')).toEqual({
      officeSlug: 'ca-state-senate-3',
      kind: 'general',
      party: null,
      electionKey: null,
    });
    expect(resolve('State Assembly Member District 1')).toEqual({
      officeSlug: 'ca-assembly-1',
      kind: 'general',
      party: null,
      electionKey: null,
    });
    // President and partial/unexpired or numbered US Senate headings are left unplaced.
    expect(resolve('President')).toBeNull();
    expect(resolve('US Senate - 2')).toBeNull();
    expect(resolve('US Senate - 3 Partial/Unexpired Term')).toBeNull();

    const primary = await caSource.parse(
      new Uint8Array(readFileSync(join(DIR, 'csv-all-candidates-updated-2024-03-05-cut.xlsx'))),
      '2024-03-05',
    );
    expect(resolve('State Assembly Member District 1', primary, '2024-03-05')).toEqual({
      officeSlug: 'ca-assembly-1',
      kind: 'primary',
      party: null,
      electionKey: null,
    });
    expect(resolve('United States Representative District 3', primary, '2024-03-05')).toEqual({
      officeSlug: 'ca-us-house-3',
      kind: 'primary',
      party: null,
      electionKey: null,
    });
    expect(resolve('President Democratic', primary, '2024-03-05')).toBeNull();
  });

  it('refuses recall ballots, pre-2022 districted contests, and county sites', async () => {
    const recall = await caSource.parse(
      new Uint8Array(readFileSync(join(DIR, 'csv-candidates-2021-09-14-cut.csv'))),
      '2021-09-14',
    );
    for (const tally of recall) {
      expect(
        resolveResultContest('CA', tally, '2021-09-14', URL_OF, PARSE, caSource, EMPTY_INVENTORY),
      ).toBeNull();
    }
    const baseRow = {
      name: 'Fixture',
      first_name: null,
      middle_name: null,
      last_name: null,
      suffix: null,
      office_text: 'State Assembly Member District 1',
      district_text: null,
      jurisdiction_text: null,
      party: null,
      filed_on: null,
      status: 'filed' as const,
      election_date: '2020-11-03',
      source_url: URL_OF,
    };
    expect(resolveOffice(baseRow, PARSE)).toBeNull();
    expect(resolveOffice({ ...baseRow, office_text: 'Controller' }, PARSE)).toBe('ca-controller');
    expect(
      resolveOffice(
        { ...baseRow, office_text: 'United States Senator', election_date: '2024-11-05' },
        PARSE,
      ),
    ).toBe('ca-us-senator-class-1');
    // A county site (severalPerDate: true) never falls through to the statewide contest map.
    const general = await caSource.parse(
      new Uint8Array(readFileSync(join(DIR, 'csv-all-candidates-2024-11-05-cut.xlsx'))),
      '2024-11-05',
    );
    const assembly = general.find((t) => t.contestName === 'State Assembly Member District 6');
    if (assembly === undefined) throw new Error('missing assembly tally');
    expect(
      resolveResultContest(
        'CA',
        assembly,
        '2024-11-05',
        URL_OF,
        PARSE,
        { id: 'enhanced-voting', resolver: 'inventory', severalPerDate: true },
        EMPTY_INVENTORY,
      ),
    ).toBeNull();
  });
});
