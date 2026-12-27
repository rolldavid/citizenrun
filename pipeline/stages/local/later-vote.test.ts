import type { BOffice, BOfficeholder, BPerson, BResult } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { holder, office, person, proof } from '../../bundle/testing/rows.ts';
import type { TermStartRule } from '../../templates/schema.ts';
import { deriveHoldersWithOpenSeats, listRowOf } from '../derive/open-seats.ts';
import { applyWinnerHolds } from '../derive/winner-holds.ts';
import { RESULTS_URL, result } from '../derive/zz-derive.fixtures.ts';
import { LaterVoteRowSchema, holdListsOlderThanVote, listDays } from './later-vote.ts';
import type { ListDay } from './later-vote.ts';

const COUNCIL = 'zz-town-council';
const MAYOR = 'zz-town-mayor';
const MAY = '2026-05-20';
const VOTE = '2026-11-03';
const BEFORE = '2027-01-03';
const FIRST_DAY = '2027-01-04';
const JAN_5: TermStartRule = {
  month: 1,
  day: null,
  nth_weekday: { n: 1, weekday: 'mon' },
  year_offset: 1,
};

const council = (extra: Partial<BOffice> = {}): BOffice =>
  office(COUNCIL, { office_type_id: 'city-council', term_years: 4, seats: 5, ...extra });
const mayor = (extra: Partial<BOffice> = {}): BOffice =>
  office(MAYOR, { office_type_id: 'mayor', term_years: 4, ...extra });

/** A vote: names with a leading `+` won. */
function vote(officeKey: string, date: string, names: string[], extra: Partial<BResult> = {}) {
  return result(officeKey, date, {
    candidates: names.map((name, i) => ({
      name: name.replace(/^\+/u, ''),
      party: null,
      votes: 900 - i,
      winner: name.startsWith('+'),
    })),
    ...extra,
  });
}

type Listed = {
  readonly names: readonly string[];
  readonly day?: string | null;
  readonly readOn?: string;
  readonly rows?: Readonly<Record<string, Partial<BOfficeholder>>>;
};

/** Runs the hold of stage 9b and then stage 10 over lists read again after the first day. */
function run(input: {
  readonly today: string;
  readonly offices: readonly BOffice[];
  readonly results: readonly BResult[];
  readonly lists: Readonly<Record<string, Listed>>;
  readonly rule?: TermStartRule | null;
  readonly state?: string;
}) {
  const people: BPerson[] = [];
  const holders: BOfficeholder[] = [];
  const days = new Map<string, ListDay>();
  for (const [key, list] of Object.entries(input.lists)) {
    const readOn = list.readOn ?? input.today;
    for (const name of list.names) {
      const [first = '', ...rest] = name.split(' ');
      const personKey = `roster:${key}:${name.toLowerCase()}`;
      people.push(person(personKey, { name, first_name: first, last_name: rest.at(-1) ?? null }));
      const row = holder(key, personKey, {
        source_key: `${key}|${personKey}|`,
        since: null,
        field_meta: {
          person: proof({
            checked_at: `${readOn}T08:00:00.000Z`,
            source_url: `https://example.test/${key}`,
          }),
        },
        ...list.rows?.[name],
      });
      holders.push(row);
      const stated = list.day === undefined ? MAY : list.day;
      days.set(row.source_key, { day: stated ?? readOn, statedDay: stated });
    }
  }
  const termStarts = new Map<string, TermStartRule>(
    input.rule === null ? [] : input.offices.map((o) => [o.slug, input.rule ?? JAN_5]),
  );
  const state = input.state ?? 'ZZ';
  const after = holdListsOlderThanVote({
    state,
    today: input.today,
    offices: input.offices,
    results: input.results,
    elections: [],
    termStarts,
    officeholders: holders,
    people,
    dayOf: (row) => days.get(row.source_key) ?? null,
  });
  const derived = deriveHoldersWithOpenSeats(
    {
      today: input.today,
      state,
      offices: input.offices,
      termStarts,
      results: input.results,
      resultsCheckedAt: `${input.today}T06:00:00.000Z`,
      datasetOf: () => 'zz-results',
      holders: after.officeholders,
      people: new Map(people.map((row) => [row.source_key, row])),
      turnoverEvidence: new Map(
        after.officeholders.flatMap((row) => {
          const stated = days.get(row.source_key)?.statedDay ?? null;
          return stated === null ? [] : [[row.source_key, { printedDate: stated }] as const];
        }),
      ),
    },
    after.rows.map((row) => LaterVoteRowSchema.parse(row)),
  );
  const nameOf = new Map([...people, ...derived.people].map((row) => [row.source_key, row.name]));
  const shown = (key: string): string[] =>
    [...after.officeholders, ...derived.officeholders]
      .filter((row) => row.office_key === key)
      .map((row) => nameOf.get(row.person_key) ?? '?')
      .sort();
  return { after, derived, shown };
}

