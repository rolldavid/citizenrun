import type { BElection, BOffice, BOfficeholder, BPerson, BResult } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { election, holder, office, person, proof } from '../../bundle/testing/rows.ts';
import type { TermStartRule } from '../../templates/schema.ts';
import { nameParts, samePersonName } from '../derive/moved-seats.ts';
import { deriveHoldersWithOpenSeats } from '../derive/open-seats.ts';
import { applyWinnerHolds } from '../derive/winner-holds.ts';
import { RESULTS_URL, result } from '../derive/zz-derive.fixtures.ts';
import {
  findWantedResults,
  holdListsOlderThanVote,
  listDays,
  startedVotesByOffice,
  trackListNames,
} from './later-vote.ts';
import type { ListDay, ListReading } from './later-vote.ts';
import {
  LaterVoteRowSchema,
  ListNamesRowSchema,
  WantedResultRowSchema,
  listRowOf,
} from './later-vote-rows.ts';
import type { ListNamesRow } from './later-vote-rows.ts';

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
  /** The day the list states; null for one that states none. */
  readonly day?: string | null;
  readonly readOn?: string;
  /** What is known of a list that states no day: its last new name, or only its first reading. */
  readonly kind?: 'changed' | 'read';
  /** The names of the list on the nights before; the last night is `names` on `readOn`. */
  readonly before?: readonly (readonly [day: string, names: readonly string[]])[];
  readonly rows?: Readonly<Record<string, Partial<BOfficeholder>>>;
};

