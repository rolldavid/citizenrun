import { describe, expect, it } from 'vitest';
import type { ParseContext } from '../../filings/types.ts';
import type { PipelineEnv } from '../../env.ts';
import { NO_FETCHER, createRunContext } from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import { foldUnitName, unitIndex } from '../../stages/contests/resolve.ts';
import type { UnitIndexEntry } from '../../stages/contests/resolve.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { resolveContestMagnitude, tallyToResult } from './aggregate.ts';
import type { InventoryResolveContext, ResolvedResultContest } from './contest.ts';
import { CrossCountyContestAggregator, contestCandidateSignature } from './county-canvass-pdf.ts';
import { runHistory } from './history.ts';
import { runStateResults } from './index.ts';
import {
  aggregateCrossSourceMultiCounty,
  aggregateMultiCountyContests,
  countyKeyOfExport,
} from './multi-county.ts';
import { ExportSidecarSchema, exportKey } from './store.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

const ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'fixture',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'fixture',
  DATA_SECRET_ACCESS_KEY: 'fixture',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'error',
  PIPELINE_RUN_ID: 'fixture-run',
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});

const MADISON_FIPS = '17119';
const ST_CLAIR_FIPS = '17163';
const SANGAMON_FIPS = '17167';
const COLLINSVILLE_UNIT = 'census:179010';
const COLLINSVILLE_SLUG = 'il-collinsville-cusd-10-board-of-education';
const ELECTION_DATE = '2023-04-04';

const IL_UNITS: readonly UnitIndexEntry[] = [
  {
    key: 'census:170119',
    kind: 'county',
    name: 'Madison County',
    folded: foldUnitName('Madison County', []),
    countyGeoids: [MADISON_FIPS],
    active: true,
  },
  {
    key: 'census:170163',
    kind: 'county',
    name: 'St. Clair County',
    folded: foldUnitName('St. Clair County', []),
    countyGeoids: [ST_CLAIR_FIPS],
    active: true,
  },
  {
    key: COLLINSVILLE_UNIT,
    kind: 'school_district',
    name: 'Collinsville Community Unit School District 10',
    folded: foldUnitName('Collinsville Community Unit School District 10', []),
    countyGeoids: [MADISON_FIPS, ST_CLAIR_FIPS],
    active: true,
  },
];

const COLLINSVILLE_CONTEST: ResolvedResultContest = {
  officeSlug: COLLINSVILLE_SLUG,
  kind: 'general',
  party: null,
  electionKey: null,
};

const OFFICES = new Map([
  [
    COLLINSVILLE_SLUG,
    {
      slug: COLLINSVILLE_SLUG,
      title: 'Collinsville Community Unit School District 10 Board of Education',
      jurisdictionKey: COLLINSVILLE_UNIT,
      districtKey: 'tiger:unsd:1710740',
      officeTypeId: 'school-board',
      seats: 7,
      placeholder: false,
    },
  ],
]);

function makeStored(
  objectKey: string,
  url: string,
  fetchedAt = '2023-05-01T12:00:00.000Z',
): StoredExport {
  return {
    date: ELECTION_DATE,
    objectKey,
    url,
    sha256: 'a'.repeat(64),
    etag: null,
    lastModified: null,
    fetchedAt,
  };
}

/**
 * Collinsville CUSD 10 (4 seats up) crosses Madison County and St. Clair County:
 * - In Madison County alone, top 4 are: Alice (1,800), Bob (1,650), Carol (1,500), Evan (1,200) —
 *   Diana is 5th with 1,050.
 * - In St. Clair County (with ALL-CAPS formatting), Diana surges (900 vs Evan's 250).
 * - Combined across both counties, top 4 are: Alice (2,400), Bob (2,150), Carol (2,050),
 *   Diana (1,950) — flipping 4th place from Evan (1,450) to Diana (1,950)!
 */
