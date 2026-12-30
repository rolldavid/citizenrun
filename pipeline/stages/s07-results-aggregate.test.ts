import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { looksPersonal, nobodyElseRan, soleRunOf } from '@citizenrun/shared';
import type { BResult, ElectionKind, TurnoutClass } from '@citizenrun/shared';
import { classifyTurnout } from '@citizenrun/rules';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadParties } from '../lib/data-files.ts';
import type { PartiesFile } from '../lib/data-files.ts';
import { normaliseParty } from '../lib/party.ts';
import { readMedslRows } from '../sources/medsl.ts';
import type { MedslRow } from '../sources/medsl.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import {
  ContestTally,
  ModeCheck,
  PRECINCT_FILE_COMPLETE_MIN_PCT,
  StateFileFederalAccumulator,
  assessStateFileCompleteness,
  buildContestResult,
  buildResult,
  dropDuplicateContests,
  dropSpecialsWonByRegularWinner,
  markIncompleteFileContests,
  medslCandidateParty,
  medslKind,
  modeOutcome,
  nameRole,
  retentionResult,
} from './s07-results-aggregate.ts';
import type { BuiltContest, ContestInput, RetentionRule } from './s07-results-aggregate.ts';
import { concurrentTopOffice, emptyDateOffices } from './s07-results-map.ts';
import { scanPrecincts } from './s07-results.ts';

const FIXTURES = join(import.meta.dirname, '..', '__fixtures__', 's07');
const CHECKED_AT = '2026-11-29T12:00:00.000Z';
const X: {
  turnoutClass: TurnoutClass;
  sourceUrl: string;
  checkedAt: string;
  electionKeys: ReadonlySet<string>;
} = {
  turnoutClass: 'presidential_general',
  sourceUrl: 'https://doi.org/10.7910/DVN/NYTPDU',
  checkedAt: CHECKED_AT,
  electionKeys: new Set<string>(),
};

let parties: PartiesFile;

beforeAll(async () => {
  parties = await loadParties();
});

function linesOf(text: string): AsyncIterable<string> {
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return (async function* () {
    await Promise.resolve();
    yield* lines;
  })();
}

async function rowsOf(text: string, state: string): Promise<MedslRow[]> {
  const out: MedslRow[] = [];
  for await (const item of readMedslRows(linesOf(text), state)) {
    if (!('skip' in item)) out.push(item);
  }
  return out;
}

async function excerpt(name: string): Promise<string> {
  return Buffer.from((await readSavedSample(join(FIXTURES, name))).bytes).toString('utf8');
}

function partyOf(label: string): string | null {
  return label === '' || label === 'OTHER' ? null : normaliseParty(label, parties);
}

/** A tally of rows as the stage builds it. */
function tallyOf(
  rows: readonly MedslRow[],
  slug: string,
  opts: { kind?: ElectionKind; party?: string | null } = {},
): ContestTally {
  const [first] = rows;
  const tally = new ContestTally(
    slug,
    first?.date ?? '2024-11-05',
    opts.kind ?? 'general',
    opts.party ?? null,
  );
  for (const row of rows) {
    tally.add({
      candidate: row.candidate,
      votes: row.votes,
      writein: row.writein,
      magnitude: row.magnitude,
      party: medslCandidateParty(row, parties),
    });
  }
  return tally;
}

function built(c: ContestInput, x: Partial<typeof X> = {}): BResult {
  const result = buildResult(c, { ...X, ...x });
  if (!('row' in result)) throw new Error(`skipped: ${result.skip}`);
  return result.row;
}

/** A contest of fixture candidates: name -> votes, with options. */
function contest(
  votes: Readonly<Record<string, number>>,
  opts: Partial<ContestInput> & { writeins?: readonly string[] } = {},
): ContestInput {
  const candidates = new Map(
    Object.entries(votes).map(([name, v]) => [
      name,
      { votes: v, party: null, writein: opts.writeins?.includes(name) ?? false },
    ]),
  );
  return {
    slug: 'zz-fixture-office',
    date: '2024-11-05',
    kind: 'general',
    party: null,
    magnitudes: [1],
    candidates,
    aggregateWriteinVotes: 0,
    ...opts,
  };
}

describe('the saved excerpts', () => {
  it('the saved House excerpt aggregates to the hand-computed totals', async () => {
    const rows = await rowsOf(await excerpt('medsl-2024-nc-house-excerpt.csv'), 'NC');
    const row = built(tallyOf(rows, 'nc-us-representative-district-12').input());
    expect(row).toMatchObject({
      source_key: 'nc-us-representative-district-12|2024-11-05|general|',
      total_votes: 350767,
      winner_votes: 259636,
      margin_votes: 168505,
      contested: true,
      certified: true,
      party: null,
    });
    expect(row.candidates).toEqual([
      { name: 'ALMA S ADAMS', party: 'democratic', votes: 259636, winner: true },
      { name: 'ADDUL ALI', party: 'republican', votes: 91131, winner: false },
    ]);
  });

  it('a two-seat district gives the second-highest total as winner_votes', async () => {
    const rows = await rowsOf(await excerpt('medsl-2024-az-state-house-excerpt.csv'), 'AZ');
    const row = built(tallyOf(rows, 'az-state-representative-district-17').input());
    expect(row).toMatchObject({
      total_votes: 17441,
      winner_votes: 5964,
      margin_votes: 721,
      contested: true,
    });
    expect(row.candidates).toEqual([
      { name: 'RACHEL JONES', party: null, votes: 6206, winner: true },
      { name: 'CORY MCGARR', party: null, votes: 5964, winner: true },
      { name: 'KEVIN VOLK', party: null, votes: 5243, winner: false },
    ]);
  });

  it('no output row holds a street address pattern', async () => {
    const zz = await readFile(join(FIXTURES, 'zz-medsl.fixtures.csv'), 'utf8');
    const groups = new Map<string, MedslRow[]>();
    for (const row of await rowsOf(zz, 'ZZ')) {
      const key = `${row.dataverse}|${row.office}|${row.district}|${row.stage}|${String(row.special)}|${row.date}`;
      groups.set(key, [...(groups.get(key) ?? []), row]);
    }
    const contests = [
      await rowsOf(await excerpt('medsl-2024-nc-house-excerpt.csv'), 'NC'),
      await rowsOf(await excerpt('medsl-2024-az-state-house-excerpt.csv'), 'AZ'),
      ...groups.values(),
    ];
    const strings: string[] = [];
    contests.forEach((rows, i) => {
      const result = buildResult(tallyOf(rows, `zz-fixture-office-${String(i + 1)}`).input(), X);
      if ('row' in result) {
        strings.push(...JSON.stringify(result.row).split('"'));
      }
    });
    expect(strings.length).toBeGreaterThan(50);
    expect(strings.filter((value) => looksPersonal(value))).toEqual([]);
  });
});

