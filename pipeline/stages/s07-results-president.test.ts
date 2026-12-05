// Presidential electors by state: fixture MEDSL rows and a fixture Archives table with invented
// names, joined into elector contests with the real electoral-votes register.
import { beforeAll, describe, expect, it } from 'vitest';
import { ConflictRowSchema } from '../lib/conflicts.ts';
import { loadElectoralVotes, loadParties } from '../lib/data-files.ts';
import type { ElectoralVotesFile, PartiesFile } from '../lib/data-files.ts';
import { archivesElectoralUrl } from '../sources/archives-electoral.ts';
import type { ElectoralResults, ElectoralStateResult } from '../sources/archives-electoral.ts';
import type { MedslRow } from '../sources/medsl.ts';
import {
  PRESIDENT_SLUG,
  VICE_PRESIDENT_SLUG,
  aggregatePresident,
  candidateKey,
  creditedCandidate,
  electorContests,
  electorYearSummary,
  joinElectoral,
  registerApplies,
} from './s07-results-president.ts';
import type { ArchivesRead, PopularContest } from './s07-results-president.ts';

const NOW = new Date('2026-12-05T12:00:00.000Z');
const CHECKED = NOW.toISOString();
const MEDSL_URL = 'https://doi.org/10.7910/DVN/FIXTURE';
const ARCHIVES_URL = archivesElectoralUrl(2024);

let parties: PartiesFile;
let register: ElectoralVotesFile;

beforeAll(async () => {
  parties = await loadParties();
  register = await loadElectoralVotes();
});

function medsl(
  state: string,
  candidate: string,
  votes: number,
  over: Partial<MedslRow> = {},
): MedslRow {
  return {
    year: 2024,
    stage: 'GEN',
    special: false,
    statePo: state,
    office: 'US PRESIDENT',
    district: 'STATEWIDE',
    candidate,
    partyDetailed: null,
    partySimplified: candidate.startsWith('ALICE')
      ? 'DEMOCRAT'
      : candidate.startsWith('BRUNO')
        ? 'REPUBLICAN'
        : '',
    writein: false,
    votes,
    magnitude: 1,
    date: '2024-11-05',
    dataverse: 'PRESIDENT',
    mode: 'TOTAL',
    precinctKey: null,
    ...over,
  };
}

async function popularOf(
  byState: Readonly<Record<string, readonly MedslRow[]>>,
): Promise<Awaited<ReturnType<typeof aggregatePresident>>> {
  return aggregatePresident(
    new Map(
      Object.entries(byState).map(([state, rows]) => [state, { rows, sourceUrl: MEDSL_URL }]),
    ),
    2024,
    { parties, checkedAt: CHECKED },
  );
}

function stateResult(
  state: string,
  electoralVotes: number,
  president: Readonly<Record<string, number>>,
  vicePresident: Readonly<Record<string, number>>,
): ElectoralStateResult {
  const votes = (from: Readonly<Record<string, number>>) =>
    Object.entries(from).map(([name, n]) => ({ name, votes: n }));
  return {
    state,
    electoralVotes,
    president: votes(president),
    vicePresident: votes(vicePresident),
  };
}

function archivesOf(states: readonly ElectoralStateResult[]): ArchivesRead {
  const total = states.reduce((sum, row) => sum + row.electoralVotes, 0);
  const results: ElectoralResults = {
    year: 2024,
    states,
    total: { electoralVotes: total, president: [], vicePresident: [] },
  };
  return { results, checkedAt: CHECKED };
}

function contestsFor(archives: ArchivesRead | null, states: readonly string[]) {
  const { contests } = electorContests({
    year: 2024,
    register,
    archives,
    electionKeys: new Set(),
    now: NOW,
  });
  return contests.filter((contest) => states.includes(contest.state));
}

function join(
  popular: ReadonlyMap<string, PopularContest>,
  archives: ArchivesRead | null,
  states: readonly string[],
) {
  return joinElectoral(popular, archives, contestsFor(archives, states), NOW);
}