const MADISON_SLICE: ContestTally = {
  contestName: 'COLLINSVILLE CUSD 10 BOARD OF EDUCATION',
  jurisdictionText: 'Madison County',
  districtText: null,
  partyText: null,
  electionLabel: '2023 Consolidated Election',
  magnitude: 4,
  candidates: [
    { name: 'Alice Mercer', partyText: null, votes: 1800, writeIn: false },
    { name: 'Bob Reyes', partyText: null, votes: 1650, writeIn: false },
    { name: 'Carol Chen', partyText: null, votes: 1500, writeIn: false },
    { name: 'Evan Brooks', partyText: null, votes: 1200, writeIn: false },
    { name: 'Diana P. Morales', partyText: null, votes: 1050, writeIn: false },
  ],
  writeInTotal: 14,
};

const ST_CLAIR_SLICE: ContestTally = {
  contestName: 'COLLINSVILLE CUSD 10 BOARD OF EDUCATION',
  jurisdictionText: 'St. Clair County',
  districtText: null,
  partyText: null,
  electionLabel: '2023 Consolidated Election',
  magnitude: 4,
  candidates: [
    { name: 'ALICE MERCER', partyText: null, votes: 600, writeIn: false },
    { name: 'BOB REYES', partyText: null, votes: 500, writeIn: false },
    { name: 'CAROL CHEN', partyText: null, votes: 550, writeIn: false },
    { name: 'DIANA P MORALES', partyText: null, votes: 900, writeIn: false },
    { name: 'EVAN BROOKS', partyText: null, votes: 250, writeIn: false },
  ],
  writeInTotal: 6,
};

function makeRunContext(): { ctx: RunContext; bucket: ReturnType<typeof createMemoryBucket> } {
  const bucket = createMemoryBucket();
  const captured = captureLogger();
  const ctx = createRunContext({
    env: ENV,
    now: new Date('2026-12-26T18:00:00.000Z'),
    bucket,
    fetcher: NO_FETCHER,
    log: captured.log,
  });
  return { ctx, bucket };
}

function makeIlParseContext(ctx: RunContext): ParseContext {
  return {
    state: 'IL',
    today: ctx.today,
    checkedAt: ctx.now.toISOString(),
    jurisdictions: [],
    districts: [],
    offices: [...OFFICES.values()],
    elections: [],
    tracks: [],
    officeholders: [],
  };
}

function makeIlInventory(sourceId: string): InventoryResolveContext {
  return {
    rules: [
      {
        state: 'IL',
        source: sourceId,
        office_pattern: '^(?<unit>.+) CUSD 10 BOARD OF EDUCATION$',
        office_type_id: 'school-board',
        unit_kind: 'school_district',
        unit_from: 'unit',
        strip_words: ['community unit school district 10'],
        district_from: 'none',
        title: 'Board of Education',
      },
    ],
    units: IL_UNITS,
    offices: [
      {
        slug: COLLINSVILLE_SLUG,
        identity: `${COLLINSVILLE_UNIT}|school-board|tiger:unsd:1710740`,
        jurisdiction_key: COLLINSVILLE_UNIT,
        office_type_id: 'school-board',
        district_key: 'tiger:unsd:1710740',
        title: 'Collinsville Community Unit School District 10 Board of Education',
      },
    ],
  };
}

