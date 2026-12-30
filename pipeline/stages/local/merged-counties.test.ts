// The county officers of merged city-counties, and the boards of California schools, on the nights
// around the first day of a new term, through stages 9b and 10: the captured units, the offices
// their state templates give them, the lists as their readers write them, and certified votes.
import { join } from 'node:path';
import type { BOffice } from '@citizenrun/shared';
import { BOfficeholderSchema, BPersonSchema } from '@citizenrun/shared';
import type { StateRules } from '@citizenrun/rules';
import { caRules } from '@citizenrun/rules/states/ca';
import { gaRules } from '@citizenrun/rules/states/ga';
import { kyRules } from '@citizenrun/rules/states/ky';
import { beforeAll, describe, expect, it } from 'vitest';
import { s09Context, scriptFetcher } from '../../__fixtures__/s09/zz-s09.ts';
import { readStageRows, runStage } from '../../lib/runner.ts';
import { gaMerged, gaSheriff } from '../../sources/state-local-rosters/ga-sheriffs.ts';
import {
  KY_KACO_PAGE_URL,
  parseKyKacoOfficialsHtml,
} from '../../sources/state-local-rosters/ky-kaco-officials.ts';
import { directoryRow, holderName } from '../../sources/state-local-rosters/types.ts';
import type { DirectoryRow } from '../../sources/state-local-rosters/types.ts';
import { writeStageOutput } from '../../testing/filings.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { DEPS, result } from '../derive/zz-derive.fixtures.ts';
import { loadPilotUnits, officesOf, runPilotExpansion } from '../pilots/harness.ts';
import type { PilotRun } from '../pilots/harness.ts';
import { LOCAL_REQUEST_BUDGET, ListedHolderRowSchema, makeS09Local } from '../s09-local.ts';
import { makeS10Derive } from '../s10-derive.ts';
import type { TermStartRule } from '../../templates/schema.ts';
import { OFFICE_REFS_FILE } from '../shared/office-ref.ts';
import { repoRoot } from '../shared/repo.ts';
import { discovery } from './zz-local.fixtures.ts';

const VOTE = '2026-11-03';
const VOTE_BETWEEN = '2024-11-05';
const VOTE_BEFORE = '2022-11-08';

type State = 'CA' | 'GA' | 'KY';
const CAPTURED = { CA: 'schools', GA: 'counties/consolidated', KY: 'counties/consolidated' };

/** The captured units of a state and the offices of its whole template. */
async function expanded(state: State, rules: StateRules): Promise<PilotRun> {
  const code = state.toLowerCase();
  return runPilotExpansion({
    templatePath: join(repoRoot(), 'data', 'templates', code),
    rules,
    units: await loadPilotUnits(
      join(repoRoot(), 'pipeline/stages/pilots/__fixtures__', code, CAPTURED[state]),
    ),
    today: '2026-01-15',
    now: new Date('2026-01-15T12:00:00.000Z'),
  });
}

/**
 * One government over several nights. `votes` gives the candidates of 3 November 2026 by
 * office title, the winner first; an office without an entry has no result on file. `before` does
 * the same for 8 November 2022 and `between` for 5 November 2024; `winners` is how many of them were
 * elected, and `seats` changes the size of every office. `termStart` stands in for the first day the template cites, null
 * for a template that cites none.
 */