const FIVE = ['Ann Ash', 'Ben Birch', 'Cal Cedar', 'Dee Elder', 'Eve Fir'];

describe('a list older than the last certified vote', () => {
  const oneSeat = {
    offices: [mayor()],
    results: [vote(MAYOR, VOTE, ['+Win Wood', 'Old Oak'])],
  };

  it('of May gives way to the winner of November on the first day of the new term', () => {
    const lists = { [MAYOR]: { names: ['Old Oak'] } };
    const before = run({ ...oneSeat, lists, today: BEFORE });
    expect(before.shown(MAYOR)).toEqual(['Old Oak']);
    expect(before.after.rows).toEqual([]);
    expect(before.derived.elects.map((row) => [row.name, row.takes_office_on])).toEqual([
      ['Win Wood', FIRST_DAY],
    ]);

    const after = run({ ...oneSeat, lists, today: FIRST_DAY });
    expect(after.shown(MAYOR)).toEqual(['Win Wood']);
    expect(after.after.counts).toEqual({ older_list_replaced: 1 });
  });

  it('of December gives way too: it names who served until the new term', () => {
    const lists = { [MAYOR]: { names: ['Old Oak'], day: '2026-12-10' } };
    expect(run({ ...oneSeat, lists, today: FIRST_DAY }).shown(MAYOR)).toEqual(['Win Wood']);
  });

  it('of January is later than the vote and wins, also when it names the old member', () => {
    for (const name of ['New Nut', 'Old Oak']) {
      const lists = { [MAYOR]: { names: [name], day: '2027-01-12' } };
      expect(run({ ...oneSeat, lists, today: '2027-01-20' }).shown(MAYOR)).toEqual([name]);
    }
  });

  it('without a day of its own is as old as its reading', () => {
    const list = (readOn: string) => ({ [MAYOR]: { names: ['New Nut'], day: null, readOn } });
    const today = '2027-01-20';
    expect(run({ ...oneSeat, lists: list('2026-10-01'), today }).shown(MAYOR)).toEqual([
      'Win Wood',
    ]);
    expect(run({ ...oneSeat, lists: list('2027-01-12'), today }).shown(MAYOR)).toEqual(['New Nut']);
  });

  it('keeps the sitting member who won again, however the name is written', () => {
    for (const [listed, won] of [
      ['Pat Oak', '+Pat Q. Oak'],
      ['Pat Oak', '+Pat Oak Jr.'],
      ['Bill Oak', '+William Oak'],
    ] as const) {
      const out = run({
        offices: [mayor()],
        results: [vote(MAYOR, VOTE, [won, 'Win Wood'])],
        lists: { [MAYOR]: { names: [listed] } },
        today: FIRST_DAY,
      });
      expect(out.after.held).toEqual([]);
      expect(out.shown(MAYOR)).toEqual([listed]);
    }
  });

  it('changes nothing for a held winner, an uncertified vote or a stand-in office', () => {
    const lists = { [MAYOR]: { names: ['Old Oak'] } };
    const offices = [mayor()];
    const [won] = oneSeat.results;
    if (won === undefined) throw new Error('no result');
    const held = applyWinnerHolds({
      state: 'ZZ',
      offices,
      results: [won],
      holds: [
        {
          state: 'ZZ',
          office_slug: MAYOR,
          winner_name: 'Win Wood',
          election_date: VOTE,
        } as Parameters<typeof applyWinnerHolds>[0]['holds'][number],
      ],
    });
    expect(held.heldCount).toBe(1);
    for (const results of [held.results, [{ ...won, certified: false }]]) {
      expect(run({ offices, results, lists, today: FIRST_DAY }).shown(MAYOR)).toEqual(['Old Oak']);
    }
    const placeholder = run({
      offices: [council({ seats: 1, placeholder: true })],
      results: [vote(COUNCIL, VOTE, ['+Win Wood'])],
      lists: { [COUNCIL]: { names: FIVE } },
      today: FIRST_DAY,
    });
    expect(placeholder.after.held).toEqual([]);
  });

  it('waits for the winner 100 days where no rule states the first day', () => {
    const lists = { [MAYOR]: { names: ['Old Oak'] } };
    const at = (today: string) => run({ ...oneSeat, lists, today, rule: null }).shown(MAYOR);
    expect(at('2027-02-10')).toEqual(['Old Oak']);
    expect(at('2027-02-11')).toEqual(['Win Wood']);
  });
});

