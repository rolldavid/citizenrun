import { describe, expect, it } from 'vitest';

import { newHoldersOf } from './new-holders.ts';
import type { Baseline, HolderRow, NewHolderInput, PersonRow } from './new-holders.ts';

// Each silent scene differs from a told one in the one thing it is named for.

const TODAY = '2026-12-10';
const FIRST_DAY = '2026-12-07';

function stated(day = '2026-12-09', more: Record<string, unknown> = {}) {
  return {
    source_url: 'https://council.example.test/members',
    quote: 'Fixture members and their terms',
    confidence: 'medium',
    checked_at: `${day}T18:00:00.000Z`,
    ...more,
  };
}

function person(id: string, name: string, more: Partial<PersonRow> = {}): PersonRow {
  const [first = null, last = null] = name.split(' ');
  return {
    id,
    merged_into: null,
    first_name: first,
    middle_name: null,
    last_name: last,
    suffix: null,
    shown: true,
    ...more,
  };
}

const PEOPLE = [
  person('ada', 'Ada Old'),
  person('ben', 'Ben New'),
  person('cy', 'Cy Stays'),
  person('dan', 'Dan Other'),
];

function row(personId: string, more: Partial<HolderRow> = {}): HolderRow {
  return {
    id: `row-${personId}`,
    office_id: 'office',
    person_id: personId,
    seat_label: null,
    since: '2022-12-05',
    until: null,
    term_end: null,
    term_ended_on: null,
    field_meta: { since: stated('2026-11-01') },
    ...more,
  };
}

/** The holder before, whose term a page says ends on `day`. */
function ends(day: string, more: Partial<HolderRow> = {}): HolderRow {
  return row('ada', { term_end: day, field_meta: { term_end: stated('2026-11-01') }, ...more });
}

function taker(more: Partial<HolderRow> = {}): HolderRow {
  return row('ben', { since: FIRST_DAY, field_meta: { since: stated() }, ...more });
}

function before(rows: HolderRow[], more: Partial<Baseline> = {}): Baseline {
  return { rows, knownThrough: '2026-12-01', vacant: null, ...more };
}

/** One seat: Ada's term ended on the day Ben took it. */
function told(more: Partial<NewHolderInput> = {}): string[] {
  return newHoldersOf({
    today: TODAY,
    timezone: 'America/Chicago',
    seats: 1,
    live: [taker()],
    previous: before([ends(FIRST_DAY)]),
    arrival: () => null,
    dropped: [],
    contests: [],
    people: new Map(PEOPLE.map((one) => [one.id, one])),
    pairs: new Set(['benjamin|ben']),
    ...more,
  }).map((holder) => holder.personId);
}

function peopleWith(...changed: PersonRow[]): NewHolderInput['people'] {
  return new Map([...PEOPLE, ...changed].map((one) => [one.id, one]));
}

describe('the first day', () => {
  it('is told when a page states it', () => {
    expect(told()).toEqual(['ben']);
  });

  it.each([
    ['no source', { source_url: null }],
    ['an unsure read', { confidence: 'low' }],
    ['a day that was worked out', { derived: 'term' }],
    ['sources that differ', { conflict: [{ value: '2026-12-01' }] }],
    ['no time of the read', { checked_at: null }],
  ])('is silent for %s', (_, more) => {
    expect(told({ live: [taker({ field_meta: { since: stated(undefined, more) } })] })).toEqual([]);
  });

  it('is silent when it is the day of our read, in the time of the office or in UTC', () => {
    const readAt = (checked_at: string) => [
      taker({ field_meta: { since: { ...stated(), checked_at } } }),
    ];
    expect(told({ live: readAt('2026-12-07T18:00:00.000Z') })).toEqual([]);
    expect(told({ live: readAt('2026-12-08T03:00:00.000Z') })).toEqual([]);
    expect(told({ live: readAt('2026-12-07T03:00:00.000Z') })).toEqual([]);
    expect(told({ live: readAt('2026-12-08T18:00:00.000Z') })).toEqual(['ben']);
  });

  it('is told up to 60 days', () => {
    const on = (since: string) =>
      told({ live: [taker({ since })], previous: before([ends(since)]) });
    expect(on('2026-10-11')).toEqual(['ben']);
    expect(on('2026-10-10')).toEqual([]);
  });

  it('is silent for a person the sources differ on, or who has no page', () => {
    const field_meta = { since: stated(), person: stated(undefined, { conflict: [{}] }) };
    expect(told({ live: [taker({ field_meta })] })).toEqual([]);
    expect(told({ people: peopleWith(person('ben', 'Ben New', { shown: false })) })).toEqual([]);
  });
});

