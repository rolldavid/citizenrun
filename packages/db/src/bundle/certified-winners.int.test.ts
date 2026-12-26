import { civicId, electionKey, officeholderKey, rosterPersonKey } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  fixtureVersion,
  getTestDb,
  loadFixture,
  resetStorage,
  zzBundle,
  zzGeometry,
} from '../testing/index.ts';
import type { FixtureRows } from '../testing/index.ts';
import type { LoadResult } from './load.ts';

// D-1135: an office whose term began since the live edition and whose new holder is a certified
// winner does not count towards the hold on changed offices. In each case five of the state's twenty
// offices change, which is over the fifth that holds a load.

const TODAY = '2027-01-15';
const ELECTED_ON = '2026-11-03';
const TIMEOUT_MS = 60_000;
const NAMES = [
  'Alder',
  'Birch',
  'Cedar',
  'Dogwood',
  'Elm',
  'Fir',
  'Ginkgo',
  'Hazel',
  'Ironwood',
  'Juniper',
];
const FIVE = [1, 2, 3, 4, 5];

type Row = Record<string, unknown>;

const seat = (n: number): string => `zz-fixture-seat-${String(n).padStart(3, '0')}`;
const nameOf = (n: number): string => NAMES[n - 1] ?? 'None';
const personKey = (n: number): string =>
  rosterPersonKey(seat(n), `fixture-${nameOf(n).toLowerCase()}`);

function rowsOf(rows: FixtureRows, file: keyof FixtureRows): Row[] {
  const found = rows[file];
  if (found === undefined) throw new Error('No such file in the fixture.');
  return found;
}

type Contest = {
  readonly election_date?: string;
  readonly kind?: 'general' | 'primary';
  readonly certified?: boolean;
  readonly candidates?: Row[];
};

/** The contest of seat `n`, won by its `Fixture <name>` over the holder the first edition has. */
function contest(model: Row, n: number, change: Contest = {}): Row {
  const date = change.election_date ?? ELECTED_ON;
  const kind = change.kind ?? 'general';
  return {
    ...model,
    source_key: electionKey(seat(n), date, kind, null),
    office_key: seat(n),
    election_date: date,
    kind,
    certified: true,
    candidates: [
      { name: `Fixture ${nameOf(n)}`, party: null, votes: 600, winner: true },
      { name: 'Fixture Loser', party: null, votes: 400, winner: false },
    ],
    ...change,
  };
}

/** Twenty offices, with the results of the last election for the seats of NAMES. */
function before(change: Contest = {}): FixtureRows {
  const rows = zzBundle({ today: TODAY, offices: 20, results: 1 });
  const model = rowsOf(rows, 'results')[0] ?? {};
  return { ...rows, results: NAMES.map((_, index) => contest(model, index + 1, change)) };
}

type Seating = { readonly since?: string | null; readonly person?: Row };

/** The edition in which new people hold the seats `ns`. */
function seated(rows: FixtureRows, ns: readonly number[], change: Seating = {}): FixtureRows {
  const model = rowsOf(rows, 'people')[0];
  const holders = rowsOf(rows, 'officeholders');
  return {
    ...rows,
    people: [
      ...rowsOf(rows, 'people'),
      ...ns.map((n) => ({
        ...model,
        source_key: personKey(n),
        slug: `fixture-${nameOf(n).toLowerCase()}`,
        name: `Fixture ${nameOf(n)}`,
        first_name: 'Fixture',
        middle_name: null,
        last_name: nameOf(n),
        suffix: null,
        photo: null,
        origin: { created_by: 'bundle', key: personKey(n), datasets: ['census-gus'] },
        ...change.person,
      })),
    ],
    officeholders: [
      ...holders.filter((row) => !ns.some((n) => row.office_key === seat(n))),
      ...ns.map((n) => {
        const since = change.since === undefined ? TODAY : change.since;
        return {
          ...holders.find((row) => row.office_key === seat(n)),
          source_key: officeholderKey(seat(n), personKey(n), since),
          person_key: personKey(n),
          since,
        };
      }),
    ],
  };
}

async function load(at: string, files: FixtureRows): Promise<LoadResult> {
  const { result } = await loadFixture(getTestDb(), {
    version: fixtureVersion(at, 'full'),
    files: structuredClone(files),
    geometry: { ...zzGeometry(), version: fixtureVersion('2027-01-14T11:30:00Z', 'geometry') },
  });
  return result;
}

/** Loads `first` on the 14th and `next` on the 15th. */
async function holdsOf(first: FixtureRows, next: FixtureRows): Promise<string[]> {
  expect((await load('2027-01-14T12:00:00Z', first)).status).toBe('loaded');
  const result = await load('2027-01-15T12:00:00Z', next);
  expect(result.status).toBe(result.stats.holds.length === 0 ? 'loaded' : 'held');
  return [...result.stats.holds];
}

const HELD = ['offices_changed:ZZ'];