describe('a board that elects in halves', () => {
  const today = FIRST_DAY;

  it('keeps the members whose seat was not up and seats the winners beside them', () => {
    const out = run({
      offices: [council()],
      results: [
        vote(COUNCIL, '2022-11-08', ['+Ann Ash', '+Ben Birch']),
        vote(COUNCIL, '2024-11-05', ['+Cal Cedar', '+Dee Elder', '+Eve Fir']),
        vote(COUNCIL, VOTE, ['+Gus Hazel', '+Ivy Larch', 'Ann Ash']),
      ],
      lists: { [COUNCIL]: { names: FIVE } },
      today,
    });
    expect(out.shown(COUNCIL)).toEqual([
      'Cal Cedar',
      'Dee Elder',
      'Eve Fir',
      'Gus Hazel',
      'Ivy Larch',
    ]);
    expect(out.after.counts).toEqual({ older_list_replaced: 2 });
    expect(out.derived.officeholders.map(listRowOf)).toEqual([
      `${COUNCIL}|roster:${COUNCIL}:ann ash|`,
      `${COUNCIL}|roster:${COUNCIL}:ann ash|`,
    ]);
  });

  it('goes by the last day of each term where the list prints it', () => {
    const ends = (term_end: string): Partial<BOfficeholder> => ({ term_end });
    const out = run({
      offices: [council()],
      results: [vote(COUNCIL, VOTE, ['+Gus Hazel', '+Ben Birch'])],
      lists: {
        [COUNCIL]: {
          names: FIVE,
          rows: {
            'Ann Ash': ends('2026-12-31'),
            'Ben Birch': ends('2026-12-31'),
            'Cal Cedar': ends('2028-12-31'),
            'Dee Elder': ends('2028-12-31'),
            'Eve Fir': ends('2028-12-31'),
          },
        },
      },
      today,
    });
    expect(out.shown(COUNCIL)).toEqual([
      'Ben Birch',
      'Cal Cedar',
      'Dee Elder',
      'Eve Fir',
      'Gus Hazel',
    ]);
  });

  it('never drops the board because one seat voted: with no word on who left, all stay', () => {
    const out = run({
      offices: [council()],
      results: [vote(COUNCIL, VOTE, ['+Gus Hazel'])],
      lists: { [COUNCIL]: { names: FIVE } },
      today,
    });
    expect(out.shown(COUNCIL)).toEqual(FIVE);
    expect(out.after.counts).toEqual({ older_list_undecided: 1 });
  });

  it('gives way whole when the vote filled every seat', () => {
    const won = ['Gus Hazel', 'Ivy Larch', 'Ann Ash'];
    const out = run({
      offices: [council({ seats: 3 })],
      results: [
        vote(
          COUNCIL,
          VOTE,
          won.map((name) => `+${name}`),
        ),
      ],
      lists: { [COUNCIL]: { names: ['Ann Ash', 'Ben Birch', 'Cal Cedar'] } },
      today,
    });
    expect(out.shown(COUNCIL)).toEqual([...won].sort());
  });

  it('seats a winner on a seat the older list has open', () => {
    const out = run({
      offices: [council()],
      results: [vote(COUNCIL, VOTE, ['+Gus Hazel'])],
      lists: { [COUNCIL]: { names: FIVE.slice(0, 4) } },
      today,
    });
    expect(out.after.held).toEqual([]);
    expect(out.shown(COUNCIL)).toEqual([...FIVE.slice(0, 4), 'Gus Hazel'].sort());
  });

  it('counts a special vote of the same day as a seat taken', () => {
    const special = vote(COUNCIL, VOTE, ['+Kai Maple', 'Cal Cedar'], {
      source_key: `${COUNCIL}|${VOTE}|special|`,
      kind: 'special',
    });
    const results = [
      vote(COUNCIL, '2022-11-08', ['+Ann Ash', '+Ben Birch']),
      vote(COUNCIL, VOTE, ['+Gus Hazel', '+Ivy Larch', 'Ann Ash', 'Ben Birch']),
      special,
    ];
    const lists = { [COUNCIL]: { names: FIVE } };
    // The regular winners sit from the first day; the first day of the special one is not known.
    expect(run({ offices: [council()], results, lists, today }).shown(COUNCIL)).toEqual([
      'Cal Cedar',
      'Dee Elder',
      'Eve Fir',
      'Gus Hazel',
      'Ivy Larch',
    ]);
    // Then who lost the seat goes, and nobody is named for it.
    expect(
      run({ offices: [council()], results, lists, today: '2027-02-20' }).shown(COUNCIL),
    ).toEqual(['Dee Elder', 'Eve Fir', 'Gus Hazel', 'Ivy Larch']);
  });

  it('leaves the other judges when one is retained', () => {
    const bench = office('zz-court', { office_type_id: 'trial-judge', term_years: 6, seats: 3 });
    const names = ['Ann Ash', 'Ben Birch', 'Cal Cedar'];
    const kept = (name: string, retained: boolean) =>
      vote('zz-court', VOTE, [name], {
        source_key: `zz-court|${VOTE}|retention|${name}`,
        kind: 'retention',
        retained,
        yes_votes: 10,
        no_votes: 5,
      });
    for (const results of [
      [kept('Ann Ash', true)],
      [kept('Ann Ash', true), kept('Ben Birch', false)],
      [kept('Someone Else', true)],
    ]) {
      const out = run({ offices: [bench], results, lists: { 'zz-court': { names } }, today });
      expect(out.shown('zz-court')).toEqual(names);
    }
  });

  it('leaves a Connecticut board alone', () => {
    const out = run({
      state: 'CT',
      offices: [council({ seats: 2 })],
      results: [vote(COUNCIL, VOTE, ['+Gus Hazel', '+Ivy Larch'])],
      lists: { [COUNCIL]: { names: ['Ann Ash', 'Ben Birch'] } },
      today,
    });
    expect(out.shown(COUNCIL)).toEqual(['Ann Ash', 'Ben Birch']);
  });
});