describe('multi-county district vote aggregation', () => {
  it('resolves county keys from objectKey FIPS prefix or jurisdictionText via county units', () => {
    expect(
      countyKeyOfExport(
        { objectKey: 'results/il-county-results/2023-04-04/17119-madison.csv' },
        { jurisdictionText: null },
        IL_UNITS,
      ),
    ).toBe(MADISON_FIPS);
    expect(
      countyKeyOfExport(
        { objectKey: 'results/il-county-results/2023-04-04/madison-abstract.pdf' },
        { jurisdictionText: 'Madison County' },
        IL_UNITS,
      ),
    ).toBe(MADISON_FIPS);
    expect(
      countyKeyOfExport(
        { objectKey: 'results/il-county-results/2023-04-04/stclair-abstract.pdf' },
        { jurisdictionText: 'St. Clair County' },
        IL_UNITS,
      ),
    ).toBe(ST_CLAIR_FIPS);
  });

  it('normalizes candidate casing and punctuation across counties and flips a single-county leader to the true combined winner', () => {
    // Candidate signatures match across Title Case + punctuated middle initial vs ALL CAPS.
    expect(contestCandidateSignature(MADISON_SLICE)).toBe(
      contestCandidateSignature(ST_CLAIR_SLICE),
    );

    const singleCounty = aggregateMultiCountyContests({
      source: { id: 'il-county-results', countyScoped: true },
      date: ELECTION_DATE,
      entries: [
        {
          stored: makeStored(
            'results/il-county-results/2023-04-04/madison.csv',
            'https://madison.test/2023.csv',
          ),
          tally: MADISON_SLICE,
          contest: COLLINSVILLE_CONTEST,
        },
      ],
      offices: OFFICES,
      units: IL_UNITS,
    });
    // Single county alone MUST be withheld — never seats Madison's 4th-place leader (Evan).
    expect(singleCounty.ordinary).toEqual([]);
    expect(singleCounty.combined).toEqual([]);
    expect(singleCounty.withheldCount).toBe(1);
    expect(singleCounty.pending).toHaveLength(1);

    // Once BOTH Madison and St. Clair report, votes are summed and Diana flips Evan for 4th seat!
    const bothCounties = aggregateMultiCountyContests({
      source: { id: 'il-county-results', countyScoped: true },
      date: ELECTION_DATE,
      entries: [
        {
          stored: makeStored(
            'results/il-county-results/2023-04-04/madison.csv',
            'https://madison.test/2023.csv',
          ),
          tally: MADISON_SLICE,
          contest: COLLINSVILLE_CONTEST,
        },
        {
          stored: makeStored(
            'results/il-county-results/2023-04-04/stclair.pdf',
            'https://stclair.test/2023.pdf',
          ),
          tally: ST_CLAIR_SLICE,
          contest: COLLINSVILLE_CONTEST,
        },
      ],
      offices: OFFICES,
      units: IL_UNITS,
    });
    expect(bothCounties.withheldCount).toBe(0);
    expect(bothCounties.pending).toEqual([]);
    expect(bothCounties.combined).toHaveLength(1);

    const [combinedEntry] = bothCounties.combined;
    if (combinedEntry === undefined) {
      throw new Error('expected combined multi-county contest');
    }
    const combinedTally = combinedEntry.tally;
    expect(combinedTally.writeInTotal).toBe(20);
    expect(combinedTally.candidates).toHaveLength(5);

    const magnitude = resolveContestMagnitude({
      tally: combinedTally,
      seatsUpNext: null,
      officeSeats: 7,
    });
    expect(magnitude).toBe(4);

    const result = tallyToResult({
      tally: combinedTally,
      officeSlug: COLLINSVILLE_SLUG,
      electionDate: ELECTION_DATE,
      kind: 'general',
      party: null,
      magnitude,
      officeSeats: 7,
      electionKey: null,
      turnoutClass: 'odd_year_general',
      certified: true,
      sourceUrl: 'https://madison.test/2023.csv',
      checkedAt: '2026-12-26T18:00:00.000Z',
    });
    expect('skipped' in result).toBe(false);
    if (!('skipped' in result)) {
      const winners = (result.candidates ?? []).filter((c) => c.winner).map((c) => c.name);
      expect(winners).toEqual(['Alice Mercer', 'Bob Reyes', 'Carol Chen', 'Diana P. Morales']);
      const loser = (result.candidates ?? []).find((c) => c.name === 'Evan Brooks');
      expect(loser).toEqual({ name: 'Evan Brooks', party: null, votes: 1450, winner: false });
      expect(result.winner_votes).toBe(1950);
      expect(result.margin_votes).toBe(500);
      expect(result.total_votes).toBe(10020);
    }
  });

  it('rejects duplicate or unexpected counties in multi-county aggregation', () => {
    const duplicate = aggregateMultiCountyContests({
      source: { id: 'il-county-results', countyScoped: true },
      date: ELECTION_DATE,
      entries: [
        {
          stored: makeStored(
            'results/il-county-results/2023-04-04/17119-a.csv',
            'https://madison.test/a.csv',
          ),
          tally: MADISON_SLICE,
          contest: COLLINSVILLE_CONTEST,
        },
        {
          stored: makeStored(
            'results/il-county-results/2023-04-04/17119-b.csv',
            'https://madison.test/b.csv',
          ),
          tally: MADISON_SLICE,
          contest: COLLINSVILLE_CONTEST,
        },
      ],
      offices: OFFICES,
      units: IL_UNITS,
    });
    expect(duplicate.combined).toEqual([]);
    expect(duplicate.withheldCount).toBe(2);

    const unexpected = aggregateMultiCountyContests({
      source: { id: 'il-county-results', countyScoped: true },
      date: ELECTION_DATE,
      entries: [
        {
          stored: makeStored(
            'results/il-county-results/2023-04-04/17119-a.csv',
            'https://madison.test/a.csv',
          ),
          tally: MADISON_SLICE,
          contest: COLLINSVILLE_CONTEST,
        },
        {
          stored: makeStored(
            `results/il-county-results/2023-04-04/${SANGAMON_FIPS}-c.csv`,
            'https://sangamon.test/c.csv',
          ),
          tally: { ...ST_CLAIR_SLICE, jurisdictionText: 'Sangamon County' },
          contest: COLLINSVILLE_CONTEST,
        },
      ],
      offices: OFFICES,
      units: IL_UNITS,
    });
    expect(unexpected.combined).toEqual([]);
    expect(unexpected.withheldCount).toBe(2);
  });

  it('joins pending multi-county slices across two different county-scoped sources in runStateResults', async () => {
    const { ctx, bucket } = makeRunContext();

    const makeCountySource = (
      id: StateResultsSource['id'],
      fileName: string,
      url: string,
      tally: ContestTally,
    ): StateResultsSource => ({
      id,
      state: 'IL',
      status: 'export',
      resolver: 'inventory',
      severalPerDate: true,
      countyScoped: true,
      parserVersion: 1,
      listDates: () => Promise.resolve([]),
      fetchDate: () => Promise.resolve(null),
      parse: () => Promise.resolve([tally]),
      certifiedStored: () => Promise.resolve(true),
    });

    const sourceA = makeCountySource(
      'clarity-enr',
      'madison.json',
      'https://madison.test/2023.json',
      MADISON_SLICE,
    );
    const sourceB = makeCountySource(
      'enhanced-voting',
      'stclair.json',
      'https://stclair.test/2023.json',
      ST_CLAIR_SLICE,
    );

    const storeExport = async (source: StateResultsSource, fileName: string, url: string) => {
      const k = exportKey(source, ELECTION_DATE, '2023-05-01', fileName);
      const written = await bucket.putBytes(k, Buffer.from('{}', 'utf8'), 'application/json');
      await bucket.putJson(
        `${k}.json`,
        {
          url,
          fetched_at: '2023-05-01T12:00:00.000Z',
          sha256: written.sha256,
          etag: null,
          last_modified: null,
          bytes: written.bytes,
        },
        ExportSidecarSchema,
      );
    };

    await storeExport(sourceA, 'madison.json', 'https://madison.test/2023.json');
    await storeExport(sourceB, 'stclair.json', 'https://stclair.test/2023.json');

    const inventory: InventoryResolveContext = {
      rules: [...makeIlInventory('clarity-enr').rules, ...makeIlInventory('enhanced-voting').rules],
      units: IL_UNITS,
      offices: makeIlInventory('clarity-enr').offices,
    };

    // With only Source A (Madison), no winner is emitted.
    const partial = await runStateResults(ctx, 'IL', {
      parseContext: makeIlParseContext(ctx),
      certificationByElectionKey: new Map(),
      inventory,
      sources: [sourceA],
    });
    expect(partial.rows).toEqual([]);

    // With both Source A (Madison) and Source B (St. Clair), cross-source aggregation joins them
    // and seats Diana P. Morales in 4th place ahead of Madison-only leader Evan Brooks!
    const complete = await runStateResults(ctx, 'IL', {
      parseContext: makeIlParseContext(ctx),
      certificationByElectionKey: new Map(),
      inventory,
      sources: [sourceA, sourceB],
    });
    expect(complete.rows).toHaveLength(1);
    const [row] = complete.rows;
    expect(row?.office_key).toBe(COLLINSVILLE_SLUG);
    expect(row?.certified).toBe(true);
    expect((row?.candidates ?? []).filter((c) => c.winner).map((c) => c.name)).toEqual([
      'Alice Mercer',
      'Bob Reyes',
      'Carol Chen',
      'Diana P. Morales',
    ]);
  });

  it('withholds partial single-county slices and sums complete multi-county districts in runHistory', async () => {
    const { ctx, bucket } = makeRunContext();

    const makeHistoryCountySource = (
      talliesByFile: ReadonlyMap<string, ContestTally>,
    ): StateResultsSource => ({
      id: 'il-county-results',
      state: 'IL',
      status: 'export',
      resolver: 'inventory',
      severalPerDate: true,
      countyScoped: true,
      certifiedLabel: 'OFFICIAL',
      parserVersion: 1,
      listDates: () => Promise.resolve([]),
      fetchDate: () => Promise.resolve(null),
      parse: (raw) => {
        const key = Buffer.from(raw)
          .toString('utf8')
          .replace(/^OFFICIAL\n/u, '');
        const found = talliesByFile.get(key);
        return Promise.resolve(found === undefined ? [] : [found]);
      },
      certifiedStored: () => Promise.resolve(true),
    });

    const map = new Map<string, ContestTally>([
      ['madison', MADISON_SLICE],
      ['stclair', ST_CLAIR_SLICE],
    ]);
    const source = makeHistoryCountySource(map);

    const putSlice = async (fileName: string, tag: string) => {
      const k = exportKey(source, ELECTION_DATE, '2023-05-01', fileName);
      const written = await bucket.putBytes(
        k,
        Buffer.from(`OFFICIAL\n${tag}`, 'utf8'),
        'text/plain',
      );
      await bucket.putJson(
        `${k}.json`,
        {
          url: `https://il.test/${fileName}`,
          fetched_at: '2023-05-01T12:00:00.000Z',
          sha256: written.sha256,
          etag: null,
          last_modified: null,
          bytes: written.bytes,
        },
        ExportSidecarSchema,
      );
    };

    // Only Madison stored -> runHistory MUST NOT publish Madison's partial winner!
    await putSlice('17119-madison.txt', 'madison');
    const partial = await runHistory(
      ctx,
      source,
      ELECTION_DATE,
      makeIlParseContext(ctx),
      new Map(),
      { inventory: makeIlInventory('il-county-results') },
    );
    expect(partial.rows).toEqual([]);

    // Now St. Clair is also stored -> runHistory sums both counties and names Diana over Evan!
    await putSlice('17163-stclair.txt', 'stclair');
    const complete = await runHistory(
      ctx,
      source,
      ELECTION_DATE,
      makeIlParseContext(ctx),
      new Map(),
      { inventory: makeIlInventory('il-county-results') },
    );
    expect(complete.rows).toHaveLength(1);
    expect((complete.rows[0]?.candidates ?? []).filter((c) => c.winner).map((c) => c.name)).toEqual(
      ['Alice Mercer', 'Bob Reyes', 'Carol Chen', 'Diana P. Morales'],
    );
  });

  it('keeps pending groups withheld in aggregateCrossSourceMultiCounty when a third county is still missing', () => {
    const threeCountyUnits: readonly UnitIndexEntry[] = [
      ...IL_UNITS.slice(0, 2),
      {
        key: 'census:170167',
        kind: 'county',
        name: 'Sangamon County',
        folded: foldUnitName('Sangamon County', []),
        countyGeoids: [SANGAMON_FIPS],
        active: true,
      },
      {
        key: COLLINSVILLE_UNIT,
        kind: 'school_district',
        name: 'Collinsville Community Unit School District 10',
        folded: foldUnitName('Collinsville Community Unit School District 10', []),
        countyGeoids: [MADISON_FIPS, ST_CLAIR_FIPS, SANGAMON_FIPS],
        active: true,
      },
    ];
    const joined = aggregateCrossSourceMultiCounty({
      groups: [
        {
          date: ELECTION_DATE,
          sourceKey: `${COLLINSVILLE_SLUG}|${ELECTION_DATE}|general|`,
          expectedCounties: [MADISON_FIPS, ST_CLAIR_FIPS, SANGAMON_FIPS],
          entries: [
            {
              stored: makeStored('a/madison.csv', 'https://madison.test/a.csv'),
              tally: MADISON_SLICE,
              contest: COLLINSVILLE_CONTEST,
            },
          ],
        },
        {
          date: ELECTION_DATE,
          sourceKey: `${COLLINSVILLE_SLUG}|${ELECTION_DATE}|general|`,
          expectedCounties: [MADISON_FIPS, ST_CLAIR_FIPS, SANGAMON_FIPS],
          entries: [
            {
              stored: makeStored('b/stclair.pdf', 'https://stclair.test/b.pdf'),
              tally: ST_CLAIR_SLICE,
              contest: COLLINSVILLE_CONTEST,
            },
          ],
        },
      ],
      units: threeCountyUnits,
    });
    expect(joined.combined).toEqual([]);
    expect(joined.stillPendingCount).toBe(2);
  });

  it('merges primary and additional counties in unitIndex and preserves unique magnitudes in CrossCountyContestAggregator', () => {
    const units = unitIndex(
      [
        {
          source_key: COLLINSVILLE_UNIT,
          kind: 'school_district',
          name: 'Collinsville Community Unit School District 10',
          state: 'IL',
          parent_key: null,
          census_id: '179010',
          population: null,
          website: null,
          timezone: null,
          budget_cents: null,
          budget_year: null,
          census_active: true,
          label_lng: null,
          label_lat: null,
          field_meta: {},
        },
      ],
      new Map([['179010', { fips_state: '17', fips_county: '119' }]]),
      new Map([[COLLINSVILLE_UNIT, [ST_CLAIR_FIPS, MADISON_FIPS]]]),
    );
    expect(units[0]?.countyGeoids).toEqual([MADISON_FIPS, ST_CLAIR_FIPS]);

    // When one county prints Vote For 4 and the neighboring county omits voteFor (null), the
    // combined tally keeps 4 instead of dropping magnitude.
    const agg = new CrossCountyContestAggregator();
    agg.register({
      contestKey: COLLINSVILLE_SLUG,
      electionDate: ELECTION_DATE,
      expectedCounties: [MADISON_FIPS, ST_CLAIR_FIPS],
    });
    agg.addCountyTally({
      electionDate: ELECTION_DATE,
      contestKey: COLLINSVILLE_SLUG,
      county: MADISON_FIPS,
      tally: MADISON_SLICE,
    });
    agg.addCountyTally({
      electionDate: ELECTION_DATE,
      contestKey: COLLINSVILLE_SLUG,
      county: ST_CLAIR_FIPS,
      tally: { ...ST_CLAIR_SLICE, magnitude: null },
    });
    const resolved = agg.resolve(ELECTION_DATE, COLLINSVILLE_SLUG);
    expect(resolved.status).toBe('complete');
    if (resolved.status === 'complete') {
      expect(resolved.tally.magnitude).toBe(4);
    }
  });

  it('holds and then sums a cross-county Illinois library district across Livingston (Liberty) and McLean (County Results)', () => {
    const LIVINGSTON_FIPS = '17105';
    const MCLEAN_FIPS = '17113';
    const PRAIRIE_UNIT = 'census:179888';
    const PRAIRIE_SLUG = 'il-prairie-creek-public-library-district-board-of-trustees';
    const sharedUnits: readonly UnitIndexEntry[] = [
      {
        key: 'census:171050',
        kind: 'county',
        name: 'Livingston County',
        folded: 'livingston county',
        countyGeoids: [LIVINGSTON_FIPS],
        active: true,
      },
      {
        key: 'census:171130',
        kind: 'county',
        name: 'McLean County',
        folded: 'mclean county',
        countyGeoids: [MCLEAN_FIPS],
        active: true,
      },
      {
        key: PRAIRIE_UNIT,
        kind: 'special_district',
        name: 'Prairie Creek Public Library District',
        folded: 'prairie creek public library district',
        countyGeoids: [LIVINGSTON_FIPS, MCLEAN_FIPS],
        active: true,
      },
    ];
    const sharedOffices = new Map([[PRAIRIE_SLUG, { jurisdictionKey: PRAIRIE_UNIT }]]);
    const contest: ResolvedResultContest = {
      officeSlug: PRAIRIE_SLUG,
      kind: 'general',
      party: null,
      electionKey: null,
    };

    const livingstonSlice: ContestTally = {
      contestName: 'PRAIRIE CREEK PUBLIC LIBRARY DISTRICT TRUSTEE',
      districtText: null,
      jurisdictionText: 'Livingston County',
      partyText: null,
      electionLabel: '2025 Consolidated Election',
      magnitude: 1,
      candidates: [
        { name: 'Alice Grant', partyText: null, votes: 240, writeIn: false },
        { name: 'Brian Cole', partyText: null, votes: 180, writeIn: false },
      ],
      writeInTotal: 0,
    };
    const mcleanSlice: ContestTally = {
      contestName: 'Prairie Creek Public Library District Trustee',
      districtText: null,
      jurisdictionText: 'McLean County',
      partyText: null,
      electionLabel: '2025 Consolidated Election',
      magnitude: 1,
      candidates: [
        { name: 'Alice Grant', partyText: null, votes: 90, writeIn: false },
        { name: 'Brian Cole', partyText: null, votes: 210, writeIn: false },
      ],
      writeInTotal: 0,
    };

    // Livingston alone: Alice leads 240-180, MUST be withheld while McLean is missing
    const livPart = aggregateMultiCountyContests({
      source: { id: 'il-liberty-txt', countyScoped: true },
      date: '2025-04-01',
      entries: [
        {
          stored: makeStored(
            '17105-livingston-2025-04-01.txt',
            'https://il-livingston.accessliberty.com/test',
          ),
          tally: livingstonSlice,
          contest,
        },
      ],
      offices: sharedOffices,
      units: sharedUnits,
    });
    expect(livPart.ordinary).toEqual([]);
    expect(livPart.combined).toEqual([]);
    expect(livPart.withheldCount).toBe(1);
    expect(livPart.pending).toHaveLength(1);

    // McLean alone: withheld as pending
    const mclPart = aggregateMultiCountyContests({
      source: { id: 'il-county-results', countyScoped: true },
      date: '2025-04-01',
      entries: [
        {
          stored: makeStored('17113-mclean-2025-04-01.csv', 'https://mcleancountyil.gov/test'),
          tally: mcleanSlice,
          contest,
        },
      ],
      offices: sharedOffices,
      units: sharedUnits,
    });
    expect(mclPart.combined).toEqual([]);
    expect(mclPart.pending).toHaveLength(1);

    // Joined across both sources: Brian wins 390-330 once both counties are summed!
    const joined = aggregateCrossSourceMultiCounty({
      groups: [...livPart.pending, ...mclPart.pending],
      units: sharedUnits,
    });
    expect(joined.stillPendingCount).toBe(0);
    expect(joined.combined).toHaveLength(1);
    const summed = joined.combined[0]?.tally;
    expect(summed?.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Alice Grant', 330],
      ['Brian Cole', 390],
    ]);
  });
});