async function government(input: {
  readonly state: State;
  readonly run: PilotRun;
  readonly unit: string;
  readonly directory: string;
  readonly votes: Readonly<Record<string, readonly string[]>>;
  readonly before?: Readonly<Record<string, readonly string[]>>;
  readonly between?: Readonly<Record<string, readonly string[]>>;
  readonly winners?: number;
  readonly seats?: number;
  readonly termStart?: TermStartRule | null;
}) {
  const { state, run, unit } = input;
  const before: Readonly<Record<string, readonly string[]>> = input.before ?? {};
  const bucket = createMemoryBucket();
  const offices = officesOf(run, unit).map((office) =>
    input.seats === undefined ? office : { ...office, seats: input.seats },
  );
  const byTitle = new Map(offices.map((office) => [office.title, office]));
  const officeOf = (title: string): BOffice => {
    const office = byTitle.get(title);
    if (office === undefined) throw new Error(`no office ${title}`);
    return office;
  };
  const slugs = new Set(offices.map((office) => office.slug));
  const refs = run.expand.officeRefs
    .filter((ref) => slugs.has(ref.slug))
    .map((ref) => (input.termStart === undefined ? ref : { ...ref, term_start: input.termStart }));
  const jurisdictions = (
    await loadPilotUnits(
      join(repoRoot(), 'pipeline/stages/pilots/__fixtures__', state.toLowerCase(), CAPTURED[state]),
    )
  ).jurisdictions.filter((row) => row.source_key === unit);
  await writeStageOutput(bucket, 's01-base', state, { jurisdictions });
  await writeStageOutput(bucket, 's04-expand', state, { offices, [OFFICE_REFS_FILE]: refs });
  await writeStageOutput(bucket, 's07-results', state, {
    results: (
      [
        [VOTE, input.votes],
        [VOTE_BETWEEN, input.between ?? {}],
        [VOTE_BEFORE, before],
      ] as const
    ).flatMap(([day, votes]) =>
      Object.entries(votes).map(([title, names]) =>
        result(officeOf(title).slug, day, {
          candidates: names.map((name, i) => ({
            name,
            party: null,
            votes: 900 - i,
            winner: i < (input.winners ?? 1),
          })),
        }),
      ),
    ),
  });

  /** Runs one night over the list as read that day: who each office shows, and from what. */
  const night = async (today: string, rows: readonly DirectoryRow[]) => {
    const fetcher = scriptFetcher(bucket, () => ({ body: '[]', contentType: 'application/json' }));
    const ctx = s09Context(bucket, fetcher, {
      now: `${today}T09:00:00.000Z`,
      runId: `zz-merged-${today}`,
    });
    const module = makeS09Local({
      loadDiscovery: () => Promise.resolve(discovery([])),
      budget: LOCAL_REQUEST_BUDGET,
      rosters: {
        judges: () => Promise.resolve({ entries: [], counts: {}, edition: null }),
        directories: () =>
          Promise.resolve([
            {
              kind: 'ok' as const,
              directory: input.directory,
              rows,
              counts: {
                rows: rows.length,
                holders: rows.length,
                documents: 1,
                droppedContact: 0,
                unread: 0,
              },
              refused: [],
              failed: [],
              unreadLines: [],
            },
          ]),
        specialDistricts: () => Promise.resolve(null),
        bodies: () => Promise.resolve({ bodies: [], pages: new Map() }),
        charters: (_ctx, _state, previous) =>
          Promise.resolve({
            records: previous,
            counts: { due: 0, read: 0, hydrated: 0, no_charter: 0, skipped_failed: 0, calls: 0 },
            stopped: 'no_key',
          }),
        elections: () => Promise.resolve([]),
        refreshDays: 0,
      },
    });
    expect((await runStage(module, ctx, [state], { dryRun: false })).exitCode).toBe(0);
    expect((await runStage(makeS10Derive(DEPS), ctx, [state], { dryRun: false })).exitCode).toBe(0);
    const shown: Record<string, string> = {};
    for (const [stage, from] of [
      ['s09-local', 'list'],
      ['s10-derive', 'vote'],
    ] as const) {
      const names = new Map<string, string>();
      for await (const row of readStageRows(bucket, stage, state, 'people', BPersonSchema)) {
        names.set(row.source_key, row.name);
      }
      const holders = readStageRows(bucket, stage, state, 'officeholders', BOfficeholderSchema);
      for await (const row of holders) {
        if (row.until !== null) continue;
        const title = offices.find((office) => office.slug === row.office_key)?.title ?? '?';
        const line = `${names.get(row.person_key) ?? '?'} (${from}, ${row.since ?? 'no day'})`;
        shown[title] = shown[title] === undefined ? line : `${shown[title]} + ${line}`;
      }
    }
    const held: string[] = [];
    const listed = readStageRows(
      bucket,
      's09-local',
      state,
      'listed_holders',
      ListedHolderRowSchema,
    );
    for await (const row of listed) held.push(`${row.name}: ${row.reason}`);
    return { shown, held };
  };
  return { night };
}

