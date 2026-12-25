import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseContextFromFile } from '../../testing/filings.ts';
import type { ParseContext } from '../../filings/types.ts';
import { PIPELINE_STATES } from '../../lib/states.ts';
import {
  CONTEST_MAPS,
  contestRow,
  inventoryGroup,
  kindFromLabel,
  resolveResultContest,
  siteCountyFips,
} from './contest.ts';
import type { InventoryResolveContext } from './contest.ts';
import { STATE_RESULTS_SOURCES } from './index.ts';
import type { ContestTally, ResultsState } from './types.ts';

const FIXTURES = join(import.meta.dirname, '../../__fixtures__/state-results');
const URL_OF = 'https://example.test/results-export';

function context(state: ResultsState) {
  return parseContextFromFile(join(FIXTURES, state.toLowerCase(), 'zz-parse-context.fixtures.ts'));
}

async function tallies(state: ResultsState, file: string, date: string) {
  const [source] = STATE_RESULTS_SOURCES[state] ?? [];
  if (source === undefined) throw new Error(`no results source for ${state}`);
  return source.parse(
    new Uint8Array(readFileSync(join(FIXTURES, state.toLowerCase(), file))),
    date,
  );
}

function find(list: readonly ContestTally[], name: string, jurisdiction?: string): ContestTally {
  const found = list.find(
    (t) =>
      t.contestName === name && (jurisdiction === undefined || t.jurisdictionText === jurisdiction),
  );
  if (found === undefined) throw new Error(`no tally ${name}`);
  return found;
}

