import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseContextFromFile } from '../../testing/filings.ts';
import type { ParseContext } from '../../filings/types.ts';
import { PIPELINE_STATES } from '../../lib/states.ts';
import {
  CONTEST_MAPS,
  contestHeadingVariants,
  contestRow,
  inventoryGroup,
  isShortOrVacancyContestTitle,
  kindFromDate,
  kindFromLabel,
  kindFromSource,
  resolveResultContest,
  resolveWithHeadingVariants,
  siteCountyFips,
} from './contest.ts';
import type { InventoryResolveContext, ResultContestSource } from './contest.ts';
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
    expect(kindFromLabel('Statewide Gubernatorial Recall Election')).toBe('special');
    expect(kindFromLabel('Senate District 1 Special Primary Election')).toBe('special');
    expect(kindFromLabel('Senate District 1 Special General Election')).toBe('special');
    expect(kindFromLabel('Runoff')).toBe('general_runoff');
    expect(kindFromLabel('Newark Run Off Election - June 12, 2018')).toBe('general_runoff');
    expect(kindFromLabel('Primary Runoff')).toBe('primary_runoff');
    expect(kindFromLabel('Primary Run-Off')).toBe('primary_runoff');
    expect(kindFromLabel('Republican Runoff Election: Election Returns')).toBe('primary_runoff');
    expect(kindFromLabel('Local Election')).toBe('general');
    expect(kindFromLabel('Municipal')).toBe('general');
    expect(kindFromLabel('2023 Consolidated')).toBe('general');
    expect(kindFromLabel('Consolidated Election')).toBe('general');
    expect(kindFromLabel('Constitutional Amendment')).toBeNull();
    expect(kindFromLabel('Joint Election')).toBeNull();
    expect(kindFromLabel('2025 Coordinated')).toBeNull();
    expect(kindFromLabel(null)).toBeNull();
  });

  it('returns null on mixed labels so the election date calendar can resolve them', () => {
    expect(kindFromLabel('General & Special Election')).toBeNull();
    expect(kindFromLabel('General and Special Election')).toBeNull();
    expect(kindFromLabel('Special & General Election')).toBeNull();
    expect(kindFromLabel('Uniform & Special Election')).toBeNull();
    expect(kindFromLabel('Constitutional Amendment, General & Special Election')).toBeNull();
    expect(kindFromLabel('General & Primary')).toBeNull();
  });
});

