import { describe, expect, it } from 'vitest';
import { AS_OF, capture, edition, pageUrl, seat } from './__fixtures__/zz-recovery.fixtures.ts';
import { CaptureSchema } from './capture.ts';
import { CaptureError, compareLabels, traceCapture } from './derive.ts';
import type { SeatTrace } from './derive.ts';

function seatOf(seats: readonly SeatTrace[], label: string): SeatTrace {
  const found = seats.find((item) => item.seat === label);
  if (found === undefined) {
    throw new Error(`no seat ${label}`);
  }
  return found;
}

// Two halves of a five-seat board, each listed in two primaries four years apart.
const STAGGERED = [
  edition('2018-06-05', [seat(2), seat(3)]),
  edition('2020-03-03', [seat(1), seat(4), seat(5)]),
  edition('2022-06-07', [seat(2), seat(3)]),
  edition('2024-03-05', [seat(1), seat(4), seat(5)]),
  edition('2026-06-02', [seat(2), seat(3)]),
];

describe('traceCapture', () => {
  it('settles each seat from editions that agree, citing the newest', () => {
    const trace = traceCapture(capture(STAGGERED), AS_OF);
    expect(trace.vintage_from).toBeNull();
    expect(trace.seats.map((item) => [item.seat, item.status, item.years])).toEqual([
      ['District 1', 'settled', [2020, 2024]],
      ['District 2', 'settled', [2018, 2022, 2026]],
      ['District 3', 'settled', [2018, 2022, 2026]],
      ['District 4', 'settled', [2020, 2024]],
      ['District 5', 'settled', [2020, 2024]],
    ]);
    expect(trace.rows.map((row) => [row.seat_label, row.first, row.every, row.source_url])).toEqual(
      [
        ['District 1', 2024, 4, pageUrl(2024)],
        ['District 2', 2026, 4, pageUrl(2026)],
        ['District 3', 2026, 4, pageUrl(2026)],
        ['District 4', 2024, 4, pageUrl(2024)],
        ['District 5', 2024, 4, pageUrl(2024)],
      ],
    );
    expect(trace.rows[0]?.quote).toBe('COUNTY | Supervisor, District 1 |');
    // The other half's years are on the off cycle: no contradiction.
    expect(seatOf(trace.seats, 'District 1').absent_years).toEqual([2018, 2022, 2026]);
  });

  it('keeps a current vacancy off the regular cycle', () => {
    const editions = STAGGERED.map((item) =>
      item.election_date === '2024-03-05'
        ? edition('2024-03-05', [seat(1), seat(2, 'short'), seat(4), seat(5)])
        : item,
    );
    const special = edition('2025-04-15', [seat(3)], { kind: 'special', complete: false });
    const trace = traceCapture(capture([...editions, special]), AS_OF);
    const two = seatOf(trace.seats, 'District 2');
    expect(two.status).toBe('settled');
    expect(two.years).toEqual([2018, 2022, 2026]);
    expect(two.vacancies).toEqual(['2024-03-05']);
    expect(two.row).toMatchObject({ first: 2026, every: 4 });
    const three = seatOf(trace.seats, 'District 3');
    expect(three.vacancies).toEqual(['2025-04-15']);
    expect(three.row).toMatchObject({ first: 2026, every: 4 });
    // A seat listed only for the rest of a vacated term gets no cycle.
    const only = traceCapture(
      capture([edition('2025-04-15', [seat(6, 'short')], { complete: false })]),
      AS_OF,
    );
    expect(only.seats[0]).toMatchObject({ status: 'vacancy_only', row: null });
    expect(only.rows).toEqual([]);
  });

  it('counts a duplicate import once and refuses two captures of one edition that disagree', () => {
    const once = traceCapture(capture(STAGGERED), AS_OF);
    const twice = traceCapture(capture([...STAGGERED, ...STAGGERED]), AS_OF);
    expect(twice.rows).toEqual(once.rows);
    expect(twice.seats).toEqual(once.seats);
    expect(twice.editions.filter((item) => item.use === 'duplicate')).toHaveLength(5);
    const clash = edition('2024-03-05', [seat(1), seat(4)]);
    expect(() => traceCapture(capture([...STAGGERED, clash]), AS_OF)).toThrow(CaptureError);
  });

  it('reads editions before a boundary change as an old vintage that never decides', () => {
    const changed = capture(
      [
        edition('2018-06-05', [seat(1), seat(2)]),
        edition('2020-03-03', [seat(3), seat(6)]),
        edition('2022-06-07', [seat(2), seat(3)]),
        edition('2026-06-02', [seat(2), seat(3)]),
      ],
      {
        boundary_changes: [
          { effective: '2021-12-15', source_url: pageUrl(9021), quote: 'Fixture map adopted.' },
        ],
      },
    );
    const trace = traceCapture(changed, AS_OF);
    expect(trace.vintage_from).toBe('2021-12-15');
    expect(trace.editions.map((item) => item.use)).toEqual([
      'old_vintage',
      'old_vintage',
      'current',
      'current',
    ]);
    // District 2 kept its cycle across the change; District 3 moved from 2020 to 2022.
    expect(seatOf(trace.seats, 'District 2')).toMatchObject({
      status: 'settled',
      years: [2022, 2026],
      old_years: [2018],
      old_agrees: true,
    });
    expect(seatOf(trace.seats, 'District 3')).toMatchObject({
      status: 'settled',
      old_years: [2020],
      old_agrees: false,
      row: { first: 2026, every: 4 },
    });
    // Seats that exist only in the old map are traced and left out.
    expect(seatOf(trace.seats, 'District 1')).toMatchObject({
      status: 'unsettled',
      reason: 'only_before_boundary_change',
      row: null,
    });
    expect(seatOf(trace.seats, 'District 6').row).toBeNull();
    expect(trace.rows.map((row) => row.seat_label)).toEqual(['District 2', 'District 3']);
    // A boundary change after the as-of date is not yet in force.
    expect(traceCapture(changed, '2021-12-14').vintage_from).toBeNull();
  });

  it('lets the current edition override an old cycle only across a boundary change', () => {
    const old = edition('2020-03-03', [seat(3)]);
    const current = edition('2026-06-02', [seat(3)]);
    const change = {
      effective: '2021-12-15',
      source_url: pageUrl(9021),
      quote: 'Fixture map adopted.',
    };
    const across = traceCapture(capture([old, current], { boundary_changes: [change] }), AS_OF);
    expect(across.seats[0]).toMatchObject({
      status: 'single_edition',
      old_agrees: false,
      row: { first: 2026, every: 4 },
    });
    // The same two editions in one map contradict the cited four-year term: no row.
    const within = traceCapture(capture([old, current]), AS_OF);
    expect(within.seats[0]).toMatchObject({
      status: 'conflict',
      reason: 'spacing_disagrees_with_term',
      row: null,
    });
  });

  it('never invents a cycle', () => {
    // One edition and no cited term.
    const single = traceCapture(
      capture([edition('2026-06-02', [seat(2)])], { term_years: null }),
      AS_OF,
    );
    expect(single.seats[0]).toMatchObject({
      status: 'unsettled',
      reason: 'one_edition_no_cited_term',
      row: null,
    });
    // Two editions and no cited term: the spacing they show.
    const spaced = traceCapture(
      capture([edition('2018-06-05', [seat(2)]), edition('2022-06-07', [seat(2)])], {
        term_years: null,
      }),
      AS_OF,
    );
    expect(spaced.rows[0]).toMatchObject({ first: 2022, every: 4 });
    // A complete list that leaves the seat out in one of its cycle years.
    const left = traceCapture(
      capture([
        edition('2018-06-05', [seat(2)]),
        edition('2022-06-07', [seat(3)]),
        edition('2026-06-02', [seat(2)]),
      ]),
      AS_OF,
    );
    expect(seatOf(left.seats, 'District 2')).toMatchObject({
      status: 'conflict',
      reason: 'left_out_in_a_cycle_year',
      row: null,
    });
    // A partial list (a runoff general) that leaves it out says nothing.
    const partial = traceCapture(
      capture([
        edition('2018-06-05', [seat(2)]),
        edition('2022-11-08', [seat(3)], { complete: false }),
        edition('2026-06-02', [seat(2)]),
      ]),
      AS_OF,
    );
    expect(seatOf(partial.seats, 'District 2')).toMatchObject({
      status: 'settled',
      absent_years: [],
      row: { first: 2026, every: 4 },
    });
  });
});

describe('compareLabels', () => {
  it('orders numbers by value and the at-large office first', () => {
    const labels = ['District 10', null, 'District 2', 'Ward B', 'District 1'];
    expect([...labels].sort(compareLabels)).toEqual([
      null,
      'District 1',
      'District 2',
      'District 10',
      'Ward B',
    ]);
  });
});

describe('CaptureSchema', () => {
  it('refuses an unknown key, a bad date and an http page', () => {
    const good = capture(STAGGERED);
    expect(CaptureSchema.safeParse(good).success).toBe(true);
    expect(CaptureSchema.safeParse({ ...good, extra: 1 }).success).toBe(false);
    const badDate = { ...good, editions: [edition('2026-6-2', [seat(1)])] };
    expect(CaptureSchema.safeParse(badDate).success).toBe(false);
    const http = {
      ...good,
      editions: [edition('2026-06-02', [seat(1)], { source_url: 'http://example.test/' })],
    };
    expect(CaptureSchema.safeParse(http).success).toBe(false);
  });
});