describe('values', () => {
  it('under votes are not counted and an aggregate write-in is counted but never a candidate', async () => {
    const zz = await readFile(join(FIXTURES, 'zz-medsl.fixtures.csv'), 'utf8');
    const rows = (await rowsOf(zz, 'ZZ')).filter((row) => row.district === '004');
    const row = built(tallyOf(rows, 'zz-state-representative-district-4').input());
    // 500 + 300 + 400 + 10 named, 20 in the aggregate write-in row; the 50 under votes are not counted.
    expect(row.total_votes).toBe(1230);
    expect(row.candidates?.map((c) => c.name)).not.toContain('WRITEIN');
    expect(row.candidates?.map((c) => c.name)).not.toContain('UNDERVOTES');
  });

  it('BLANKS and TOTAL VOTES CAST rows are never a candidate and never a winner', () => {
    // Vermont's 2024 file writes both as candidate rows; TOTAL VOTES CAST outnumbers every candidate.
    const tally = new ContestTally('zz-fixture-office', '2024-11-05', 'general', null);
    for (const [candidate, votes] of [
      ['Fixture Alpha', 600],
      ['Fixture Bravo', 300],
      ['BLANKS', 100],
      ['Total Votes Cast', 1000],
    ] as const) {
      tally.add({ candidate, votes, writein: false, magnitude: 1, party: null });
    }
    const row = built(tally.input());
    expect(row.total_votes).toBe(900);
    expect(row.candidates).toEqual([
      { name: 'Fixture Alpha', party: null, votes: 600, winner: true },
      { name: 'Fixture Bravo', party: null, votes: 300, winner: false },
    ]);
  });

  it.each([
    // The rows the state files write as candidates, with a winner's or runner-up's count.
    ['TOTAL BALLOTS CAST', 1000],
    ['Total Ballots Cast', 1000],
    ['CONTEST TOTAL', 1000],
    ['CONTEST TOTALS', 50],
    ['CAST VOTES', 0],
    ['NOT ASSIGNED', 10],
    ['BLANK BALLOTS', 0],
    ['BLANK/VOID', 10],
    ['UNDERVOTES-VOIDS', 10],
    ['NO CANDIDATE', 0],
    ['NONE OF THESE CANDIDATES', 20],
    ['PUBLIC COUNTER', 800],
    ['ABSENTEE / MILITARY', 40],
    ['AFFIDAVIT', 10],
    ['FEDERAL', 5],
    ['SPECIAL VOTES', 1],
    ['MANUALLY COUNTED EMERGENCY', 1],
    ['', 10],
    ['   ', 10],
  ] as const)('%s is never a candidate and never counted', (marker, votes) => {
    const tally = new ContestTally('zz-fixture-office', '2024-11-05', 'general', null);
    for (const [candidate, v] of [
      ['Fixture Alpha', 600],
      [marker, votes],
      ['Fixture Bravo', 300],
    ] as const) {
      tally.add({ candidate, votes: v, writein: false, magnitude: 1, party: null });
    }
    const row = built(tally.input());
    expect(row).toMatchObject({
      total_votes: 900,
      winner_votes: 600,
      margin_votes: 300,
      contested: true,
    });
    expect(row.candidates?.map((c) => [c.name, c.winner])).toEqual([
      ['Fixture Alpha', true],
      ['Fixture Bravo', false],
    ]);
  });

  it('an unopposed winner with a BLANK BALLOTS row is uncontested', () => {
    const tally = new ContestTally('zz-fixture-office', '2024-11-05', 'general', null);
    tally.add({
      candidate: 'Fixture Alpha',
      votes: 600,
      writein: false,
      magnitude: 1,
      party: null,
    });
    tally.add({ candidate: 'BLANK BALLOTS', votes: 0, writein: false, magnitude: 1, party: null });
    expect(built(tally.input())).toMatchObject({
      contested: false,
      margin_votes: null,
      total_votes: 600,
    });
  });

  it.each(['WRITE IN VOTES', 'OTHERS', 'All Others', 'MISC'])(
    '%s counts only in total_votes',
    (writein) => {
      const tally = new ContestTally('zz-fixture-office', '2024-11-05', 'general', null);
      for (const [candidate, v] of [
        ['Fixture Alpha', 600],
        ['Fixture Bravo', 300],
        [writein, 20],
      ] as const) {
        tally.add({ candidate, votes: v, writein: false, magnitude: 1, party: null });
      }
      const row = built(tally.input());
      expect(row.total_votes).toBe(920);
      expect(row.candidates?.map((c) => c.name)).toEqual(['Fixture Alpha', 'Fixture Bravo']);
    },
  );

  it('a count line no list names skips the contest', () => {
    for (const name of [
      'GRAND TOTAL',
      'Provisional Ballots',
      'REJECTED BALLOTS',
      'Overvotes Cast',
    ]) {
      expect(buildResult(contest({ [name]: 1000, 'Fixture A': 600, 'Fixture B': 400 }), X)).toEqual(
        { skip: 'marker' },
      );
    }
    // Names that only hold a marker's letters stay candidates.
    const row = built(contest({ 'Fixture Blankenburg': 600, 'Fixture Underwood': 400 }));
    expect(row.candidates?.map((c) => c.name)).toEqual([
      'Fixture Blankenburg',
      'Fixture Underwood',
    ]);
  });

  it('a write-in who wins is listed and one who loses is not', async () => {
    const zz = await readFile(join(FIXTURES, 'zz-medsl.fixtures.csv'), 'utf8');
    const rows = (await rowsOf(zz, 'ZZ')).filter((row) => row.district === '004');
    const row = built(tallyOf(rows, 'zz-state-representative-district-4').input());
    expect(row.candidates).toEqual([
      { name: 'Fixture Papa', party: 'democratic', votes: 500, winner: true },
      { name: 'Fixture Romeo', party: 'working_families', votes: 400, winner: true },
      { name: 'Fixture Quebec', party: 'republican', votes: 300, winner: false },
    ]);
    expect(row).toMatchObject({ winner_votes: 400, margin_votes: 100, contested: false });
  });

  it('a tie at the last winning place skips the contest', () => {
    expect(buildResult(contest({ 'Fixture November': 250, 'Fixture Oscar': 250 }), X)).toEqual({
      skip: 'tie',
    });
    // A tie below the last winning place decides nothing and is kept.
    const row = built(contest({ 'Fixture A': 300, 'Fixture B': 100, 'Fixture C': 100 }));
    expect(row).toMatchObject({ winner_votes: 300, margin_votes: 200 });
    expect(row.candidates?.map((c) => c.name)).toEqual(['Fixture A', 'Fixture B', 'Fixture C']);
  });

  it('differing magnitudes skip the contest', () => {
    const votes = { 'Fixture A': 3, 'Fixture B': 1 };
    expect(buildResult(contest(votes, { magnitudes: [1, 2] }), X)).toEqual({ skip: 'magnitude' });
    expect(buildResult(contest(votes, { magnitudes: [null] }), X)).toEqual({ skip: 'magnitude' });
    expect(buildResult(contest(votes, { magnitudes: [] }), X)).toEqual({ skip: 'magnitude' });
  });

  it('a candidate whose rows carry two parties gets none', () => {
    const tally = new ContestTally('zz-fixture-office', '2024-11-05', 'general', null);
    tally.add({
      candidate: 'Fixture A',
      votes: 2,
      writein: false,
      magnitude: 1,
      party: 'democratic',
    });
    tally.add({
      candidate: 'Fixture A',
      votes: 3,
      writein: false,
      magnitude: 1,
      party: 'working_families',
    });
    tally.add({ candidate: 'Fixture B', votes: 1, writein: false, magnitude: 1, party: null });
    tally.add({
      candidate: 'Fixture B',
      votes: 1,
      writein: false,
      magnitude: 1,
      party: 'republican',
    });
    expect(built(tally.input()).candidates).toEqual([
      { name: 'Fixture A', party: null, votes: 5, winner: true },
      { name: 'Fixture B', party: 'republican', votes: 2, winner: false },
    ]);
  });
});