/** Rows of the Kentucky directory for one county, as its reader makes them. */
function kacoRows(
  county: string,
  readOn: string,
  officers: Readonly<Record<string, string>>,
): readonly DirectoryRow[] {
  const cards = Object.entries(officers).map(
    ([title, name]) =>
      `<div class="contact-county"><span class="title-county-name-all">${county}</span><div class="official-name"><h3>${name}</h3></div><div class="official-title">${title}</div></div>`,
  );
  const parsed = parseKyKacoOfficialsHtml(
    cards.join(''),
    { sourceUrl: KY_KACO_PAGE_URL, readOn },
    1,
  );
  if (parsed === null || parsed.unread.length > 0) throw new Error('unread cards');
  return parsed.rows;
}

describe('a merged city-county whose list still names the predecessor', () => {
  let georgia: PilotRun;
  let kentucky: PilotRun;
  beforeAll(async () => {
    georgia = await expanded('GA', gaRules);
    kentucky = await expanded('KY', kyRules);
  }, 60_000);

  const bibb = (termStart: TermStartRule | null) =>
    government({
      state: 'GA',
      run: georgia,
      unit: gaMerged.get('BIBB')?.unit ?? '',
      directory: 'ga-gsa-sheriffs',
      votes: { 'Macon-Bibb County Sheriff': ['Dana Winner', 'Taylor Sample'] },
      termStart,
    });
  /** The sheriffs' register, which states the day it was last changed. */
  const register = (day: string, name: string, modified = '2026-08-26T12:42:14+00:00') => {
    const fact = gaSheriff(['Sheriffs by County', modified, 'BIBB', `Sheriff ${name}`], day);
    if (fact === null) throw new Error('no row');
    return [fact.row];
  };

  it('of Georgia gives the office to the winner on the cited first day of the term', async () => {
    const { night } = await bibb({ month: 1, day: 1, nth_weekday: null, year_offset: 1 });
    expect(await night('2026-12-31', register('2026-12-31', 'Taylor Sample'))).toEqual({
      shown: { 'Macon-Bibb County Sheriff': 'Taylor Sample (list, no day)' },
      held: [],
    });
    expect(await night('2027-01-01', register('2027-01-01', 'Taylor Sample'))).toEqual({
      shown: { 'Macon-Bibb County Sheriff': 'Dana Winner (vote, 2027-01-01)' },
      held: ['Taylor Sample: older_than_vote'],
    });
    // The list follows: the same holder, from the same day.
    const follows = register('2027-01-20', 'Dana Winner', '2027-01-19T12:00:00+00:00');
    expect(await night('2027-01-20', follows)).toEqual({
      shown: { 'Macon-Bibb County Sheriff': 'Dana Winner (list, 2027-01-01)' },
      held: [],
    });
  }, 60_000);

  it('of Georgia keeps the predecessor while no first day is cited and no list names the winner', async () => {
    const { night } = await bibb(null);
    expect((await night('2027-01-01', register('2027-01-01', 'Taylor Sample'))).shown).toEqual({
      'Macon-Bibb County Sheriff': 'Taylor Sample (list, no day)',
    });
    const follows = register('2027-01-20', 'Dana Winner', '2027-01-19T12:00:00+00:00');
    expect((await night('2027-01-20', follows)).shown).toEqual({
      'Macon-Bibb County Sheriff': 'Dana Winner (list, no day)',
    });
  }, 60_000);

  it('of Kentucky gives the office to the winner on the first day of the term', async () => {
    const { night } = await government({
      state: 'KY',
      run: kentucky,
      unit: 'census:165831',
      directory: 'ky-kaco-officials',
      votes: { 'Fayette County Sheriff': ['Dana Winner', 'Taylor Sample'] },
    });
    const list = (day: string, sheriff: string) =>
      kacoRows('Fayette County', day, {
        'County Sheriff': sheriff,
        'Circuit Court Clerk': 'Robin Example',
      });
    const clerk = { 'Fayette County Circuit Court Clerk': 'Robin Example (list, no day)' };
    expect(await night('2027-01-03', list('2027-01-03', 'Taylor Sample'))).toEqual({
      shown: { ...clerk, 'Fayette County Sheriff': 'Taylor Sample (list, no day)' },
      held: [],
    });
    expect(await night('2027-01-04', list('2027-01-04', 'Taylor Sample'))).toEqual({
      shown: { ...clerk, 'Fayette County Sheriff': 'Dana Winner (vote, 2027-01-04)' },
      held: ['Taylor Sample: term_over'],
    });
  }, 60_000);
});