describe('resolveResultContest', () => {
  it('North Carolina: a municipal general on its expand election', async () => {
    const list = await tallies('NC', 'results_pct_20251104.zip', '2025-11-04');
    expect(
      resolveResultContest(
        'NC',
        find(list, 'CITY OF CHARLOTTE MAYOR'),
        '2025-11-04',
        URL_OF,
        context('NC'),
      ),
    ).toEqual({
      officeSlug: 'nc-charlotte-city-mayor-of-charlotte',
      kind: 'general',
      party: null,
      electionKey: 'nc-charlotte-city-mayor-of-charlotte|2025-11-04|general|',
    });
  });

  it('Washington: an August contest with no expand election is a top-two primary', async () => {
    const list = await tallies('WA', '20250805_AllCounties.csv', '2025-08-05');
    expect(
      resolveResultContest(
        'WA',
        find(list, 'Wahkiakum County Sheriff'),
        '2025-08-05',
        URL_OF,
        context('WA'),
      ),
    ).toEqual({
      officeSlug: 'wa-wahkiakum-county-sheriff',
      kind: 'primary',
      party: null,
      electionKey: null,
    });
  });

  it('Louisiana: a parish office on a date whose elections share one kind', async () => {
    const list = await tallies('LA', 'election-results-2026-06-27.xlsx', '2026-06-27');
    expect(
      resolveResultContest(
        'LA',
        find(list, 'Sheriff', 'Jackson'),
        '2026-06-27',
        URL_OF,
        context('LA'),
      ),
    ).toEqual({
      officeSlug: 'la-jackson-parish-sheriff',
      kind: 'primary_runoff',
      party: null,
      electionKey: null,
    });
  });

  it('Louisiana: historical dates outside the expand window resolve by statutory calendar', async () => {
    const list = await tallies('LA', 'election-results-2026-06-27.xlsx', '2026-06-27');
    const sheriff = find(list, 'Sheriff', 'Jackson');
    const laCtx = context('LA');
    expect(resolveResultContest('LA', sheriff, '2024-11-05', URL_OF, laCtx)).toEqual({
      officeSlug: 'la-jackson-parish-sheriff',
      kind: 'primary',
      party: null,
      electionKey: null,
    });
    expect(resolveResultContest('LA', sheriff, '2025-11-15', URL_OF, laCtx)).toEqual({
      officeSlug: 'la-jackson-parish-sheriff',
      kind: 'general',
      party: null,
      electionKey: null,
    });
    expect(resolveResultContest('LA', sheriff, '2023-12-16', URL_OF, laCtx)).toEqual({
      officeSlug: 'la-jackson-parish-sheriff',
      kind: 'general',
      party: null,
      electionKey: null,
    });
    expect(resolveResultContest('LA', sheriff, '2026-05-16', URL_OF, laCtx)).toEqual({
      officeSlug: 'la-jackson-parish-sheriff',
      kind: 'primary',
      party: null,
      electionKey: null,
    });
  });

  it('Virginia: a statewide office on its expand election', async () => {
    const list = await tallies('VA', 'download_search-2025-11-04.csv', '2025-11-04');
    expect(
      resolveResultContest('VA', find(list, 'Governor'), '2025-11-04', URL_OF, context('VA')),
    ).toEqual({
      officeSlug: 'va-virginia-governor',
      kind: 'general',
      party: null,
      electionKey: 'va-virginia-governor|2025-11-04|general|',
    });
  });

  it('an unknown contest is unmapped', async () => {
    const list = await tallies('NC', 'results_pct_20251104.zip', '2025-11-04');
    const mayor = find(list, 'CITY OF CHARLOTTE MAYOR');
    const unknown: ContestTally = { ...mayor, contestName: 'FIXTURE AUTHORITY OF NOWHERE' };
    expect(resolveResultContest('NC', unknown, '2025-11-04', URL_OF, context('NC'))).toBeNull();
  });

  it('a tally with only write-ins is unmapped', async () => {
    const list = await tallies('NC', 'results_pct_20251104.zip', '2025-11-04');
    const mayor = find(list, 'CITY OF CHARLOTTE MAYOR');
    const writeIns: ContestTally = {
      ...mayor,
      candidates: mayor.candidates.filter((candidate) => candidate.writeIn),
    };
    expect(resolveResultContest('NC', writeIns, '2025-11-04', URL_OF, context('NC'))).toBeNull();
  });

  it('kind from the source outside the window', async () => {
    const list = await tallies('NC', 'results_pct_20251104.zip', '2025-11-04');
    const mayor = find(list, 'CITY OF CHARLOTTE MAYOR');
    const primary: ContestTally = {
      ...mayor,
      contestName: 'CITY OF CHARLOTTE MAYOR (DEM)',
      partyText: 'DEM',
    };
    expect(resolveResultContest('NC', primary, '2015-09-15', URL_OF, context('NC'))).toEqual({
      officeSlug: 'nc-charlotte-city-mayor-of-charlotte',
      kind: 'primary',
      party: 'democratic',
      electionKey: null,
    });
    const runoff: ContestTally = {
      ...primary,
      contestName: 'CITY OF CHARLOTTE MAYOR (SECOND PRIMARY)',
    };
    expect(resolveResultContest('NC', runoff, '2015-10-06', URL_OF, context('NC'))?.kind).toBe(
      'primary_runoff',
    );
    const general = resolveResultContest('NC', mayor, '2015-11-03', URL_OF, context('NC'));
    expect(general).toEqual({
      officeSlug: 'nc-charlotte-city-mayor-of-charlotte',
      kind: 'general',
      party: null,
      electionKey: null,
    });
  });

  it('Washington outside the window: November is the general, another month a special', async () => {
    const list = await tallies('WA', '20250805_AllCounties.csv', '2025-08-05');
    const sheriff = find(list, 'Wahkiakum County Sheriff');
    expect(resolveResultContest('WA', sheriff, '2025-11-04', URL_OF, context('WA'))?.kind).toBe(
      'general',
    );
    expect(resolveResultContest('WA', sheriff, '2025-04-22', URL_OF, context('WA'))?.kind).toBe(
      'special',
    );
  });

  it('Virginia outside the window: the database names the election', async () => {
    const list = await tallies('VA', 'download_search-2025-11-04.csv', '2025-11-04');
    const governor = find(list, 'Governor');
    const primary: ContestTally = {
      ...governor,
      electionLabel: 'Primary Election',
      partyText: 'Democratic',
    };
    expect(resolveResultContest('VA', primary, '2025-06-17', URL_OF, context('VA'))).toEqual({
      officeSlug: 'va-virginia-governor',
      kind: 'primary',
      party: 'democratic',
      electionKey: null,
    });
    const unnamed: ContestTally = { ...governor, electionLabel: null };
    expect(resolveResultContest('VA', unnamed, '2025-06-17', URL_OF, context('VA'))).toBeNull();
  });
});