describe('kinds, parties and turnout', () => {
  it('a primary contest carries its normalised party and a general carries none', () => {
    const primary = built(
      contest(
        { 'Fixture Sierra': 120, 'Fixture Tango': 80 },
        { kind: 'primary', party: partyOf('DEMOCRAT'), date: '2024-03-05' },
      ),
      { turnoutClass: 'primary' },
    );
    expect(primary).toMatchObject({
      source_key: 'zz-fixture-office|2024-03-05|primary|democratic',
      party: 'democratic',
      kind: 'primary',
    });
    const general = built(contest({ 'Fixture Sierra': 120, 'Fixture Tango': 80 }));
    expect(general).toMatchObject({
      source_key: 'zz-fixture-office|2024-11-05|general|',
      party: null,
    });
  });

  it('RUNOFF is general_runoff and a special is special whatever its stage', () => {
    expect(medslKind('RUNOFF', false)).toBe('general_runoff');
    expect(medslKind('GEN', false)).toBe('general');
    expect(medslKind('PRI', false)).toBe('primary');
    expect(medslKind('PRI', true)).toBe('special');
    expect(medslKind('RUNOFF', true)).toBe('special');
    expect(medslKind('RECOUNT', false)).toBeNull();
  });

  it('turnout class comes from classifyTurnout with the concurrent office', () => {
    const seen = emptyDateOffices();
    seen.federal = true;
    const turnout = (date: string, kind: ElectionKind) =>
      classifyTurnout({
        date,
        state: 'ZZ',
        kind,
        party: null,
        concurrentTopOffice: concurrentTopOffice(seen),
      });
    expect(turnout('2018-11-06', 'general')).toBe('midterm_general');
    expect(turnout('2018-11-06', 'special')).toBe('standalone_local');
    expect(turnout('2018-12-04', 'general_runoff')).toBe('runoff');
    const row = built(contest({ 'Fixture A': 3, 'Fixture B': 1 }, { date: '2018-11-06' }), {
      turnoutClass: turnout('2018-11-06', 'general'),
    });
    expect(row.turnout_class).toBe('midterm_general');
  });

  it('election_key is set only when the elections file holds the key', () => {
    const c = contest({ 'Fixture A': 3, 'Fixture B': 1 });
    expect(built(c).election_key).toBeNull();
    expect(
      built(c, { electionKeys: new Set(['zz-fixture-office|2024-11-05|general|']) }).election_key,
    ).toBe('zz-fixture-office|2024-11-05|general|');
  });
});

