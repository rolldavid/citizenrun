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
  isShortOrVacancyContestTitle,
  kindFromDate,
  kindFromLabel,
  kindFromSource,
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
});