describe('kindFromLabel', () => {
  it('reads the source’s election types', () => {
    expect(kindFromLabel('General')).toBe('general');
    expect(kindFromLabel('General Election')).toBe('general');
    expect(kindFromLabel('Primary Election')).toBe('primary');
    expect(kindFromLabel('Special Election')).toBe('special');
    expect(kindFromLabel('Runoff')).toBe('general_runoff');
    expect(kindFromLabel('Primary Runoff')).toBe('primary_runoff');
    expect(kindFromLabel('Local Election')).toBe('general');
    expect(kindFromLabel('2023 Consolidated')).toBe('general');
    expect(kindFromLabel('Consolidated Election')).toBe('general');
    expect(kindFromLabel('Constitutional Amendment')).toBeNull();
    expect(kindFromLabel(null)).toBeNull();
  });
});

describe('contestRow', () => {
  it('carries the office, district and jurisdiction texts the maps read', async () => {
    const list = await tallies('VA', 'download_search-2025-11-04.csv', '2025-11-04');
    const board = find(list, 'Board of Supervisors', 'Albemarle County');
    expect(contestRow('VA', board, '2025-11-04', URL_OF)).toMatchObject({
      office_text: 'Board of Supervisors',
      district_text: 'Jack Jouett District',
      jurisdiction_text: 'Albemarle County',
      name: 'Sally A. Duncan',
      election_date: '2025-11-04',
      source_url: URL_OF,
      status: 'filed',
    });
  });
});