describe('the holder before', () => {
  it.each([
    ['the day before the first day', '2026-12-06', ['ben']],
    ['a day after it', '2026-12-08', ['ben']],
    ['two days after it', '2026-12-09', []],
    ['60 days before it', '2026-10-08', ['ben']],
    ['61 days before it', '2026-10-07', []],
  ])('with a term that ended %s', (_, day, expected) => {
    expect(told({ previous: before([ends(day)]) })).toEqual(expected);
  });

  it('is gone without a day: silent', () => {
    expect(told({ previous: before([row('ada')]) })).toEqual([]);
    // A day nobody stated is no day.
    expect(told({ previous: before([ends(FIRST_DAY, { field_meta: {} })]) })).toEqual([]);
  });

  it('the last day of the term by law counts as the end of the term does', () => {
    const by = { term_end: null, term_ended_on: '2026-12-06' };
    const field_meta = { term_ended_on: stated('2026-11-01') };
    expect(told({ previous: before([ends(FIRST_DAY, { ...by, field_meta })]) })).toEqual(['ben']);
  });

  it('counts by a last day of their own where the seats are not known, and only by that', () => {
    const stillFiled = [taker(), row('ada', { until: '2026-12-06' })];
    const previous = before([row('ada')]);
    expect(told({ seats: null, live: stillFiled, previous })).toEqual(['ben']);
    expect(told({ seats: null })).toEqual([]);
    // More people on file than seats is an office not known either.
    const crowded = before([ends(FIRST_DAY), row('cy')]);
    expect(told({ live: [taker(), row('cy')], previous: crowded })).toEqual([]);
  });

  it('is missing altogether: a first load tells nothing, vacant seat or not', () => {
    expect(told({ previous: before([], { vacant: 1 }) })).toEqual([]);
  });

  it('who began as late as the new one was a mistake', () => {
    const wrong = ends(FIRST_DAY, { since: '2026-12-07' });
    const right = ends(FIRST_DAY, { since: '2026-12-06' });
    const knownThrough = '2026-12-08';
    expect(told({ previous: before([right], { knownThrough }) })).toEqual(['ben']);
    expect(told({ previous: before([wrong], { knownThrough }) })).toEqual([]);
  });
});

describe('the seats', () => {
  const stays = row('cy');

  it('one that was not accounted for before is no evidence, one a source calls vacant is', () => {
    const live = [stays, taker()];
    expect(told({ seats: 2, live, previous: before([stays]) })).toEqual([]);
    expect(told({ seats: 2, live, previous: before([stays], { vacant: 1 }) })).toEqual(['ben']);
    expect(told({ seats: 3, live, previous: before([stays], { vacant: 1 }) })).toEqual([]);
  });

  it('one left empty lately counts as empty', () => {
    const left = (until: string) => row('ada', { until });
    const seen = (until: string) =>
      told({ live: [taker(), left(until)], previous: before([left(until)]) });
    expect(seen('2026-11-20')).toEqual(['ben']);
    expect(seen('2026-06-20')).toEqual([]);
  });

  it('are silent when more people came than there was room for', () => {
    const more = row('dan', { since: FIRST_DAY, field_meta: { since: stated() } });
    const previous = before([ends(FIRST_DAY), stays]);
    expect(told({ seats: 2, live: [stays, taker()], previous })).toEqual(['ben']);
    expect(told({ seats: 2, live: [stays, taker(), more], previous })).toEqual([]);
    const vacant = before([stays], { vacant: 1 });
    expect(told({ seats: 2, live: [stays, taker(), more], previous: vacant })).toEqual([]);
  });

  it('are compared by name where both have one', () => {
    const cy = row('cy', { seat_label: 'Seat 2' });
    const previous = before([ends(FIRST_DAY, { seat_label: 'Seat 1' }), cy]);
    const inSeat = (seat_label: string | null) =>
      told({ seats: 2, live: [cy, taker({ seat_label })], previous });
    expect(inSeat('Seat 1')).toEqual(['ben']);
    expect(inSeat(null)).toEqual(['ben']);
    expect(inSeat('Seat 2')).toEqual([]);
  });
});