describe('aggregatePresident', () => {
  it('an undervote marker row is not a candidate and a write-in total counts only in the total', async () => {
    const { popular } = await popularOf({
      DE: [
        medsl('DE', 'ALICE Q FIXTURE', 600),
        medsl('DE', 'BRUNO R SAMPLE', 400),
        medsl('DE', 'UNDERVOTES', 75),
        medsl('DE', 'OVERVOTES', 5),
        medsl('DE', 'WRITEIN', 20),
      ],
    });
    const de = popular.get('DE');
    expect(de?.candidates.map((candidate) => candidate.name)).toEqual([
      'ALICE Q FIXTURE',
      'BRUNO R SAMPLE',
    ]);
    expect(de).toMatchObject({
      totalVotes: 1020,
      winnerVotes: 600,
      marginVotes: 200,
      sourceUrl: MEDSL_URL,
    });
    expect(de?.candidates[0]).toEqual({
      name: 'ALICE Q FIXTURE',
      party: 'democratic',
      votes: 600,
      winner: true,
    });
  });

  it('sums a candidate over precincts, skips rows of another contest and never makes a national row', async () => {
    const { popular, counts } = await popularOf({
      DE: [
        medsl('DE', 'ALICE Q FIXTURE', 300, { precinctKey: '10001||P1' }),
        medsl('DE', 'ALICE Q FIXTURE', 300, { precinctKey: '10001||P2' }),
        medsl('DE', 'BRUNO R SAMPLE', 450),
        medsl('DE', 'BRUNO R SAMPLE', 999, { stage: 'PRI' }),
        medsl('DE', 'FIXTURE SENATOR', 999, { dataverse: 'SENATE', office: 'US SENATE' }),
      ],
      ME: [medsl('ME', 'ALICE Q FIXTURE', 10), medsl('ME', 'BRUNO R SAMPLE', 10)],
    });
    expect(popular.get('DE')).toMatchObject({ totalVotes: 1050, winnerVotes: 600 });
    expect(counts.get('president_rows_skipped')).toBe(1);
    // A tie at the winning place gives the State no popular figures.
    expect(popular.has('ME')).toBe(false);
    expect(counts.get('president_skipped:tie')).toBe(1);
    expect([...popular.keys()]).toEqual(['DE']);
  });
});

describe('creditedCandidate', () => {
  it('credits the most votes statewide, and in a district State the votes beyond its districts', () => {
    const alice = { name: 'Alice Q. Fixture', votes: 3 };
    const bruno = { name: 'Bruno R. Sample', votes: 1 };
    expect(creditedCandidate([alice, bruno], 0)).toBe(alice);
    expect(creditedCandidate([alice, bruno], 2)).toBe(alice);
    expect(
      creditedCandidate(
        [
          { ...alice, votes: 2 },
          { ...bruno, votes: 2 },
        ],
        2,
      ),
    ).toBeNull();
    expect(
      creditedCandidate(
        [
          { ...alice, votes: 2 },
          { ...bruno, votes: 2 },
        ],
        0,
      ),
    ).toBeNull();
    expect(creditedCandidate([], 0)).toBeNull();
  });

  it('matches names on first and last name only', () => {
    expect(candidateKey('ALICE Q FIXTURE')).toBe(candidateKey('Alice Q. Fixture'));
    expect(candidateKey('ALICE FIXTURE JR')).toBe(candidateKey('Alice Fixture'));
    expect(candidateKey('ALICE Q FIXTURE')).not.toBe(candidateKey('Bruno R. Sample'));
  });
});

describe('electorContests', () => {
  it('gives each State its electors for both offices, and Maine its at-large two and two districts', () => {
    expect(registerApplies(register, 2024)).toBe(true);
    expect(registerApplies(register, 2020)).toBe(false);
    const { contests } = electorContests({
      year: 2024,
      register,
      archives: null,
      electionKeys: new Set(),
      now: NOW,
    });
    // 51 state units plus Maine's 2 and Nebraska's 3 district units, for each office.
    expect(contests).toHaveLength(112);
    const president = contests.filter((contest) => contest.office_key === PRESIDENT_SLUG);
    expect(president.reduce((sum, contest) => sum + contest.electoral_votes, 0)).toBe(538);
    expect(
      president
        .filter((contest) => contest.state === 'ME')
        .map((contest) => [contest.source_key, contest.unit, contest.electoral_votes]),
    ).toEqual([
      [`${PRESIDENT_SLUG}|2024-11-05|ME`, 'state', 2],
      [`${PRESIDENT_SLUG}|2024-11-05|ME-cd1`, 'cd:1', 1],
      [`${PRESIDENT_SLUG}|2024-11-05|ME-cd2`, 'cd:2', 1],
    ]);
    expect(president.find((contest) => contest.state === 'DE')?.field_meta).toEqual({
      electoral_votes: expect.objectContaining({ confidence: 'medium' }),
    });
  });

  it('the Archives and the register agreeing make the electors high', () => {
    const archives = archivesOf([stateResult('DE', 3, { 'Alice Q. Fixture': 3 }, {})]);
    const [de] = contestsFor(archives, ['DE']);
    const meta = de?.field_meta['electoral_votes'];
    expect(meta?.confidence).toBe('high');
    expect([meta?.source_url, meta?.second_source_url].sort()).toEqual(
      [ARCHIVES_URL, register.apportionment.source_url].sort(),
    );
  });
});