describe('a winner who takes another seat of the same body', () => {
  const elected = vote(MAYOR, VOTE, ['+Cal Cedar', 'Old Oak']);
  const mayorList = { names: ['Old Oak'] };

  it('leaves the seat of a board without numbers open from the first day', () => {
    const input = {
      offices: [council(), mayor()],
      results: [elected, vote(COUNCIL, '2024-11-05', ['+Cal Cedar', '+Dee Elder', '+Eve Fir'])],
      lists: { [COUNCIL]: { names: FIVE }, [MAYOR]: mayorList },
    };
    const before = run({ ...input, today: BEFORE });
    expect(before.shown(COUNCIL)).toEqual(FIVE);
    const after = run({ ...input, today: FIRST_DAY });
    expect(after.shown(COUNCIL)).toEqual(['Ann Ash', 'Ben Birch', 'Dee Elder', 'Eve Fir']);
    expect(after.shown(MAYOR)).toEqual(['Cal Cedar']);
    expect(after.after.counts).toMatchObject({ older_list_moved_seat: 1 });
  });

  it('leaves a numbered seat open, also when only votes name the members', () => {
    const seat = (n: number) =>
      council({
        slug: `${COUNCIL}-seat-${String(n)}`,
        source_key: `${COUNCIL}-seat-${String(n)}`,
        seats: 1,
        body_size: 3,
      });
    const [one, two] = [seat(1), seat(2)];
    const results = [
      vote(one.slug, '2024-11-05', ['+Cal Cedar']),
      vote(two.slug, '2024-11-05', ['+Dee Elder']),
      elected,
    ];
    const offices = [one, two, mayor()];
    const votesOnly = run({ offices, results, lists: {}, today: FIRST_DAY });
    expect(votesOnly.shown(one.slug)).toEqual([]);
    expect(votesOnly.shown(two.slug)).toEqual(['Dee Elder']);
    expect(votesOnly.shown(MAYOR)).toEqual(['Cal Cedar']);
    expect(run({ offices, results, lists: {}, today: BEFORE }).shown(one.slug)).toEqual([
      'Cal Cedar',
    ]);

    // From one numbered seat to another.
    const swap = [
      vote(one.slug, '2024-11-05', ['+Cal Cedar']),
      vote(two.slug, VOTE, ['+Cal Cedar']),
    ];
    const swapped = run({ offices, results: swap, lists: {}, today: FIRST_DAY });
    expect(swapped.shown(one.slug)).toEqual([]);
    expect(swapped.shown(two.slug)).toEqual(['Cal Cedar']);
  });

  it('stays where a list of the new term, or one list of both offices, names the member', () => {
    const results = [elected];
    const offices = [council(), mayor()];
    const later = run({
      offices,
      results,
      lists: { [COUNCIL]: { names: FIVE, day: '2027-01-12' } },
      today: '2027-01-20',
    });
    expect(later.shown(COUNCIL)).toEqual(FIVE);
    const url = proof({ source_url: 'https://example.test/one-page' });
    const row = { 'Cal Cedar': { field_meta: { person: url } } };
    const both = run({
      offices,
      results,
      lists: {
        [COUNCIL]: { names: FIVE, day: null, rows: row },
        [MAYOR]: { names: ['Cal Cedar'], day: null, rows: row },
      },
      today: '2027-01-20',
    });
    expect(both.shown(COUNCIL)).toEqual(FIVE);
  });

  it('stays when the term as mayor is long over, or when both seats were won on one day', () => {
    const lists = { [COUNCIL]: { names: FIVE, day: null } };
    const old = vote(MAYOR, '2018-11-06', ['+Cal Cedar']);
    for (const offices of [
      [council(), mayor()],
      [mayor(), council()],
    ]) {
      expect(run({ offices, results: [old], lists, today: FIRST_DAY }).shown(COUNCIL)).toEqual(
        FIVE,
      );
      const sameDay = [elected, vote(COUNCIL, VOTE, ['+Cal Cedar'])];
      expect(run({ offices, results: sameDay, lists, today: FIRST_DAY }).shown(COUNCIL)).toEqual(
        FIVE,
      );
    }
  });

  it('is not somebody else of nearly the same name, nor of another town', () => {
    const at = (name: string, extra: Partial<BOffice> = {}) =>
      run({
        offices: [council(), mayor(extra)],
        results: [vote(COUNCIL, '2024-11-05', [`+${name}`]), elected],
        lists: {},
        today: FIRST_DAY,
      }).shown(COUNCIL);
    expect(at('Cal Cedar III')).toEqual(['Cal Cedar III']);
    expect(at('Cal Cedar', { jurisdiction_key: 'census:other' })).toEqual(['Cal Cedar']);
    expect(at('Cal Cedar')).toEqual([]);
  });
});