describe('kindFromDate and kindFromSource precedence', () => {
  const emptyParse: ParseContext = {
    state: 'TX',
    today: '2026-12-24',
    checkedAt: '2026-12-24T00:00:00.000Z',
    jurisdictions: [],
    districts: [],
    offices: [],
    elections: [],
    tracks: [],
    officeholders: [],
  };

  function makeTally(overrides: Partial<ContestTally> = {}): ContestTally {
    return {
      contestName: 'City Council, District 1',
      jurisdictionText: null,
      districtText: null,
      partyText: null,
      electionLabel: null,
      magnitude: 1,
      candidates: [{ name: 'Jane Candidate', partyText: null, votes: 100, writeIn: false }],
      writeInTotal: 0,
      ...overrides,
    };
  }

  it('resolves national even-year general dates except Louisiana', () => {
    expect(kindFromDate('FL', '2026-11-03')).toBe('general');
    expect(kindFromDate('MN', '2024-11-05')).toBe('general');
    expect(kindFromDate('NE', '2026-11-03')).toBe('general');
    expect(kindFromDate('OK', '2024-11-05')).toBe('general');
    expect(kindFromDate('LA', '2024-11-05')).toBeNull();
    // Odd-year November is not a national rule.
    expect(kindFromDate('OK', '2025-11-04')).toBeNull();
  });

  it('resolves state statutory calendars for TX, MI, CO, CT, MD, and FL', () => {
    // Texas
    expect(kindFromDate('TX', '2024-03-05')).toBe('primary');
    expect(kindFromDate('TX', '2024-05-04')).toBe('general');
    expect(kindFromDate('TX', '2025-05-03')).toBe('general');
    expect(kindFromDate('TX', '2024-05-28')).toBe('primary_runoff');
    expect(kindFromDate('TX', '2022-06-18')).toBe('general_runoff');
    expect(kindFromDate('TX', '2025-11-04')).toBe('general');
    // Michigan
    expect(kindFromDate('MI', '2024-02-27')).toBe('primary');
    expect(kindFromDate('MI', '2025-05-06')).toBe('special');
    expect(kindFromDate('MI', '2025-08-05')).toBe('primary');
    expect(kindFromDate('MI', '2025-11-04')).toBe('general');
    // Colorado
    expect(kindFromDate('CO', '2024-03-05')).toBe('primary');
    expect(kindFromDate('CO', '2024-06-25')).toBe('primary');
    expect(kindFromDate('CO', '2025-11-04')).toBe('general');
    // Connecticut odd-year municipal dates
    expect(kindFromDate('CT', '2025-11-04')).toBe('general');
    expect(kindFromDate('CT', '2025-05-05')).toBe('general');
    // Maryland statutory primary dates
    expect(kindFromDate('MD', '2026-06-23')).toBe('primary');
    expect(kindFromDate('MD', '2024-04-23')).toBe('primary');
    // Florida primary (11 weeks before general)
    expect(kindFromDate('FL', '2026-08-18')).toBe('primary');
  });

  it('applies precedence: title > source id > clear single label > date', () => {
    // 1. Title beats date and source id
    expect(
      kindFromSource(
        'OK',
        makeTally({ contestName: 'County Assessor (UNEXPIRED TERM)' }),
        '2024-11-05',
        emptyParse,
        'ok-sos-results',
      ),
    ).toBe('special');
    expect(
      kindFromSource(
        'MI',
        makeTally({ contestName: 'Trustee - PARTIAL TERM' }),
        '2024-11-05',
        emptyParse,
        'mi-sos-results',
      ),
    ).toBe('special');
    expect(
      kindFromSource(
        'MN',
        makeTally({ contestName: 'Special Election for State Senator District 45' }),
        '2024-11-05',
        emptyParse,
        'mn-sos-results',
      ),
    ).toBe('special');
    // Minnesota August special primary labeled 'Special Primary' stays primary even when its title
    // begins with 'Special Election for ...'.
    expect(
      kindFromSource(
        'MN',
        makeTally({
          contestName: 'Special Election for Council Member Ward 4 (City of St. Cloud)',
          electionLabel: 'Special Primary',
        }),
        '2026-08-11',
        emptyParse,
        'mn-sos-results',
      ),
    ).toBe('primary');

    // 2. Maryland source id beats date (even on legislature-moved 2024-05-14 primary)
    expect(kindFromSource('MD', makeTally(), '2024-05-14', emptyParse, 'md-sbe-results-dem')).toBe(
      'primary',
    );
    expect(kindFromSource('MD', makeTally(), '2024-11-05', emptyParse, 'md-sbe-results')).toBe(
      'general',
    );

    // 3. Clear single-kind label beats date (TX special election on Nov or Dec 9 stays special)
    expect(
      kindFromSource(
        'TX',
        makeTally({ electionLabel: 'Special Election' }),
        '2023-12-09',
        emptyParse,
        'clarity-enr',
      ),
    ).toBe('special');
    expect(
      kindFromSource(
        'TX',
        makeTally({ electionLabel: 'Constitutional Amendment & Special Election' }),
        '2023-11-07',
        emptyParse,
        'clarity-enr',
      ),
    ).toBe('special');

    // 4. Mixed or silent label falls back to state date calendar
    expect(
      kindFromSource(
        'TX',
        makeTally({ electionLabel: 'General & Special Election' }),
        '2026-11-03',
        emptyParse,
        'clarity-enr',
      ),
    ).toBe('general');
    expect(
      kindFromSource(
        'TX',
        makeTally({ electionLabel: 'Uniform & Special Election' }),
        '2024-05-04',
        emptyParse,
        'clarity-enr',
      ),
    ).toBe('general');
    expect(
      kindFromSource(
        'ID',
        makeTally({ electionLabel: 'General & Primary' }),
        '2026-11-03',
        emptyParse,
        'clarity-enr',
      ),
    ).toBe('general');
    expect(
      kindFromSource(
        'CO',
        makeTally({ electionLabel: '2025 Coordinated' }),
        '2025-11-04',
        emptyParse,
        'co-sos-results',
      ),
    ).toBe('general');

    // Connecticut 2023-02-28 is special even though the archive labels it General
    expect(
      kindFromSource(
        'CT',
        makeTally({ electionLabel: 'General' }),
        '2023-02-28',
        emptyParse,
        'ct-sots-results',
      ),
    ).toBe('special');
    // Connecticut Municipal label resolves as general
    expect(
      kindFromSource(
        'CT',
        makeTally({ electionLabel: 'Municipal' }),
        '2025-11-04',
        emptyParse,
        'ct-sots-results',
      ),
    ).toBe('general');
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

  it('registers a contest map for every state, the District of Columbia, and USVI (52/52)', () => {
    expect(Object.keys(CONTEST_MAPS).sort()).toEqual(
      [...PIPELINE_STATES.map((s) => s.code), 'VI'].sort(),
    );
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
    expect(kindFromLabel('Recall Election')).toBe('special');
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

  it('routes statewide severalPerDate sources (TX, MT, KY, NJ, MN) to their state contest map while keeping WI and county-scoped sources excluded', () => {
    const emptyInventory: InventoryResolveContext = { rules: [], units: [], offices: [] };
    const makeStateContext = (
      state: ResultsState,
      slug: string,
      title: string,
      officeTypeId: string,
      districtKey: string,
    ): ParseContext => ({
      state,
      today: '2026-12-01',
      checkedAt: '2026-12-01T00:00:00.000Z',
      jurisdictions: [],
      districts: [],
      offices: [
        {
          slug,
          title,
          jurisdictionKey: `state:${state}`,
          districtKey,
          officeTypeId,
          seats: 1,
          placeholder: false,
        },
      ],
      elections: [],
      tracks: [],
      officeholders: [],
    });
    const statewideTally = (
      contestName: string,
      jurisdictionText: string | null = null,
    ): ContestTally => ({
      contestName,
      jurisdictionText,
      districtText: null,
      partyText: null,
      electionLabel: '2026 General Election',
      magnitude: 1,
      candidates: [
        { name: 'Fixture Candidate A', partyText: 'D', votes: 1200, writeIn: false },
        { name: 'Fixture Candidate B', partyText: 'R', votes: 1000, writeIn: false },
      ],
      writeInTotal: 0,
    });

    // TX statewide severalPerDate source reaches TX contest map
    expect(
      resolveResultContest(
        'TX',
        statewideTally('Governor'),
        '2026-11-03',
        URL_OF,
        makeStateContext('TX', 'tx-governor', 'Governor', 'governor', 'tiger:state:48'),
        { id: 'tx-sos-results', resolver: 'inventory', severalPerDate: true },
        emptyInventory,
      )?.officeSlug,
    ).toBe('tx-governor');

    // MT statewide severalPerDate source reaches MT contest map
    expect(
      resolveResultContest(
        'MT',
        statewideTally('Governor'),
        '2026-11-03',
        URL_OF,
        makeStateContext('MT', 'mt-governor', 'Governor of Montana', 'governor', 'tiger:state:30'),
        { id: 'mt-results', resolver: 'inventory', severalPerDate: true },
        emptyInventory,
      )?.officeSlug,
    ).toBe('mt-governor');

    // NJ statewide severalPerDate source reaches NJ contest map
    expect(
      resolveResultContest(
        'NJ',
        statewideTally('Governor'),
        '2025-11-04',
        URL_OF,
        makeStateContext(
          'NJ',
          'nj-governor',
          'Governor of New Jersey',
          'governor',
          'tiger:state:34',
        ),
        { id: 'nj-dos-results', resolver: 'inventory', severalPerDate: true },
        emptyInventory,
      )?.officeSlug,
    ).toBe('nj-governor');

    // MN statewide severalPerDate source reaches MN contest map
    expect(
      resolveResultContest(
        'MN',
        statewideTally('Governor'),
        '2026-11-03',
        URL_OF,
        makeStateContext(
          'MN',
          'mn-governor',
          'Governor of Minnesota',
          'governor',
          'tiger:state:27',
        ),
        { id: 'mn-sos-results', resolver: 'inventory', severalPerDate: true },
        emptyInventory,
      )?.officeSlug,
    ).toBe('mn-governor');

    // KY statewide severalPerDate source reaches KY contest map when statewide,
    // but leaves single-county recap tallies off the statewide contest map.
    const kyCtx = makeStateContext(
      'KY',
      'ky-governor',
      'Governor of Kentucky',
      'governor',
      'tiger:state:21',
    );
    expect(
      resolveResultContest(
        'KY',
        statewideTally('Governor', null),
        '2026-11-03',
        URL_OF,
        kyCtx,
        { id: 'ky-sbe-results', resolver: 'inventory', severalPerDate: true },
        emptyInventory,
      )?.officeSlug,
    ).toBe('ky-governor');
    expect(
      resolveResultContest(
        'KY',
        statewideTally('Governor', 'Jefferson County'),
        '2026-11-03',
        URL_OF,
        kyCtx,
        { id: 'ky-sbe-results', resolver: 'inventory', severalPerDate: true },
        emptyInventory,
      ),
    ).toBeNull();

    // WI stays excluded so party-only placeholders ("Democratic Candidate") never place.
    expect(
      resolveResultContest(
        'WI',
        statewideTally('Governor'),
        '2026-11-03',
        URL_OF,
        makeStateContext(
          'WI',
          'wi-governor',
          'Governor of Wisconsin',
          'governor',
          'tiger:state:55',
        ),
        { id: 'wi-wec-results', resolver: 'inventory', severalPerDate: true },
        emptyInventory,
      ),
    ).toBeNull();

    // County-scoped sources stay off the statewide contest map.
    expect(
      resolveResultContest(
        'TX',
        statewideTally('Governor'),
        '2026-11-03',
        URL_OF,
        makeStateContext('TX', 'tx-governor', 'Governor', 'governor', 'tiger:state:48'),
        { id: 'clarity-enr', resolver: 'inventory', severalPerDate: true, countyScoped: true },
        emptyInventory,
      ),
    ).toBeNull();
  });

  it('resolves statewide heading variants across WV, WA, AZ, NE, NJ, KY, and MT while refusing conflicting variants', () => {
    const emptyInventory: InventoryResolveContext = { rules: [], units: [], offices: [] };
    const makeCtx = (
      state: ResultsState,
      slug: string,
      title: string,
      officeTypeId: string,
      districtKey: string,
    ): ParseContext => ({
      state,
      today: '2026-12-26',
      checkedAt: '2026-12-26T00:00:00.000Z',
      jurisdictions: [],
      districts: [],
      offices: [
        {
          slug,
          title,
          jurisdictionKey: `state:${state}`,
          districtKey,
          officeTypeId,
          seats: 1,
          placeholder: false,
        },
      ],
      elections: [],
      tracks: [],
      officeholders: [],
    });
    const makeTally = (
      contestName: string,
      electionLabel = '2026 General Election',
    ): ContestTally => ({
      contestName,
      jurisdictionText: null,
      districtText: null,
      partyText: null,
      electionLabel,
      magnitude: 1,
      candidates: [
        { name: 'Fixture Alpha', partyText: 'D', votes: 1500, writeIn: false },
        { name: 'Fixture Beta', partyText: 'R', votes: 1200, writeIn: false },
      ],
      writeInTotal: 0,
    });

    // WV: comma + ordinal (`HOUSE OF DELEGATES, 43rd District`)
    const wvSlug = 'wv-west-virginia-member-of-the-house-of-delegates-district-43';
    expect(
      resolveResultContest(
        'WV',
        makeTally('HOUSE OF DELEGATES, 43rd District'),
        '2026-11-03',
        URL_OF,
        makeCtx(
          'WV',
          wvSlug,
          'Member of the House of Delegates, District 43',
          'state-house',
          'tiger:sldl:54043',
        ),
        { id: 'wv-sos-results', resolver: 'inventory' },
        emptyInventory,
      )?.officeSlug,
    ).toBe(wvSlug);

    // WA: district-first with dash (`Legislative District 39 - State Representative Pos. 2`)
    const waSlug = 'wa-state-representative-district-39-position-2';
    expect(
      resolveResultContest(
        'WA',
        makeTally('Legislative District 39 - State Representative Pos. 2'),
        '2026-11-03',
        URL_OF,
        makeCtx(
          'WA',
          waSlug,
          'State Representative, District 39, Position 2',
          'state-house',
          'tiger:sldl:53039',
        ),
        { id: 'wa-results', resolver: 'inventory' },
        emptyInventory,
      )?.officeSlug,
    ).toBe(waSlug);

    // AZ: dash + No. (`State Representative - District No. 12`)
    const azSlug = 'az-state-representative-district-12';
    expect(
      resolveResultContest(
        'AZ',
        makeTally('State Representative - District No. 12'),
        '2026-11-03',
        URL_OF,
        makeCtx(
          'AZ',
          azSlug,
          'State Representative, District 12',
          'state-house',
          'tiger:sldl:04012',
        ),
        { id: 'az-sos-results', resolver: 'inventory' },
        emptyInventory,
      )?.officeSlug,
    ).toBe(azSlug);

    // NE: leading `For ` (`For Member of the Legislature District 30`)
    const neSlug = 'ne-member-of-the-legislature-district-30';
    expect(
      resolveResultContest(
        'NE',
        makeTally('For Member of the Legislature District 30'),
        '2026-11-03',
        URL_OF,
        makeCtx(
          'NE',
          neSlug,
          'Member of the Legislature, District 30',
          'state-senate',
          'tiger:sldu:31030',
        ),
        { id: 'ne-sos-results', resolver: 'inventory' },
        emptyInventory,
      )?.officeSlug,
    ).toBe(neSlug);

    // NE District 41 (2 Year Term): classified as special rather than regular 4-year term.
    const ne41Slug = 'ne-member-of-the-legislature-district-41';
    expect(
      resolveResultContest(
        'NE',
        makeTally('For Member of the Legislature District 41 (2 Year Term)', 'General'),
        '2026-11-03',
        URL_OF,
        makeCtx(
          'NE',
          ne41Slug,
          'Member of the Legislature, District 41',
          'state-senate',
          'tiger:sldu:31041',
        ),
        { id: 'ne-sos-results', resolver: 'inventory' },
        emptyInventory,
      ),
    ).toEqual({
      officeSlug: ne41Slug,
      kind: 'special',
      party: null,
      electionKey: null,
    });

    // NJ: ordinal word (`Eighth Congressional District`)
    const njSlug = 'nj-us-representative-district-8';
    expect(
      resolveResultContest(
        'NJ',
        makeTally('Eighth Congressional District'),
        '2026-11-03',
        URL_OF,
        makeCtx('NJ', njSlug, 'U.S. Representative, District 8', 'us-house', 'tiger:cd:3408'),
        { id: 'nj-dos-results', resolver: 'inventory', severalPerDate: true },
        emptyInventory,
      )?.officeSlug,
    ).toBe(njSlug);

    // Agreement guard: refuses when two variants place different offices.
    const variants = contestHeadingVariants('Legislative District 39 - State Senator');
    expect(variants.length).toBeGreaterThan(1);
    const conflict = resolveWithHeadingVariants(
      'WA',
      makeTally('Legislative District 39 - State Senator'),
      '2026-11-03',
      URL_OF,
      makeCtx('WA', 'wa-sen-39', 'State Senator, District 39', 'state-senate', 'tiger:sldu:53039'),
      (row) => {
        if (row.office_text === 'Legislative District 39 - State Senator') return null;
        return row.office_text.startsWith('State Senator') ? 'office-a' : 'office-b';
      },
    );
    expect(conflict).toBeNull();
  });

  it('resolves Illinois statutory consolidated and primary election dates and enforces county-line checks on countyScoped sources', () => {
    // 10 ILCS 5/2A-1.1(b): odd-year first Tuesday in April consolidated general election
    expect(kindFromDate('IL', '2023-04-04')).toBe('general');
    expect(kindFromDate('IL', '2025-04-01')).toBe('general');
    expect(kindFromDate('IL', '2027-04-06')).toBe('general');
    // 10 ILCS 5/2A-1.1(a): even-year third Tuesday in March primary (and 2022-06-28 override)
    expect(kindFromDate('IL', '2024-03-19')).toBe('primary');
    expect(kindFromDate('IL', '2026-03-17')).toBe('primary');
    expect(kindFromDate('IL', '2022-06-28')).toBe('primary');
    expect(kindFromDate('IL', '2024-11-05')).toBe('general');
    expect(kindFromDate('IL', '2025-05-06')).toBeNull();

    const ilParse: ParseContext = {
      state: 'IL',
      today: '2026-12-26',
      checkedAt: '2026-12-26T00:00:00.000Z',
      jurisdictions: [],
      districts: [],
      offices: [
        {
          slug: 'il-collinsville-cusd-10',
          title: 'Collinsville Community Unit School District 10 Board of Education',
          jurisdictionKey: 'census:179010',
          districtKey: 'tiger:unsd:1710740',
          officeTypeId: 'school-board',
          seats: 7,
          placeholder: false,
        },
      ],
      elections: [],
      tracks: [],
      officeholders: [],
    };
    const ilInventory: InventoryResolveContext = {
      rules: [
        {
          state: 'IL',
          source: 'il-county-results',
          office_pattern: '^(?<unit>.+) CUSD 10 BOARD OF EDUCATION$',
          office_type_id: 'school-board',
          unit_kind: 'school_district',
          unit_from: 'unit',
          strip_words: ['community unit school district 10'],
          district_from: 'none',
          title: 'Board of Education',
        },
      ],
      units: [
        {
          key: 'census:170119',
          kind: 'county',
          name: 'Madison County',
          folded: 'madison county',
          countyGeoids: ['17119'],
          active: true,
        },
        {
          key: 'census:170163',
          kind: 'county',
          name: 'St. Clair County',
          folded: 'st clair county',
          countyGeoids: ['17163'],
          active: true,
        },
        {
          key: 'census:170167',
          kind: 'county',
          name: 'Sangamon County',
          folded: 'sangamon county',
          countyGeoids: ['17167'],
          active: true,
        },
        {
          key: 'census:179010',
          kind: 'school_district',
          name: 'Collinsville Community Unit School District 10',
          folded: 'collinsville community unit school district 10',
          countyGeoids: ['17119', '17163'],
          active: true,
        },
      ],
      offices: [
        {
          slug: 'il-collinsville-cusd-10',
          identity: 'census:179010|school-board|tiger:unsd:1710740',
          jurisdiction_key: 'census:179010',
          office_type_id: 'school-board',
          district_key: 'tiger:unsd:1710740',
          title: 'Collinsville Community Unit School District 10 Board of Education',
        },
      ],
    };
    const makeBoardTally = (county: string): ContestTally => ({
      contestName: 'COLLINSVILLE CUSD 10 BOARD OF EDUCATION',
      jurisdictionText: county,
      districtText: null,
      partyText: null,
      electionLabel: null,
      magnitude: 4,
      candidates: [{ name: 'Alice Mercer', partyText: null, votes: 500, writeIn: false }],
      writeInTotal: 0,
    });
    const countySource = {
      id: 'il-county-results' as const,
      resolver: 'inventory' as const,
      countyScoped: true,
    };
    // Both participating counties resolve cleanly using IL's April consolidated calendar.
    expect(
      resolveResultContest(
        'IL',
        makeBoardTally('Madison County'),
        '2023-04-04',
        URL_OF,
        ilParse,
        countySource,
        ilInventory,
      ),
    ).toEqual({
      officeSlug: 'il-collinsville-cusd-10',
      kind: 'general',
      party: null,
      electionKey: null,
    });
    expect(
      resolveResultContest(
        'IL',
        makeBoardTally('St. Clair County'),
        '2023-04-04',
        URL_OF,
        ilParse,
        countySource,
        ilInventory,
      )?.officeSlug,
    ).toBe('il-collinsville-cusd-10');
    // A non-participating third county is refused even when severalPerDate is unset.
    expect(
      resolveResultContest(
        'IL',
        makeBoardTally('Sangamon County'),
        '2023-04-04',
        URL_OF,
        ilParse,
        countySource,
        ilInventory,
      ),
    ).toBeNull();
  });

  it('refuses a namesake district in another county on county-scoped sources unless the district crosses the county line', () => {
    const orParse: ParseContext = {
      state: 'OR',
      today: '2026-12-26',
      checkedAt: '2026-12-26T00:00:00.000Z',
      jurisdictions: [
        {
          key: 'census:410500',
          kind: 'special_district',
          name: 'Columbia Rural Fire Protection District',
          parentKey: null,
        },
        {
          key: 'census:410501',
          kind: 'special_district',
          name: 'Borderline Rural Fire Protection District',
          parentKey: null,
        },
      ],
      districts: [],
      offices: [
        {
          slug: 'or-columbia-rfpd-board',
          title: 'Columbia Rural Fire Protection District Board of Directors',
          jurisdictionKey: 'census:410500',
          districtKey: 'county_approx:census:410500',
          officeTypeId: 'fire-district-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'or-borderline-rfpd-board',
          title: 'Borderline Rural Fire Protection District Board of Directors',
          jurisdictionKey: 'census:410501',
          districtKey: 'county_approx:census:410501',
          officeTypeId: 'fire-district-board',
          seats: 5,
          placeholder: false,
        },
      ],
      elections: [],
      tracks: [],
      officeholders: [],
    };
    const orInventory: InventoryResolveContext = {
      rules: [
        {
          state: 'OR',
          source: 'or-county-results',
          office_pattern: '^(?<unit>.+?) Director$',
          office_type_id: 'fire-district-board',
          unit_kind: 'special_district',
          unit_from: 'unit',
          strip_words: [],
          district_from: 'none',
          title: 'Director',
        },
      ],
      units: [
        {
          key: 'census:410001',
          kind: 'county',
          name: 'Columbia County',
          folded: 'columbia county',
          countyGeoids: ['41009'],
          active: true,
        },
        {
          key: 'census:410002',
          kind: 'county',
          name: 'Wasco County',
          folded: 'wasco county',
          countyGeoids: ['41065'],
          active: true,
        },
        {
          key: 'census:410500',
          kind: 'special_district',
          name: 'Columbia Rural Fire Protection District',
          folded: 'columbia rural fire protection district',
          countyGeoids: ['41065'],
          active: true,
        },
        {
          key: 'census:410501',
          kind: 'special_district',
          name: 'Borderline Rural Fire Protection District',
          folded: 'borderline rural fire protection district',
          countyGeoids: ['41009', '41065'],
          active: true,
        },
      ],
      offices: [
        {
          slug: 'or-columbia-rfpd-board',
          identity: 'census:410500|fire-board|county_approx:census:410500',
          jurisdiction_key: 'census:410500',
          office_type_id: 'fire-district-board',
          district_key: 'county_approx:census:410500',
        },
        {
          slug: 'or-borderline-rfpd-board',
          identity: 'census:410501|fire-board|county_approx:census:410501',
          jurisdiction_key: 'census:410501',
          office_type_id: 'fire-district-board',
          district_key: 'county_approx:census:410501',
        },
      ],
    };

    const makeTally = (contestName: string, jurisdictionText: string): ContestTally => ({
      contestName,
      jurisdictionText,
      districtText: null,
      partyText: null,
      electionLabel: 'Regular Election',
      magnitude: 1,
      candidates: [
        { name: 'Alice Candidate', partyText: null, votes: 420, writeIn: false },
        { name: 'Ben Candidate', partyText: null, votes: 310, writeIn: false },
      ],
      writeInTotal: 0,
    });

    const countySource = {
      id: 'or-county-results' as const,
      resolver: 'inventory' as const,
      countyScoped: true,
    };

    // Columbia County file cannot place onto Wasco County's Columbia Rural Fire Protection District.
    expect(
      resolveResultContest(
        'OR',
        makeTally('Columbia Rural Fire Protection District Director', 'Columbia County'),
        '2025-05-20',
        URL_OF,
        orParse,
        countySource,
        orInventory,
      ),
    ).toBeNull();

    // Even a filing-map county-scoped source is guarded against cross-county placement.
    expect(
      resolveResultContest(
        'OR',
        makeTally('Columbia Rural Fire Protection District Director', 'Columbia County'),
        '2025-05-20',
        URL_OF,
        orParse,
        { id: 'or-county-results', resolver: 'filing_map', countyScoped: true },
        orInventory,
      ),
    ).toBeNull();

    // A genuine cross-county district (41009 + 41065) IS accepted from Columbia County.
    expect(
      resolveResultContest(
        'OR',
        makeTally('Borderline Rural Fire Protection District Director', 'Columbia County'),
        '2025-05-20',
        URL_OF,
        orParse,
        countySource,
        orInventory,
      )?.officeSlug,
    ).toBe('or-borderline-rfpd-board');
  });

  it('classifies Term Ending, UTE, Short Term, TFV, and UNEX titles as special while keeping Midterm Cycle and Tax Collector general', () => {
    const emptyParse: ParseContext = {
      state: 'MI',
      today: '2026-12-01',
      checkedAt: '2026-12-01T00:00:00.000Z',
      jurisdictions: [],
      districts: [],
      offices: [],
      tracks: [],
      officeholders: [],
      elections: [],
    };
    const makeTitleTally = (
      contestName: string,
      electionLabel: string | null = null,
    ): ContestTally => ({
      contestName,
      jurisdictionText: null,
      districtText: null,
      partyText: null,
      electionLabel,
      magnitude: null,
      candidates: [{ name: 'Alex Mercer', partyText: null, votes: 420, writeIn: false }],
      writeInTotal: 0,
    });

    expect(
      kindFromSource(
        'MI',
        makeTitleTally('Board Member Walled Lake Consolidated Schools Term Ending 12/31/2028'),
        '2026-11-03',
        emptyParse,
      ),
    ).toBe('special');
    expect(
      kindFromSource(
        'OH',
        makeTitleTally('New Lebanon Council UTE 12-31-2029'),
        '2026-11-03',
        emptyParse,
      ),
    ).toBe('special');
    expect(
      kindFromSource(
        'OH',
        makeTitleTally('SYLVANIA CITY COUNCIL UNEX (12-31-2027)'),
        '2025-11-04',
        emptyParse,
      ),
    ).toBe('special');
    expect(
      kindFromSource(
        'NY',
        makeTitleTally('Council Member (TFV) for Cornwall'),
        '2026-11-03',
        emptyParse,
      ),
    ).toBe('special');
    expect(
      kindFromSource(
        'CA',
        makeTitleTally('CITY OF SAN DIEGO COUNCILMEMBER DISTRICT 3 SHORT TERM'),
        '2026-11-03',
        emptyParse,
      ),
    ).toBe('special');

    // Non-short regular titles stay general on November general dates.
    expect(
      kindFromSource(
        'IN',
        makeTitleTally('Msd Of Wayne Township School Board Midterm Cycle'),
        '2026-11-03',
        emptyParse,
      ),
    ).toBe('general');
    expect(
      kindFromSource(
        'PA',
        makeTitleTally('Tax Collector Fixture (2 Year Term)'),
        '2026-11-03',
        emptyParse,
      ),
    ).toBe('general');

    // Primary ballot labels keep primary kind even when the contest fills an unexpired term.
    expect(
      kindFromSource(
        'OH',
        makeTitleTally('County Treasurer (UTE 9-2-2029)', 'Primary Election'),
        '2026-05-05',
        emptyParse,
      ),
    ).toBe('primary');
  });

  it('routes verified nj-county-results municipal contests to the NJ contest map while blocking cross-county matches', () => {
    const njParse: ParseContext = {
      state: 'NJ',
      today: '2026-12-30',
      checkedAt: '2026-12-30T00:00:00.000Z',
      jurisdictions: [
        { key: 'census:340007', kind: 'county', name: 'Camden County', parentKey: null },
        { key: 'census:340033', kind: 'county', name: 'Salem County', parentKey: null },
        {
          key: 'census:341111',
          kind: 'city',
          name: 'Gibbsboro borough',
          parentKey: 'census:340007',
        },
      ],
      districts: [],
      offices: [
        {
          slug: 'nj-gibbsboro-borough-council',
          title: 'Gibbsboro borough Borough Council',
          jurisdictionKey: 'census:341111',
          districtKey: 'tiger:place:3426070',
          officeTypeId: 'city-council',
          seats: 6,
          placeholder: false,
        },
      ],
      elections: [],
      tracks: [],
      officeholders: [],
    };
    const njInventory: InventoryResolveContext = {
      rules: [],
      offices: [],
      units: [
        {
          key: 'census:340007',
          kind: 'county',
          name: 'Camden County',
          folded: 'camden county',
          countyGeoids: ['34007'],
          active: true,
        },
        {
          key: 'census:340033',
          kind: 'county',
          name: 'Salem County',
          folded: 'salem county',
          countyGeoids: ['34033'],
          active: true,
        },
        {
          key: 'census:341111',
          kind: 'city',
          name: 'Gibbsboro borough',
          folded: 'gibbsboro borough',
          countyGeoids: ['34007'],
          active: true,
        },
      ],
    };
    const njPdfSource = {
      id: 'nj-county-results' as const,
      resolver: 'inventory' as const,
      severalPerDate: true,
      countyScoped: true,
    };
    const makeTally = (county: string): ContestTally => ({
      contestName: 'Gibbsboro Borough Council',
      jurisdictionText: county,
      districtText: null,
      partyText: null,
      electionLabel: '2026 General Election',
      magnitude: 2,
      candidates: [{ name: 'Casey Brooks', partyText: 'DEM', votes: 414, writeIn: false }],
      writeInTotal: 0,
    });

    expect(
      resolveResultContest(
        'NJ',
        makeTally('Camden County'),
        '2026-11-03',
        URL_OF,
        njParse,
        njPdfSource,
        njInventory,
      ),
    ).toMatchObject({
      officeSlug: 'nj-gibbsboro-borough-council',
      kind: 'general',
    });
    // Cross-county PDF from Salem County must never place Camden County's Gibbsboro council.
    expect(
      resolveResultContest(
        'NJ',
        makeTally('Salem County'),
        '2026-11-03',
        URL_OF,
        njParse,
        njPdfSource,
        njInventory,
      ),
    ).toBeNull();
  });

  it('checks the calendar before unexpired wording flips a contest to special, keeping primary kind and party', () => {
    const emptyParse: ParseContext = {
      state: 'TX',
      today: '2026-12-26',
      checkedAt: '2026-12-26T00:00:00.000Z',
      jurisdictions: [],
      districts: [],
      offices: [],
      elections: [],
      tracks: [],
      officeholders: [],
    };
    const makeTally = (overrides: Partial<ContestTally> = {}): ContestTally => ({
      contestName: 'County Commissioner (Unexpired Term)',
      jurisdictionText: null,
      districtText: null,
      partyText: 'Democratic',
      electionLabel: null,
      magnitude: 1,
      candidates: [{ name: 'Jane Candidate', partyText: 'Democratic', votes: 100, writeIn: false }],
      writeInTotal: 0,
      ...overrides,
    });
    // Statutory primary date (TX 2024-03-05) keeps 'primary' despite 'Unexpired Term'.
    expect(kindFromSource('TX', makeTally(), '2024-03-05', emptyParse, 'clarity-enr')).toBe(
      'primary',
    );
    // Primary election label keeps 'primary' despite 'Unexpired Term' or 'UTE'.
    expect(
      kindFromSource(
        'VA',
        makeTally({
          contestName: 'Board of Supervisors UTE 12/31/27',
          electionLabel: 'Primary Election',
        }),
        '2025-06-17',
        emptyParse,
        'va-results',
      ),
    ).toBe('primary');
    // Maryland per-ballot primary export stays 'primary' despite 'Unexpired Term'.
    expect(kindFromSource('MD', makeTally(), '2024-05-14', emptyParse, 'md-sbe-results-dem')).toBe(
      'primary',
    );
    // WA August primary stays 'primary' despite 'Unexpired Term'.
    expect(kindFromSource('WA', makeTally(), '2025-08-05', emptyParse, 'wa-results')).toBe(
      'primary',
    );
    // On a general date, explicit unexpired/UTE/Term Ending/To Fill Vacancy titles flip to 'special'.
    for (const contestName of [
      'County Commissioner (Unexpired Term)',
      'Board of Ed Mem UTE 12/31/27',
      'Township Treasurer Term Ending 12/31/2027',
      'City Council - To Fill Vacancy',
    ]) {
      expect(isShortOrVacancyContestTitle(contestName), contestName).toBe(true);
      expect(
        kindFromSource('TX', makeTally({ contestName }), '2024-11-05', emptyParse, 'clarity-enr'),
        contestName,
      ).toBe('special');
    }
    // Place names like "Ute" and bare year counts like "(3 Year Term)" are not treated as special.
    expect(isShortOrVacancyContestTitle('City of Ute - Mayor')).toBe(false);
    expect(isShortOrVacancyContestTitle('City Council (3 Year Term)')).toBe(false);

    // Calendar lookup inside resolveResultContest: primary stays primary with party + short-term key;
    // general with unexpired title flips to special + short-term key so regular and unexpired coexist.
    const primaryCtx: ParseContext = {
      ...zzContext(),
      elections: [
        {
          key: `${SLUG}|2026-06-09|primary|democratic`,
          officeSlug: SLUG,
          date: '2026-06-09',
          kind: 'primary',
          party: 'democratic',
        },
        {
          key: `${SLUG}|2026-06-09|primary|republican`,
          officeSlug: SLUG,
          date: '2026-06-09',
          kind: 'primary',
          party: 'republican',
        },
        {
          key: `${SLUG}|2026-11-03|general|`,
          officeSlug: SLUG,
          date: '2026-11-03',
          kind: 'general',
          party: null,
        },
      ],
    };
    const unexpPrimaryTally: ContestTally = {
      ...tally,
      contestName: 'CITY OF FIXTUREVILLE COUNCIL (Unexpired Term)',
      partyText: 'Democratic',
      electionLabel: 'Primary Election',
    };
    expect(
      resolveResultContest(
        ZZ,
        unexpPrimaryTally,
        '2026-06-09',
        URL_OF,
        primaryCtx,
        INVENTORY_SOURCE,
        inventory,
      ),
    ).toEqual({
      officeSlug: SLUG,
      kind: 'primary',
      party: 'democratic',
      electionKey: `${SLUG}|2026-06-09|primary|democratic`,
      seatKey: 'short-term',
    });
    expect(
      resolveResultContest(
        ZZ,
        { ...unexpPrimaryTally, partyText: null, electionLabel: 'General Election' },
        '2026-11-03',
        URL_OF,
        primaryCtx,
        INVENTORY_SOURCE,
        inventory,
      ),
    ).toEqual({
      officeSlug: SLUG,
      kind: 'special',
      party: null,
      electionKey: null,
      seatKey: 'short-term',
    });
  });

  it('attaches labelled board contests and at-large ward-city contests onto the single board with distinct seatKeys', () => {
    const boardSlug = 'zz-fixtureville-city-council';
    const boardParse: ParseContext = {
      ...zzContext(),
      offices: [
        {
          slug: boardSlug,
          title: 'Fixtureville city Council',
          jurisdictionKey: 'census:900010',
          districtKey: 'tiger:place:9900010',
          officeTypeId: 'city-council',
          seats: 5,
          placeholder: false,
        },
      ],
      elections: [
        {
          key: `${boardSlug}|2025-11-04|general|`,
          officeSlug: boardSlug,
          date: '2025-11-04',
          kind: 'general',
          party: null,
        },
      ],
    };
    const boardInventory: InventoryResolveContext = {
      ...inventory,
      offices: [
        {
          slug: boardSlug,
          identity: 'census:900010|council|tiger:place:9900010',
          jurisdiction_key: 'census:900010',
          office_type_id: 'city-council',
          district_key: 'tiger:place:9900010',
          title: 'Fixtureville city Council',
        },
      ],
    };
    expect(
      resolveResultContest(
        ZZ,
        { ...tally, districtText: 'WARD 4' },
        '2025-11-04',
        URL_OF,
        boardParse,
        INVENTORY_SOURCE,
        boardInventory,
      ),
    ).toEqual({
      officeSlug: boardSlug,
      kind: 'general',
      party: null,
      electionKey: `${boardSlug}|2025-11-04|general|`,
      seatKey: 'ward-4',
    });
    expect(
      resolveResultContest(
        ZZ,
        { ...tally, districtText: 'AT-LARGE' },
        '2025-11-04',
        URL_OF,
        boardParse,
        INVENTORY_SOURCE,
        boardInventory,
      ),
    ).toEqual({
      officeSlug: boardSlug,
      kind: 'general',
      party: null,
      electionKey: `${boardSlug}|2025-11-04|general|`,
      seatKey: 'at-large',
    });
  });

  it('places local contests for nj-gloucester-civera, ny-dutchess-results, ny-greene-results, pa-county-results, and nv-clark-results while keeping statewide and out-of-county offices gated', () => {
    const mkTally = (overrides: Partial<ContestTally>): ContestTally => ({
      contestName: 'Placeholder',
      jurisdictionText: null,
      districtText: null,
      partyText: null,
      electionLabel: '2026 General Election',
      magnitude: 1,
      candidates: [
        { name: 'Candidate Alpha', partyText: 'DEM', votes: 1200, writeIn: false },
        { name: 'Candidate Beta', partyText: 'REP', votes: 950, writeIn: false },
      ],
      writeInTotal: 0,
      ...overrides,
    });

    // 1. NJ Gloucester County Civera (`nj-gloucester-civera`)
    const njParse: ParseContext = {
      state: 'NJ',
      today: '2026-12-31',
      checkedAt: '2026-12-31T00:00:00Z',
      jurisdictions: [
        { key: 'state:NJ', kind: 'state', name: 'New Jersey', parentKey: null },
        { key: 'tiger:county:34015', kind: 'county', name: 'Gloucester County', parentKey: null },
        { key: 'tiger:county:34007', kind: 'county', name: 'Camden County', parentKey: null },
        {
          key: 'census:3401501',
          kind: 'city',
          name: 'Glassboro borough',
          parentKey: 'tiger:county:34015',
        },
        {
          key: 'census:3401502',
          kind: 'city',
          name: 'Woodbury city',
          parentKey: 'tiger:county:34015',
        },
        {
          key: 'census:3401503',
          kind: 'township',
          name: 'East Greenwich township',
          parentKey: 'tiger:county:34015',
        },
        {
          key: 'census:3401504',
          kind: 'school_district',
          name: 'Clayton School District',
          parentKey: 'tiger:county:34015',
        },
        {
          key: 'census:3401505',
          kind: 'school_district',
          name: 'Clearview Regional High School District',
          parentKey: 'tiger:county:34015',
        },
        {
          key: 'census:3400701',
          kind: 'township',
          name: 'Washington township',
          parentKey: 'tiger:county:34007',
        },
      ],
      districts: [],
      offices: [
        {
          slug: 'nj-us-senate-class-2',
          jurisdictionKey: 'state:NJ',
          officeTypeId: 'us-senate',
          title: 'U.S. Senator from New Jersey',
          districtKey: 'tiger:state:34',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nj-gloucester-county-commission',
          jurisdictionKey: 'tiger:county:34015',
          officeTypeId: 'county-commission',
          title: 'Gloucester County Board of County Commissioners',
          districtKey: 'tiger:county:34015',
          seats: 7,
          placeholder: false,
        },
        {
          slug: 'nj-glassboro-mayor',
          jurisdictionKey: 'census:3401501',
          officeTypeId: 'mayor',
          title: 'Glassboro borough Mayor',
          districtKey: 'census:3401501',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nj-woodbury-city-council-ward-1',
          jurisdictionKey: 'census:3401502',
          officeTypeId: 'city-council',
          title: 'Woodbury city Council, Ward 1',
          districtKey: 'parent_fallback:census:3401502:ward-1',
          seats: 3,
          placeholder: false,
        },
        {
          slug: 'nj-east-greenwich-township-committee',
          jurisdictionKey: 'census:3401503',
          officeTypeId: 'township-board',
          title: 'East Greenwich township Committee',
          districtKey: 'census:3401503',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'nj-clayton-school-board',
          jurisdictionKey: 'census:3401504',
          officeTypeId: 'school-board',
          title: 'Clayton School District Board of Education',
          districtKey: 'census:3401504',
          seats: 9,
          placeholder: false,
        },
        {
          slug: 'nj-clearview-regional-school-board',
          jurisdictionKey: 'census:3401505',
          officeTypeId: 'school-board',
          title: 'Clearview Regional High School District Board of Education',
          districtKey: 'census:3401505',
          seats: 9,
          placeholder: false,
        },
        {
          slug: 'nj-camden-washington-twp-council',
          jurisdictionKey: 'census:3400701',
          officeTypeId: 'township-board',
          title: 'Washington township Council',
          districtKey: 'census:3400701',
          seats: 5,
          placeholder: false,
        },
      ],
      elections: [],
      tracks: [],
      officeholders: [],
    };
    const njInventory: InventoryResolveContext = {
      rules: [],
      units: [
        {
          key: 'tiger:county:34015',
          kind: 'county',
          name: 'Gloucester County',
          folded: 'gloucester county',
          active: true,
          countyGeoids: ['34015'],
        },
        {
          key: 'tiger:county:34007',
          kind: 'county',
          name: 'Camden County',
          folded: 'camden county',
          active: true,
          countyGeoids: ['34007'],
        },
        {
          key: 'census:3401501',
          kind: 'city',
          name: 'Glassboro borough',
          folded: 'glassboro borough',
          active: true,
          countyGeoids: ['34015'],
        },
        {
          key: 'census:3401502',
          kind: 'city',
          name: 'Woodbury city',
          folded: 'woodbury city',
          active: true,
          countyGeoids: ['34015'],
        },
        {
          key: 'census:3401503',
          kind: 'township',
          name: 'East Greenwich township',
          folded: 'east greenwich township',
          active: true,
          countyGeoids: ['34015'],
        },
        {
          key: 'census:3401504',
          kind: 'school_district',
          name: 'Clayton School District',
          folded: 'clayton school district',
          active: true,
          countyGeoids: ['34015'],
        },
        {
          key: 'census:3401505',
          kind: 'school_district',
          name: 'Clearview Regional High School District',
          folded: 'clearview regional high school district',
          active: true,
          countyGeoids: ['34015'],
        },
        {
          key: 'census:3400701',
          kind: 'township',
          name: 'Washington township',
          folded: 'washington township',
          active: true,
          countyGeoids: ['34007'],
        },
      ],
      offices: [],
    };
    const gloucesterSrc: ResultContestSource = {
      id: 'nj-gloucester-civera',
      resolver: 'inventory',
      severalPerDate: true,
      countyScoped: true,
    };
    expect(
      resolveResultContest(
        'NJ',
        mkTally({
          contestName: 'Mayor',
          jurisdictionText: 'Gloucester County',
          districtText: 'Glassboro',
        }),
        '2026-11-03',
        'https://electionhistory.gloucestercountynj.gov/api/download_search.csv',
        njParse,
        gloucesterSrc,
        njInventory,
      )?.officeSlug,
    ).toBe('nj-glassboro-mayor');
    expect(
      resolveResultContest(
        'NJ',
        mkTally({
          contestName: 'Council',
          jurisdictionText: 'Gloucester County',
          districtText: 'Woodbury Ward 1',
        }),
        '2026-11-03',
        'https://electionhistory.gloucestercountynj.gov/api/download_search.csv',
        njParse,
        gloucesterSrc,
        njInventory,
      )?.officeSlug,
    ).toBe('nj-woodbury-city-council-ward-1');
    expect(
      resolveResultContest(
        'NJ',
        mkTally({
          contestName: 'Township Committee',
          jurisdictionText: 'Gloucester County',
          districtText: 'EAST GREENWICH',
        }),
        '2026-11-03',
        'https://electionhistory.gloucestercountynj.gov/api/download_search.csv',
        njParse,
        gloucesterSrc,
        njInventory,
      )?.officeSlug,
    ).toBe('nj-east-greenwich-township-committee');
    expect(
      resolveResultContest(
        'NJ',
        mkTally({
          contestName: 'Board of Education',
          jurisdictionText: 'Gloucester County',
          districtText: 'CLAYTON',
        }),
        '2026-11-03',
        'https://electionhistory.gloucestercountynj.gov/api/download_search.csv',
        njParse,
        gloucesterSrc,
        njInventory,
      )?.officeSlug,
    ).toBe('nj-clayton-school-board');
    expect(
      resolveResultContest(
        'NJ',
        mkTally({
          contestName: 'Board of Education',
          jurisdictionText: 'Gloucester County',
          districtText: 'CLEARVIEW REGIONAL - HARRISON',
        }),
        '2026-11-03',
        'https://electionhistory.gloucestercountynj.gov/api/download_search.csv',
        njParse,
        gloucesterSrc,
        njInventory,
      )?.officeSlug,
    ).toBe('nj-clearview-regional-school-board');
    // Statewide and out-of-county offices stay strictly rejected on county-scoped source.
    expect(
      resolveResultContest(
        'NJ',
        mkTally({ contestName: 'United States Senate', jurisdictionText: 'Gloucester County' }),
        '2026-11-03',
        'https://electionhistory.gloucestercountynj.gov/api/download_search.csv',
        njParse,
        gloucesterSrc,
        njInventory,
      ),
    ).toBeNull();
    expect(
      resolveResultContest(
        'NJ',
        mkTally({
          contestName: 'Township Council',
          jurisdictionText: 'Gloucester County',
          districtText: 'WASHINGTON',
        }),
        '2026-11-03',
        'https://electionhistory.gloucestercountynj.gov/api/download_search.csv',
        njParse,
        gloucesterSrc,
        njInventory,
      ),
    ).toBeNull();

    // 2. NY Dutchess & Greene (`ny-dutchess-results`, `ny-greene-results`)
    const nyParse: ParseContext = {
      state: 'NY',
      today: '2026-12-31',
      checkedAt: '2026-12-31T00:00:00Z',
      jurisdictions: [
        { key: 'state:NY', kind: 'state', name: 'New York', parentKey: null },
        { key: 'tiger:county:36027', kind: 'county', name: 'Dutchess County', parentKey: null },
        { key: 'tiger:county:36039', kind: 'county', name: 'Greene County', parentKey: null },
        {
          key: 'census:3602701',
          kind: 'township',
          name: 'Hyde Park town',
          parentKey: 'tiger:county:36027',
        },
        {
          key: 'census:3603901',
          kind: 'township',
          name: 'Catskill town',
          parentKey: 'tiger:county:36039',
        },
      ],
      districts: [],
      offices: [
        {
          slug: 'ny-governor',
          jurisdictionKey: 'state:NY',
          officeTypeId: 'governor',
          title: 'Governor of New York',
          districtKey: 'tiger:state:36',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ny-dutchess-county-legislature-district-1',
          jurisdictionKey: 'tiger:county:36027',
          officeTypeId: 'county-commission',
          title: 'Dutchess County Legislature, District 1',
          districtKey: 'parent_fallback:tiger:county:36027:district-1',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ny-hyde-park-town-council-ward-1',
          jurisdictionKey: 'census:3602701',
          officeTypeId: 'city-council',
          title: 'Hyde Park town Council, Ward 1',
          districtKey: 'parent_fallback:census:3602701:ward-1',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ny-catskill-town-supervisor',
          jurisdictionKey: 'census:3603901',
          officeTypeId: 'township-board',
          title: 'Catskill town Supervisor',
          districtKey: 'census:3603901',
          seats: 1,
          placeholder: false,
        },
      ],
      elections: [],
      tracks: [],
      officeholders: [],
    };
    const nyInventory: InventoryResolveContext = {
      rules: [],
      units: [
        {
          key: 'tiger:county:36027',
          kind: 'county',
          name: 'Dutchess County',
          folded: 'dutchess county',
          active: true,
          countyGeoids: ['36027'],
        },
        {
          key: 'tiger:county:36039',
          kind: 'county',
          name: 'Greene County',
          folded: 'greene county',
          active: true,
          countyGeoids: ['36039'],
        },
        {
          key: 'census:3602701',
          kind: 'township',
          name: 'Hyde Park town',
          folded: 'hyde park town',
          active: true,
          countyGeoids: ['36027'],
        },
        {
          key: 'census:3603901',
          kind: 'township',
          name: 'Catskill town',
          folded: 'catskill town',
          active: true,
          countyGeoids: ['36039'],
        },
      ],
      offices: [],
    };
    const dutchessSrc: ResultContestSource = {
      id: 'ny-dutchess-results',
      resolver: 'inventory',
      countyScoped: true,
    };
    const greeneSrc: ResultContestSource = {
      id: 'ny-greene-results',
      resolver: 'inventory',
      countyScoped: true,
    };
    expect(
      resolveResultContest(
        'NY',
        mkTally({
          contestName: 'County Legislator for County Legislative District 1',
          jurisdictionText: 'Dutchess County',
          districtText: 'District 1',
        }),
        '2026-11-03',
        'https://elections.dutchessny.gov/wp-content/uploads/2026/12/Summary-Results-12-15.pdf',
        nyParse,
        dutchessSrc,
        nyInventory,
      )?.officeSlug,
    ).toBe('ny-dutchess-county-legislature-district-1');
    expect(
      resolveResultContest(
        'NY',
        mkTally({
          contestName: 'Hyde Park Member of Town Council- Ward 1',
          jurisdictionText: 'Dutchess County',
          districtText: 'Ward 1',
        }),
        '2026-11-03',
        'https://elections.dutchessny.gov/wp-content/uploads/2026/12/Summary-Results-12-15.pdf',
        nyParse,
        dutchessSrc,
        nyInventory,
      )?.officeSlug,
    ).toBe('ny-hyde-park-town-council-ward-1');
    expect(
      resolveResultContest(
        'NY',
        mkTally({ contestName: 'Governor', jurisdictionText: 'Dutchess County' }),
        '2026-11-03',
        'https://elections.dutchessny.gov/wp-content/uploads/2026/12/Summary-Results-12-15.pdf',
        nyParse,
        dutchessSrc,
        nyInventory,
      ),
    ).toBeNull();
    expect(
      resolveResultContest(
        'NY',
        mkTally({
          contestName: 'Supervisor - Town of Catskill',
          jurisdictionText: 'Greene County',
          electionLabel: '2025 General Election',
        }),
        '2025-11-04',
        'https://greenecountyny.gov/wp-content/uploads/2025/12/Official-GE25.pdf',
        nyParse,
        greeneSrc,
        nyInventory,
      )?.officeSlug,
    ).toBe('ny-catskill-town-supervisor');

    // 3. PA County PDFs (`pa-county-results`)
    const paParse: ParseContext = {
      state: 'PA',
      today: '2026-12-31',
      checkedAt: '2026-12-31T00:00:00Z',
      jurisdictions: [
        { key: 'state:PA', kind: 'state', name: 'Pennsylvania', parentKey: null },
        { key: 'tiger:county:42011', kind: 'county', name: 'Berks County', parentKey: null },
        {
          key: 'census:4201101',
          kind: 'township',
          name: 'Albany township',
          parentKey: 'tiger:county:42011',
        },
        {
          key: 'census:4201102',
          kind: 'school_district',
          name: 'Wilson School District',
          parentKey: 'tiger:county:42011',
        },
      ],
      districts: [],
      offices: [
        {
          slug: 'pa-berks-county-treasurer',
          jurisdictionKey: 'tiger:county:42011',
          officeTypeId: 'county-treasurer',
          title: 'Berks County Treasurer',
          districtKey: 'tiger:county:42011',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'pa-albany-township-auditor',
          jurisdictionKey: 'census:4201101',
          officeTypeId: 'township-officer',
          title: 'Albany township Auditor',
          districtKey: 'census:4201101',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'pa-wilson-school-board',
          jurisdictionKey: 'census:4201102',
          officeTypeId: 'school-board',
          title: 'Wilson School District Board of School Directors',
          districtKey: 'census:4201102',
          seats: 9,
          placeholder: false,
        },
        {
          slug: 'pa-governor',
          jurisdictionKey: 'state:PA',
          officeTypeId: 'governor',
          title: 'Governor of Pennsylvania',
          districtKey: 'tiger:state:42',
          seats: 1,
          placeholder: false,
        },
      ],
      elections: [],
      tracks: [],
      officeholders: [],
    };
    const paInventory: InventoryResolveContext = {
      rules: [],
      units: [
        {
          key: 'tiger:county:42011',
          kind: 'county',
          name: 'Berks County',
          folded: 'berks county',
          active: true,
          countyGeoids: ['42011'],
        },
        {
          key: 'census:4201101',
          kind: 'township',
          name: 'Albany township',
          folded: 'albany township',
          active: true,
          countyGeoids: ['42011'],
        },
        {
          key: 'census:4201102',
          kind: 'school_district',
          name: 'Wilson School District',
          folded: 'wilson school district',
          active: true,
          countyGeoids: ['42011'],
        },
      ],
      offices: [],
    };
    const paCountySrc: ResultContestSource = {
      id: 'pa-county-results',
      resolver: 'inventory',
      severalPerDate: true,
      countyScoped: true,
    };
    expect(
      resolveResultContest(
        'PA',
        mkTally({
          contestName: 'Auditor 2 Year Term Albany Twp',
          jurisdictionText: 'Berks County',
          electionLabel: '2025 Municipal Election',
        }),
        '2025-11-04',
        'https://www.berkspa.gov/Official-Summary-11-4-2025.pdf',
        paParse,
        paCountySrc,
        paInventory,
      )?.officeSlug,
    ).toBe('pa-albany-township-auditor');
    expect(
      resolveResultContest(
        'PA',
        mkTally({
          contestName: 'School Director - Wilson SD',
          jurisdictionText: 'Berks County',
          electionLabel: '2025 Municipal Election',
        }),
        '2025-11-04',
        'https://www.berkspa.gov/Official-Summary-11-4-2025.pdf',
        paParse,
        paCountySrc,
        paInventory,
      )?.officeSlug,
    ).toBe('pa-wilson-school-board');
    expect(
      resolveResultContest(
        'PA',
        mkTally({
          contestName: 'County Treasurer',
          jurisdictionText: 'Berks County',
          electionLabel: '2025 Municipal Election',
        }),
        '2025-11-04',
        'https://www.berkspa.gov/Official-Summary-11-4-2025.pdf',
        paParse,
        paCountySrc,
        paInventory,
      )?.officeSlug,
    ).toBe('pa-berks-county-treasurer');
    expect(
      resolveResultContest(
        'PA',
        mkTally({
          contestName: 'Governor',
          jurisdictionText: 'Berks County',
          electionLabel: '2025 Municipal Election',
        }),
        '2025-11-04',
        'https://www.berkspa.gov/Official-Summary-11-4-2025.pdf',
        paParse,
        paCountySrc,
        paInventory,
      ),
    ).toBeNull();

    // 4. Clark County NV (`nv-clark-results`)
    const nvParse: ParseContext = {
      state: 'NV',
      today: '2026-12-31',
      checkedAt: '2026-12-31T00:00:00Z',
      jurisdictions: [
        { key: 'state:NV', kind: 'state', name: 'Nevada', parentKey: null },
        { key: 'tiger:county:32003', kind: 'county', name: 'Clark County', parentKey: null },
        {
          key: 'census:3200301',
          kind: 'school_district',
          name: 'Clark County School District',
          parentKey: 'tiger:county:32003',
        },
        {
          key: 'census:3200302',
          kind: 'city',
          name: 'Henderson city',
          parentKey: 'tiger:county:32003',
        },
      ],
      districts: [],
      offices: [
        {
          slug: 'nv-governor',
          jurisdictionKey: 'state:NV',
          officeTypeId: 'governor',
          title: 'Governor of Nevada',
          districtKey: 'tiger:state:32',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nv-clark-county-commission-district-e',
          jurisdictionKey: 'tiger:county:32003',
          officeTypeId: 'county-commission',
          title: 'Clark County Board of County Commissioners, District E',
          districtKey: 'parent_fallback:tiger:county:32003:district-e',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nv-clark-school-board-district-d',
          jurisdictionKey: 'census:3200301',
          officeTypeId: 'school-board',
          title: 'Clark County School District Board of Trustees, District D',
          districtKey: 'parent_fallback:census:3200301:district-d',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'nv-henderson-city-council-ward-3',
          jurisdictionKey: 'census:3200302',
          officeTypeId: 'city-council',
          title: 'Henderson city Council, Ward 3',
          districtKey: 'parent_fallback:census:3200302:ward-3',
          seats: 1,
          placeholder: false,
        },
      ],
      elections: [],
      tracks: [],
      officeholders: [],
    };
    const nvInventory: InventoryResolveContext = {
      rules: [],
      units: [
        {
          key: 'tiger:county:32003',
          kind: 'county',
          name: 'Clark County',
          folded: 'clark county',
          active: true,
          countyGeoids: ['32003'],
        },
        {
          key: 'census:3200301',
          kind: 'school_district',
          name: 'Clark County School District',
          folded: 'clark county school district',
          active: true,
          countyGeoids: ['32003'],
        },
        {
          key: 'census:3200302',
          kind: 'city',
          name: 'Henderson city',
          folded: 'henderson city',
          active: true,
          countyGeoids: ['32003'],
        },
      ],
      offices: [],
    };
    const clarkSrc: ResultContestSource = {
      id: 'nv-clark-results',
      resolver: 'inventory',
      countyScoped: true,
    };
    expect(
      resolveResultContest(
        'NV',
        mkTally({ contestName: 'COUNTY COMMISSION DISTRICT E', jurisdictionText: 'Clark County' }),
        '2026-11-03',
        'https://elections.clarkcountynv.gov/electionresultsTV/',
        nvParse,
        clarkSrc,
        nvInventory,
      )?.officeSlug,
    ).toBe('nv-clark-county-commission-district-e');
    expect(
      resolveResultContest(
        'NV',
        mkTally({
          contestName: 'TRUSTEE CLARK COUNTY SCHOOL DISTRICT D',
          jurisdictionText: 'Clark County',
        }),
        '2026-11-03',
        'https://elections.clarkcountynv.gov/electionresultsTV/',
        nvParse,
        clarkSrc,
        nvInventory,
      )?.officeSlug,
    ).toBe('nv-clark-school-board-district-d');
    expect(
      resolveResultContest(
        'NV',
        mkTally({
          contestName: 'CITY OF HENDERSON CITY COUNCIL WARD III',
          jurisdictionText: 'Clark County',
        }),
        '2026-11-03',
        'https://elections.clarkcountynv.gov/electionresultsTV/',
        nvParse,
        clarkSrc,
        nvInventory,
      )?.officeSlug,
    ).toBe('nv-henderson-city-council-ward-3');
    expect(
      resolveResultContest(
        'NV',
        mkTally({ contestName: 'GOVERNOR', jurisdictionText: 'Clark County' }),
        '2026-11-03',
        'https://elections.clarkcountynv.gov/electionresultsTV/',
        nvParse,
        clarkSrc,
        nvInventory,
      ),
    ).toBeNull();
  });

  it('places local county, municipal, and single-county school contests via county-scoped state contest-map fallback across IA clarity, PA clarity, and MI enhanced while blocking statewide, federal, multi-county, cross-county same-name, and party/precinct contests', () => {
    const mkTally = (overrides: Partial<ContestTally>): ContestTally => ({
      contestName: '',
      jurisdictionText: null,
      districtText: null,
      partyText: null,
      electionLabel: '2025 General Election',
      magnitude: 1,
      candidates: [
        { name: 'Jordan Sample', partyText: null, votes: 1400, writeIn: false },
        { name: 'Taylor Sample', partyText: null, votes: 950, writeIn: false },
      ],
      writeInTotal: 0,
      ...overrides,
    });

    // 1. Iowa county Clarity (`clarity-enr`): Polk County vs Dallas County, same-name cities,
    // multi-county school district, statewide/federal offices, and party/precinct committees.
    const iaParse: ParseContext = {
      state: 'IA',
      today: '2026-12-31',
      checkedAt: '2026-12-31T00:00:00.000Z',
      jurisdictions: [
        { key: 'state:IA', kind: 'state', name: 'Iowa', parentKey: null },
        { key: 'census:190153', kind: 'county', name: 'Polk County', parentKey: 'state:IA' },
        { key: 'census:190049', kind: 'county', name: 'Dallas County', parentKey: 'state:IA' },
        { key: 'census:190169', kind: 'county', name: 'Story County', parentKey: 'state:IA' },
        { key: 'census:191001', kind: 'city', name: 'Des Moines city', parentKey: 'census:190153' },
        { key: 'census:191002', kind: 'city', name: 'Oakridge city', parentKey: 'census:190153' },
        { key: 'census:191003', kind: 'city', name: 'Oakridge city', parentKey: 'census:190049' },
        { key: 'census:191004', kind: 'city', name: 'Unknowncity city', parentKey: null },
        {
          key: 'census:192001',
          kind: 'school_district',
          name: 'Ankeny Community School District',
          parentKey: 'census:190153',
        },
        {
          key: 'census:192002',
          kind: 'school_district',
          name: 'Waukee Community School District',
          parentKey: 'census:190049',
        },
      ],
      districts: [
        { key: 'tiger:county:19153', name: 'Polk County', jurisdictionKey: 'census:190153' },
        { key: 'tiger:county:19049', name: 'Dallas County', jurisdictionKey: 'census:190049' },
      ],
      offices: [
        {
          slug: 'ia-governor',
          title: 'Governor of Iowa',
          jurisdictionKey: 'state:IA',
          districtKey: 'tiger:state:19',
          officeTypeId: 'governor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ia-us-house-3',
          title: 'U.S. Representative, Congressional District 3',
          jurisdictionKey: 'state:IA',
          districtKey: 'tiger:cd:1903',
          officeTypeId: 'us-house',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ia-state-senate-17',
          title: 'State Senator, District 17',
          jurisdictionKey: 'state:IA',
          districtKey: 'tiger:sldu:19017',
          officeTypeId: 'state-senate',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ia-polk-county-sheriff',
          title: 'Polk County Sheriff',
          jurisdictionKey: 'census:190153',
          districtKey: 'tiger:county:19153',
          officeTypeId: 'sheriff',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ia-des-moines-council',
          title: 'Des Moines city Council',
          jurisdictionKey: 'census:191001',
          districtKey: 'tiger:place:1921000',
          officeTypeId: 'city-council',
          seats: 6,
          placeholder: false,
        },
        {
          slug: 'ia-polk-oakridge-mayor',
          title: 'Oakridge city Mayor',
          jurisdictionKey: 'census:191002',
          districtKey: 'tiger:place:1999002',
          officeTypeId: 'mayor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ia-dallas-oakridge-mayor',
          title: 'Oakridge city Mayor',
          jurisdictionKey: 'census:191003',
          districtKey: 'tiger:place:1999003',
          officeTypeId: 'mayor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ia-unknowncity-mayor',
          title: 'Unknowncity city Mayor',
          jurisdictionKey: 'census:191004',
          districtKey: 'tiger:place:1999004',
          officeTypeId: 'mayor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ia-ankeny-school-board',
          title: 'Ankeny Community School District Board of Directors',
          jurisdictionKey: 'census:192001',
          districtKey: 'tiger:unsd:1903690',
          officeTypeId: 'school-board',
          seats: 7,
          placeholder: false,
        },
        {
          slug: 'ia-waukee-school-board',
          title: 'Waukee Community School District Board of Directors',
          jurisdictionKey: 'census:192002',
          districtKey: 'tiger:unsd:1929970',
          officeTypeId: 'school-board',
          seats: 7,
          placeholder: false,
        },
      ],
      elections: [],
      tracks: [],
      officeholders: [],
    };
    const iaInventory: InventoryResolveContext = {
      rules: [],
      offices: [],
      units: [
        {
          key: 'census:190153',
          kind: 'county',
          name: 'Polk County',
          folded: 'polk county',
          countyGeoids: ['19153'],
          active: true,
        },
        {
          key: 'census:190049',
          kind: 'county',
          name: 'Dallas County',
          folded: 'dallas county',
          countyGeoids: ['19049'],
          active: true,
        },
        {
          key: 'census:190169',
          kind: 'county',
          name: 'Story County',
          folded: 'story county',
          countyGeoids: ['19169'],
          active: true,
        },
        {
          key: 'census:191001',
          kind: 'city',
          name: 'Des Moines city',
          folded: 'des moines city',
          countyGeoids: ['19153'],
          active: true,
        },
        {
          key: 'census:191002',
          kind: 'city',
          name: 'Oakridge city',
          folded: 'oakridge city',
          countyGeoids: ['19153'],
          active: true,
        },
        {
          key: 'census:191003',
          kind: 'city',
          name: 'Oakridge city',
          folded: 'oakridge city',
          countyGeoids: ['19049'],
          active: true,
        },
        {
          key: 'census:191004',
          kind: 'city',
          name: 'Unknowncity city',
          folded: 'unknowncity city',
          countyGeoids: [],
          active: true,
        },
        {
          key: 'census:192001',
          kind: 'school_district',
          name: 'Ankeny Community School District',
          folded: 'ankeny community school district',
          countyGeoids: ['19153'],
          active: true,
        },
        {
          key: 'census:192002',
          kind: 'school_district',
          name: 'Waukee Community School District',
          folded: 'waukee community school district',
          countyGeoids: ['19049', '19153'],
          active: true,
        },
      ],
    };
    const iaClaritySrc: ResultContestSource = {
      id: 'clarity-enr',
      resolver: 'inventory',
      severalPerDate: true,
      countyScoped: true,
    };

    // Single-county Polk County Sheriff, Des Moines City Council Ward 2, and Ankeny School Board place cleanly.
    expect(
      resolveResultContest(
        'IA',
        mkTally({
          contestName: 'County Sheriff',
          jurisdictionText: 'Polk County',
          electionLabel: '2024 General Election',
        }),
        '2024-11-05',
        URL_OF,
        iaParse,
        iaClaritySrc,
        iaInventory,
      )?.officeSlug,
    ).toBe('ia-polk-county-sheriff');

    expect(
      resolveResultContest(
        'IA',
        mkTally({
          contestName: 'Des Moines City Council Ward 2',
          jurisdictionText: 'Polk County',
          electionLabel: '2025 City-School Election',
        }),
        '2025-11-04',
        URL_OF,
        iaParse,
        iaClaritySrc,
        iaInventory,
      ),
    ).toMatchObject({
      officeSlug: 'ia-des-moines-council',
      seatKey: 'ward-2',
      kind: 'general',
    });

    expect(
      resolveResultContest(
        'IA',
        mkTally({
          contestName: 'Ankeny Community School District Director',
          jurisdictionText: 'Polk County',
          electionLabel: '2025 City-School Election',
        }),
        '2025-11-04',
        URL_OF,
        iaParse,
        iaClaritySrc,
        iaInventory,
      )?.officeSlug,
    ).toBe('ia-ankeny-school-board');

    // Duplicate municipality name across counties: matches ONLY inside reporting county, blocks in third county and when county is absent.
    expect(
      resolveResultContest(
        'IA',
        mkTally({
          contestName: 'Oakridge Mayor',
          jurisdictionText: 'Polk County',
          electionLabel: '2025 City-School Election',
        }),
        '2025-11-04',
        URL_OF,
        iaParse,
        iaClaritySrc,
        iaInventory,
      )?.officeSlug,
    ).toBe('ia-polk-oakridge-mayor');

    expect(
      resolveResultContest(
        'IA',
        mkTally({
          contestName: 'Oakridge Mayor',
          jurisdictionText: 'Dallas County',
          electionLabel: '2025 City-School Election',
        }),
        '2025-11-04',
        URL_OF,
        iaParse,
        iaClaritySrc,
        iaInventory,
      )?.officeSlug,
    ).toBe('ia-dallas-oakridge-mayor');

    expect(
      resolveResultContest(
        'IA',
        mkTally({
          contestName: 'Oakridge Mayor',
          jurisdictionText: 'Story County',
          electionLabel: '2025 City-School Election',
        }),
        '2025-11-04',
        URL_OF,
        iaParse,
        iaClaritySrc,
        iaInventory,
      ),
    ).toBeNull();

    expect(
      resolveResultContest(
        'IA',
        mkTally({
          contestName: 'Oakridge Mayor',
          jurisdictionText: null,
          electionLabel: '2025 City-School Election',
        }),
        '2025-11-04',
        URL_OF,
        iaParse,
        iaClaritySrc,
        iaInventory,
      ),
    ).toBeNull();

    // Unit without proven county membership (`countyGeoids: []`) stays held.
    expect(
      resolveResultContest(
        'IA',
        mkTally({
          contestName: 'Unknowncity Mayor',
          jurisdictionText: 'Polk County',
          electionLabel: '2025 City-School Election',
        }),
        '2025-11-04',
        URL_OF,
        iaParse,
        iaClaritySrc,
        iaInventory,
      ),
    ).toBeNull();

    // Hard county containment: multi-county school district, statewide, federal, legislative, and party/precinct committees stay blocked.
    expect(
      resolveResultContest(
        'IA',
        mkTally({
          contestName: 'Waukee Community School District Director',
          jurisdictionText: 'Polk County',
          electionLabel: '2025 City-School Election',
        }),
        '2025-11-04',
        URL_OF,
        iaParse,
        iaClaritySrc,
        iaInventory,
      ),
    ).toBeNull();

    for (const blockedTitle of [
      'Governor',
      'U.S. Representative District 3',
      'State Senator District 17',
      'Democratic Precinct Committeeperson',
    ]) {
      expect(
        resolveResultContest(
          'IA',
          mkTally({
            contestName: blockedTitle,
            jurisdictionText: 'Polk County',
            electionLabel: '2024 General Election',
          }),
          '2024-11-05',
          URL_OF,
          iaParse,
          iaClaritySrc,
          iaInventory,
        ),
        blockedTitle,
      ).toBeNull();
    }

    // 2. PA county Clarity (`clarity-enr`): single-county local office resolves, multi-county district & statewide stay blocked.
    const paClarityParse: ParseContext = {
      state: 'PA',
      today: '2026-12-31',
      checkedAt: '2026-12-31T00:00:00.000Z',
      jurisdictions: [
        { key: 'state:PA', kind: 'state', name: 'Pennsylvania', parentKey: null },
        { key: 'census:420003', kind: 'county', name: 'Allegheny County', parentKey: 'state:PA' },
        { key: 'census:420004', kind: 'county', name: 'Beaver County', parentKey: 'state:PA' },
        {
          key: 'census:421001',
          kind: 'township',
          name: 'Ross township',
          parentKey: 'census:420003',
        },
        {
          key: 'census:422001',
          kind: 'school_district',
          name: 'North Hills School District',
          parentKey: 'census:420003',
        },
        {
          key: 'census:422002',
          kind: 'school_district',
          name: 'Quaker Valley School District',
          parentKey: 'census:420003',
        },
      ],
      districts: [],
      offices: [
        {
          slug: 'pa-ross-township-board',
          title: 'Ross township Board of Commissioners',
          jurisdictionKey: 'census:421001',
          districtKey: 'census:421001',
          officeTypeId: 'township-board',
          seats: 9,
          placeholder: false,
        },
        {
          slug: 'pa-north-hills-school-board',
          title: 'North Hills School District Board of School Directors',
          jurisdictionKey: 'census:422001',
          districtKey: 'census:422001',
          officeTypeId: 'school-board',
          seats: 9,
          placeholder: false,
        },
        {
          slug: 'pa-quaker-valley-school-board',
          title: 'Quaker Valley School District Board of School Directors',
          jurisdictionKey: 'census:422002',
          districtKey: 'census:422002',
          officeTypeId: 'school-board',
          seats: 9,
          placeholder: false,
        },
        {
          slug: 'pa-governor',
          title: 'Governor of Pennsylvania',
          jurisdictionKey: 'state:PA',
          districtKey: 'tiger:state:42',
          officeTypeId: 'governor',
          seats: 1,
          placeholder: false,
        },
      ],
      elections: [],
      tracks: [],
      officeholders: [],
    };
    const paClarityInventory: InventoryResolveContext = {
      rules: [],
      offices: [],
      units: [
        {
          key: 'census:420003',
          kind: 'county',
          name: 'Allegheny County',
          folded: 'allegheny county',
          countyGeoids: ['42003'],
          active: true,
        },
        {
          key: 'census:420004',
          kind: 'county',
          name: 'Beaver County',
          folded: 'beaver county',
          countyGeoids: ['42007'],
          active: true,
        },
        {
          key: 'census:421001',
          kind: 'township',
          name: 'Ross township',
          folded: 'ross township',
          countyGeoids: ['42003'],
          active: true,
        },
        {
          key: 'census:422001',
          kind: 'school_district',
          name: 'North Hills School District',
          folded: 'north hills school district',
          countyGeoids: ['42003'],
          active: true,
        },
        {
          key: 'census:422002',
          kind: 'school_district',
          name: 'Quaker Valley School District',
          folded: 'quaker valley school district',
          countyGeoids: ['42003', '42007'],
          active: true,
        },
      ],
    };
    expect(
      resolveResultContest(
        'PA',
        mkTally({
          contestName: 'School Director - North Hills SD',
          jurisdictionText: 'Allegheny County',
          electionLabel: '2025 Municipal Election',
        }),
        '2025-11-04',
        URL_OF,
        paClarityParse,
        iaClaritySrc,
        paClarityInventory,
      )?.officeSlug,
    ).toBe('pa-north-hills-school-board');
    expect(
      resolveResultContest(
        'PA',
        mkTally({
          contestName: 'School Director - Quaker Valley SD',
          jurisdictionText: 'Allegheny County',
          electionLabel: '2025 Municipal Election',
        }),
        '2025-11-04',
        URL_OF,
        paClarityParse,
        iaClaritySrc,
        paClarityInventory,
      ),
    ).toBeNull();
    expect(
      resolveResultContest(
        'PA',
        mkTally({
          contestName: 'Governor',
          jurisdictionText: 'Allegheny County',
          electionLabel: '2026 General Election',
        }),
        '2026-11-03',
        URL_OF,
        paClarityParse,
        iaClaritySrc,
        paClarityInventory,
      ),
    ).toBeNull();

    // 3. MI Enhanced Voting (`enhanced-voting`): falls through to MI contest map with hard county containment.
    const miEnhancedParse: ParseContext = {
      state: 'MI',
      today: '2026-12-31',
      checkedAt: '2026-12-31T00:00:00.000Z',
      jurisdictions: [
        { key: 'state:MI', kind: 'state', name: 'Michigan', parentKey: null },
        { key: 'census:260081', kind: 'county', name: 'Kent County', parentKey: 'state:MI' },
        { key: 'census:260139', kind: 'county', name: 'Ottawa County', parentKey: 'state:MI' },
        {
          key: 'census:261001',
          kind: 'township',
          name: 'Plainfield charter township',
          parentKey: 'census:260081',
        },
      ],
      districts: [],
      offices: [
        {
          slug: 'mi-kent-county-sheriff',
          title: 'Kent County Sheriff',
          jurisdictionKey: 'census:260081',
          districtKey: 'tiger:county:26081',
          officeTypeId: 'sheriff',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'mi-plainfield-township-clerk',
          title: 'Plainfield charter township Clerk',
          jurisdictionKey: 'census:261001',
          districtKey: 'census:261001',
          officeTypeId: 'city-officer',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'mi-governor',
          title: 'Governor of Michigan',
          jurisdictionKey: 'state:MI',
          districtKey: 'tiger:state:26',
          officeTypeId: 'governor',
          seats: 1,
          placeholder: false,
        },
      ],
      elections: [],
      tracks: [],
      officeholders: [],
    };
    const miEnhancedInventory: InventoryResolveContext = {
      rules: [],
      offices: [],
      units: [
        {
          key: 'census:260081',
          kind: 'county',
          name: 'Kent County',
          folded: 'kent county',
          countyGeoids: ['26081'],
          active: true,
        },
        {
          key: 'census:260139',
          kind: 'county',
          name: 'Ottawa County',
          folded: 'ottawa county',
          countyGeoids: ['26139'],
          active: true,
        },
        {
          key: 'census:261001',
          kind: 'township',
          name: 'Plainfield charter township',
          folded: 'plainfield charter township',
          countyGeoids: ['26081'],
          active: true,
        },
      ],
    };
    const miEnhancedSrc: ResultContestSource = {
      id: 'enhanced-voting',
      resolver: 'inventory',
      severalPerDate: true,
      countyScoped: true,
    };
    expect(
      resolveResultContest(
        'MI',
        mkTally({
          contestName: 'Kent County Sheriff',
          jurisdictionText: 'Kent County',
          electionLabel: '2024 General Election',
        }),
        '2024-11-05',
        URL_OF,
        miEnhancedParse,
        miEnhancedSrc,
        miEnhancedInventory,
      )?.officeSlug,
    ).toBe('mi-kent-county-sheriff');
    // Out-of-county sheriff contest from Ottawa County must not place Kent County Sheriff.
    expect(
      resolveResultContest(
        'MI',
        mkTally({
          contestName: 'Kent County Sheriff',
          jurisdictionText: 'Ottawa County',
          electionLabel: '2024 General Election',
        }),
        '2024-11-05',
        URL_OF,
        miEnhancedParse,
        miEnhancedSrc,
        miEnhancedInventory,
      ),
    ).toBeNull();
    // Statewide office stays blocked on MI enhanced-voting.
    expect(
      resolveResultContest(
        'MI',
        mkTally({
          contestName: 'Governor and Lieutenant Governor 4 Year Term (1) Position',
          jurisdictionText: 'Kent County',
          electionLabel: '2026 General Election',
        }),
        '2026-11-03',
        URL_OF,
        miEnhancedParse,
        miEnhancedSrc,
        miEnhancedInventory,
      ),
    ).toBeNull();
  });
});