describe('joinElectoral', () => {
  it("the plurality winner equals the Archives' winner: no conflict", async () => {
    const { popular } = await popularOf({
      DE: [medsl('DE', 'ALICE Q FIXTURE', 600), medsl('DE', 'BRUNO R SAMPLE', 400)],
    });
    const archives = archivesOf([
      stateResult('DE', 3, { 'Alice Q. Fixture': 3 }, { 'Carla Example': 3 }),
    ]);
    const joined = join(popular, archives, ['DE']);
    expect(joined.conflicts).toEqual([]);
    expect(joined.outcomes.get('DE')).toBe('agree');
    const president = joined.rows.find((row) => row.office_key === PRESIDENT_SLUG);
    expect(president).toMatchObject({
      source_key: `${PRESIDENT_SLUG}|2024-11-05|DE`,
      election_key: null,
      unit: 'state',
      allocation: 'statewide',
      electoral_votes: 3,
      total_votes: 1000,
      winner_votes: 600,
      margin_votes: 200,
      certified: true,
      ballot_tracks: null,
      source_url: ARCHIVES_URL,
      candidates: [
        {
          name: 'ALICE Q FIXTURE',
          party: 'democratic',
          votes: 600,
          electoral_votes: 3,
          winner: true,
        },
        {
          name: 'BRUNO R SAMPLE',
          party: 'republican',
          votes: 400,
          electoral_votes: 0,
          winner: false,
        },
      ],
    });
    expect(president?.field_meta['candidates']).toMatchObject({ confidence: 'high' });
    expect(president?.field_meta['candidates']?.conflict).toBeUndefined();
    const vice = joined.rows.find((row) => row.office_key === VICE_PRESIDENT_SLUG);
    expect(vice).toMatchObject({
      total_votes: null,
      winner_votes: null,
      margin_votes: null,
      candidates: [
        { name: 'Carla Example', party: null, votes: null, electoral_votes: 3, winner: true },
      ],
    });
  });

  it('a mismatch keeps both values and gives one conflicts row', async () => {
    const { popular } = await popularOf({
      DE: [medsl('DE', 'ALICE Q FIXTURE', 600), medsl('DE', 'BRUNO R SAMPLE', 400)],
    });
    const archives = archivesOf([
      stateResult('DE', 3, { 'Bruno R. Sample': 3 }, { 'Dmitri Placeholder': 3 }),
    ]);
    const joined = join(popular, archives, ['DE']);
    const president = joined.rows.find((row) => row.office_key === PRESIDENT_SLUG);
    // The popular winner stays the winner; the electors stay with the Archives' candidate.
    expect(president?.candidates).toEqual([
      {
        name: 'ALICE Q FIXTURE',
        party: 'democratic',
        votes: 600,
        electoral_votes: 0,
        winner: true,
      },
      {
        name: 'BRUNO R SAMPLE',
        party: 'republican',
        votes: 400,
        electoral_votes: 3,
        winner: false,
      },
    ]);
    const meta = president?.field_meta['candidates'];
    expect(meta?.confidence).toBe('medium');
    expect(meta?.conflict).toHaveLength(1);
    expect([meta?.source_url, meta?.conflict?.[0]?.source_url].sort()).toEqual(
      [ARCHIVES_URL, MEDSL_URL].sort(),
    );
    expect(joined.outcomes.get('DE')).toBe('conflict');
    expect(joined.counts.get('elector_conflicts')).toBe(1);
    expect(joined.conflicts).toHaveLength(1);
    const [conflict] = joined.conflicts;
    expect(conflict).toMatchObject({
      table: 'elector_contests',
      row_key: `${PRESIDENT_SLUG}|2024-11-05|DE`,
      field: 'candidates',
    });
    expect([conflict?.chosen.value, conflict?.others[0]?.value].sort()).toEqual([
      'democratic',
      'republican',
    ]);
    // The report's schema names no elector_contests table yet: the row is refused there.
    expect(ConflictRowSchema.safeParse(conflict).success).toBe(false);
    expect(ConflictRowSchema.safeParse({ ...conflict, table: 'results' }).success).toBe(true);
  });

  it("Maine's district units get electoral votes and null popular figures", async () => {
    const { popular } = await popularOf({
      ME: [medsl('ME', 'ALICE Q FIXTURE', 500), medsl('ME', 'BRUNO R SAMPLE', 450)],
    });
    const archives = archivesOf([
      stateResult(
        'ME',
        4,
        { 'Alice Q. Fixture': 3, 'Bruno R. Sample': 1 },
        { 'Carla Example': 3, 'Dmitri Placeholder': 1 },
      ),
    ]);
    const joined = join(popular, archives, ['ME']);
    expect(joined.rows.map((row) => row.source_key)).toEqual([
      `${PRESIDENT_SLUG}|2024-11-05|ME`,
      `${PRESIDENT_SLUG}|2024-11-05|ME-cd1`,
      `${PRESIDENT_SLUG}|2024-11-05|ME-cd2`,
      `${VICE_PRESIDENT_SLUG}|2024-11-05|ME`,
      `${VICE_PRESIDENT_SLUG}|2024-11-05|ME-cd1`,
      `${VICE_PRESIDENT_SLUG}|2024-11-05|ME-cd2`,
    ]);
    for (const row of joined.rows.filter((r) => r.unit !== 'state')) {
      expect(row).toMatchObject({
        allocation: 'district',
        electoral_votes: 1,
        total_votes: null,
        winner_votes: null,
        margin_votes: null,
        candidates: null,
        source_url: ARCHIVES_URL,
      });
      expect(row.field_meta['electoral_votes']).toMatchObject({
        confidence: 'medium',
        rule_citation: 'Maine Revised Statutes, Title 21-A, Section 802',
      });
    }
    const atLarge = joined.rows.find(
      (row) => row.office_key === PRESIDENT_SLUG && row.unit === 'state',
    );
    expect(atLarge).toMatchObject({ electoral_votes: 2, allocation: 'district', total_votes: 950 });
    // The State's votes as the Archives table gives them; the at-large two agree with the popular winner.
    expect(atLarge?.candidates?.map((c) => [c.name, c.electoral_votes, c.winner])).toEqual([
      ['ALICE Q FIXTURE', 3, true],
      ['BRUNO R SAMPLE', 1, false],
    ]);
    expect(joined.outcomes.get('ME')).toBe('agree');
    expect(joined.conflicts).toEqual([]);
  });

  it('keeps an Archives candidate no popular row matches, counted, with votes null', async () => {
    const { popular } = await popularOf({
      DE: [medsl('DE', 'ALICE Q FIXTURE', 600), medsl('DE', 'BRUNO R SAMPLE', 400)],
    });
    const archives = archivesOf([
      stateResult('DE', 3, { 'Alice Q. Fixture': 2, 'Erin Faithless': 1 }, { 'Carla Example': 3 }),
    ]);
    const joined = join(popular, archives, ['DE']);
    const president = joined.rows.find((row) => row.office_key === PRESIDENT_SLUG);
    expect(president?.candidates?.at(-1)).toEqual({
      name: 'Erin Faithless',
      party: null,
      votes: null,
      electoral_votes: 1,
      winner: false,
    });
    expect(joined.counts.get('president_rows_unmatched')).toBe(1);
    expect(joined.outcomes.get('DE')).toBe('agree');
  });

  it('a State with no Archives row has electoral votes null; one with neither source is left out', async () => {
    const { popular } = await popularOf({
      DE: [medsl('DE', 'ALICE Q FIXTURE', 600), medsl('DE', 'BRUNO R SAMPLE', 400)],
    });
    const joined = join(popular, null, ['DE', 'MD']);
    expect(joined.rows.map((row) => row.source_key)).toEqual([`${PRESIDENT_SLUG}|2024-11-05|DE`]);
    expect(joined.rows[0]).toMatchObject({
      source_url: MEDSL_URL,
      total_votes: 1000,
    });
    expect(joined.rows[0]?.candidates?.map((c) => c.electoral_votes)).toEqual([null, null]);
    expect(joined.rows[0]?.field_meta['candidates']).toMatchObject({
      confidence: 'medium',
      source_url: MEDSL_URL,
    });
    expect(joined.outcomes.get('DE')).toBe('unchecked');
    const summary = electorYearSummary(2024, joined.rows, joined.outcomes);
    expect(summary).toEqual({
      year: 2024,
      popular: ['DE'],
      electoral: [],
      agreeing: [],
      conflicting: [],
    });
  });
});