describe('dropping contests', () => {
  const SENATE = new Set(['zz-us-senator-class-1', 'zz-us-senator-class-2']);
  const origin = {
    year: 2024,
    dataverse: 'SENATE',
    office: 'US SENATE',
    district: 'STATEWIDE',
    rows: 2,
  };

  function senate(
    slug: string,
    kind: ElectionKind,
    winner: string,
    date = '2024-11-05',
  ): BuiltContest {
    return {
      row: built(contest({ [winner]: 700, 'Fixture Runner Up': 300 }, { slug, kind, date }), {
        turnoutClass: kind === 'special' ? 'standalone_local' : 'presidential_general',
      }),
      origin: { ...origin, rows: kind === 'special' ? 2 : 3 },
    };
  }

  it("a special Senate contest won by the regular contest's winner is unmatched", () => {
    const regular = senate('zz-us-senator-class-1', 'general', 'Fixture Senator One');
    const special = senate('zz-us-senator-class-2', 'special', 'Fixture Senator One');
    const out = dropSpecialsWonByRegularWinner([regular, special], SENATE);
    expect(out.kept).toEqual([regular]);
    expect(out.unmatched).toEqual([special]);

    const other = senate('zz-us-senator-class-2', 'special', 'Fixture Senator Two');
    expect(dropSpecialsWonByRegularWinner([regular, other], SENATE)).toEqual({
      kept: [regular, other],
      unmatched: [],
    });

    const otherDate = senate(
      'zz-us-senator-class-2',
      'special',
      'Fixture Senator One',
      '2024-12-03',
    );
    expect(dropSpecialsWonByRegularWinner([regular, otherDate], SENATE).unmatched).toEqual([]);

    // A regular contest skipped as a tie has no winners, so it drops no special.
    const tied = buildResult(
      contest(
        { 'Fixture Senator One': 500, 'Fixture Runner Up': 500 },
        { slug: 'zz-us-senator-class-1' },
      ),
      X,
    );
    expect(tied).toEqual({ skip: 'tie' });
    expect(dropSpecialsWonByRegularWinner([special], SENATE)).toEqual({
      kept: [special],
      unmatched: [],
    });
  });

  it('a duplicated source key drops both contests', () => {
    const one = senate('zz-us-senator-class-1', 'general', 'Fixture Alpha');
    const two = senate('zz-us-senator-class-1', 'general', 'Fixture Beta');
    const three = senate('zz-us-senator-class-2', 'general', 'Fixture Gamma');
    expect(dropDuplicateContests([one, two, three])).toEqual({ kept: [three], dropped: 2 });
  });

  it('a candidate name with a street address skips the contest', () => {
    expect(buildResult(contest({ 'Fixture 12 Main Street': 5, 'Fixture B': 1 }), X)).toEqual({
      skip: 'personal_pattern',
    });
  });
});