describe('Louisville and Fayette around the first Monday in January 2027', () => {
  let kentucky: PilotRun;
  beforeAll(async () => {
    kentucky = await expanded('KY', kyRules);
  }, 60_000);

  type Names = Readonly<Record<string, string>>;
  type Votes = Readonly<Record<string, readonly string[]>>;
  type County = {
    readonly unit: string;
    readonly county: string;
    readonly listed: Names;
    readonly votes: Votes;
    readonly sitting: Names;
  };
  const NO_RESULTS: Votes = {};

  // The directory's cards of 26 December 2026 and the winners of 3 November 2026.
  const LOUISVILLE: County = {
    unit: 'census:165866',
    county: 'Jefferson County',
    listed: {
      'County Attorney': "Mike O'Connell",
      'County Clerk': 'David Yates',
      'County Coroner': 'Jo-Ann Farmer',
      'County Jailer': 'Jerry Collins',
      'County Judge/Executive': 'Queenie Averette',
      'County PVA': 'Colleen Younger',
      'County Sheriff': 'David James',
      'Circuit Court Clerk': 'David Nicholson',
    },
    votes: {
      'Jefferson County Attorney': ['Sarah Martin'],
      'Jefferson County Clerk': ['David Yates'],
      'Jefferson County Coroner': ['Jo-Ann Farmer'],
      'Jefferson County Property Valuation Administrator': ['Colleen Younger'],
      'Jefferson County Sheriff': ['Stephen Yancey'],
    },
    sitting: {
      'Jefferson County Attorney': "Mike O'Connell (list, no day)",
      'Jefferson County Circuit Court Clerk': 'David Nicholson (list, no day)',
      'Jefferson County Clerk': 'David Yates (list, no day)',
      'Jefferson County Coroner': 'Jo-Ann Farmer (list, no day)',
      'Jefferson County Judge/Executive': 'Queenie Averette (list, no day)',
      'Jefferson County Property Valuation Administrator': 'Colleen Younger (list, no day)',
      'Jefferson County Sheriff': 'David James (list, no day)',
    },
  };
  const FAYETTE: County = {
    unit: 'census:165831',
    county: 'Fayette County',
    listed: {
      'County Attorney': 'Angela Evans',
      'County Clerk': 'Susan Lamb',
      'County Coroner': 'Gary Ginn',
      'County Jailer': 'Steve Haney',
      'County Judge/Executive': 'Mary Diane Hanna',
      'County PVA': "David O'Neill",
      'County Sheriff': 'Kathy Witt',
      'Circuit Court Clerk': 'Vincent Riggs',
    },
    votes: {
      'Fayette County Attorney': ['Angela Evans'],
      'Fayette County Clerk': ['Susan Lamb'],
      'Fayette County Coroner': ['Gary Ginn'],
      'Fayette County Property Valuation Administrator': ['David Oneill'],
      'Fayette County Sheriff': ['Kathy H. Witt'],
    },
    sitting: {
      'Fayette County Attorney': 'Angela Evans (list, no day)',
      'Fayette County Circuit Court Clerk': 'Vincent Riggs (list, no day)',
      'Fayette County Clerk': 'Susan Lamb (list, no day)',
      'Fayette County Coroner': 'Gary Ginn (list, no day)',
      'Fayette County Judge/Executive': 'Mary Diane Hanna (list, no day)',
      'Fayette County Property Valuation Administrator': "David O'Neill (list, no day)",
      'Fayette County Sheriff': 'Kathy Witt (list, no day)',
    },
  };
  const nightsOf = async (county: County, votes: Votes, before: Votes = {}) => {
    const { night } = await government({
      state: 'KY',
      run: kentucky,
      unit: county.unit,
      directory: 'ky-kaco-officials',
      votes,
      before,
    });
    return async (day: string, changed: Names = {}) =>
      (await night(day, kacoRows(county.county, day, { ...county.listed, ...changed }))).shown;
  };

  it.each(['2026-12-28', '2027-01-02', '2027-01-03'])(
    'shows the sitting officers on %s, with and without the results on file',
    async (day) => {
      for (const county of [LOUISVILLE, FAYETTE]) {
        for (const votes of [county.votes, NO_RESULTS]) {
          expect(await (await nightsOf(county, votes))(day)).toEqual(county.sitting);
        }
      }
    },
    60_000,
  );

  it('changes the attorney and the sheriff of Louisville on 4 January, and nobody else', async () => {
    const louisville = await nightsOf(LOUISVILLE, LOUISVILLE.votes);
    expect(await louisville('2027-01-02')).toEqual(LOUISVILLE.sitting);
    const changed = {
      ...LOUISVILLE.sitting,
      'Jefferson County Attorney': 'Sarah Martin (vote, 2027-01-04)',
      'Jefferson County Sheriff': 'Stephen Yancey (vote, 2027-01-04)',
    };
    expect(await louisville('2027-01-04')).toEqual(changed);
    expect(await louisville('2027-02-20')).toEqual(changed);
    // The list follows: the same people, from the same day.
    expect(
      await louisville('2027-02-21', {
        'County Attorney': 'Sarah Martin',
        'County Sheriff': 'Stephen Yancey',
      }),
    ).toEqual({
      ...LOUISVILLE.sitting,
      'Jefferson County Attorney': 'Sarah Martin (list, 2027-01-04)',
      'Jefferson County Sheriff': 'Stephen Yancey (list, 2027-01-04)',
    });
  }, 60_000);

  it('names nobody there from 4 January while no result is on file, until the list follows', async () => {
    const louisville = await nightsOf(LOUISVILLE, NO_RESULTS);
    expect(await louisville('2027-01-02')).toEqual(LOUISVILLE.sitting);
    const others = Object.fromEntries(
      Object.entries(LOUISVILLE.sitting).filter(
        ([title]) => !/ (?:Attorney|Sheriff)$/u.test(title),
      ),
    );
    expect(Object.keys(others)).toHaveLength(5);
    expect(await louisville('2027-01-04')).toEqual(others);
    expect(await louisville('2027-01-12', { 'County Sheriff': 'Stephen Yancey' })).toEqual({
      ...others,
      'Jefferson County Sheriff': 'Stephen Yancey (list, no day)',
    });
  }, 60_000);

  // The winners of the term that ends: the sheriff left the office before its end.
  const WON_2022: Votes = {
    'Jefferson County Attorney': ["Mike O'Connell"],
    'Jefferson County Sheriff': ['John Aubrey'],
  };
  const withoutThem = Object.fromEntries(
    Object.entries(LOUISVILLE.sitting).filter(([title]) => !/ (?:Attorney|Sheriff)$/u.test(title)),
  );

  it('does not bring back the winners of 2022 when the list names only officers whose term is over', async () => {
    const louisville = await nightsOf(LOUISVILLE, NO_RESULTS, WON_2022);
    expect(await louisville('2027-01-03')).toEqual(LOUISVILLE.sitting);
    for (const day of ['2027-01-04', '2027-01-20', '2027-02-28', '2027-03-10']) {
      expect(await louisville(day), day).toEqual(withoutThem);
    }
  }, 60_000);

  it('gives both offices to the winners of 2026 with the results of both votes on file', async () => {
    const louisville = await nightsOf(LOUISVILLE, LOUISVILLE.votes, WON_2022);
    expect(await louisville('2027-01-04')).toEqual({
      ...withoutThem,
      'Jefferson County Attorney': 'Sarah Martin (vote, 2027-01-04)',
      'Jefferson County Sheriff': 'Stephen Yancey (vote, 2027-01-04)',
    });
  }, 60_000);

  it.each([
    ['Dave James', "Michael J. O'Connell"],
    ['Col. David James', "Michael O'Connell"],
    ['Sheriff David L. James', "Hon. Mike O'Connell"],
  ])(
    'knows the officers whose term is over as %s and %s',
    async (sheriff, attorney) => {
      const louisville = await nightsOf(LOUISVILLE, NO_RESULTS, WON_2022);
      const names = { 'County Sheriff': sheriff, 'County Attorney': attorney };
      expect(Object.keys(await louisville('2027-01-03', names))).toHaveLength(7);
      expect(await louisville('2027-01-04', names)).toEqual(withoutThem);
    },
    60_000,
  );

  it('keeps every officer of Fayette on 4 January, with and without the results on file', async () => {
    for (const votes of [FAYETTE.votes, NO_RESULTS]) {
      const fayette = await nightsOf(FAYETTE, votes);
      for (const day of ['2027-01-02', '2027-01-04', '2027-02-20']) {
        expect(await fayette(day), day).toEqual(FAYETTE.sitting);
      }
    }
  }, 60_000);
});

