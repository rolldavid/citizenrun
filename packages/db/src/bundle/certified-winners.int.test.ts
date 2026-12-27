import {
  civicId,
  electionKey,
  filingTrackKey,
  officeholderKey,
  rosterPersonKey,
} from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  fixtureSurname,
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
// winner does not count towards the hold on changed offices, when nothing else about it changes. In
// most cases five of the state's twenty offices change, which is over the fifth that holds a load.

const TODAY = '2027-01-15';
const ELECTED_ON = '2026-11-03';
const TIMEOUT_MS = 60_000;
/** The seats with a result of the last election, unless a case has more offices. */
const CONTESTED = 10;
const FIVE = [1, 2, 3, 4, 5];

type Row = Record<string, unknown>;

const seat = (n: number): string => `zz-fixture-seat-${String(n).padStart(3, '0')}`;
const nameOf = (n: number): string => fixtureSurname(n);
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

/** Twenty offices, with the results of the last election for the first ten. */
function before(change: Contest = {}, offices = 20, contested = CONTESTED): FixtureRows {
  const rows = zzBundle({ today: TODAY, offices, results: 1 });
  const model = rowsOf(rows, 'results')[0] ?? {};
  const results = Array.from({ length: contested }, (_, i) => contest(model, i + 1, change));
  return { ...rows, results };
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

/**
 * `rows` with a hundred more holders of one seat, so that the five who go are too few for the shrink
 * gate and only the hold can see them, and with a second holder in each of `seconds`.
 */
function withCrowd(rows: FixtureRows, seconds: readonly number[] = []): FixtureRows {
  const model = rowsOf(rows, 'people')[0];
  const holders = rowsOf(rows, 'officeholders');
  const more = [...seconds, ...Array.from({ length: 100 }, () => 20)].map((n, index) => ({
    office: seat(n),
    key: rosterPersonKey(seat(n), `fixture-more-${String(index)}`),
    slug: `fixture-more-${String(index)}`,
  }));
  return {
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

  it('are the winners of an election at most a year before', async () => {
    const rows = before({ election_date: '2026-01-15' });
    expect(await holdsOf(rows, seated(rows, FIVE))).toEqual([]);
  });

  it('are the winners of either of two seats of one day', async () => {
    const rows = before();
    const other = rowsOf(rows, 'results').map((row) => ({
      ...row,
      source_key: `${String(row.source_key)}|ward-1`,
      candidates: [{ name: 'Fixture Other', party: null, votes: 9, winner: true }],
    }));
    const both = { ...rows, results: [...other, ...rowsOf(rows, 'results')] };
    expect(await holdsOf(both, seated(both, FIVE))).toEqual([]);
  });

  it('are judged by the day the pipeline seated them, which begins before the day of the load', async () => {
    const rows = before();
    expect((await load('2027-01-14T12:00:00Z', rows)).status).toBe('loaded');
    // It is still the 14th in Pago Pago.
    const at = '2027-01-15T10:50:00Z';
    const early = await load(at, seated(rows, FIVE, { since: '2027-01-16' }));
    expect(early.stats.holds).toEqual(HELD);
    const next = await load('2027-01-15T10:55:00Z', seated(rows, FIVE, { since: '2027-01-15' }));
    expect(next.stats.holds).toEqual([]);
    expect(next.status).toBe('loaded');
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
    const last = Array.from({ length: CONTESTED }, (_, index) =>
      contest(model, index + 1, {
        election_date: ELECTED_ON,
        candidates: [{ name: 'Fixture Other', party: null, votes: 9, winner: true }],
      }),
    );
    const both = { ...rows, results: [...rowsOf(rows, 'results'), ...last] };
    expect(await holdsOf(both, seated(both, FIVE))).toEqual(HELD);
  });

  it('whose only result comes with the same edition', async () => {
    // The holders of an edition are made from its results: a wrong one would vouch for itself.
    const rows = before();
    const five = { ...rows, results: rowsOf(rows, 'results').slice(0, FIVE.length) };
    expect(await holdsOf({ ...rows, results: [] }, seated(five, FIVE))).toEqual(HELD);
  });

  it('who won an election more than a year before', async () => {
    const rows = before({ election_date: '2026-01-14' });
    expect(await holdsOf(rows, seated(rows, FIVE))).toEqual(HELD);
  });

  it('who comes to an office that loses more holders than it gains', async () => {
    const rows = before();
    const two = withCrowd(rows, FIVE);
    // seated() drops both holders of a seat and names one.
    expect(await holdsOf(two, seated(two, FIVE))).toEqual(HELD);
  });
});

describe('an office with a certified winner and another change', { timeout: TIMEOUT_MS }, () => {
  const inFive = (row: Row): boolean => FIVE.some((n) => String(row.office_key) === seat(n));
  const edit = (
    rows: FixtureRows,
    file: keyof FixtureRows,
    which: (row: Row) => boolean,
    change: (row: Row) => Row,
  ): FixtureRows => ({
    ...rows,
    [file]: rowsOf(rows, file).map((row) => (which(row) ? { ...row, ...change(row) } : row)),
  });

  it('counts when the same fault multiplies its pay by ten: 50 of 200', async () => {
    const fifty = Array.from({ length: 50 }, (_, i) => i + 1);
    const rows = edit(
      before({}, 200, 50),
      'offices',
      () => true,
      () => ({ pay_annual_cents: 4_000_000 }),
    );
    const next = seated(rows, fifty);
    const seats = new Set(fifty.map(seat));
    const dear = edit(
      next,
      'offices',
      (row) => seats.has(String(row.source_key)),
      () => ({ pay_annual_cents: 40_000_000 }),
    );
    expect(await holdsOf(rows, dear)).toEqual(HELD);
    // Without the fault the same fifty pass.
    expect((await load('2027-01-15T13:00:00Z', next)).stats.holds).toEqual([]);
  });

  it.each<[string, (rows: FixtureRows) => FixtureRows]>([
    [
      'its election',
      (rows) => edit(rows, 'elections', inFive, () => ({ turnout_class: 'presidential_general' })),
    ],
    [
      'a filing track',
      (rows) =>
        edit(
          rows,
          'filing_tracks',
          (row) => FIVE.some((n) => String(row.election_key).startsWith(`${seat(n)}|`)),
          () => ({ fee_cents: 12_300 }),
        ),
    ],
    ['a restated result', (rows) => edit(rows, 'results', inFive, () => ({ total_votes: 1_001 }))],
    [
      'a new result',
      (rows) => {
        const model = rowsOf(rows, 'results')[0] ?? {};
        const older = FIVE.map((n) => contest(model, n, { election_date: '2022-11-08' }));
        return { ...rows, results: [...rowsOf(rows, 'results'), ...older] };
      },
    ],
  ])('counts: %s', async (_name, change) => {
    const rows = before();
    expect(await holdsOf(rows, seated(change(rows), FIVE))).toEqual(HELD);
  });

  /** `rows` whose five results have each candidate as `change` makes it. */
  const candidatesOf = (rows: FixtureRows, change: (candidate: Row) => Row): FixtureRows =>
    edit(rows, 'results', inFive, (row) => ({ candidates: (row.candidates as Row[]).map(change) }));

  it('does not count when its winner only gains a person key', async () => {
    const rows = before();
    const named = candidatesOf(rows, (candidate) =>
      candidate.winner === true ? { ...candidate, person_key: personKey(1) } : candidate,
    );
    expect(await holdsOf(rows, seated(named, FIVE))).toEqual([]);
  });

  it('counts when a candidate has another number of votes', async () => {
    const rows = before();
    const recounted = candidatesOf(rows, (candidate) =>
      candidate.winner === true ? candidate : { ...candidate, votes: 401 },
    );
    expect(await holdsOf(rows, seated(recounted, FIVE))).toEqual(HELD);
  });

  it('counts: a filing track it loses', async () => {
    // Three more tracks an election, so that the five lost are too few for the shrink gate.
    const plain = before();
    const rows: FixtureRows = {
      ...plain,
      filing_tracks: rowsOf(plain, 'filing_tracks').flatMap((row) => [
        row,
        ...(['independent', 'write_in', 'incumbent'] as const).map((track) => ({
          ...row,
          track,
          source_key: filingTrackKey(String(row.election_key), track),
        })),
      ]),
    };
    const lost = new Set(
      rowsOf(rows, 'elections')
        .filter((row) => inFive(row) && row.kind === 'general')
        .map((row) => filingTrackKey(String(row.source_key), 'write_in')),
    );
    const tracks = rowsOf(rows, 'filing_tracks').filter((row) => !lost.has(String(row.source_key)));
    expect(lost.size).toBe(FIVE.length);
    expect(await holdsOf(rows, seated({ ...rows, filing_tracks: tracks }, FIVE))).toEqual(HELD);
  });

  /** `rows` with a second member, who stays, in each of the five offices, and `change` on them. */
  function withStayer(rows: FixtureRows, change: Row = {}): FixtureRows {
    const key = (n: number): string => rosterPersonKey(seat(n), 'fixture-stayer');
    const person = rowsOf(rows, 'people')[0];
    const holder = rowsOf(rows, 'officeholders')[0];
    const since = change.since === undefined ? '2025-01-06' : (change.since as string | null);
    return {
      ...rows,
      people: [
        ...rowsOf(rows, 'people'),
        ...FIVE.map((n) => ({
          ...person,
          source_key: key(n),
          slug: `fixture-stayer-${String(n)}`,
          name: `Fixture Stayer ${String(n)}`,
          photo: null,
          origin: { created_by: 'bundle', key: key(n), datasets: ['census-gus'] },
        })),
      ],
      officeholders: [
        ...rowsOf(rows, 'officeholders'),
        ...FIVE.map((n) => ({
          ...holder,
          office_key: seat(n),
          person_key: key(n),
          term_end: '2029-01-01',
          ...change,
          source_key: officeholderKey(seat(n), key(n), since),
          since,
        })),
      ],
    };
  }

  it('passes beside a member who stays as they were', async () => {
    const rows = before();
    expect(await holdsOf(withStayer(rows), withStayer(seated(rows, FIVE)))).toEqual([]);
  });

  it.each<[string, Row]>([
    ['the first day, and with it the row', { since: TODAY }],
    ['the end of the term', { term_end: '2031-01-01' }],
  ])('passes beside a member who stays for a new term: %s', async (_name, change) => {
    const rows = before();
    expect(await holdsOf(withStayer(rows), withStayer(seated(rows, FIVE), change))).toEqual([]);
  });

  it('counts when a member who stays moves to another seat', async () => {
    const rows = before();
    const moved = withStayer(seated(rows, FIVE), { seat_label: 'Seat 2' });
    expect(await holdsOf(withStayer(rows), moved)).toEqual(HELD);
  });

  it('counts when a member who stays is named twice', async () => {
    const rows = before();
    const next = withStayer(seated(rows, FIVE));
    const again = withStayer(rows, { since: TODAY });
    const twice = rowsOf(again, 'officeholders').slice(rowsOf(rows, 'officeholders').length);
    next.officeholders = [...rowsOf(next, 'officeholders'), ...twice];
    expect(await holdsOf(withStayer(rows), next)).toEqual(HELD);
  });

  it('passes when a result gets the day its winner takes office', async () => {
    const rows = before();
    const next = seated(rows, FIVE);
    const dated = edit(next, 'results', inFive, () => ({
      takes_office_on: TODAY,
      takes_office_basis: 'cited_term_start',
    }));
    expect(await holdsOf(rows, dated)).toEqual([]);
  });

  it('counts when a past holder changes', async () => {
    const rows = before();
    const past = withStayer(rows, { until: '2026-06-30' });
    const next = withStayer(seated(rows, FIVE), { until: '2026-07-31' });
    expect(await holdsOf(past, next)).toEqual(HELD);
  });

  it('counts when a past holder comes into the file', async () => {
    const rows = before();
    const next = withStayer(seated(rows, FIVE), { until: '2026-06-30' });
    expect(await holdsOf(rows, next)).toEqual(HELD);
  });

  it('passes when the holder who leaves stays in the file as a past one', async () => {
    const rows = before();
    const next = seated(rows, FIVE);
    const closed = rowsOf(rows, 'officeholders')
      .filter(inFive)
      .map((row) => ({ ...row, until: TODAY }));
    next.officeholders = [...rowsOf(next, 'officeholders'), ...closed];
    expect(await holdsOf(rows, next)).toEqual([]);
  });

  describe('where everybody is elected again', () => {
    /** The holders of the five offices in the rows of a new term. */
    const renewed = (rows: FixtureRows, change: Row = {}): FixtureRows =>
      edit(rows, 'officeholders', inFive, (row) => ({
        since: TODAY,
        term_end: '2031-01-01',
        source_key: officeholderKey(String(row.office_key), String(row.person_key), TODAY),
        ...change,
      }));

    it('does not count', async () => {
      const rows = before();
      expect(await holdsOf(rows, renewed(rows))).toEqual([]);
    });

    it('counts when they change seats', async () => {
      const rows = before();
      expect(await holdsOf(rows, renewed(rows, { seat_label: 'Seat 2' }))).toEqual(HELD);
    });

    it('counts when a column of the office changes', async () => {
      const rows = before();
      const renamed = edit(
        rows,
        'offices',
        (row) => FIVE.some((n) => row.source_key === seat(n)),
        () => ({
          title: 'Fixture Renamed',
        }),
      );
      expect(await holdsOf(rows, renewed(renamed))).toEqual(HELD);
    });

    it('counts when somebody who won nothing joins them', async () => {
      const rows = before();
      expect(await holdsOf(rows, withStayer(renewed(rows)))).toEqual(HELD);
    });

    it('counts when one of them leaves', async () => {
      const rows = withCrowd(before());
      expect(await holdsOf(withStayer(rows), renewed(rows))).toEqual(HELD);
    });

    it('counts when a past holder leaves the file', async () => {
      const rows = withCrowd(before());
      const past = withStayer(rows, { until: '2026-06-30' });
      expect(await holdsOf(past, renewed(rows))).toEqual(HELD);
    });
  });

  it('counts when a past holder leaves the file', async () => {
    const rows = withCrowd(before());
    const past = withStayer(rows, { until: '2026-06-30' });
    expect(await holdsOf(past, seated(rows, FIVE))).toEqual(HELD);
    const kept = seated(rows, FIVE);
    const same = await load('2027-01-15T13:00:00Z', withStayer(kept, { until: '2026-06-30' }));
    expect(same.stats.holds).toEqual([]);
  });
});

describe(
  'sixty boards of two hundred offices on the first day of a term',
  { timeout: TIMEOUT_MS },
  () => {
    const SIXTY = Array.from({ length: 60 }, (_, i) => i + 1);
    type Member = { readonly surname: string; readonly since: string; readonly termEnd: string };
    const surname = (n: number, member: number): string => fixtureSurname(n + member * 200);
    const OLD = { since: '2023-01-02', termEnd: '2026-12-31' };
    const NEW = { since: TODAY, termEnd: '2030-12-31' };

    /** `rows` with `members(n)` as the holders of each board `n`. */
    function boards(rows: FixtureRows, members: (n: number) => readonly Member[]): FixtureRows {
      const person = rowsOf(rows, 'people')[0];
      const holder = rowsOf(rows, 'officeholders')[0];
      const all = SIXTY.flatMap((n) =>
        members(n).map((member) => {
          const slug = `fixture-${member.surname.toLowerCase()}`;
          return { ...member, office: seat(n), slug, key: rosterPersonKey(seat(n), slug) };
        }),
      );
      return {
        ...rows,
        people: [
          ...rowsOf(rows, 'people'),
          ...all.map(({ key, slug, surname: last }) => ({
            ...person,
            source_key: key,
            slug,
            name: `Fixture ${last}`,
            first_name: 'Fixture',
            middle_name: null,
            last_name: last,
            suffix: null,
            photo: null,
            origin: { created_by: 'bundle', key, datasets: ['census-gus'] },
          })),
        ],
        officeholders: [
          ...rowsOf(rows, 'officeholders').filter(
            (row) => !SIXTY.some((n) => row.office_key === seat(n)),
          ),
          ...all.map(({ office, key, since, termEnd }) => ({
            ...holder,
            source_key: officeholderKey(office, key, since),
            office_key: office,
            person_key: key,
            since,
            term_end: termEnd,
          })),
        ],
      };
    }

    /** Four seats a board: members 0 and 1 are elected again, 2 and 3 are new after 4 and 5. */
    function states(): { rows: FixtureRows; old: FixtureRows } {
      const plain = before({}, 200, 0);
      const model = rowsOf(zzBundle({ today: TODAY, offices: 1, results: 1 }), 'results')[0] ?? {};
      const rows = {
        ...plain,
        results: SIXTY.map((n) =>
          contest(model, n, {
            candidates: [0, 1, 2, 3].map((member) => ({
              name: `Fixture ${surname(n, member)}`,
              party: null,
              votes: 100,
              winner: true,
            })),
          }),
        ),
      };
      const old = boards(rows, (n) =>
        [0, 1, 4, 5].map((member) => ({ surname: surname(n, member), ...OLD })),
      );
      return { rows, old };
    }
    const next = (rows: FixtureRows, again: Omit<Member, 'surname'>, wrong = false): FixtureRows =>
      boards(rows, (n) => [
        ...[0, 1].map((member) => ({ surname: surname(n, member), ...again })),
        { surname: surname(n, 2), ...NEW },
        { surname: surname(n, wrong ? 6 : 3), ...NEW },
      ]);

    it.each([
      ['in the same rows with a new end of the term', { ...OLD, termEnd: NEW.termEnd }],
      ['in new rows', NEW],
    ])('two new members beside two elected again pass: %s', async (_name, again) => {
      const { rows, old } = states();
      expect(await holdsOf(old, next(rows, again))).toEqual([]);
    });

    it('a new member who won nothing holds the load', async () => {
      const { rows, old } = states();
      expect(await holdsOf(old, next(rows, NEW, true))).toEqual(HELD);
    });
  },
);
