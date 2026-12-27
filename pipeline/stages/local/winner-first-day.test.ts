import type { BOffice, BOfficeholder, BPerson, BResult } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { holder, office, person, proof } from '../../bundle/testing/rows.ts';
import type { TermStartRule } from '../../templates/schema.ts';
import { deriveHolders } from '../derive/holders.ts';
import { RESULTS_URL, result } from '../derive/zz-derive.fixtures.ts';
import { startedVotesByOffice } from './later-vote.ts';
import type { ListDay } from './later-vote.ts';
import { keepWinnerFirstDays } from './winner-first-day.ts';
import type { ShownBefore } from './winner-first-day.ts';

const SEAT = 'zz-town-commission-1';
const FIRST_DAY = '2027-01-04';
const TODAY = '2027-01-12';
const RULE: TermStartRule = {
  month: 1,
  day: null,
  nth_weekday: { n: 1, weekday: 'mon' },
  year_offset: 1,
};
const NOBODY: ShownBefore = { officeholders: [], people: [] };

const seat = (extra: Partial<BOffice> = {}): BOffice =>
  office(SEAT, { office_type_id: 'city-council', term_years: 4, ...extra });

/** A vote of November: names with a leading `+` won. */
const vote = (names: readonly string[], date = '2026-11-03', extra: Partial<BResult> = {}) =>
  result(SEAT, date, {
    candidates: names.map((name, i) => ({
      name: name.replace(/^\+/u, ''),
      party: null,
      votes: 900 - i,
      winner: name.startsWith('+'),
    })),
    ...extra,
  });

type Row = { readonly key?: string; readonly since?: string };

/** What a list gives, or gave in the run before. */
function list(names: readonly string[], extra: Row = {}): ShownBefore {
  const people: BPerson[] = [];
  const officeholders: BOfficeholder[] = [];
  for (const name of names) {
    const [first = '', ...rest] = name.replace(/ (?:Jr|Sr)\.$/u, '').split(' ');
    const key = extra.key ?? `roster:${SEAT}:${name.toLowerCase()}`;
    const since = extra.since ?? null;
    people.push(
      person(key, {
        name,
        first_name: first,
        last_name: rest.at(-1) ?? null,
        suffix: / (Jr|Sr)\.$/u.exec(name)?.[1] ?? null,
      }),
    );
    officeholders.push(
      holder(SEAT, key, {
        source_key: `${SEAT}|${key}|${since ?? ''}`,
        since,
        field_meta: { person: proof(), ...(since === null ? {} : { since: proof() }) },
      }),
    );
  }
  return { people, officeholders };
}

type Night = {
  readonly results: readonly BResult[];
  readonly offices?: readonly BOffice[];
  readonly rule?: TermStartRule | null;
  readonly today?: string;
};

const termStartsOf = ({ rule = RULE }: Night) =>
  new Map<string, TermStartRule>(rule === null ? [] : [[SEAT, rule]]);

/** The holders stage 10 shows while no list names anybody. */
function fromVote(night: Night): ShownBefore {
  const today = night.today ?? TODAY;
  return deriveHolders({
    today,
    state: 'ZZ',
    offices: night.offices ?? [seat()],
    termStarts: termStartsOf(night),
    results: night.results,
    resultsCheckedAt: `${today}T06:00:00.000Z`,
    datasetOf: () => 'zz-results',
    holders: [],
    people: new Map(),
  });
}

function keep(
  night: Night & {
    readonly tonight: ShownBefore;
    readonly listed?: ShownBefore;
    readonly voted?: ShownBefore;
    readonly day?: ListDay;
  },
) {
  const offices = night.offices ?? [seat()];
  const out = keepWinnerFirstDays({
    officeholders: night.tonight.officeholders,
    people: night.tonight.people,
    offices,
    votesOf: startedVotesByOffice({
      state: 'ZZ',
      today: night.today ?? TODAY,
      offices,
      results: night.results,
      elections: [],
      termStarts: termStartsOf(night),
    }),
    daysOf: () => [night.day ?? { day: TODAY, kind: 'changed' }],
    listed: night.listed ?? NOBODY,
    voted: night.voted ?? NOBODY,
    checkedAt: `${TODAY}T06:00:00.000Z`,
  });
  return { ...out, since: out.officeholders.map((row) => row.since) };
}