describe('retention results', () => {
  const SIXTY_AT_LEAST: RetentionRule = { threshold_pct: 60, comparison: 'at_least' };
  const JUDGE = 'zz-fixture-state-associate-trial-judge-fixture-east-counties';

  /** A retention contest of the fixture judge, its rows tallied as the stage tallies them. */
  function question(rows: readonly (readonly [candidate: string, votes: number])[]): ContestInput {
    const tally = new ContestTally(JUDGE, '2028-11-07', 'retention', null);
    for (const [candidate, votes] of rows) {
      tally.add({ candidate, votes, writein: false, magnitude: 1, party: null });
    }
    return tally.input();
  }

  function retained(c: ContestInput, rule: RetentionRule | null): BResult {
    const result = retentionResult(c, rule, X);
    if (!('row' in result)) throw new Error(`skipped: ${result.skip}`);
    return result.row;
  }

  it('YES 600 and NO 400 against 60 at least retain the judge', () => {
    const row = retained(
      question([
        ['YES', 600],
        ['NO', 400],
      ]),
      SIXTY_AT_LEAST,
    );
    expect(row).toEqual({
      source_key: `${JUDGE}|2028-11-07|retention|`,
      office_key: JUDGE,
      election_key: null,
      election_date: '2028-11-07',
      kind: 'retention',
      party: null,
      turnout_class: 'presidential_general',
      total_votes: 1000,
      winner_votes: null,
      margin_votes: null,
      contested: null,
      candidates: null,
      certified: true,
      source_url: X.sourceUrl,
      checked_at: CHECKED_AT,
      yes_votes: 600,
      no_votes: 400,
      retained: true,
      takes_office_on: null,
      takes_office_basis: null,
    });
  });

  it('YES 599 and NO 401 against 60 at least do not', () => {
    const row = retained(
      question([
        ['YES', 599],
        ['NO', 401],
      ]),
      SIXTY_AT_LEAST,
    );
    expect([row.yes_votes, row.no_votes, row.total_votes, row.retained]).toEqual([
      599,
      401,
      1000,
      false,
    ]);
  });

  it('with no rule more than half retains: YES 501 and NO 499 do, 500 and 500 do not', () => {
    const half = (yes: number, no: number) =>
      retained(
        question([
          ['YES', yes],
          ['NO', no],
        ]),
        null,
      ).retained;
    expect(half(501, 499)).toBe(true);
    expect(half(500, 500)).toBe(false);
  });

  it('more_than needs a yes share above the threshold, not at it', () => {
    const rule: RetentionRule = { threshold_pct: 60, comparison: 'more_than' };
    const at = (yes: number, no: number) =>
      retained(
        question([
          ['YES', yes],
          ['NO', no],
        ]),
        rule,
      ).retained;
    expect(at(600, 400)).toBe(false);
    expect(at(601, 399)).toBe(true);
  });

  it('a third candidate is retention_shape', () => {
    const c = question([
      ['YES', 600],
      ['NO', 400],
      ['FIXTURE CHALLENGER', 10],
    ]);
    expect(retentionResult(c, SIXTY_AT_LEAST, X)).toEqual({ skip: 'retention_shape' });
  });

  it('two yes labels, or a named judge with a yes, are retention_shape', () => {
    expect(
      retentionResult(
        question([
          ['YES', 600],
          ['FOR', 400],
        ]),
        null,
        X,
      ),
    ).toEqual({ skip: 'retention_shape' });
    expect(
      retentionResult(
        question([
          ['YES', 600],
          ['FIXTURE JUDGE', 400],
        ]),
        null,
        X,
      ),
    ).toEqual({ skip: 'retention_shape' });
  });

  it('FOR and AGAINST, and Retain and Not Retain in any case, read as yes and no', () => {
    const forAgainst = retained(
      question([
        ['FOR', 700],
        ['AGAINST', 300],
      ]),
      SIXTY_AT_LEAST,
    );
    expect([forAgainst.yes_votes, forAgainst.no_votes, forAgainst.retained]).toEqual([
      700,
      300,
      true,
    ]);
    const retainWords = retained(
      question([
        ['Not  Retain', 450],
        ['retain', 550],
      ]),
      SIXTY_AT_LEAST,
    );
    expect([retainWords.yes_votes, retainWords.no_votes, retainWords.retained]).toEqual([
      550,
      450,
      false,
    ]);
  });

  it('under-vote and over-vote rows are no candidate and count nowhere', () => {
    const row = retained(
      question([
        ['YES', 600],
        ['UNDERVOTES', 75],
        ['NO', 400],
        ['OVERVOTES', 3],
      ]),
      SIXTY_AT_LEAST,
    );
    expect([row.total_votes, row.retained]).toEqual([1000, true]);
  });

  it('a question nobody answered has no retained value', () => {
    const row = retained(
      question([
        ['YES', 0],
        ['NO', 0],
      ]),
      SIXTY_AT_LEAST,
    );
    expect([row.total_votes, row.retained]).toEqual([0, null]);
  });

  it('the row takes its election key when the bundle has the retention election', () => {
    const key = `${JUDGE}|2028-11-07|retention|`;
    const row = retentionResult(
      question([
        ['YES', 600],
        ['NO', 400],
      ]),
      SIXTY_AT_LEAST,
      { ...X, electionKeys: new Set([key]) },
    );
    expect('row' in row ? row.row.election_key : null).toBe(key);
  });

  it('buildContestResult sends a retention contest to retentionResult and any other to buildResult', () => {
    const yesNo = question([
      ['YES', 600],
      ['NO', 400],
    ]);
    expect(buildContestResult(yesNo, SIXTY_AT_LEAST, X)).toEqual(
      retentionResult(yesNo, SIXTY_AT_LEAST, X),
    );
    const general = contest({ 'Fixture A': 10, 'Fixture B': 5 });
    const row = buildContestResult(general, SIXTY_AT_LEAST, X);
    expect(row).toEqual(buildResult(general, X));
    expect('row' in row ? [row.row.yes_votes, row.row.no_votes, row.row.retained] : null).toEqual([
      null,
      null,
      null,
    ]);
  });
});

describe('the candidate party', () => {
  const MEDSL_FIXTURES = join(import.meta.dirname, '..', 'sources', '__fixtures__', 'medsl');

  it('party_detailed beats party_simplified', () => {
    expect(
      medslCandidateParty({ partyDetailed: 'WORKING FAMILIES', partySimplified: 'OTHER' }, parties),
    ).toBe('working_families');
    expect(
      medslCandidateParty(
        { partyDetailed: 'CONSTITUTION', partySimplified: 'REPUBLICAN' },
        parties,
      ),
    ).toBe('constitution');
  });

  it('OTHER alone gives null', () => {
    expect(
      medslCandidateParty({ partyDetailed: '', partySimplified: 'OTHER' }, parties),
    ).toBeNull();
    expect(
      medslCandidateParty({ partyDetailed: null, partySimplified: 'OTHER' }, parties),
    ).toBeNull();
    expect(
      medslCandidateParty({ partyDetailed: 'OTHER', partySimplified: 'OTHER' }, parties),
    ).toBeNull();
    expect(medslCandidateParty({ partyDetailed: null, partySimplified: '' }, parties)).toBeNull();
  });

  it('LIBERTARIAN gives libertarian', () => {
    expect(
      medslCandidateParty(
        { partyDetailed: 'LIBERTARIAN', partySimplified: 'LIBERTARIAN' },
        parties,
      ),
    ).toBe('libertarian');
    expect(
      medslCandidateParty({ partyDetailed: null, partySimplified: 'LIBERTARIAN' }, parties),
    ).toBe('libertarian');
  });

  it('an empty party_detailed falls back to party_simplified and NONPARTISAN gives null', () => {
    expect(medslCandidateParty({ partyDetailed: '', partySimplified: 'REPUBLICAN' }, parties)).toBe(
      'republican',
    );
    expect(
      medslCandidateParty(
        { partyDetailed: 'NONPARTISAN', partySimplified: 'NONPARTISAN' },
        parties,
      ),
    ).toBeNull();
  });

  it('a fusion label of several party lines gives null, never a joined key', () => {
    expect(
      medslCandidateParty(
        { partyDetailed: 'DEMOCRAT / WORKING FAMILIES', partySimplified: 'DEMOCRAT' },
        parties,
      ),
    ).toBeNull();
  });

  it('a contest of the fixture file lists each candidate with the exact party', async () => {
    const text = await readFile(join(MEDSL_FIXTURES, 'zz-party-detailed.fixtures.csv'), 'utf8');
    const row = built(tallyOf(await rowsOf(text, 'ZZ'), 'zz-state-senator-district-7').input());
    expect(row.candidates?.map((c) => [c.name, c.party])).toEqual([
      ['Fixture Hotel', 'working_families'],
      ['Fixture India', 'libertarian'],
      ['Fixture Juliet', null],
      ['Fixture Kilo', null],
      ['Fixture Lima', 'republican'],
    ]);
  });

  it('an older file without party_detailed keeps party_simplified, OTHER still null', async () => {
    const text = await readFile(join(MEDSL_FIXTURES, 'zz-2018-layout.fixtures.csv'), 'utf8');
    const row = built(tallyOf(await rowsOf(text, 'ZZ'), 'zz-state-senator-district-7').input());
    expect(row.candidates?.map((c) => [c.name, c.party])).toEqual([
      ['Fixture Hotel', null],
      ['Fixture India', 'libertarian'],
    ]);
  });

  it('the saved 2022 excerpt names the minor parties party_simplified folds into OTHER', async () => {
    const rows = await rowsOf(await excerpt('medsl-2022-nj-house-1-excerpt.csv'), 'NJ');
    const byName = new Map(
      rows.map((r) => [r.candidate, medslCandidateParty(r, parties)] as const),
    );
    expect(Object.fromEntries(byName)).toEqual({
      'DONALD W NORCROSS': 'democratic',
      'CLAIRE GUSTAFSON': 'republican',
      'PATRICIA KLINE': 'for_the_people',
      'ISAIAH FLETCHER': 'libertarian',
      'ALLEN J CANNON': 'cannon_fire',
    });
  });
});