describe('more running winners than seats', () => {
  it('names nobody of the older vote', () => {
    const out = run({
      offices: [council()],
      results: [
        vote(COUNCIL, '2024-11-05', ['+Ann Ash', '+Ben Birch', '+Cal Cedar']),
        vote(COUNCIL, VOTE, ['+Dee Elder', '+Eve Fir', '+Gus Hazel']),
      ],
      lists: {},
      today: FIRST_DAY,
    });
    expect(out.shown(COUNCIL)).toEqual(['Dee Elder', 'Eve Fir', 'Gus Hazel']);
    expect(out.derived.counts['derived_older_winners_held']).toBe(3);
  });

  it('keeps the older winners when the one too many became mayor', () => {
    const out = run({
      offices: [council(), mayor()],
      results: [
        vote(COUNCIL, '2024-11-05', ['+Ann Ash', '+Ben Birch', '+Cal Cedar']),
        vote(COUNCIL, VOTE, ['+Dee Elder', '+Eve Fir', '+Gus Hazel']),
        vote(MAYOR, VOTE, ['+Cal Cedar']),
      ],
      lists: {},
      today: FIRST_DAY,
    });
    expect(out.shown(COUNCIL)).toEqual([
      'Ann Ash',
      'Ben Birch',
      'Dee Elder',
      'Eve Fir',
      'Gus Hazel',
    ]);
  });
});