describe('a list that begins to name the winner shown from the vote', () => {
  const night = { results: [vote(['+Robert Q. Wood', 'Old Oak'])] };

  it('keeps the person, the row and the cited first day, tonight and on the nights after', () => {
    const voted = fromVote(night);
    const [shown] = voted.officeholders;
    expect(shown).toMatchObject({ since: FIRST_DAY });
    let listed = list(['Old Oak']);
    let before: ShownBefore = voted;
    for (const name of ['Robert Wood', 'Robert Wood', 'Bob Wood']) {
      const tonight = list([name]);
      const out = keep({ ...night, tonight, listed, voted: before });
      expect(out.officeholders).toEqual([
        {
          ...tonight.officeholders[0],
          source_key: shown?.source_key,
          person_key: shown?.person_key,
          since: FIRST_DAY,
          field_meta: {
            person: tonight.officeholders[0]?.field_meta['person'],
            since: {
              source_url: RESULTS_URL,
              quote: 'Robert Q. Wood 900',
              confidence: 'low',
              checked_at: shown?.field_meta['since']?.checked_at,
              derived: { rule: 'result_winner', inputs: [night.results[0]?.source_key] },
            },
          },
        },
      ]);
      expect(out.people).toMatchObject([
        { source_key: shown?.person_key, slug: voted.people[0]?.slug, name },
      ]);
      expect([...out.newKeys]).toEqual([[tonight.people[0]?.source_key, shown?.person_key]]);
      // Stage 10 names nobody any more once a list does.
      listed = out;
      before = NOBODY;
    }
  });

  it('keeps the key of a record system, and that of a person on two offices', () => {
    const voted = fromVote(night);
    const record = keep({
      ...night,
      tonight: list(['Robert Wood'], { key: 'legistar:zz:7' }),
      voted,
    });
    expect(record.officeholders).toMatchObject([{ person_key: 'legistar:zz:7', since: FIRST_DAY }]);
    const one = list(['Robert Wood']);
    const [row] = one.officeholders;
    const tonight = {
      ...one,
      officeholders: row === undefined ? [] : [row, { ...row, office_key: 'zz-other' }],
    };
    expect(keep({ ...night, tonight, voted }).officeholders).toMatchObject([
      { person_key: row?.person_key, since: FIRST_DAY },
      { person_key: row?.person_key, since: null },
    ]);
  });

  it('gives nobody else the first day or the key', () => {
    const voted = fromVote(night);
    for (const name of ['New Nut', 'Old Oak', 'Robert X. Wood', 'R. Wood', 'Robert Wood III']) {
      const tonight = list([name]);
      const out = keep({ ...night, tonight, listed: list(['Ann Ash']), voted });
      expect(out.officeholders).toBe(tonight.officeholders);
      expect(out.people).toBe(tonight.people);
    }
    // A father who lost beside the son who won.
    const family = { results: [vote(['+Sam Oak Jr.', 'Sam Oak'])] };
    const father = keep({ ...family, tonight: list(['Sam Oak']), listed: list(['Ann Ash']) });
    expect(father.since).toEqual([null]);
  });

  it('gives no first day that is only estimated, or that the source of the vote cannot show', () => {
    const today = '2027-03-01';
    const unknown = { ...night, rule: null, today };
    const voted = fromVote(unknown);
    expect(voted.officeholders).toMatchObject([{ since: null }]);
    const out = keep({ ...unknown, tonight: list(['Robert Wood']), voted });
    expect(out.officeholders).toMatchObject([
      { person_key: voted.people[0]?.source_key, since: null },
    ]);
    const unsourced = { results: [vote(['+Robert Q. Wood'], undefined, { source_url: null })] };
    expect(
      keep({ ...unsourced, tonight: list(['Robert Wood']), voted: fromVote(unsourced) }).since,
    ).toEqual([null]);
  });

  it('gives it to a winner nobody showed yet, when the list named them in the new term', () => {
    const at = (day: ListDay, listed: ShownBefore, results = night.results) =>
      keep({ results, tonight: list(['Robert Wood']), listed, day }).since;
    const others = list(['Old Oak']);
    expect(at({ day: FIRST_DAY, kind: 'changed' }, others)).toEqual([FIRST_DAY]);
    expect(at({ day: FIRST_DAY, kind: 'stated' }, others)).toEqual([FIRST_DAY]);
    // The list can be of the term before, or nothing is known of who was there.
    expect(at({ day: '2026-12-20', kind: 'changed' }, others)).toEqual([null]);
    expect(at({ day: TODAY, kind: 'read' }, others)).toEqual([null]);
    expect(at({ day: TODAY, kind: 'changed' }, NOBODY)).toEqual([null]);
    // Who sat there before the vote, by a list or by an earlier vote, did not begin that day.
    expect(at({ day: TODAY, kind: 'changed' }, list(['Robert Wood']))).toEqual([null]);
    expect(
      at({ day: TODAY, kind: 'changed' }, others, [
        ...night.results,
        vote(['+Robert Wood'], '2022-11-08'),
      ]),
    ).toEqual([null]);
  });

  it('leaves the first day a list states itself', () => {
    const tonight = list(['Robert Wood'], { since: '2027-01-02' });
    const voted = fromVote(night);
    expect(keep({ ...night, tonight, voted }).officeholders).toMatchObject([
      { person_key: voted.people[0]?.source_key, since: '2027-01-02' },
    ]);
  });

  it('takes the day away again when the result no longer stands', () => {
    const before = keep({ ...night, tonight: list(['Robert Wood']), voted: fromVote(night) });
    const out = keep({
      results: [vote(['+Robert Q. Wood'], undefined, { certified: false })],
      tonight: list(['Robert Wood']),
      listed: before,
    });
    expect(out.officeholders).toMatchObject([
      { person_key: before.people[0]?.source_key, since: null },
    ]);
  });
});