describe('modes', () => {
  const header =
    'year,stage,special,state_po,office,district,candidate,party_simplified,writein,votes,magnitude,date,dataverse,mode,county_fips,jurisdiction_fips,precinct';
  /** One ZZ row of a 2024 general contest in county 99001. */
  const zz = (office: string, candidate: string, votes: number, precinct: string, mode: string) =>
    `2024,GEN,FALSE,ZZ,${office},STATEWIDE,${candidate},,FALSE,${String(votes)},1,2024-11-05,STATE,${mode},99001,99001,${precinct}`;

  /** Each contest's counted votes by candidate, and the scan's mode judgement, as the stage reads them. */
  async function read(lines: readonly string[]) {
    const text = `${[header, ...lines].join('\n')}\n`;
    const scan = await scanPrecincts(linesOf(text), 'ZZ');
    const votes: Record<string, Record<string, number>> = {};
    const skipped: Record<string, number> = {};
    for (const row of await rowsOf(text, 'ZZ')) {
      const verdict = scan.verdict(row);
      if (verdict !== 'count') {
        skipped[verdict] = (skipped[verdict] ?? 0) + 1;
        continue;
      }
      const contest = (votes[row.office] ??= {});
      contest[row.candidate] = (contest[row.candidate] ?? 0) + row.votes;
    }
    return { votes, skipped, modes: scan.modes };
  }

  it('a partial mode breakdown keeps the total', async () => {
    const { votes, skipped, modes } = await read([
      zz('GOVERNOR', 'Fixture Alpha', 100, 'P1', 'TOTAL'),
      zz('GOVERNOR', 'Fixture Alpha', 60, 'P1', 'ELECTION DAY'),
      zz('GOVERNOR', 'Fixture Alpha', 30, 'P1', 'ABSENTEE'),
    ]);
    expect(votes).toEqual({ GOVERNOR: { 'Fixture Alpha': 100 } });
    expect(skipped).toEqual({ mode_breakdown: 2 });
    expect(modes.partial).toBe(1);
    expect(modes.conflicts).toEqual([]);
  });

  it('modes above the total skip the contest only', async () => {
    const { votes, skipped, modes } = await read([
      zz('GOVERNOR', 'Fixture Alpha', 100, 'P1', 'TOTAL'),
      zz('GOVERNOR', 'Fixture Alpha', 70, 'P1', 'ELECTION DAY'),
      zz('GOVERNOR', 'Fixture Alpha', 40, 'P1', 'ABSENTEE'),
      // Another precinct and candidate of the same contest: skipped with it.
      zz('GOVERNOR', 'Fixture Beta', 50, 'P2', 'TOTAL'),
      // Another contest of the year: kept.
      zz('STATE AUDITOR', 'Fixture Gamma', 80, 'P1', 'TOTAL'),
      zz('STATE AUDITOR', 'Fixture Gamma', 80, 'P1', 'ELECTION DAY'),
    ]);
    expect(votes).toEqual({ 'STATE AUDITOR': { 'Fixture Gamma': 80 } });
    expect(skipped).toEqual({ mode_conflict: 4, mode_breakdown: 1 });
    expect(modes.conflicts).toEqual([
      {
        contest: 'STATE|GOVERNOR|STATEWIDE|GEN|false|2024-11-05',
        precinct: '99001|99001|P1',
        total: 100,
        modes: 110,
      },
    ]);
    expect(modes.skippedContests).toBe(1);
    // The auditor's ELECTION DAY row equals its TOTAL: a partial breakdown.
    expect(modes.partial).toBe(1);
  });

  it('the rule compares the sum of the other modes with the TOTAL', () => {
    expect(modeOutcome({ total: 100, other: 90 })).toBe('mode_partial');
    expect(modeOutcome({ total: 100, other: 100 })).toBe('mode_partial');
    expect(modeOutcome({ total: 100, other: 101 })).toBe('mode_conflict');
    expect(modeOutcome({ total: 100, other: null })).toBe('one_mode');
    expect(modeOutcome({ total: null, other: 7 })).toBe('one_mode');
    const check = new ModeCheck();
    expect(check.judge('c1', 'p1', { total: 5, other: 9 })).toBe('mode_conflict');
    expect(check.judge('c1', 'p2', { total: 5, other: 9 })).toBe('mode_conflict');
    expect(check.judge('c2', 'p1', { total: 5, other: 5 })).toBe('mode_partial');
    expect([check.skips('c1'), check.skips('c2'), check.skippedContests, check.partial]).toEqual([
      true,
      false,
      1,
      1,
    ]);
  });

  it('classifies vote-line labels as non_vote or aggregate_writein while preserving existing markers and real names', () => {
    expect(nameRole('Contest Total')).toBe('non_vote');
    expect(nameRole('Affidavit')).toBe('non_vote');
    expect(nameRole('Rejected write-ins')).toBe('non_vote');
    expect(nameRole('Invalid write-ins')).toBe('non_vote');
    expect(nameRole('Write-In Invalid/Fictitious')).toBe('non_vote');
    expect(nameRole('Unqualified Write-In')).toBe('non_vote');
    expect(nameRole('No Valid Petitions Filed')).toBe('non_vote');
    expect(nameRole('Machine/Polling Place Total')).toBe('non_vote');
    expect(nameRole('Same Day Registration (SDR)')).toBe('non_vote');
    expect(nameRole('Over-Votes')).toBe('non_vote');
    expect(nameRole('Under-Votes')).toBe('non_vote');
    expect(nameRole('UNDER VOTE COUNT')).toBe('non_vote');
    expect(nameRole('OVER VOTE COUNT')).toBe('non_vote');
    expect(nameRole('NO NOMINATION MADE')).toBe('non_vote');
    expect(nameRole('(NON) NO CANDIDATE FILED')).toBe('non_vote');
    expect(nameRole('(DEM) NO NOMINATION MADE')).toBe('non_vote');
    expect(nameRole('[NP] NO CANDIDATE FILED')).toBe('non_vote');
    expect(nameRole('NO NOMINEE')).toBe('non_vote');
    expect(nameRole('NO ONE FILED')).toBe('non_vote');
    expect(nameRole('VACANT')).toBe('non_vote');
    expect(nameRole('No Candidate Nominated')).toBe('non_vote');
    expect(nameRole('No candidate has filed')).toBe('non_vote');
    expect(nameRole('Blank Ballots')).toBe('non_vote');
    expect(nameRole('Spoiled')).toBe('non_vote');

    expect(nameRole('Unassigned Write-Ins')).toBe('aggregate_writein');
    expect(nameRole('Unresolved Write-In')).toBe('aggregate_writein');
    expect(nameRole('Total Write-Ins')).toBe('aggregate_writein');
    expect(nameRole('Write-In Scattered')).toBe('aggregate_writein');
    expect(nameRole('Scattered')).toBe('aggregate_writein');
    expect(nameRole('Miscellaneous')).toBe('aggregate_writein');

    expect(nameRole('John Blank')).toBe('candidate');
    expect(nameRole('Rebecca Blanks')).toBe('candidate');
    expect(nameRole('John Vacant')).toBe('candidate');
    expect(nameRole('Mary Nominee')).toBe('candidate');
    expect(nameRole('(REP) Jane Doe')).toBe('candidate');
    expect(nameRole('David Levy')).toBe('candidate');
    expect(nameRole('Sarah Early')).toBe('candidate');

    // Non-vote write-in lines are excluded from both winners and total_votes; aggregate write-ins count only in total_votes.
    const tally = new ContestTally('zz-fixture-office', '2024-11-05', 'general', null);
    tally.add({ candidate: 'Jane Doe', votes: 120, writein: false, magnitude: 1, party: null });
    tally.add({
      candidate: 'Rejected write-ins',
      votes: 500,
      writein: false,
      magnitude: 1,
      party: null,
    });
    tally.add({
      candidate: 'Write-In Invalid/Fictitious',
      votes: 250,
      writein: false,
      magnitude: 1,
      party: null,
    });
    tally.add({
      candidate: 'Unresolved Write-Ins',
      votes: 15,
      writein: false,
      magnitude: 1,
      party: null,
    });
    const row = built(tally.input());
    expect(row.total_votes).toBe(135);
    expect(row.candidates).toEqual([{ name: 'Jane Doe', party: null, votes: 120, winner: true }]);
  });
});