describe('someone who held the office before', () => {
  const past = (until: string | null) => row('ben', { id: 'row-past', until, since: '2018-12-03' });

  it('is new again only after a gap a source states', () => {
    const was = (until: string) => told({ previous: before([ends(FIRST_DAY), past(until)]) });
    expect(was('2022-12-05')).toEqual(['ben']);
    expect(was('2026-11-20')).toEqual([]);
  });

  it('is not new when a load dropped them and a later one brought them back', () => {
    expect(told({ dropped: [past(null)] })).toEqual([]);
  });

  it('is not new when still on file after a term that ended long ago', () => {
    const lapsed = row('ben', { id: 'row-past', term_ended_on: '2026-08-01' });
    expect(told({ previous: before([lapsed]) })).toEqual([]);
  });

  it('is known under another spelling, another last name or another record', () => {
    const as = (one: PersonRow) => told({ people: peopleWith(one) });
    expect(as(person('ada', 'Benjamin New'))).toEqual([]);
    expect(as(person('ada', 'B New'))).toEqual([]);
    expect(as(person('ada', 'Ben Oldname'))).toEqual([]);
    expect(as(person('ada', 'Ada Old', { merged_into: 'ben' }))).toEqual([]);
  });

  it('is not new when a holder with the same last name is gone, however the first name is written', () => {
    const named = (old: PersonRow, now: PersonRow) => told({ people: peopleWith(old, now) });
    expect(named(person('ada', 'Chip Jones'), person('ben', 'Charles Jones'))).toEqual([]);
    const robert = person('ben', 'Robert Smith');
    expect(named(person('ada', 'J. Smith', { middle_name: 'Robert' }), robert)).toEqual([]);
    expect(named(person('ada', 'Chip Jones'), person('ben', 'Charles Jonas'))).toEqual(['ben']);
    // In a body, while a member of the same name still sits there, nobody is taken for them.
    const cy = row('cy');
    const people = peopleWith(person('cy', 'Cy New'));
    const previous = before([ends(FIRST_DAY), cy]);
    expect(told({ seats: 2, live: [cy, taker()], previous, people })).toEqual(['ben']);
  });

  it('is not new when they won the office before under another first name', () => {
    const contests = [{ heldOn: '2022-11-08', winners: ['Chip New'] }];
    expect(told({ contests })).toEqual([]);
  });
});