/** Runs the hold of stage 9b and then stage 10 over lists read again after the first day. */
function run(input: {
  readonly today: string;
  readonly offices: readonly BOffice[];
  readonly results: readonly BResult[];
  /** The dated votes of the offices, passed and to come. */
  readonly elections?: readonly BElection[];
  readonly lists: Readonly<Record<string, Listed>>;
  readonly rule?: TermStartRule | null;
  readonly state?: string;
  /** Who is known to have held an office before the new term. */
  readonly heldBefore?: readonly string[];
}) {
  const people: BPerson[] = [];
  const holders: BOfficeholder[] = [];
  const days = new Map<string, readonly ListDay[]>();
  for (const [key, list] of Object.entries(input.lists)) {
    const readOn = list.readOn ?? input.today;
    const nights = [...(list.before ?? []), [readOn, list.names] as const].map(([day, names]) =>
      names.map((name) => ({
        officeKey: key,
        name,
        nameKey: name.toLowerCase(),
        list: 'a',
        listedOn: null,
        firstSeenOn: null,
        readOn: day,
      })),
    );
    const tracked = nights.reduce<readonly ListNamesRow[]>(
      (rows, night) =>
        trackListNames(night, rows, readOn).map((row) => ListNamesRowSchema.parse(row)),
      [],
    );
    const tonight = listDays(nights.at(-1) ?? [], tracked);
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
      if (list.before !== undefined) {
        days.set(row.source_key, tonight.get(`${key}|${name.toLowerCase()}`) ?? []);
        continue;
      }
      days.set(row.source_key, [
        stated === null
          ? { day: readOn, kind: list.kind ?? 'read', names: list.names }
          : { day: stated, kind: 'stated', names: list.names },
      ]);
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
    votesOf: startedVotesByOffice({
      state,
      today: input.today,
      offices: input.offices,
      results: input.results,
      elections: input.elections ?? [],
      termStarts,
    }),
    officeholders: holders,
    people,
    daysOf: (row) => days.get(row.source_key) ?? [],
    heldBefore: (_office, name) =>
      (input.heldBefore ?? []).some((held) => samePersonName(name, nameParts(held))),
  });
  const derived = deriveHoldersWithOpenSeats(
    {
      today: input.today,
      state,
      offices: input.offices,
      termStarts,
      results: input.results,
      elections: input.elections ?? [],
      resultsCheckedAt: `${input.today}T06:00:00.000Z`,
      datasetOf: () => 'zz-results',
      holders: after.officeholders,
      people: new Map(people.map((row) => [row.source_key, row])),
      turnoverEvidence: new Map(
        after.listDays.map((row) => [row.holder_key, { textChangedOn: row.listed_on }] as const),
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

  it('of January is later than the vote for a new appointee, but a printed date alone never lets a losing incumbent beat the certified winner', () => {
    const newAppointee = { [MAYOR]: { names: ['New Nut'], day: '2027-01-12' } };
    expect(run({ ...oneSeat, lists: newAppointee, today: '2027-01-20' }).shown(MAYOR)).toEqual([
      'New Nut',
    ]);
    const staleLoser = { [MAYOR]: { names: ['Old Oak'], day: '2027-01-12' } };
    expect(run({ ...oneSeat, lists: staleLoser, today: '2027-01-20' }).shown(MAYOR)).toEqual([
      'Win Wood',
    ]);
  });

  it('without a day of its own counts from its last new name, and a first reading proves little', () => {
    const at = (readOn: string, kind: 'changed' | 'read', today: string) =>
      run({
        ...oneSeat,
        lists: { [MAYOR]: { names: ['New Nut'], day: null, readOn, kind } },
        today,
      }).shown(MAYOR);
    const today = '2027-06-01';
    // A new name since the first day: somebody was appointed.
    expect(at(FIRST_DAY, 'changed', today)).toEqual(['New Nut']);
    expect(at('2027-01-20', 'changed', '2027-01-20')).toEqual(['New Nut']);
    // The new name came before that day, so it cannot show the new term.
    expect(at(BEFORE, 'changed', today)).toEqual(['Win Wood']);
    // Read first in the weeks after it, the page can be of the old term.
    expect(at('2027-01-20', 'read', '2027-01-20')).toEqual(['Win Wood']);
    expect(at('2027-04-03', 'read', today)).toEqual(['Win Wood']);
    expect(at('2027-04-04', 'read', today)).toEqual(['New Nut']);
  });

  it('read for the first time proves nothing while it names somebody the vote replaced', () => {
    const at = (name: string, extra: { heldBefore?: string[]; results?: BResult[] } = {}) =>
      run({
        ...oneSeat,
        lists: { [MAYOR]: { names: [name], day: null, readOn: '2027-04-10' } },
        today: '2027-05-10',
        ...extra,
      }).shown(MAYOR);
    // Who lost, who won the vote before, and who is known to have held the office.
    expect(at('Old Oak')).toEqual(['Win Wood']);
    const earlier = vote(MAYOR, '2022-11-08', ['+Pat Elm']);
    expect(at('Pat Elm', { results: [...oneSeat.results, earlier] })).toEqual(['Win Wood']);
    expect(at('Pat Elm', { heldBefore: ['Pat Elm'] })).toEqual(['Win Wood']);
    expect(at('Pat Elm')).toEqual(['Pat Elm']);
  });

  it('is no list of the new term by the name of somebody the vote replaced', () => {
    const results = [
      vote(COUNCIL, '2024-11-05', ['+Ben Birch', '+Cal Cedar', '+Dee Elder']),
      vote(COUNCIL, VOTE, ['+Gus Hazel', '+Ivy Larch', 'Ann Ash', 'Eve Fir']),
    ];
    const at = (added: string[]) => {
      const reading = (name: string): ListReading => ({
        officeKey: COUNCIL,
        name,
        nameKey: name.toLowerCase(),
        list: 'a',
        listedOn: null,
        firstSeenOn: null,
        readOn: '2027-01-10',
      });
      const names = [...FIVE.slice(0, 4), ...added];
      const readings = names.map(reading);
      const first = trackListNames(FIVE.slice(0, 4).map(reading), [], '2026-12-28').map((row) => ({
        ...row,
        since: '2026-12-28',
      }));
      const days = listDays(readings, trackListNames(readings, first, '2027-01-10'));
      const people = names.map((name) => {
        const [first = '', last = ''] = name.split(' ');
        return person(`roster:${COUNCIL}:${name}`, { name, first_name: first, last_name: last });
      });
      return holdListsOlderThanVote({
        state: 'ZZ',
        today: '2027-01-10',
        offices: [council()],
        votesOf: startedVotesByOffice({
          state: 'ZZ',
          today: '2027-01-10',
          offices: [council()],
          results,
          elections: [],
          termStarts: new Map([[COUNCIL, JAN_5]]),
        }),
        people,
        officeholders: people.map((row) => holder(COUNCIL, row.source_key, { since: null })),
        daysOf: (row) =>
          days.get(row.person_key.replace(`roster:`, '').replace(':', '|').toLowerCase()) ?? [],
      }).rows.map((row) => row.replaced);
    };
    // The page left Eve Fir out on the first night, and she lost.
    expect(at(['Eve Fir'])).toEqual([['Ann Ash', 'Eve Fir']]);
    expect(at(['New Nut'])).toEqual([]);
  });

  it('names again who lost, once the winner it named has left the seat', () => {
    const at = (today: string, before: [string, string[]][]) =>
      run({ ...oneSeat, today, lists: { [MAYOR]: { names: ['Old Oak'], before } } }).shown(MAYOR);
    const old: [string, string[]] = ['2026-12-28', ['Old Oak']];
    const won: [string, string[]] = [FIRST_DAY, ['Win Wood']];
    const back: [string, string[]] = ['2027-03-01', ['Old Oak']];
    expect(at('2027-03-01', [old, won])).toEqual(['Old Oak']);
    // And on the nights after it.
    expect(at('2027-03-02', [old, won, back])).toEqual(['Old Oak']);
    // Without the winner on the list before, the name is of the old term.
    expect(at('2027-03-01', [old])).toEqual(['Win Wood']);
    expect(at('2027-03-01', [])).toEqual(['Win Wood']);
  });

  it('of a board names again who lost, once a winner it named has left', () => {
    const results = [
      vote(COUNCIL, '2024-11-05', ['+Ben Birch', '+Cal Cedar', '+Dee Elder']),
      vote(COUNCIL, VOTE, ['+Gus Hazel', '+Ivy Larch', 'Ann Ash', 'Eve Fir']),
    ];
    const at = (names: string[], before: [string, string[]][], today = '2027-03-01') =>
      run({ offices: [council()], results, today, lists: { [COUNCIL]: { names, before } } }).shown(
        COUNCIL,
      );
    const fresh = ['Ben Birch', 'Cal Cedar', 'Dee Elder', 'Gus Hazel', 'Ivy Larch'];
    const later = ['Ben Birch', 'Cal Cedar', 'Dee Elder', 'Eve Fir', 'Ivy Larch'];
    expect(
      at(later, [
        ['2026-12-28', FIVE],
        ['2027-01-10', fresh],
      ]),
    ).toEqual(later);
    // A winner still on the list has not made room: the name was only missing before.
    const partial = ['Ben Birch', 'Cal Cedar', 'Gus Hazel'];
    expect(at([...partial, 'Eve Fir'], [['2027-01-10', partial]])).not.toContain('Eve Fir');
  });

  it('keeps the winner of the full term over who won the rest of the old one that day', () => {
    const results = [
      vote(MAYOR, VOTE, ['+Yan Full', 'Old Oak']),
      vote(MAYOR, VOTE, ['+Xia Short', 'Old Oak'], {
        source_key: `${MAYOR}|${VOTE}|special|`,
        kind: 'special',
      }),
    ];
    for (const [name, readOn] of [
      ['Xia Short', '2026-11-20'],
      ['Old Oak', '2026-12-10'],
    ] as const) {
      const lists = { [MAYOR]: { names: [name], day: null, readOn } };
      for (const today of ['2027-02-11', '2027-06-01']) {
        expect(run({ offices: [mayor()], results, lists, today }).shown(MAYOR)).toEqual([
          'Yan Full',
        ]);
      }
    }
  });

  it('is not emptied by a primary for the rest of a term', () => {
    const primary = vote(MAYOR, '2026-08-04', ['+Ada Ivy', '+Bo Lime', 'Old Oak'], {
      source_key: `${MAYOR}|2026-08-04|primary||unexpired`,
      kind: 'primary',
    });
    const out = run({
      offices: [mayor()],
      results: [primary],
      lists: { [MAYOR]: { names: ['Old Oak'] } },
      today: '2026-11-20',
    });
    expect(out.shown(MAYOR)).toEqual(['Old Oak']);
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

  it('stays where no rule states the first day, and the office is counted', () => {
    const at = (today: string, list: Partial<Listed> = {}) =>
      run({ ...oneSeat, rule: null, today, lists: { [MAYOR]: { names: ['Old Oak'], ...list } } });
    expect(at('2027-02-10').after.counts).toEqual({});
    for (const today of ['2027-02-11', '2027-06-01']) {
      const out = at(today);
      expect(out.shown(MAYOR)).toEqual(['Old Oak']);
      expect(out.after.counts).toEqual({ first_day_unknown: 1, 'first_day_unknown:mayor': 1 });
      expect(out.after.rows).toEqual([]);
    }
    // The member's own cited term end has passed, or a list names the winner.
    const ends = (day: string) => ({
      rows: { 'Old Oak': { term_end: day, field_meta: { person: proof(), term_end: proof() } } },
    });
    expect(at('2027-02-11', ends('2026-12-31')).shown(MAYOR)).toEqual(['Win Wood']);
    expect(at('2027-02-11', ends('2027-09-30')).shown(MAYOR)).toEqual(['Old Oak']);
    expect(at('2027-02-11', { names: ['Old Oak', 'Win Wood'] }).shown(MAYOR)).toEqual(['Win Wood']);
  });

  it('stays when the vote has more winners than the office has seats', () => {
    const one = run({
      offices: [mayor()],
      results: [vote(MAYOR, VOTE, ['+Win Wood', '+Two Tied', 'Old Oak'])],
      lists: { [MAYOR]: { names: ['Old Oak'] } },
      today: FIRST_DAY,
    });
    expect(one.after.officeholders).toHaveLength(1);
    expect(one.after.counts).toEqual({ older_list_seats_wrong: 1 });
    const six = ['+Aa Bay', '+Bo Cork', '+Cy Dogwood', '+Di Ebony', '+Ed Fig', '+Flo Gum'];
    const board = run({
      offices: [council()],
      results: [vote(COUNCIL, VOTE, six)],
      lists: { [COUNCIL]: { names: FIVE } },
      today: FIRST_DAY,
    });
    expect(board.shown(COUNCIL)).toEqual(FIVE);
  });
});

describe('a vote that may not be the last one of the seat', () => {
  const today = '2026-12-28';
  const read = (name: string, extra: Partial<Listed> = {}): Listed => ({
    names: [name],
    day: null,
    readOn: '2026-12-27',
    ...extra,
  });
  type Case = Partial<Omit<Parameters<typeof run>[0], 'lists' | 'offices'>> & {
    readonly results: readonly BResult[];
    readonly list: Listed;
    readonly office?: Partial<BOffice>;
  };
  const go = ({ list, office: extra, ...input }: Case) =>
    run({ today, ...input, offices: [mayor(extra)], lists: { [MAYOR]: list } });
  /** The names shown for the mayor. */
  const at = (input: Case): string[] => [...new Set(go(input).shown(MAYOR))];
  const of2022 = vote(MAYOR, '2022-11-08', ['+Old Oak', 'New Nut']);
  const of2024 = vote(MAYOR, '2024-11-05', ['+Win Wood', 'Old Oak']);
  const passed = [election(MAYOR, VOTE)];

  it('leaves a list first read after a later election day without a result', () => {
    const input = { results: [of2022], elections: passed, list: read('New Nut') };
    const out = go(input);
    expect(out.shown(MAYOR)).toEqual(['New Nut']);
    expect(out.after.rows).toEqual([]);
    expect(out.after.counts).toEqual({ later_vote_missing: 1 });
    // The first day of the person listed stays unknown.
    expect(out.after.officeholders.map((row) => row.since)).toEqual([null]);
    expect(out.derived.officeholders).toEqual([]);
    // A primary fills no seat.
    const primary = election(MAYOR, '2026-06-23', { kind: 'primary', party: 'democratic' });
    const summer = { today: '2026-08-02', list: read('New Nut', { readOn: '2026-08-01' }) };
    expect(at({ ...input, ...summer, elections: [primary] })).toEqual(['Old Oak']);
  });

  it('replaces a list that named the person before that day', () => {
    const night: [string, string[]] = ['2026-08-01', ['New Nut']];
    for (const day of ['2026-11-02', '2026-11-04', today]) {
      const list = { names: ['New Nut'], readOn: day, before: [night] };
      expect(at({ results: [of2022], elections: passed, list, today: day })).toEqual(['Old Oak']);
    }
    const old = { names: ['New Nut'], day: '2021-05-20' };
    expect(at({ results: [of2022], elections: passed, list: old })).toEqual(['Old Oak']);
    // The list changed after that day and named the person then.
    const came: Listed = { names: ['New Nut'], before: [['2026-08-01', ['Old Oak']]] };
    expect(at({ results: [of2022], elections: passed, list: came })).toEqual(['New Nut']);
  });

  it('replaces a list that still names the winner too', () => {
    const list = read('New Nut', { names: ['New Nut', 'Old Oak'] });
    expect(at({ results: [of2022], elections: passed, list })).toEqual(['Old Oak']);
  });

  it('replaces a person whose own term has ended', () => {
    const rows = (row: Partial<BOfficeholder>) => ({
      list: read('New Nut', { rows: { 'New Nut': row } }),
    });
    const input = { results: [of2022], elections: passed };
    expect(at({ ...input, ...rows({ term_end: '2023-01-02' }) })).toEqual(['Old Oak']);
    expect(at({ ...input, ...rows({ term_ended_on: '2023-01-02' }) })).toEqual(['Old Oak']);
    expect(at({ ...input, ...rows({ term_end: '2030-12-31' }) })).toEqual(['New Nut']);
  });

  it('leaves the list when the next regular vote must have been held, dated or not', () => {
    expect(at({ results: [of2022], list: read('New Nut') })).toEqual(['New Nut']);
    const twoYears = { office: { term_years: 2 }, results: [of2024], list: read('Old Oak') };
    expect(at(twoYears)).toEqual(['Old Oak']);
    // The town moved its vote a year back, and the next one is dated.
    const of2023 = vote(MAYOR, '2023-11-07', ['+Win Wood', 'Old Oak']);
    const later = { today: '2027-12-28', list: read('Old Oak', { readOn: '2027-12-01' }) };
    expect(at({ results: [of2023], ...later })).toEqual(['Old Oak']);
    expect(at({ results: [of2023], ...later, elections: [election(MAYOR, '2028-11-07')] })).toEqual(
      ['Win Wood'],
    );
  });

  it('leaves the list when the later vote is on file without a certified winner', () => {
    const later = vote(MAYOR, VOTE, ['+New Nut', 'Old Oak'], { certified: false });
    expect(at({ results: [later, of2022], list: read('New Nut') })).toEqual(['New Nut']);
  });

  it('leaves no one but the marked winner of a later vote that is not certified', () => {
    const count = (names: string[], extra: Partial<BResult> = {}) =>
      vote(MAYOR, VOTE, names, { certified: false, ...extra });
    const runoff = election(MAYOR, '2026-12-01', { kind: 'general_runoff' });
    // Who trails, who did not stand, and a count that marks nobody.
    for (const names of [
      ['+Old Oak', 'New Nut'],
      ['+Old Oak', 'Jim Joe'],
      ['Old Oak', 'New Nut'],
    ]) {
      for (const elections of [[], passed, [...passed, runoff]]) {
        const results = [count(names), of2022];
        expect(at({ results, elections, list: read('New Nut') })).toEqual(['Old Oak']);
      }
    }
    // The runoff of a certified first round is missing: one of the first two can have won it.
    const afterRound = (names: string[]) =>
      at({
        results: [count(names, { certified: true }), of2022],
        elections: [...passed, runoff],
        list: read('New Nut'),
      });
    expect(afterRound(['+Old Oak', 'New Nut', 'Jim Joe'])).toEqual(['New Nut']);
    expect(afterRound(['+Old Oak', 'Jim Joe', 'New Nut'])).toEqual(['Old Oak']);
  });

  it('leaves no one but the winner of a certified special vote', () => {
    const won = vote(MAYOR, VOTE, ['+New Nut', 'Jim Joe'], {
      source_key: `${MAYOR}|${VOTE}|special|`,
      kind: 'special',
    });
    for (const elections of [[], [election(MAYOR, VOTE, { kind: 'special' })]]) {
      const input = { results: [won, of2024], elections };
      expect(at({ ...input, list: read('New Nut') })).toEqual(['New Nut']);
      // The seat of who lost in 2024 is empty until the first day of the special winner is known.
      expect(at({ ...input, list: read('Old Oak') })).toEqual([]);
    }
  });

  it('still counts while the winners of the later vote wait for their first day', () => {
    const later = vote(MAYOR, VOTE, ['+New Nut', 'Old Oak']);
    const input = { results: [later, of2022], elections: passed };
    expect(at({ ...input, list: read('New Nut') })).toEqual(['Old Oak']);
    expect(at({ ...input, list: read('New Nut'), today: FIRST_DAY })).toEqual(['New Nut']);
    expect(at({ ...input, list: read('Old Oak'), today: FIRST_DAY })).toEqual(['New Nut']);
  });

  it('still replaces the name of who lost the last vote', () => {
    // An auditor of 2024 with the next votes in 2028, and a town that voted in November 2025.
    const next = [
      election(MAYOR, '2028-06-06', { kind: 'primary', party: 'democratic' }),
      election(MAYOR, '2028-11-07'),
    ];
    const list = read('Old Oak');
    expect(at({ results: [of2024], elections: next, list })).toEqual(['Win Wood']);
    const town = {
      state: 'CT',
      office: { office_type_id: 'municipal-treasurer', term_years: 2 },
      results: [vote(MAYOR, '2025-11-04', ['+Win Wood', 'Old Oak'])],
      list,
    };
    expect(at(town)).toEqual(['Win Wood']);
    expect(at({ ...town, elections: [election(MAYOR, '2025-11-04')] })).toEqual(['Win Wood']);
  });

  it('still replaces the list from the first day of the winners of November 2026', () => {
    const input = {
      results: [vote(MAYOR, VOTE, ['+Win Wood', 'Old Oak'])],
      // The rules date a runoff that nobody needed.
      elections: [...passed, election(MAYOR, '2026-12-01', { kind: 'general_runoff' })],
      list: read('Old Oak'),
    };
    expect(at({ ...input, today: BEFORE })).toEqual(['Old Oak']);
    expect(at({ ...input, today: FIRST_DAY })).toEqual(['Win Wood']);
  });

  it('leaves the list after a special vote without a result, but not after one before the term', () => {
    const special = (date: string) => election(MAYOR, date, { kind: 'special' });
    const input = { results: [of2024], list: read('Old Oak') };
    expect(at({ ...input, elections: [special('2025-05-13')] })).toEqual(['Old Oak']);
    // It filled the last weeks of the term before.
    expect(at({ ...input, elections: [special('2024-12-10')] })).toEqual(['Win Wood']);
    // The winner of a special vote on file, whose first day is not known yet.
    const won = vote(MAYOR, VOTE, ['+Old Oak'], {
      source_key: `${MAYOR}|${VOTE}|special|`,
      kind: 'special',
    });
    expect(at({ results: [won, of2024], list: read('Old Oak') })).toEqual(['Old Oak']);
  });

  it('counts a retention vote for nothing: it seats nobody else', () => {
    const judge = {
      office: { office_type_id: 'trial-judge', term_years: 2 },
      results: [of2024],
      elections: [election(MAYOR, VOTE, { kind: 'retention' })],
      list: read('Old Oak'),
    };
    expect(at(judge)).toEqual(['Win Wood']);
  });

  it('counts a primary that can elect outright only where no general follows', () => {
    const june = election(MAYOR, '2026-06-02', { kind: 'primary', elects_outright: true });
    const input = {
      results: [vote(MAYOR, '2022-06-07', ['+Win Wood', 'Old Oak'])],
      today: '2026-08-02',
      list: read('Old Oak', { readOn: '2026-08-01' }),
      office: { term_years: 6 },
    };
    expect(at({ ...input, elections: [june, ...passed] })).toEqual(['Win Wood']);
    expect(at({ ...input, elections: [june] })).toEqual(['Old Oak']);
  });

  describe('because it was a first round', () => {
    const round = (votes: readonly number[], extra: Partial<BResult> = {}): BResult =>
      result(MAYOR, '2025-11-04', {
        total_votes: votes.reduce((sum, n) => sum + n, 0),
        candidates: ['Win Wood', 'New Nut', 'Old Oak'].map((name, i) => ({
          name,
          party: null,
          votes: votes[i] ?? 0,
          winner: i === 0,
        })),
        ...extra,
      });
    const open = round([400, 350, 250]);
    const decided = round([510, 350, 140]);
    const list = read('New Nut');

    it('leaves the list that names the second when a runoff is dated', () => {
      const elections = [election(MAYOR, '2025-12-02', { kind: 'general_runoff' })];
      expect(at({ results: [open], elections, list })).toEqual(['New Nut']);
      expect(at({ results: [decided], elections, list })).toEqual(['Win Wood']);
      // The total can count blank ballots.
      const blank = round([480, 300, 40], { total_votes: 1000 });
      expect(at({ results: [blank], elections, list })).toEqual(['Win Wood']);
    });

    it('leaves the list of an Idaho city, which can require a majority', () => {
      const idaho = { state: 'ID', results: [open], list };
      expect(at(idaho)).toEqual(['New Nut']);
      expect(at({ ...idaho, results: [decided] })).toEqual(['Win Wood']);
      expect(at({ ...idaho, office: { office_type_id: 'county-clerk' } })).toEqual(['Win Wood']);
      // The third was in no runoff, and a list from before the vote shows none.
      expect(at({ ...idaho, list: read('Old Oak') })).toEqual(['Win Wood']);
      const before = { names: ['New Nut'], day: '2024-05-01' };
      expect(at({ ...idaho, list: before })).toEqual(['Win Wood']);
    });

    it('leaves a list that named the second between the runoff and the first day', () => {
      const early = read('New Nut', { readOn: '2025-12-10' });
      expect(at({ state: 'ID', results: [open], list: early })).toEqual(['New Nut']);
    });

    it('leaves the list of a Mississippi school board, which needs a majority', () => {
      const board = { state: 'MS', office: { office_type_id: 'school-board' }, list };
      expect(at({ ...board, results: [open] })).toEqual(['New Nut']);
      expect(at({ ...board, results: [decided] })).toEqual(['Win Wood']);
    });

    it('goes by the runoff when its result is on file', () => {
      const runoff = vote(MAYOR, '2025-12-02', ['+New Nut', 'Win Wood'], {
        source_key: `${MAYOR}|2025-12-02|general_runoff|`,
        kind: 'general_runoff',
      });
      for (const name of ['New Nut', 'Win Wood']) {
        expect(at({ state: 'ID', results: [open, runoff], list: read(name) })).toEqual(['New Nut']);
      }
    });

    it('counts as before where nothing says that a runoff is possible', () => {
      expect(at({ results: [open], list })).toEqual(['Win Wood']);
    });

    it('takes the leader off the seat held before only when a list names the leader there', () => {
      const council5 = (name: string) => {
        const out = run({
          state: 'ID',
          today,
          offices: [council(), mayor()],
          results: [open],
          lists: {
            [COUNCIL]: { names: ['Win Wood', ...FIVE.slice(1)], day: '2025-10-01' },
            [MAYOR]: read(name),
          },
        });
        expect(out.shown(MAYOR)).toEqual([name]);
        return out.shown(COUNCIL);
      };
      expect(council5('New Nut')).toContain('Win Wood');
      expect(council5('Win Wood')).not.toContain('Win Wood');
    });
  });

  it('of a board names its winners whose term still runs, whatever vote is missing', () => {
    const half2024 = vote(COUNCIL, '2024-11-05', ['+Gus Hazel', '+Ivy Larch', 'Ann Ash']);
    const half2026 = vote(COUNCIL, VOTE, ['+Cal Cedar', '+Dee Elder', '+Eve Fir']);
    const elections = [
      election(COUNCIL, '2025-05-13', { kind: 'special' }),
      election(COUNCIL, VOTE),
      election(COUNCIL, '2028-11-07'),
    ];
    const names = ['Ann Ash', 'Cal Cedar', 'Dee Elder', 'Eve Fir'];
    const now = ['Cal Cedar', 'Dee Elder', 'Eve Fir', 'Gus Hazel', 'Ivy Larch'];
    for (const results of [[half2024, half2026], [half2024]]) {
      for (const list of [
        { names, day: null, readOn: '2026-12-27' },
        { names: names.slice(1), day: '2024-05-01' },
      ]) {
        const lists = { [COUNCIL]: list };
        const out = run({ today, offices: [council()], results, elections, lists });
        expect(out.shown(COUNCIL)).toEqual(now);
      }
    }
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

  it('lets a special vote of the same day remove nobody', () => {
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
    // Nor does it later: who lost it stays until a list or a cited day says otherwise.
    expect(
      run({ offices: [council()], results, lists, today: '2027-02-20' }).shown(COUNCIL),
    ).toEqual(['Cal Cedar', 'Dee Elder', 'Eve Fir', 'Gus Hazel', 'Ivy Larch']);
  });

  it('believes every name of a list that names all the winners', () => {
    const names = ['Gus Hazel', 'Ivy Larch', 'Ben Birch', 'Cal Cedar', 'App Ointee'];
    for (const kind of ['read', 'changed'] as const) {
      const out = run({
        offices: [council()],
        results: [
          vote(COUNCIL, '2022-11-08', ['+Ann Ash', '+Ben Birch']),
          vote(COUNCIL, VOTE, ['+Gus Hazel', '+Ivy Larch', 'Ann Ash']),
        ],
        lists: { [COUNCIL]: { names, day: null, readOn: '2026-12-20', kind } },
        today,
      });
      expect(out.shown(COUNCIL)).toEqual([...names].sort());
    }
  });

  it('of three seats all filled that day keeps nobody who won only the rest of the old term', () => {
    const won = ['Gus Hazel', 'Ivy Larch', 'Kay Maple'];
    const out = run({
      offices: [council({ seats: 3 })],
      results: [
        vote(
          COUNCIL,
          VOTE,
          won.map((name) => `+${name}`),
        ),
        vote(COUNCIL, VOTE, ['+Sho Rowan'], {
          source_key: `${COUNCIL}|${VOTE}|special|`,
          kind: 'special',
        }),
      ],
      lists: {
        [COUNCIL]: {
          names: ['Sho Rowan', 'Ben Birch', 'Cal Cedar'],
          day: null,
          readOn: '2026-11-20',
        },
      },
      today: '2027-02-11',
    });
    expect(out.shown(COUNCIL)).toEqual(won);
  });

  it('tells a father who lost from the son who won', () => {
    const out = run({
      offices: [council()],
      results: [vote(COUNCIL, VOTE, ['+Sam Oak Jr.', 'Sam Oak'])],
      lists: { [COUNCIL]: { names: ['Sam Oak', 'Ben Birch'] } },
      today,
    });
    expect(out.shown(COUNCIL)).toEqual(['Ben Birch', 'Sam Oak Jr.']);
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

  it('stays on both where the old list can be of the new term or its age is not known', () => {
    for (const [readOn, kind] of [
      ['2027-02-15', 'read'],
      ['2027-01-12', 'changed'],
    ] as const) {
      const out = run({
        offices: [council(), mayor()],
        results: [elected],
        lists: {
          [COUNCIL]: { names: FIVE, day: null, readOn, kind },
          [MAYOR]: { names: ['Cal Cedar'], day: null, readOn },
        },
        today: '2027-02-15',
      });
      expect(out.shown(COUNCIL)).toEqual(FIVE);
      expect(out.shown(MAYOR)).toEqual(['Cal Cedar']);
    }
  });

  it('stays on both where the council counts its mayor as a member', () => {
    // The council's own list names the mayor who left, so it will name the next one too.
    const names = [...FIVE, 'Old Oak'];
    const lists = { [COUNCIL]: { names }, [MAYOR]: mayorList };
    const out = run({
      offices: [council({ seats: 6 }), mayor()],
      results: [elected],
      lists,
      today: FIRST_DAY,
    });
    expect(out.shown(COUNCIL)).toContain('Cal Cedar');
    // The same without a list of mayors, from the vote before.
    const votes = run({
      offices: [council({ seats: 6 }), mayor()],
      results: [elected, vote(MAYOR, '2022-11-08', ['+Old Oak'])],
      lists: { [COUNCIL]: { names } },
      today: FIRST_DAY,
    });
    expect(votes.shown(COUNCIL)).toContain('Cal Cedar');
  });

  it('stays when the other term began before November 2025', () => {
    const out = run({
      offices: [council(), mayor()],
      results: [vote(MAYOR, '2024-11-05', ['+Cal Cedar', 'Old Oak'])],
      lists: {
        [COUNCIL]: { names: FIVE, day: '2024-06-01' },
        [MAYOR]: { names: ['Cal Cedar'], day: null },
      },
      today: '2026-12-28',
    });
    expect(out.shown(COUNCIL)).toEqual(FIVE);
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
    expect(at('Cal Cedar Jr.')).toEqual(['Cal Cedar Jr.']);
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
  const reading = (name: string, extra: Partial<ListReading> = {}): ListReading => ({
    officeKey: COUNCIL,
    name,
    nameKey: name.toLowerCase(),
    list: 'a',
    listedOn: null,
    firstSeenOn: null,
    readOn: '2026-12-27',
    ...extra,
  });
  /** Reads the names each night and returns since when the list gives them. */
  const nights = (...read: readonly (readonly [string, readonly string[]])[]) => {
    let rows: ListNamesRow[] = [];
    for (const [readOn, names] of read) {
      rows = trackListNames(
        names.map((name) => reading(name, { readOn })),
        rows,
        readOn,
      ).map((row) => ListNamesRowSchema.parse(row));
    }
    return rows.map((row) => [row.since, row.changed]);
  };

  it('is not the day it is read again', () => {
    expect(nights(['2026-12-27', ['Ann Ash']], ['2027-02-15', ['Ann Ash']])).toEqual([
      ['2026-12-27', false],
    ]);
    // Another way to write the name, and a name missing for one night, are no news either.
    expect(
      nights(
        ['2026-12-27', ['Ann Ash', 'Ben Birch']],
        ['2027-01-10', ['Ann Ash']],
        ['2027-01-11', ['Ann Q. Ash', 'Ben Birch']],
      ),
    ).toEqual([['2026-12-27', false]]);
  });

  it('is the day somebody new was named', () => {
    expect(
      nights(['2026-12-27', ['Ann Ash']], ['2027-01-10', ['New Nut']], ['2027-02-15', ['New Nut']]),
    ).toEqual([['2027-01-10', true]]);
  });

  it('keeps the line of a list that was not read for a while', () => {
    const [before] = trackListNames([reading('Ann Ash')], [], '2026-12-27');
    expect(trackListNames([], before === undefined ? [] : [before], '2027-06-01')).toEqual([
      before,
    ]);
    expect(trackListNames([], before === undefined ? [] : [before], '2028-06-01')).toEqual([]);
  });

  it('starts from the first sightings a directory keeps', () => {
    const start = (a: string, b: string | null) =>
      trackListNames(
        [reading('Ann Ash', { firstSeenOn: a }), reading('Ben Birch', { firstSeenOn: b })],
        [],
        '2026-12-27',
      ).map((row) => [row.since, row.changed]);
    expect(start('2026-06-01', '2026-07-01')).toEqual([['2026-07-01', true]]);
    expect(start('2026-06-01', '2026-06-01')).toEqual([['2026-06-01', false]]);
    expect(start('2026-06-01', null)).toEqual([['2026-12-27', false]]);
  });

  it('is its own day where it states one, beside those of other lists with the name', () => {
    const readings = [
      reading('Ann Ash', { listedOn: MAY }),
      reading('Ben Birch', { listedOn: MAY }),
      reading('Ben Birch', { list: 'b' }),
    ];
    const days = listDays(readings, trackListNames(readings, [], '2026-12-27'));
    const names = ['Ann Ash', 'Ben Birch'];
    expect(days.get(`${COUNCIL}|ann ash`)).toEqual([{ day: MAY, kind: 'stated', names }]);
    expect(days.get(`${COUNCIL}|ben birch`)).toEqual([
      { day: MAY, kind: 'stated', names },
      { day: '2026-12-27', kind: 'read', names: ['Ben Birch'] },
    ]);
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

describe('printed term end day protection', () => {
  const jan1: TermStartRule = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
  const vote2023 = vote(MAYOR, '2023-11-07', ['+Win Wood', 'Old Oak']);

  it('protects a sitting single-seat holder who lost the last vote when the page prints a term end after the running term start, and writes a review row', () => {
    const out = run({
      today: '2026-12-28',
      offices: [mayor()],
      results: [vote2023],
      rule: jan1,
      lists: {
        [MAYOR]: {
          names: ['Old Oak'],
          day: null,
          readOn: '2026-12-27',
          rows: {
            'Old Oak': {
              term_end: '2028-01-01',
              field_meta: {
                person: proof({ checked_at: '2026-12-27T08:00:00.000Z' }),
                term_end: proof({ checked_at: '2026-12-27T08:00:00.000Z' }),
              },
            },
          },
        },
      },
    });
    expect(out.after.held).toEqual([]);
    expect(out.shown(MAYOR)).toEqual(['Old Oak']);
    expect(out.derived.officeholders).toEqual([]);
    expect(out.derived.conflicts).toHaveLength(1);
    expect(out.derived.counts['holder_conflict']).toBe(1);
  });

  it('does not protect an outgoing holder when an old page prints a term end on or before the new term start', () => {
    for (const oldEnd of ['2023-12-31', '2024-01-01']) {
      const out = run({
        today: '2026-12-28',
        offices: [mayor()],
        results: [vote2023],
        rule: jan1,
        lists: {
          [MAYOR]: {
            names: ['Old Oak'],
            day: null,
            readOn: '2026-12-27',
            rows: {
              'Old Oak': {
                term_end: oldEnd,
                field_meta: {
                  person: proof({ checked_at: '2026-12-27T08:00:00.000Z' }),
                  term_end: proof({ checked_at: '2026-12-27T08:00:00.000Z' }),
                },
              },
            },
          },
        },
      });
      expect(out.after.held).toHaveLength(1);
      expect(out.shown(MAYOR)).toEqual(['Win Wood']);
      expect(out.derived.conflicts).toEqual([]);
    }
  });

  it('protects a board member who lost the last vote when the page prints a term end after the running term start', () => {
    const out = run({
      today: '2026-12-28',
      offices: [council({ seats: 4 })],
      results: [vote(COUNCIL, '2023-11-07', ['+Gus Hazel', '+Ivy Larch', 'Ann Ash', 'Eve Fir'])],
      rule: jan1,
      lists: {
        [COUNCIL]: {
          names: ['Ann Ash', 'Ben Birch', 'Cal Cedar', 'Ivy Larch'],
          day: null,
          readOn: '2026-12-27',
          rows: {
            'Ann Ash': { term_end: '2028-01-01' },
            'Ben Birch': { term_end: '2028-01-01' },
            'Cal Cedar': { term_end: '2028-01-01' },
            'Ivy Larch': { term_end: '2028-01-01' },
          },
        },
      },
    });
    expect(out.after.held).toEqual([]);
    expect(out.shown(COUNCIL)).toEqual(['Ann Ash', 'Ben Birch', 'Cal Cedar', 'Ivy Larch']);
    expect(out.derived.conflicts).toHaveLength(1);
  });
});

describe('findWantedResults', () => {
  it('queues boards whose list filing date predates an election with no certified result on file, with zero person names', () => {
    const mudA = office('tx-headwaters-mud-board', {
      office_type_id: 'water-district-board',
      seats: 5,
    });
    const mudB = office('tx-montgomery-mud-67-board', {
      office_type_id: 'water-district-board',
      seats: 5,
    });
    const mudC = office('tx-east-montgomery-id-board', {
      office_type_id: 'water-district-board',
      seats: 5,
    });
    const out = findWantedResults({
      today: '2026-12-29',
      offices: [mudA, mudB, mudC],
      elections: [
        election('tx-headwaters-mud-board', '2026-05-02'),
        election('tx-montgomery-mud-67-board', '2026-05-02'),
        election('tx-east-montgomery-id-board', '2026-05-02'),
      ],
      results: [
        // MUD 67 already has a certified result on file -> must NOT be queued.
        vote('tx-montgomery-mud-67-board', '2026-05-02', ['+Alex Sample', '+Morgan Example']),
      ],
      readings: [
        // Headwaters MUD filed March 3, 2026 (before May 2, 2026 vote) with NO result on file -> QUEUED!
        {
          officeKey: 'tx-headwaters-mud-board',
          name: 'Casey Fiction',
          nameKey: 'casey fiction',
          list: 'tx-spdpid',
          listedOn: '2026-03-03',
          firstSeenOn: null,
          readOn: '2026-12-29',
        },
        // MUD 67 filed Feb 26, 2026, but certified result IS on file -> NOT queued.
        {
          officeKey: 'tx-montgomery-mud-67-board',
          name: 'Jordan Mock',
          nameKey: 'jordan mock',
          list: 'tx-spdpid',
          listedOn: '2026-02-26',
          firstSeenOn: null,
          readOn: '2026-12-29',
        },
        // East Montgomery ID filed July 13, 2026 (AFTER May 2, 2026 vote) -> NOT queued.
        {
          officeKey: 'tx-east-montgomery-id-board',
          name: 'Taylor Test',
          nameKey: 'taylor test',
          list: 'tx-spdpid',
          listedOn: '2026-07-13',
          firstSeenOn: null,
          readOn: '2026-12-29',
        },
      ],
    });
    expect(out.counts).toEqual({ wanted_results_queued: 1 });
    expect(out.rows).toEqual([
      {
        office_key: 'tx-headwaters-mud-board',
        election_date: '2026-05-02',
        list_date: '2026-03-03',
        list_source: 'tx-spdpid',
      },
    ]);
    expect(WantedResultRowSchema.safeParse(out.rows[0]).success).toBe(true);
    expect(JSON.stringify(out.rows)).not.toContain('Casey');
  });
});