describe('precinct file completeness check', () => {
  it('marks every contest of a state file under 98% — including district contests — without setting certified to false', () => {
    const acc = new StateFileFederalAccumulator('IN', 2020);
    // Simulate Indiana 2020 at ~71% of the official House Clerk presidential total (3,033,121).
    for (let county = 1; county <= 72; county += 1) {
      const fips = `18${String(county * 2 - 1).padStart(3, '0')}`;
      acc.addRow({
        dataverse: 'PRESIDENT',
        stage: 'GEN',
        special: false,
        candidate: 'Candidate A',
        votes: 17000,
        precinctKey: `${fips}|${fips}|PCT 1`,
      });
      acc.addRow({
        dataverse: 'PRESIDENT',
        stage: 'GEN',
        special: false,
        candidate: 'Candidate B',
        votes: 12900,
        precinctKey: `${fips}|${fips}|PCT 1`,
      });
      acc.addRow({
        dataverse: 'PRESIDENT',
        stage: 'GEN',
        special: false,
        candidate: 'UNDERVOTES',
        votes: 5000,
        precinctKey: `${fips}|${fips}|PCT 1`,
      });
    }
    const summary = acc.summary();
    expect(summary.countyCount).toBe(72);
    const assessment = assessStateFileCompleteness(summary, {
      state: 'IN',
      year: 2020,
      contest: 'president',
      totalVotes: 3033121,
      voteBasis: 'candidates_and_writeins',
      expectedCounties: 92,
    });
    expect(assessment).not.toBeNull();
    expect(assessment?.complete).toBe(false);
    expect(assessment?.sharePct).toBeLessThan(PRECINCT_FILE_COMPLETE_MIN_PCT);
    expect(assessment?.countyCount).toBe(72);
    expect(assessment?.expectedCounties).toBe(92);

    const statewideGov: BuiltContest = {
      row: built(
        contest(
          { 'Gov Winner': 1210000, 'Gov Challenger': 931697 },
          { slug: 'in-governor-of-indiana', date: '2020-11-03' },
        ),
      ),
      origin: {
        year: 2020,
        dataverse: 'STATE',
        office: 'GOVERNOR',
        district: 'STATEWIDE',
        rows: 2,
      },
    };
    const houseDistrict: BuiltContest = {
      row: built(
        contest(
          { 'House Winner': 140000, 'House Challenger': 110000 },
          { slug: 'in-us-representative-district-5', date: '2020-11-03' },
        ),
      ),
      origin: { year: 2020, dataverse: 'HOUSE', office: 'US HOUSE', district: '005', rows: 2 },
    };
    const otherYearComplete: BuiltContest = {
      row: built(
        contest(
          { 'Gov 2024': 1600000, 'Other 2024': 1300000 },
          { slug: 'in-governor-of-indiana', date: '2024-11-05' },
        ),
      ),
      origin: {
        year: 2024,
        dataverse: 'STATE',
        office: 'GOVERNOR',
        district: 'STATEWIDE',
        rows: 2,
      },
    };

    const applied = markIncompleteFileContests(
      [statewideGov, houseDistrict, otherYearComplete],
      assessment === null ? [] : [assessment],
    );
    expect(applied.marked).toBe(2);
    expect(applied.incompleteYears).toEqual([2020]);

    const [gov2020, house2020, gov2024] = applied.contests;
    // Both statewide and district contests from the incomplete file hide numbers while keeping winners and certified: true.
    for (const marked of [gov2020, house2020]) {
      expect(marked?.row.certified).toBe(true);
      expect(marked?.row.total_votes).toBeNull();
      expect(marked?.row.winner_votes).toBeNull();
      expect(marked?.row.margin_votes).toBeNull();
      expect(marked?.row.candidates?.some((c) => c.winner)).toBe(true);
      // Without a total nobody can say that the names left on file were all who got votes.
      const alone = {
        contested: false,
        candidates: (marked?.row.candidates ?? []).filter((c) => c.winner),
        totalVotes: marked?.row.total_votes ?? null,
        winnerVotes: marked?.row.winner_votes ?? null,
        noVote: null,
      };
      expect(nobodyElseRan(alone)).toBe(false);
      expect(soleRunOf(alone)).toBe('none_listed');
    }
    // Unaffected year stays intact.
    expect(gov2024?.row.total_votes).toBe(2900000);
    expect(gov2024?.row.winner_votes).toBe(1600000);
    expect(gov2024?.row.margin_votes).toBe(300000);
  });

  it('compares the exact same contest and write-in basis on both sides and accepts files at or above 98%', () => {
    const acc = new StateFileFederalAccumulator('ZZ', 2022);
    acc.addRow({
      dataverse: 'SENATE',
      stage: 'GEN',
      special: false,
      candidate: 'Sen A',
      votes: 500000,
      precinctKey: '99001|99001|P1',
    });
    acc.addRow({
      dataverse: 'SENATE',
      stage: 'GEN',
      special: false,
      candidate: 'Sen B',
      votes: 470000,
      precinctKey: '99002|99002|P1',
    });
    acc.addRow({
      dataverse: 'SENATE',
      stage: 'GEN',
      special: false,
      candidate: 'WRITE-IN',
      votes: 15000,
      precinctKey: '99002|99002|P1',
    });
    acc.addRow({
      dataverse: 'SENATE',
      stage: 'GEN',
      special: false,
      candidate: 'BLANKS',
      votes: 40000,
      precinctKey: '99002|99002|P1',
    });
    const summary = acc.summary();

    // Mismatched contest (benchmark is us_house, file only has us_senate) returns null.
    expect(
      assessStateFileCompleteness(summary, {
        state: 'ZZ',
        year: 2022,
        contest: 'us_house',
        totalVotes: 1000000,
        voteBasis: 'candidates_only',
      }),
    ).toBeNull();

    // candidates_only excludes write-ins (970,000 / 1,000,000 = 97% -> incomplete).
    const candidatesOnly = assessStateFileCompleteness(summary, {
      state: 'ZZ',
      year: 2022,
      contest: 'us_senate',
      totalVotes: 1000000,
      voteBasis: 'candidates_only',
    });
    expect(candidatesOnly?.fileVotes).toBe(970000);
    expect(candidatesOnly?.complete).toBe(false);

    // candidates_and_writeins includes aggregate write-ins (985,000 / 1,000,000 = 98.5% -> complete),
    // while BLANKS remain excluded from both bases.
    const withWriteins = assessStateFileCompleteness(summary, {
      state: 'ZZ',
      year: 2022,
      contest: 'us_senate',
      totalVotes: 1000000,
      voteBasis: 'candidates_and_writeins',
    });
    expect(withWriteins?.fileVotes).toBe(985000);
    expect(withWriteins?.complete).toBe(true);
  });
});