describe('the day of a list', () => {
  const entry = (nameKey: string, extra: object = {}) => ({
    officeKey: COUNCIL,
    nameKey,
    list: 'a',
    listedOn: null,
    firstSeenOn: null,
    readOn: '2027-01-05',
    ...extra,
  });

  it('is its own day before the day of its reading, and the newest of two lists', () => {
    const days = listDays([
      entry('ann ash', { listedOn: MAY }),
      entry('ben birch', { listedOn: MAY }),
      entry('ben birch', { list: 'b', readOn: '2026-12-30' }),
    ]);
    expect(days.get(`${COUNCIL}|ann ash`)).toEqual({ day: MAY, statedDay: MAY });
    expect(days.get(`${COUNCIL}|ben birch`)).toEqual({ day: '2026-12-30', statedDay: MAY });
  });

  it('is the day of the newest name where a list without a day keeps its first sightings', () => {
    const seen = (a: string, b: string | null) =>
      listDays([entry('ann ash', { firstSeenOn: a }), entry('ben birch', { firstSeenOn: b })]).get(
        `${COUNCIL}|ann ash`,
      )?.day;
    expect(seen('2026-06-01', '2026-07-01')).toBe('2026-07-01');
    expect(seen('2026-06-01', '2027-01-04')).toBe('2027-01-04');
    expect(seen('2026-06-01', null)).toBe('2027-01-05');
  });
});

it('cites the result for every winner it seats', () => {
  const out = run({
    offices: [mayor()],
    results: [vote(MAYOR, VOTE, ['+Win Wood'])],
    lists: { [MAYOR]: { names: ['Old Oak'] } },
    today: FIRST_DAY,
  });
  expect(out.derived.officeholders[0]).toMatchObject({
    since: FIRST_DAY,
    field_meta: { person: { source_url: RESULTS_URL } },
  });
});