describe('a California school board whose list was made before the terms of 11 December 2026', () => {
  let california: PilotRun;
  beforeAll(async () => {
    california = await expanded('CA', caRules);
  }, 60_000);

  const BOARD = 'Kern High School District Governing Board Member';
  const NIGHTS = ['2026-12-27', '2027-01-01', '2027-01-02', '2027-01-04', '2027-01-15'];
  /** The county's list of July 2026, which prints no term. */
  const list = (day: string, names: readonly string[]) =>
    names.map((name) =>
      directoryRow({
        directory: 'ca-fixture-county-list',
        unit: {
          state: 'CA',
          name: 'Kern High School District',
          kind: 'school_district',
          county: null,
        },
        officeTitle: 'Trustee',
        bodyName: 'Board of Trustees',
        holder: holderName(name),
        sourceUrl: 'https://elections.fixture.ca.gov/list',
        quote: `${name}, Trustee`,
        readOn: day,
        asOf: '2026-07-07',
      }),
    );
  const board = (seats: number, before: readonly string[], between: readonly string[] = []) =>
    government({
      state: 'CA',
      run: california,
      unit: 'census:202955',
      directory: 'ca-fixture-county-list',
      votes: {},
      before: { [BOARD]: before },
      between: between.length === 0 ? {} : { [BOARD]: between },
      winners: 3,
      seats,
    });
  const names = (shown: Readonly<Record<string, string>>) =>
    (shown[BOARD] ?? '')
      .split(' + ')
      .map((line) => line.replace(/ \(.*$/u, ''))
      .filter((name) => name !== '')
      .sort();

  it('keeps the winner of 2022 in a single seat, whom nobody ran against, while the list names him', async () => {
    const { night } = await board(1, ['Alex Pine']);
    for (const day of NIGHTS) {
      const { shown, held } = await night(day, list(day, ['Alexander Pine']));
      expect(names(shown), day).toEqual(['Alex Pine']);
      expect(held, day).toEqual(['Alexander Pine: term_over']);
    }
  }, 60_000);

  it('keeps all five members of a board', async () => {
    const elected = ['Alex Pine', 'Blair Oak', 'Casey Cedar'];
    const { night } = await board(5, elected, ['Devon Birch', 'Elena Maple']);
    for (const day of NIGHTS) {
      const { shown } = await night(day, list(day, [...elected, 'Devon Birch', 'Elena Maple']));
      expect(names(shown), day).toEqual([...elected, 'Devon Birch', 'Elena Maple']);
    }
  }, 60_000);

  it('keeps the other members and does not bring back the winner an appointee followed', async () => {
    const { night } = await board(
      5,
      ['Alex Pine', 'Blair Oak', 'Casey Cedar'],
      ['Devon Birch', 'Elena Maple'],
    );
    const now = ['Alex Pine', 'Blair Oak', 'Frank Willow', 'Devon Birch', 'Elena Maple'];
    for (const day of NIGHTS) {
      const { shown } = await night(day, list(day, now));
      expect(names(shown), day).toEqual(['Alex Pine', 'Blair Oak', 'Devon Birch', 'Elena Maple']);
    }
    // A list of some members only says nothing about the others.
    const { shown } = await night('2027-01-04', list('2027-01-04', ['Alex Pine', 'Devon Birch']));
    expect(names(shown)).toEqual([
      'Alex Pine',
      'Blair Oak',
      'Casey Cedar',
      'Devon Birch',
      'Elena Maple',
    ]);
  }, 60_000);

  it('leaves the single seat of an appointee empty', async () => {
    const { night } = await board(1, ['Alex Pine']);
    for (const day of NIGHTS) {
      const { shown } = await night(day, list(day, ['Frank Willow']));
      expect(names(shown), day).toEqual([]);
    }
  }, 60_000);
});
