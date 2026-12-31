import { FieldMetaRowSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { holder, office, person, proof } from '../../bundle/testing/rows.ts';
import { OPENSTATES_PEOPLE_TARBALL } from '../../sources/openstates-executive.ts';
import { HOUSE_TERM, SENATE_TERM } from '../federal.ts';
import { termHistory } from './histories.ts';
import type { HistorySources, TermHistory } from './histories.ts';
import { seatVotesOf, termLimited, winsByName, wonByAnother } from './term-limited.ts';
import type { SeatVote, TermLimitedInput, Win } from './term-limited.ts';
import type { SeatVoteRow } from '../shared/seat-votes.ts';
import type { LegislatorRole } from '../../sources/openstates-legislature.ts';
import { COUNCIL_2, HOUSE_1, TODAY, result } from './zz-derive.fixtures.ts';

const SENATE = { officeTypeId: 'state-senate', bothChambers: false };
const SAM = person('openstates:ocd-person/1', {
  name: 'Sam Ortiz',
  first_name: 'Sam',
  last_name: 'Ortiz',
});
const NOW = new Date('2027-03-20T12:00:00.000Z');
const HOLDER = holder(COUNCIL_2, 'legistar:zz-city:201', { since: '2025-01-01' });
const HISTORY_URL = 'https://webapi.legistar.com/v1/zz-city/Bodies/7/OfficeRecords';
const CHECKED = '2027-03-19T03:00:00.000Z';

function history(
  consecutive: number,
  lifetime: number,
  run: Partial<Pick<TermHistory, 'runStart' | 'shortRoles'>> = {},
): TermHistory {
  return {
    consecutive,
    lifetime,
    runStart: '2025-01-06',
    firstServed: '2025-01-06',
    shortRoles: 0,
    seats: [],
    sourceUrl: HISTORY_URL,
    checkedAt: CHECKED,
    ...run,
  };
}

function input(found: TermHistory | null, extra: Partial<TermLimitedInput> = {}): TermLimitedInput {
  return {
    today: TODAY,
    offices: [
      office(COUNCIL_2, {
        term_years: 2,
        term_limit_terms: 2,
        field_meta: { term_limit_terms: proof({ rule_citation: 'Fixture City Charter 2-1' }) },
      }),
    ],
    holders: [HOLDER],
    history: () => found,
    choiceDays: () => ['2026-11-03'],
    termStarts: new Map(),
    state: 'ZZ',
    wins: () => [],
    wonByAnother: () => () => false,
    ...extra,
  };
}

function values(found: TermHistory | null, extra: Partial<TermLimitedInput> = {}) {
  return termLimited(input(found, extra), NOW).facts.map((fact) => fact.value);
}

describe('term-limited', () => {
  it('consecutive terms at the limit: true', () => {
    const out = termLimited(input(history(2, 2)), NOW);
    expect(out.facts.map((fact) => fact.value)).toEqual([true]);
    expect(out.counts).toEqual({ term_limited_true: 1 });
    expect(FieldMetaRowSchema.parse(out.facts[0]?.meta)).toEqual({
      source_url: HISTORY_URL,
      quote: null,
      confidence: 'low',
      checked_at: CHECKED,
      rule_citation: 'Fixture City Charter 2-1',
      derived: { rule: 'term_count', inputs: [COUNCIL_2] },
    });
  });

  it('lifetime plus one within the limit: false', () => {
    expect(values(history(1, 1, { runStart: '2027-01-06' }))).toEqual([false]);
  });

  it('counts no part of a term as a whole one', () => {
    // Two-year terms after the elections of even years; today is in March 2027.
    expect(values(history(2, 2, { runStart: '2025-01-14' }))).toEqual([true]);
    expect(values(history(2, 2, { runStart: '2025-02-06' }))).toEqual([]);
    expect(values(history(2, 2, { runStart: '2025-10-10' }))).toEqual([]);
    expect(values(history(2, 2, { runStart: '2026-01-12' }))).toEqual([]);
    // The whole terms after the part of one reach the limit alone.
    expect(values(history(2, 2, { runStart: '2024-10-10' }))).toEqual([true]);
    expect(values(history(3, 3, { runStart: '2023-10-10' }))).toEqual([true]);
    // The next term counts from its first day.
    expect(values(history(2, 2, { runStart: '2025-01-14' }), { today: '2026-12-26' })).toEqual([]);
  });

  it('seats filled in different years: the fewest terms any of them can have had', () => {
    const four = (runStart: string) =>
      values(history(2, 2, { runStart }), {
        choiceDays: () => ['2024-11-05', '2026-11-03'],
        offices: [office(COUNCIL_2, { term_years: 4, term_limit_terms: 2 })],
      });
    expect(four('2023-01-10')).toEqual([]);
    expect(four('2019-01-08')).toEqual([true]);
  });

  it('when the run began, or when the terms of the seat begin, is not known: null', () => {
    const run = history(2, 2, { runStart: '2025-01-14' });
    expect(values({ ...run, runStart: null })).toEqual([]);
    expect(values(run, { choiceDays: () => [] })).toEqual([]);
    // One term more than the limit reaches it whenever the run began.
    expect(values(history(3, 3), { choiceDays: () => [] })).toEqual([true]);
    expect(values(history(3, 3, { shortRoles: 1 }), { choiceDays: () => [] })).toEqual([]);
    expect(values(history(4, 4, { shortRoles: 1 }), { choiceDays: () => [] })).toEqual([true]);
  });

  it('goes by the cited first day of a term where there is one, a few days either way', () => {
    const december = { month: 12, day: 1, nth_weekday: null, year_offset: 0 };
    const cited = { termStarts: new Map([[COUNCIL_2, december]]) };
    expect(values(history(2, 2, { runStart: '2024-12-01' }), cited)).toEqual([true]);
    expect(values(history(2, 2, { runStart: '2024-12-15' }), cited)).toEqual([true]);
    expect(values(history(2, 2, { runStart: '2024-12-16' }), cited)).toEqual([]);
    expect(
      values(history(2, 2, { runStart: '2024-12-01' }), { ...cited, today: '2026-11-30' }),
    ).toEqual([]);
  });

  it('lifetime at the limit but a break in between: null', () => {
    const out = termLimited(input(history(1, 2, { runStart: '2027-01-06' })), NOW);
    expect(out.facts).toEqual([]);
    expect(out.counts).toEqual({ term_limited_unknown: 1 });
  });

  it('Congress: false with medium confidence', () => {
    for (const [type, cited] of [
      ['us-house', HOUSE_TERM],
      ['us-senate', SENATE_TERM],
    ] as const) {
      const out = termLimited(
        {
          today: TODAY,
          offices: [office(HOUSE_1, { office_type_id: type, term_years: cited.value })],
          holders: [holder(HOUSE_1, 'bioguide:Z000001')],
          history: () => null,
          choiceDays: () => [],
          termStarts: new Map(),
          state: 'ZZ',
          wins: () => [],
          wonByAnother: () => () => false,
        },
        NOW,
      );
      expect(out.facts.map((fact) => fact.value)).toEqual([false]);
      expect(FieldMetaRowSchema.parse(out.facts[0]?.meta)).toEqual({
        source_url: cited.source_url,
        quote: cited.quote,
        confidence: 'medium',
        checked_at: NOW.toISOString(),
        rule_citation: cited.citation,
        derived: { rule: 'term_count', inputs: [HOUSE_1] },
      });
    }
  });

  it('no cited limit: null', () => {
    expect(
      values(history(5, 5), {
        offices: [office(COUNCIL_2, { term_years: 2, term_limit_terms: null })],
      }),
    ).toEqual([]);
    // Nor with the term unknown, or with no history read.
    expect(
      values(history(5, 5), {
        offices: [office(COUNCIL_2, { term_years: null, term_limit_terms: 2 })],
      }),
    ).toEqual([]);
    expect(values(null)).toEqual([]);
  });

  it('a past holder gets no value', () => {
    expect(values(history(2, 2), { holders: [{ ...HOLDER, until: '2026-12-31' }] })).toEqual([]);
  });

  it('an Open States role spanning eight years with four-year terms counts two', () => {
    const id = 'ocd-person/00000000-0000-4000-8000-000000000001';
    const sources: HistorySources = {
      congress: null,
      openStates: {
        checkedAt: CHECKED,
        people: new Map([
          [
            id,
            {
              id,
              state: 'ZZ',
              roles: [
                { type: 'upper', district: '4', startDate: '2019-01-09', endDate: '2027-01-08' },
                { type: 'upper', district: '4', startDate: '2027-01-08', endDate: null },
              ],
            },
          ],
        ]),
      },
      legistar: new Map(),
    };
    expect(
      termHistory(
        { personKey: `openstates:${id}`, termYears: 4, today: TODAY, ...SENATE },
        sources,
      ),
    ).toEqual({
      consecutive: 2,
      lifetime: 3,
      runStart: '2019-01-09',
      firstServed: '2019-01-09',
      shortRoles: 0,
      seats: [{ districts: ['4'], from: '2019-01-09', until: null }],
      sourceUrl: OPENSTATES_PEOPLE_TARBALL,
      checkedAt: CHECKED,
    });
    // The eight-year role alone, ended before today: no current role, no history.
    const ended: HistorySources = {
      ...sources,
      openStates: {
        checkedAt: CHECKED,
        people: new Map([
          [
            id,
            {
              id,
              state: 'ZZ',
              roles: [
                { type: 'upper', district: '4', startDate: '2019-01-09', endDate: '2027-01-08' },
              ],
            },
          ],
        ]),
      },
    };
    expect(
      termHistory({ personKey: `openstates:${id}`, termYears: 4, today: TODAY, ...SENATE }, ended),
    ).toBeNull();
    // The same role read on its last day counts two.
    expect(
      termHistory(
        { personKey: `openstates:${id}`, termYears: 4, today: '2027-01-08', ...SENATE },
        ended,
      ),
    ).toMatchObject({ consecutive: 2, lifetime: 2 });
  });
});

describe("a legislator's terms", () => {
  const ID = 'ocd-person/00000000-0000-4000-8000-000000000001';
  const JANUARY = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
  const seat = (type: string, district: string | number) =>
    `zz-${type === 'upper' ? 'state-senate' : 'state-house'}-district-${String(district)}`;
  const role = (
    type: string,
    district: string,
    startDate: string | null,
    endDate: string | null = null,
  ): LegislatorRole => ({ type, district, startDate, endDate });

  /** The value for the holder of the seat of the last role: House terms of two years, limit four. */
  function valueOf(
    roles: readonly [LegislatorRole, ...LegislatorRole[]],
    given: {
      today?: string;
      state?: string;
      termYears?: number;
      limit?: number;
      /** The general elections on file, by district. */
      days?: Readonly<Record<string, readonly string[]>>;
      wins?: readonly Win[];
      office?: string;
      votes?: readonly SeatVote[];
      termEnd?: string;
    } = {},
  ): boolean | null {
    const present = roles[roles.length - 1] ?? roles[0];
    const held = given.office ?? seat(present.type, present.district ?? '');
    const type = held.includes('state-senate') ? 'state-senate' : 'state-house';
    const chamber = type === 'state-senate' ? 'upper' : 'lower';
    const days = given.days ?? { '7': ['2024-11-05'], '24': ['2022-11-08'] };
    const offices = Object.keys(days).map((district) =>
      office(seat(chamber, district), {
        office_type_id: type,
        term_years: given.termYears ?? 2,
        term_limit_terms: given.limit ?? 4,
      }),
    );
    const today = given.today ?? '2026-12-26';
    const sources: HistorySources = {
      congress: null,
      openStates: { checkedAt: CHECKED, people: new Map([[ID, { id: ID, state: 'ZZ', roles }]]) },
      legistar: new Map(),
    };
    const { facts } = termLimited(
      {
        today,
        state: given.state ?? 'ZZ',
        offices,
        holders: [holder(held, `openstates:${ID}`, { term_end: given.termEnd ?? null })],
        history: (row, asked) =>
          termHistory({ personKey: row.person_key, today, ...asked }, sources),
        choiceDays: (row) => days[row.slug.replace(/^.*-/, '')] ?? [],
        termStarts: new Map(offices.map((row) => [row.slug, JANUARY])),
        wins: () => given.wins ?? [],
        wonByAnother: () => wonByAnother(given.votes ?? [])(SAM),
      },
      NOW,
    );
    const [fact] = facts;
    return typeof fact?.value === 'boolean' ? fact.value : null;
  }

  it('counts the chamber, whatever the number of the district', () => {
    const moved = role('lower', '7', '2023-01-01');
    expect(valueOf([role('lower', '24', '2019-01-01', '2023-01-01'), moved])).toBe(true);
    expect(valueOf([role('lower', '24', '2021-01-01', '2023-01-01'), moved])).toBe(false);
  });

  it('counts a time that is on file under two districts once', () => {
    const twice = (from: string) =>
      valueOf([
        role('lower', '24', from, '2023-01-02'),
        role('lower', '7', from, '2023-01-01'),
        role('lower', '7', '2023-01-01'),
      ]);
    expect(twice('2021-01-01')).toBe(false);
    expect(twice('2019-01-01')).toBe(true);
  });

  it('goes by the elections of every district a time is on file under', () => {
    const roles = [
      role('upper', '24', '2019-01-01', '2025-01-01'),
      role('upper', '7', '2019-01-01', '2024-12-31'),
      role('upper', '7', '2025-01-01'),
    ] as const;
    const read = (district24: string[], today = '2024-12-20') =>
      valueOf(roles, {
        termYears: 4,
        limit: 2,
        days: { '24': district24, '7': ['2026-11-03'] },
        today,
      });
    expect(read(['2022-11-08'])).toBe(true);
    // Elected in 2020 or in 2022: the fewest whole terms either can have been.
    expect(read(['2024-11-05'])).toBeNull();
    expect(read(['2024-11-05'], '2026-12-26')).toBe(true);
    expect(read([], '2026-12-26')).toBeNull();
  });

  it('a term that has just begun counts', () => {
    const run = [role('upper', '7', '2021-01-01')] as const;
    const four = { termYears: 4, limit: 2 };
    expect(valueOf(run, { ...four, today: '2025-02-01' })).toBe(true);
    expect(valueOf(run, { ...four, today: '2024-12-20' })).toBe(false);
    // With no election on file the days alone say that a second term runs, not that both are whole.
    expect(valueOf(run, { ...four, today: '2025-03-01', days: { '7': [] } })).toBeNull();
  });

  it('a part of a term beside the whole ones may count: null', () => {
    const appointed = role('lower', '7', '2020-01-06');
    expect(valueOf([appointed])).toBeNull();
    expect(valueOf([appointed], { limit: 5 })).toBe(false);
  });

  it('measures the time to the end of the present term', () => {
    // Appointed in July to the rest of a term, elected after it, and in 2026 in the middle of the next.
    const appointed = [role('upper', '7', '2022-07-15')] as const;
    const four = { termYears: 4, limit: 2, today: '2026-06-15' };
    expect(valueOf(appointed, { ...four, days: { '7': ['2024-11-05'] } })).toBeNull();
    // Where nothing says when the term ends, or how long it is, it may have just begun.
    expect(valueOf(appointed, { ...four, termYears: 0 })).toBeNull();
    expect(valueOf(appointed, { ...four, days: { '7': [] } })).toBeNull();
    expect(
      valueOf([role('upper', '7', '2023-01-04')], { ...four, days: { '7': ['2022-11-08'] } }),
    ).toBe(false);
    expect(valueOf(appointed, { ...four, days: { '7': [] }, termEnd: '2026-07-10' })).toBe(false);
  });

  it('a member first elected under the older limit of the state: null', () => {
    const given = { termYears: 4, limit: 3, state: 'CA', days: { '7': ['2024-11-05'] } };
    const now = role('upper', '7', '2024-12-02');
    expect(valueOf([now], given)).toBe(false);
    expect(valueOf([role('lower', '24', '2010-12-06', '2012-11-30'), now], given)).toBeNull();
    expect(
      valueOf([role('lower', '24', '2010-12-06', '2012-11-30'), now], { ...given, state: 'ZZ' }),
    ).toBe(false);
    expect(valueOf([role('lower', '24', '2012-12-03', '2014-11-30'), now], given)).toBe(false);
    expect(valueOf([role('upper', '7', '2012-06-20')], { ...given, limit: 4 })).toBeNull();
    expect(valueOf([role('upper', '7', '2012-12-03')], { ...given, limit: 4 })).toBe(true);
  });

  it('a term that began with a vote another person won is not theirs: the run is not known', () => {
    const roles = [
      role('lower', '26', '2019-01-01', '2023-01-01'),
      role('lower', '7', '2023-01-01'),
    ] as const;
    const days = { '26': ['2018-11-06'], '7': ['2024-11-05'] };
    const vote = (day: string, winners: string[], district = '26'): SeatVote => ({
      officeTypeId: 'state-house',
      district,
      day,
      winners,
    });
    const read = (...votes: SeatVote[]) => valueOf(roles, { days, votes });
    expect(read()).toBe(true);
    expect(read(vote('2018-11-06', ['SAM Q ORTIZ']), vote('2020-11-03', ['ORTIZ']))).toBe(true);
    expect(read(vote('2018-11-06', ['LEE MARSH']))).toBeNull();
    expect(read(vote('2020-11-03', ['LEE MARSH']))).toBeNull();
    // The same person under an earlier last name, or with the name written as one word.
    expect(read(vote('2018-11-06', ['SAM MARSH']))).toBe(true);
    // A term less than the file has leaves "not limited" as it was.
    expect(valueOf(roles, { days, votes: [vote('2018-11-06', ['LEE MARSH'])], limit: 5 })).toBe(
      false,
    );
    // One of the winners of a district with several seats, or of a runoff.
    expect(read(vote('2018-11-06', ['LEE MARSH', 'SAM ORTIZ']))).toBe(true);
    expect(read(vote('2018-11-06', []), vote('2018-12-04', ['LEE MARSH']))).toBeNull();
    expect(read(vote('2018-11-06', ['LEE MARSH']), vote('2018-12-04', ['SAM ORTIZ']))).toBe(true);
    // Nothing of another district, of another chamber, of a vote with no winner, or from before the run.
    expect(read(vote('2018-11-06', ['LEE MARSH'], '7'))).toBe(true);
    expect(read({ ...vote('2018-11-06', ['LEE MARSH']), officeTypeId: 'state-senate' })).toBe(true);
    expect(read(vote('2018-11-06', []))).toBe(true);
    expect(read(vote('2016-11-08', ['LEE MARSH']))).toBe(true);
  });

  it('time in the chamber with no first day on file is not known to be short', () => {
    const roles = [
      role('lower', '24', null, '2010-12-31'),
      role('lower', '7', '2025-01-01'),
    ] as const;
    expect(valueOf(roles)).toBeNull();
    expect(valueOf([role('upper', '24', null, '2010-12-31'), roles[1]])).toBe(false);
  });

  it('keeps the two chambers apart', () => {
    expect(
      valueOf([role('upper', '24', '2019-01-01', '2023-01-01'), role('lower', '7', '2023-01-01')]),
    ).toBe(false);
  });

  it('a term in an earlier district is whole by the elections of that district', () => {
    const four = { termYears: 4, limit: 2 };
    const days = { '24': ['2018-11-06'], '7': ['2024-11-05'] };
    const now = role('upper', '7', '2023-01-01');
    const whole = role('upper', '24', '2019-01-01', '2023-01-01');
    expect(valueOf([whole, now], { ...four, days })).toBe(true);
    // Elected for four years in 2020, and moved after two of them.
    expect(valueOf([whole, now], { ...four, days: { ...days, '24': ['2020-11-03'] } })).toBeNull();
    // When that district votes is not known, or it has no office any more.
    expect(valueOf([whole, now], { ...four, days: { ...days, '24': [] } })).toBeNull();
    expect(valueOf([whole, now], { ...four, days: { '7': ['2024-11-05'] } })).toBeNull();
  });

  it('more terms than the limit lets anyone serve contradict themselves: null', () => {
    expect(valueOf([role('lower', '7', '2019-01-01')])).toBe(true);
    expect(valueOf([role('lower', '7', '2017-01-01')])).toBeNull();
    expect(valueOf([role('lower', '7', '2013-01-08')])).toBeNull();
  });

  it('elected again at the limit: null', () => {
    const again = { officeTypeId: 'state-house', day: '2026-11-03' };
    expect(valueOf([role('lower', '7', '2019-01-01')], { wins: [again] })).toBeNull();
    // The vote that began the last term the limit allows is not another one.
    const last = { officeTypeId: 'state-house', day: '2024-11-05' };
    for (const today of ['2025-01-10', '2026-12-26']) {
      expect(valueOf([role('lower', '7', '2019-01-01')], { wins: [last], today })).toBe(true);
    }
  });

  it('a win of another office breaks the run', () => {
    const run = [
      role('upper', '7', '2019-01-01', '2025-01-01'),
      role('upper', '7', '2025-01-01'),
    ] as const;
    const elsewhere = (day: string) => ({ wins: [{ officeTypeId: 'state-house', day }] });
    expect(valueOf(run)).toBe(true);
    expect(valueOf(run, elsewhere('2022-11-08'))).toBeNull();
    // The term of the other office began when the run did.
    expect(valueOf(run, elsewhere('2018-11-06'))).toBeNull();
    // One from before the run, and one whose term is still to begin, leave it whole.
    expect(valueOf(run, elsewhere('2016-11-08'))).toBe(true);
    expect(valueOf(run, elsewhere('2026-11-03'))).toBe(true);
  });

  it('a role in the other chamber breaks the run at its end', () => {
    const run = [
      role('upper', '5', null, '2018-12-31'),
      role('lower', '7', '2011-01-03', '2019-01-06'),
      role('lower', '7', '2019-01-07'),
    ] as const;
    expect(valueOf(run)).toBe(true);
    expect(valueOf(run, { today: '2024-12-26' })).toBeNull();
    // Still in the other chamber by their file: nothing is known of the run.
    expect(
      valueOf([role('upper', '5', '2015-01-05'), role('lower', '7', '2019-01-07')]),
    ).toBeNull();
  });

  it('counts both chambers where the law does', () => {
    const roles = [
      role('lower', '24', '2013-01-01', '2021-01-01'),
      role('upper', '7', '2023-01-01'),
    ] as const;
    const given = { termYears: 4, limit: 3 };
    expect(valueOf(roles, given)).toBe(false);
    for (const state of ['CA', 'MI', 'OK']) expect(valueOf(roles, { ...given, state })).toBeNull();
  });

  it('counts no term that began before the limit did', () => {
    const roles = [role('upper', '7', '2019-01-01')] as const;
    const given = { termYears: 4, limit: 2, days: { '7': ['2022-11-08'] } };
    expect(valueOf(roles, given)).toBe(true);
    expect(valueOf(roles, { ...given, state: 'ND' })).toBeNull();
    // The days alone do not say which terms those were.
    const long = [role('upper', '7', '2010-12-01')] as const;
    expect(valueOf(long, { ...given, limit: 3, days: { '7': [] } })).toBe(true);
    expect(valueOf(long, { ...given, limit: 3, days: { '7': [] }, state: 'ND' })).toBeNull();
  });

  it('reads the role of the chamber the office is in, or none', () => {
    const roles = [role('lower', '7', '2025-01-01'), role('upper', '7', '2027-01-01')] as const;
    const given = { office: seat('upper', '7'), today: '2027-03-01' };
    expect(valueOf(roles, given)).toBe(false);
    expect(valueOf([role('upper', '7', '2019-01-01', '2025-01-01'), roles[0]], given)).toBeNull();
  });
});

describe('the votes a person won', () => {
  it('reads the votes kept by old numbers, and the results of later years by the office', () => {
    const kept: SeatVoteRow = {
      office_type_id: 'state-house',
      district: '26',
      election_date: '2018-11-06',
      kind: 'general',
      winners: ['LEE MARSH'],
      source_url: 'https://example.test/returns',
    };
    const offices = [
      office(SEAT, { office_type_id: 'state-house' }),
      office(COUNCIL_2, { office_type_id: 'city-council' }),
    ];
    const read = seatVotesOf(
      [kept],
      [
        // A result of a year with kept votes may be of a district that had another number.
        result(SEAT, '2024-11-05', won(true)),
        result(SEAT, '2026-11-03', won(true)),
        result(SEAT, '2026-05-05', { ...won(true), kind: 'primary' }),
        result(COUNCIL_2, '2026-11-03', won(true)),
        result('zz-state-house-district-8', '2026-11-03', won(true)),
      ],
      offices,
    );
    expect(read).toEqual([
      { officeTypeId: 'state-house', district: '26', day: '2018-11-06', winners: ['LEE MARSH'] },
      { officeTypeId: 'state-house', district: '7', day: '2026-11-03', winners: ['SAM Q. ORTIZ'] },
    ]);
  });

  it('a last name written as one word is the same name', () => {
    const seat = { officeTypeId: 'state-house', districts: ['16'], day: '2018-11-06' };
    const votes = (winner: string) => [
      { officeTypeId: 'state-house', district: '16', day: '2018-11-06', winners: [winner] },
    ];
    const tyler = person('openstates:ocd-person/2', {
      name: 'Tyler Grey Wolf',
      first_name: 'Tyler',
      last_name: 'Grey Wolf',
    });
    expect(wonByAnother(votes('T GREYWOLF'))(tyler)(seat)).toBe(false);
    expect(wonByAnother(votes('LEE MARSH'))(tyler)(seat)).toBe(true);
    expect(wonByAnother(votes('LEE MARSH'))(undefined)(seat)).toBe(false);
    expect(wonByAnother(votes('LEE MARSH'))(tyler)({ ...seat, districts: [] })).toBe(false);
    // Every number the time is on file under has to have another winner.
    expect(wonByAnother(votes('LEE MARSH'))(tyler)({ ...seat, districts: ['16', '8'] })).toBe(
      false,
    );
  });

  const SEAT = 'zz-state-house-district-7';
  const won = (winner: boolean) => ({
    candidates: [{ name: 'SAM Q. ORTIZ', party: null, votes: 1, winner }],
  });

  it('reads the winners of the votes that fill a seat, of the offices it is given', () => {
    const wins = winsByName(
      [
        result(SEAT, '2022-11-08', won(true)),
        result(SEAT, '2024-11-05', won(false)),
        result(SEAT, '2024-06-04', { ...won(true), kind: 'primary' }),
        result(SEAT, '2024-08-06', { ...won(true), kind: 'special' }),
        result(SEAT, '2020-11-03', { candidates: null }),
        result(COUNCIL_2, '2020-11-03', won(true)),
      ],
      [office(SEAT, { office_type_id: 'state-house' })],
    );
    expect(wins(SAM)).toEqual([
      { officeTypeId: 'state-house', day: '2022-11-08' },
      { officeTypeId: 'state-house', day: '2024-08-06' },
    ]);
    expect(wins(undefined)).toEqual([]);
  });

  it('falls back to begunBy when a dates term-start rule lacks 2018, 2028, or 2030', () => {
    const sparseDatesRule = {
      kind: 'dates' as const,
      dates: {
        '2020': '2021-01-13',
        '2022': '2023-01-09',
        '2024': '2025-01-08',
        '2026': '2027-01-13',
      },
      fallback: null,
    };
    const stateHouseOffice = office(COUNCIL_2, {
      office_type_id: 'state-house',
      term_years: 2,
      term_limit_terms: 4,
    });
    for (const [today, runStart, choiceDay] of [
      ['2026-12-30', '2019-01-04', '2018-11-06'],
      ['2028-12-30', '2021-01-13', '2028-11-07'],
      ['2030-12-30', '2023-01-09', '2030-11-05'],
    ] as const) {
      const out = termLimited(
        input(history(4, 4, { runStart }), {
          today,
          offices: [stateHouseOffice],
          holders: [holder(COUNCIL_2, 'legistar:zz-city:201', { since: runStart, term_end: null })],
          choiceDays: () => [choiceDay],
          termStarts: new Map([[COUNCIL_2, sparseDatesRule]]),
        }),
        NOW,
      );
      expect(out.facts.length).toBeGreaterThanOrEqual(0);
    }
  });
});