describe('resolveResultContest through the contest inventory', () => {
  /** A fixture state code, outside StateCode (00 section 4.8). */
  const ZZ = 'ZZ' as ResultsState; // a made-up state no StateCode names
  const SLUG = 'zz-fixtureville-city-council-ward-3';
  const ELECTION = `${SLUG}|2024-11-05|general|`;
  const INVENTORY_SOURCE = { id: 'mn-sos-results', resolver: 'inventory' } as const;

  function zzContext(placeholder = false): ParseContext {
    return {
      state: 'ZZ',
      today: '2026-12-01',
      checkedAt: '2026-12-01T00:00:00.000Z',
      jurisdictions: [],
      districts: [],
      offices: [
        {
          slug: SLUG,
          title: 'Fixtureville city Council, Ward 3',
          jurisdictionKey: 'census:900010',
          districtKey: 'parent_fallback:census:900010:ward-3',
          officeTypeId: 'city-council',
          seats: 1,
          placeholder,
        },
      ],
      elections: [
        { key: ELECTION, officeSlug: SLUG, date: '2024-11-05', kind: 'general', party: null },
      ],
      tracks: [],
      officeholders: [],
    };
  }

  const inventory: InventoryResolveContext = {
    rules: [
      {
        state: 'ZZ',
        source: 'mn-sos-results',
        office_pattern: '^CITY OF (?<unit>.+) COUNCIL$',
        office_type_id: 'city-council',
        unit_kind: 'city',
        unit_from: 'unit',
        strip_words: ['city'],
        district_from: 'district',
        title: 'Council',
      },
    ],
    units: [
      {
        key: 'census:900010',
        kind: 'city',
        name: 'Fixtureville city',
        folded: 'fixtureville city',
        countyGeoids: ['99001'],
        active: true,
      },
    ],
    offices: [
      {
        slug: SLUG,
        identity: 'census:900010|council|parent_fallback:census:900010:ward-3',
        jurisdiction_key: 'census:900010',
        office_type_id: 'city-council',
        district_key: 'parent_fallback:census:900010:ward-3',
      },
    ],
  };

  /** A made-up tally of a non-pilot source. */
  const tally: ContestTally = {
    contestName: 'CITY OF FIXTUREVILLE COUNCIL',
    jurisdictionText: 'FIXTURE',
    districtText: 'WARD 3',
    partyText: null,
    electionLabel: 'General',
    magnitude: 1,
    candidates: [
      { name: 'Fixture Candidate A', partyText: null, votes: 120, writeIn: false },
      { name: 'Fixture Candidate B', partyText: null, votes: 80, writeIn: false },
    ],
    writeInTotal: 2,
  };

  it('an inventory source resolves through the inventory', () => {
    expect(
      resolveResultContest(
        ZZ,
        tally,
        '2024-11-05',
        URL_OF,
        zzContext(),
        INVENTORY_SOURCE,
        inventory,
      ),
    ).toEqual({ officeSlug: SLUG, kind: 'general', party: null, electionKey: ELECTION });
    // Outside the window the source's own election label gives the kind.
    expect(
      resolveResultContest(
        ZZ,
        tally,
        '2022-11-08',
        URL_OF,
        zzContext(),
        INVENTORY_SOURCE,
        inventory,
      ),
    ).toEqual({ officeSlug: SLUG, kind: 'general', party: null, electionKey: null });
  });

  it('an inventory source places nothing without the inventory, off it, or on a placeholder', () => {
    expect(
      resolveResultContest(ZZ, tally, '2024-11-05', URL_OF, zzContext(), INVENTORY_SOURCE),
    ).toBeNull();
    const elsewhere: ContestTally = { ...tally, districtText: 'WARD 9' };
    expect(
      resolveResultContest(
        ZZ,
        elsewhere,
        '2024-11-05',
        URL_OF,
        zzContext(),
        INVENTORY_SOURCE,
        inventory,
      ),
    ).toBeNull();
    expect(
      resolveResultContest(
        ZZ,
        tally,
        '2024-11-05',
        URL_OF,
        zzContext(true),
        INVENTORY_SOURCE,
        inventory,
      ),
    ).toBeNull();
  });

  it('NC, WA, LA, and VA statewide sources use the inventory resolver and fall back to their contest maps', async () => {
    const list = await tallies('NC', 'results_pct_20251104.zip', '2025-11-04');
    const mayor = find(list, 'CITY OF CHARLOTTE MAYOR');
    const expected = resolveResultContest('NC', mayor, '2025-11-04', URL_OF, context('NC'));
    expect(expected?.officeSlug).toBe('nc-charlotte-city-mayor-of-charlotte');
    for (const state of ['NC', 'WA', 'LA', 'VA'] as const) {
      const [first, ...others] = STATE_RESULTS_SOURCES[state] ?? [];
      expect(first?.resolver, state).toBe('inventory');
      expect(
        others.map((source) => source.resolver),
        state,
      ).toEqual(state === 'WA' ? ['inventory'] : []);
    }
    const [nc] = STATE_RESULTS_SOURCES.NC ?? [];
    expect(
      resolveResultContest('NC', mayor, '2025-11-04', URL_OF, context('NC'), nc, inventory),
    ).toEqual(expected);
    expect(
      resolveResultContest('NC', mayor, '2025-11-04', URL_OF, context('NC'), {
        id: 'nc-enrs',
        resolver: 'filing_map',
      }),
    ).toEqual(expected);
  });

  it('resolves Virginia independent city officers even when jurisdictionText names the city', () => {
    const vaParse: ParseContext = {
      state: 'VA',
      today: '2026-12-24',
      checkedAt: '2026-12-24T12:00:00.000Z',
      jurisdictions: [
        { key: 'census:510710', kind: 'city', name: 'Norfolk city', parentKey: null },
      ],
      districts: [
        { key: 'tiger:place:5157000', jurisdictionKey: 'census:510710', name: 'Norfolk city' },
      ],
      offices: [
        {
          slug: 'va-norfolk-city-treasurer',
          jurisdictionKey: 'census:510710',
          districtKey: 'tiger:place:5157000',
          officeTypeId: 'county-treasurer',
          title: 'Norfolk city Treasurer',
          seats: 1,
          placeholder: false,
        },
      ],
      elections: [
        {
          key: 'va-norfolk-city-treasurer|2025-11-04|general|',
          officeSlug: 'va-norfolk-city-treasurer',
          date: '2025-11-04',
          kind: 'general',
          party: null,
        },
      ],
      tracks: [],
      officeholders: [],
    };
    const cityTreasurer: ContestTally = {
      contestName: 'Treasurer',
      jurisdictionText: 'Norfolk City',
      districtText: 'Norfolk City',
      partyText: null,
      electionLabel: 'General',
      magnitude: 1,
      candidates: [
        { name: 'Daun S. Hester', partyText: 'Democratic', votes: 42000, writeIn: false },
      ],
      writeInTotal: 150,
    };
    const [va] = STATE_RESULTS_SOURCES.VA ?? [];
    expect(
      resolveResultContest('VA', cityTreasurer, '2025-11-04', URL_OF, vaParse, va, null),
    ).toEqual({
      officeSlug: 'va-norfolk-city-treasurer',
      kind: 'general',
      party: null,
      electionKey: 'va-norfolk-city-treasurer|2025-11-04|general|',
    });
  });

  it('a filing-map source of a state with no contest map places nothing', () => {
    expect(
      resolveResultContest(ZZ, tally, '2024-11-05', URL_OF, zzContext(), {
        id: 'mn-sos-results',
        resolver: 'filing_map',
      }),
    ).toBeNull();
  });

  it('registers a contest map for every state and the District of Columbia (51/51)', () => {
    expect(Object.keys(CONTEST_MAPS).sort()).toEqual(PIPELINE_STATES.map((s) => s.code).sort());
  });

  it('builds the resolver’s contest from the tally’s texts', () => {
    expect(inventoryGroup(INVENTORY_SOURCE, tally)).toEqual({
      source: 'mn-sos-results',
      officeText: 'CITY OF FIXTUREVILLE COUNCIL',
      districtText: 'WARD 3',
      jurisdictionText: 'FIXTURE',
      countyFips: null,
    });
  });

  it('recognises municipal, town meeting, school, and regular election labels while keeping primary/special precedence', () => {
    expect(kindFromLabel('2025 Municipal')).toBe('general');
    expect(kindFromLabel('Town Meeting')).toBe('general');
    expect(kindFromLabel('2025 School District Election')).toBe('general');
    expect(kindFromLabel('Annual Election')).toBe('general');
    expect(kindFromLabel('Regular Election')).toBe('general');
    expect(kindFromLabel('2025 Municipal Primary')).toBe('primary');
    expect(kindFromLabel('2025 Municipal Special')).toBe('special');
    expect(kindFromLabel('Recall Election')).toBeNull();
  });

  it('resolves county FIPS across County, Parish, Borough, and County-of-X phrasings', () => {
    const countyUnits = [
      {
        key: 'census:220001',
        kind: 'county' as const,
        name: 'Fixture Parish',
        folded: 'fixture parish',
        countyGeoids: ['22071'],
        active: true,
      },
      {
        key: 'census:020001',
        kind: 'county' as const,
        name: 'Northstar Borough',
        folded: 'northstar borough',
        countyGeoids: ['02090'],
        active: true,
      },
      {
        key: 'census:420001',
        kind: 'county' as const,
        name: 'Pine County',
        folded: 'pine county',
        countyGeoids: ['42003'],
        active: true,
      },
    ];
    expect(siteCountyFips('Fixture Parish', countyUnits)).toBe('22071');
    expect(siteCountyFips('Parish of Fixture', countyUnits)).toBe('22071');
    expect(siteCountyFips('Northstar', countyUnits)).toBe('02090');
    expect(siteCountyFips('County of Pine', countyUnits)).toBe('42003');
    expect(siteCountyFips('Unknown County', countyUnits)).toBeNull();
  });
});