describe('a certified winner', () => {
  const previous = before([row('ada')]);
  const wins = (heldOn: string, ...winners: string[]) => ({ heldOn, winners });
  const elected = (...contests: NewHolderInput['contests']) => told({ previous, contests });

  it('is new when somebody left, with no day needed', () => {
    expect(elected(wins('2026-11-03', 'Ben New'))).toEqual(['ben']);
    expect(elected(wins('2026-11-03', 'Benjamin New'))).toEqual(['ben']);
    expect(elected({ heldOn: '2026-11-03', winners: null })).toEqual([]);
  });

  it('is surely named', () => {
    expect(elected(wins('2026-11-03', 'Carl New'))).toEqual([]);
    expect(elected(wins('2026-11-03', 'Ben Other'))).toEqual([]);
    const named = person('ben', 'Ben New', { suffix: 'sr', middle_name: 'Xavier' });
    const full = (winner: string) =>
      told({ previous, contests: [wins('2026-11-03', winner)], people: peopleWith(named) });
    expect(full('Ben Xavier New Sr.')).toEqual(['ben']);
    expect(full('Ben Xavier New Jr.')).toEqual([]);
    expect(full('Ben Quincy New Sr.')).toEqual([]);
  });

  it('won the last election before the first day, within a year', () => {
    expect(elected(wins('2026-10-06', 'Ben New'), wins('2026-11-03', 'Dan Other'))).toEqual([]);
    expect(elected(wins('2026-12-08', 'Ben New'))).toEqual([]);
    expect(elected(wins('2025-11-04', 'Ben New'))).toEqual([]);
  });

  it('needs a former holder who still held the seat', () => {
    const contests = [wins('2026-11-03', 'Ben New')];
    const after = (ada: HolderRow, more: Partial<NewHolderInput> = {}) =>
      told({ previous: before([ada]), contests, ...more });
    // The roster was out of date: that term was over long before, whoever has held the seat since.
    expect(after(ends('2024-12-31'))).toEqual([]);
    expect(after(ends('2024-12-31', { field_meta: {} }))).toEqual([]);
    expect(after(ends('2026-10-07'))).toEqual([]);
    const by = { term_end: null, term_ended_on: '2024-12-31' };
    expect(
      after(ends('2024-12-31', { ...by, field_meta: { since: stated('2026-11-01') } })),
    ).toEqual([]);
    // This load closes the row on a day long ago.
    const closed = row('ada', { until: '2024-12-31' });
    expect(after(row('ada'), { live: [taker(), closed] })).toEqual([]);
    const earlier = row('ada', { id: 'row-earlier', since: '2010-01-04', until: '2014-01-06' });
    expect(after(row('ada'), { live: [taker(), earlier] })).toEqual(['ben']);
    // A term that runs on is no hindrance: they left early.
    expect(after(ends('2028-12-04'))).toEqual(['ben']);
  });

  it('needs a former holder who was read lately', () => {
    const contests = [wins('2026-11-03', 'Ben New')];
    const readOn = (field_meta: unknown) =>
      told({ previous: before([row('ada', { field_meta })]), contests });
    expect(readOn({ since: stated('2026-10-08') })).toEqual(['ben']);
    expect(readOn({ since: stated('2026-10-07') })).toEqual([]);
    expect(readOn({ since: stated('2025-01-10'), person: stated('2026-11-20') })).toEqual(['ben']);
    expect(readOn({ since: stated('2025-01-10'), term_limited: { derived: 'term' } })).toEqual([]);
    // A row that does not say when it was read may be of any age.
    expect(readOn({})).toEqual([]);
  });

  it('needs seats that are known, and room', () => {
    const contests = [wins('2026-11-03', 'Ben New')];
    expect(told({ seats: null, previous, contests })).toEqual([]);
    const cy = row('cy');
    const dan = row('dan', { since: FIRST_DAY, field_meta: { since: stated() } });
    const two = { seats: 2, previous: before([row('ada'), cy]), contests };
    expect(told({ ...two, live: [cy, taker()] })).toEqual(['ben']);
    expect(told({ ...two, live: [cy, taker(), dan] })).toEqual([]);
    expect(told({ previous: before([row('ada')]), live: [row('ada'), taker()], contests })).toEqual(
      [],
    );
  });

  it('of an earlier election is not new, but for a runoff or a gap a source states', () => {
    const now = wins('2026-11-03', 'Ben New');
    const once = wins('2022-11-08', 'Ben New');
    expect(elected(once, now)).toEqual([]);
    expect(told({ contests: [once] })).toEqual([]);
    expect(elected(now, wins('2026-12-01', 'Ben New'))).toEqual(['ben']);
    const past = row('ben', { id: 'row-past', until: '2024-01-05' });
    const back = { live: [taker(), past], previous: before([row('ada'), past]) };
    expect(told({ ...back, contests: [once, now] })).toEqual(['ben']);
  });
});

describe('a holder who is on file already', () => {
  const beforeThem = (): Baseline => before([ends(FIRST_DAY)]);
  const filed = (known: HolderRow, knownThrough: string, arrival: NewHolderInput['arrival']) =>
    told({ previous: before([ends(FIRST_DAY), known], { knownThrough }), arrival });

  it('is told when the first day has come since', () => {
    expect(filed(taker(), '2026-12-01', () => null)).toEqual(['ben']);
    expect(filed(taker(), '2026-12-08', beforeThem)).toEqual([]);
  });

  it('is told when a first day read on that very day is confirmed', () => {
    const readThen = (day: string) => taker({ since: day, field_meta: { since: stated(day) } });
    expect(filed(readThen(FIRST_DAY), '2026-12-08', beforeThem)).toEqual(['ben']);
    expect(filed(readThen(FIRST_DAY), '2026-12-08', () => null)).toEqual([]);
    // A later read that states another day corrects it.
    expect(filed(readThen('2026-12-04'), '2026-12-08', beforeThem)).toEqual([]);
  });
});