beforeEach(async () => {
  await resetStorage();
});

describe('certified winners who take their seats', { timeout: TIMEOUT_MS }, () => {
  it('do not hold the load, and their offices still count as changed', async () => {
    const rows = before();
    expect(await holdsOf(rows, seated(rows, FIVE))).toEqual([]);
    const [changed] = await getTestDb().execute<{ n: number }>(
      sql`select count(*)::int as n from offices
          where changed_at = '2027-01-15T12:00:00Z'::timestamptz
            and id in ${FIVE.map((n) => civicId('offices', seat(n)))}`,
      'objects',
    );
    expect(changed?.n).toBe(5);
  });

  it('are known by a result of the same edition', async () => {
    const rows = before();
    // A new result is a change of its office too, so the edition brings those of the five alone.
    const five = { ...rows, results: rowsOf(rows, 'results').slice(0, FIVE.length) };
    expect(await holdsOf({ ...rows, results: [] }, seated(five, FIVE))).toEqual([]);
  });

  it('leave the other changed offices counted: four pass and five hold', async () => {
    const rows = before();
    const others = (n: number): FixtureRows => ({
      ...rows,
      offices: rowsOf(rows, 'offices').map((row, index) =>
        index >= 10 && index < 10 + n ? { ...row, title: `Fixture Renamed ${String(index)}` } : row,
      ),
    });
    expect(await holdsOf(rows, seated(others(5), FIVE))).toEqual(HELD);
    const four = await load('2027-01-15T13:00:00Z', seated(others(4), FIVE));
    expect(four.stats.holds).toEqual([]);
  });
});

describe('a new holder who still counts', { timeout: TIMEOUT_MS }, () => {
  it('whose term began before the live edition', async () => {
    const rows = before();
    expect(await holdsOf(rows, seated(rows, FIVE, { since: '2027-01-13' }))).toEqual(HELD);
  });

  it('whose term has no known day, or is still to begin', async () => {
    const rows = before();
    expect(await holdsOf(rows, seated(rows, FIVE, { since: null }))).toEqual(HELD);
    const later = await load('2027-01-15T13:00:00Z', seated(rows, FIVE, { since: '2027-01-16' }));
    expect(later.stats.holds).toEqual(HELD);
  });

  it('whose result is not certified', async () => {
    const rows = before({ certified: false });
    expect(await holdsOf(rows, seated(rows, FIVE))).toEqual(HELD);
  });

  it('who won a primary alone', async () => {
    const rows = before({ kind: 'primary' });
    expect(await holdsOf(rows, seated(rows, FIVE))).toEqual(HELD);
  });

  it('who is not the winner', async () => {
    const rows = before();
    const loser = { name: 'Fixture Loser', last_name: 'Loser' };
    expect(await holdsOf(rows, seated(rows, FIVE, { person: loser }))).toEqual(HELD);
    const son = await load(
      '2027-01-15T13:00:00Z',
      seated(rows, FIVE, { person: { suffix: 'iii' } }),
    );
    expect(son.stats.holds).toEqual(HELD);
  });

  it('who won an election before the last one', async () => {
    const rows = before({ election_date: '2022-11-08' });
    const model = rowsOf(rows, 'results')[0] ?? {};
    const last = NAMES.map((_, index) =>
      contest(model, index + 1, {
        election_date: ELECTED_ON,
        candidates: [{ name: 'Fixture Other', party: null, votes: 9, winner: true }],
      }),
    );
    const both = { ...rows, results: [...rowsOf(rows, 'results'), ...last] };
    expect(await holdsOf(both, seated(both, FIVE))).toEqual(HELD);
  });

  it('who comes to an office that loses more holders than it gains', async () => {
    const rows = before();
    const model = rowsOf(rows, 'people')[0];
    const holders = rowsOf(rows, 'officeholders');
    // A second holder for each of the five, and a hundred more of one seat, so that the five who go
    // are too few for the shrink gate and only the hold can see them.
    const more = [...FIVE, ...Array.from({ length: 100 }, () => 20)].map((n, index) => ({
      office: seat(n),
      key: rosterPersonKey(seat(n), `fixture-more-${String(index)}`),
      slug: `fixture-more-${String(index)}`,
    }));
    const two: FixtureRows = {
      ...rows,
      people: [
        ...rowsOf(rows, 'people'),
        ...more.map(({ key, slug }) => ({
          ...model,
          source_key: key,
          slug,
          photo: null,
          origin: { created_by: 'bundle', key, datasets: ['census-gus'] },
        })),
      ],
      officeholders: [
        ...holders,
        ...more.map(({ office, key }) => ({
          ...holders.find((row) => row.office_key === office),
          source_key: officeholderKey(office, key, null),
          person_key: key,
        })),
      ],
    };
    // seated() drops both holders of a seat and names one.
    expect(await holdsOf(two, seated(two, FIVE))).toEqual(HELD);
  });
});
