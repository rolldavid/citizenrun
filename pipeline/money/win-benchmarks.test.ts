import { WIN_BENCHMARK_SAMPLE_FLOOR } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import {
  CHECKED_AT,
  houseOffice,
  officesOf,
  person,
  personCycle,
  senateOffice,
  thousand,
  worldOf,
} from './__fixtures__/win-benchmarks/zz-world.ts';
import type { WinnerSpec } from './__fixtures__/win-benchmarks/zz-world.ts';
import {
  WIN_BENCHMARK_MIN_SAMPLE,
  WinBenchmarkReportSchema,
  personCyclesByKey,
  refreshWinBenchmark,
  winBenchmarks,
} from './win-benchmarks.ts';

// PIPE-money-win-benchmarks over the fixture world of __fixtures__/win-benchmarks: made-up
// offices in the fixture states ZZ and YY, `bioguide:Z9999nn` people and round totals.

const house = (
  state: string,
  n: number,
  year: number,
  p: number,
  total: number | null,
): WinnerSpec => ({
  office: houseOffice(state, n),
  year,
  person: person(p),
  totalCents: total,
});

describe('winBenchmarks', () => {
  it('the step floor is the shared floor of the row schema', () => {
    expect(WIN_BENCHMARK_MIN_SAMPLE).toBe(WIN_BENCHMARK_SAMPLE_FLOOR);
  });

  it('five House winners in a state', () => {
    const winners = [100, 200, 300, 400, 500].map((k, i) =>
      house('ZZ', i + 1, 2024, i + 1, thousand(k)),
    );
    const { rows, report } = winBenchmarks(
      worldOf(winners, officesOf([{ state: 'ZZ', districts: 5 }])),
    );
    expect(rows).toEqual([
      {
        source_key: 'federal|us-house|ZZ|2024',
        scope: 'federal',
        office_type_id: 'us-house',
        state: 'ZZ',
        level: 'federal',
        cycles: [2024],
        sample: 5,
        median_receipts_cents: 30_000_000,
        group_level: 'state',
        winner_person_cycles: [1, 2, 3, 4, 5].map((n) => `${person(n)}|federal|2024`),
        checked_at: CHECKED_AT,
      },
    ]);
    expect(report.counts).toEqual({
      rows: 1,
      groups_under_floor: 0,
      elections: 5,
      winner_unknown: 0,
      money_missing: 0,
    });
  });

  it('four winners give no median', () => {
    const zz = [1, 2, 3, 4].map((n) => house('ZZ', n, 2024, n, thousand(100 * n)));
    const yy = [1, 2, 3, 4, 5].map((n) => house('YY', n, 2024, 10 + n, thousand(50 * n)));
    const { rows, report } = winBenchmarks(
      worldOf(
        [...zz, ...yy],
        officesOf([
          { state: 'ZZ', districts: 4 },
          { state: 'YY', districts: 5 },
        ]),
      ),
    );
    const zzRow = rows.find((row) => row.state === 'ZZ');
    expect(zzRow).toMatchObject({ sample: 4, median_receipts_cents: null, group_level: 'state' });
    // The national row exists when the national sample is 5 or more.
    const national = rows.find((row) => row.office_type_id === 'us-house' && row.state === null);
    expect(national).toMatchObject({
      source_key: 'federal|us-house|US|2024',
      group_level: 'national',
      sample: 9,
      // Nine totals in thousands: 50, 100, 100, 150, 200, 200, 250, 300, 400; the fifth is 200.
      median_receipts_cents: thousand(200),
    });
    expect(report.counts.groups_under_floor).toBe(1);
  });

  it('no national House row while every state group has five', () => {
    const winners = [1, 2, 3, 4, 5].map((n) => house('ZZ', n, 2024, n, thousand(n)));
    const { rows } = winBenchmarks(worldOf(winners, officesOf([{ state: 'ZZ', districts: 5 }])));
    expect(rows.map((row) => row.source_key)).toEqual(['federal|us-house|ZZ|2024']);
  });

  it('Senate is national', () => {
    const winners: WinnerSpec[] = [
      { office: senateOffice('ZZ', 1), year: 2024, person: person(1), totalCents: thousand(900) },
      { office: senateOffice('YY', 1), year: 2024, person: person(2), totalCents: thousand(700) },
    ];
    const { rows } = winBenchmarks(worldOf(winners, officesOf([], ['ZZ', 'YY'])));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      source_key: 'federal|us-senate|US|2024',
      office_type_id: 'us-senate',
      state: null,
      group_level: 'national',
      sample: 2,
      median_receipts_cents: null,
    });
  });

  it('winner by candidacy, then by holder', () => {
    const offices = officesOf([{ state: 'ZZ', districts: 3 }]);
    const winners: WinnerSpec[] = [
      { ...house('ZZ', 1, 2024, 1, thousand(100)), by: 'candidacy' },
      { ...house('ZZ', 2, 2024, 2, thousand(200)), by: 'holder', sinceDays: 60 },
      { ...house('ZZ', 3, 2024, 3, thousand(300)), by: 'holder', sinceDays: 200 },
    ];
    const input = worldOf(winners, offices);
    // A candidacy that is not `won` names no winner.
    const { rows, report } = winBenchmarks({
      ...input,
      candidacies: [
        ...input.candidacies,
        {
          electionKey: `${houseOffice('ZZ', 3)}|2024-11-05|general|`,
          personKey: person(9),
          status: 'on_ballot',
        },
      ],
    });
    expect(rows[0]?.winner_person_cycles).toEqual([
      `${person(1)}|federal|2024`,
      `${person(2)}|federal|2024`,
    ]);
    expect(report.counts.winner_unknown).toBe(1);
  });

  it('a candidacy wins over a holder of the same office', () => {
    const offices = officesOf([{ state: 'ZZ', districts: 1 }]);
    const input = worldOf([house('ZZ', 1, 2024, 1, thousand(100))], offices);
    const { rows } = winBenchmarks({
      ...input,
      holders: [
        { officeKey: houseOffice('ZZ', 1), personKey: person(2), since: '2025-01-03', until: null },
      ],
      personCycles: [...input.personCycles, personCycle(person(2), 2024, thousand(5))],
    });
    expect(rows[0]?.winner_person_cycles).toEqual([`${person(1)}|federal|2024`]);
  });

  it('a re-elected incumbent wins: held the seat before the election and after the new term began', () => {
    const offices = officesOf([{ state: 'ZZ', districts: 4 }]);
    // Four elections of 2024 (2024-11-05) with no candidacy and no newly seated holder.
    const input = worldOf(
      [1, 2, 3, 4].map((n) => ({ ...house('ZZ', n, 2024, n, thousand(100 * n)), by: 'none' })),
      offices,
    );
    const { rows, report } = winBenchmarks({
      ...input,
      holders: [
        // Re-elected: seated since 2019 and holding still.
        { officeKey: houseOffice('ZZ', 1), personKey: person(1), since: '2019-01-03', until: null },
        // Re-elected, then left in 2026: the row shows the seat held past the new term's start.
        {
          officeKey: houseOffice('ZZ', 2),
          personKey: person(2),
          since: '2021-01-03',
          until: '2026-06-30',
        },
        // A lame duck who lost: the seat left when the new term began, 2025-01-03.
        {
          officeKey: houseOffice('ZZ', 3),
          personKey: person(3),
          since: '2017-01-03',
          until: '2025-01-03',
        },
        // Two holders across the election (a data overlap) name no one.
        { officeKey: houseOffice('ZZ', 4), personKey: person(4), since: '2019-01-03', until: null },
        { officeKey: houseOffice('ZZ', 4), personKey: person(5), since: '2023-01-03', until: null },
      ],
    });
    expect(rows[0]?.winner_person_cycles).toEqual([
      `${person(1)}|federal|2024`,
      `${person(2)}|federal|2024`,
    ]);
    expect(report.counts.winner_unknown).toBe(2);
  });

  it('an incumbent is not the winner of an election whose new term has not begun by the build', () => {
    const offices = officesOf([{ state: 'ZZ', districts: 1 }]);
    // The 2026 general (2026-11-05) and the build of 2026-12-01: the new term begins in 2027.
    const input = worldOf([{ ...house('ZZ', 1, 2026, 1, thousand(100)), by: 'none' }], offices);
    const { rows, report } = winBenchmarks({
      ...input,
      holders: [
        { officeKey: houseOffice('ZZ', 1), personKey: person(1), since: '2019-01-03', until: null },
      ],
    });
    expect(rows).toEqual([]);
    expect(report.counts.winner_unknown).toBe(1);
  });

  it('uncovered money is skipped', () => {
    const winners: WinnerSpec[] = [
      house('ZZ', 1, 2024, 1, thousand(100)),
      { ...house('ZZ', 2, 2024, 2, thousand(200)), coverage: 'not_covered' },
      house('ZZ', 3, 2024, 3, null),
    ];
    const { rows, report } = winBenchmarks(
      worldOf(winners, officesOf([{ state: 'ZZ', districts: 3 }])),
    );
    expect(rows[0]?.sample).toBe(1);
    expect(report.counts.money_missing).toBe(2);
    expect(report.groups.find((g) => g.group === 'federal|us-house|ZZ')?.money_missing).toBe(2);
  });

  it('a winner with no person cycle in the election cycle is money_missing', () => {
    const input = worldOf(
      [house('ZZ', 1, 2024, 1, thousand(100))],
      officesOf([{ state: 'ZZ', districts: 1 }]),
    );
    const { rows, report } = winBenchmarks({
      ...input,
      personCycles: [personCycle(person(1), 2022, thousand(100))],
    });
    expect(rows).toEqual([]);
    expect(report.counts.money_missing).toBe(1);
  });

  it('two newest cycles', () => {
    const winners = [2020, 2022, 2024].flatMap((year, y) =>
      [1, 2].map((n) => house('ZZ', n, year, y * 10 + n, thousand(year - 2000))),
    );
    const { rows } = winBenchmarks(worldOf(winners, officesOf([{ state: 'ZZ', districts: 2 }])));
    expect(rows.find((row) => row.state === 'ZZ')).toMatchObject({
      cycles: [2024, 2022],
      sample: 4,
    });
  });

  it('an uncertified result, a result with no winner and a primary are not read', () => {
    const offices = officesOf([{ state: 'ZZ', districts: 3 }]);
    const input = worldOf(
      [1, 2, 3].map((n) => house('ZZ', n, 2024, n, thousand(n))),
      offices,
    );
    const [a, b, c] = input.results;
    if (a === undefined || b === undefined || c === undefined) throw new Error('fixture');
    const { report } = winBenchmarks({
      ...input,
      results: [
        { ...a, certified: false },
        {
          ...b,
          candidates: (b.candidates ?? []).map((candidate) => ({ ...candidate, winner: false })),
        },
        c,
      ],
    });
    expect(report.counts.elections).toBe(1);
  });

  it('the report names keys, not names', () => {
    const winners = [1, 2, 3, 4, 5].map((n) => house('ZZ', n, 2024, n, thousand(n * 100)));
    const { report } = winBenchmarks(worldOf(winners, officesOf([{ state: 'ZZ', districts: 5 }])));
    expect(WinBenchmarkReportSchema.parse(report)).toEqual(report);
    expect(report.groups[0]?.winners).toEqual([1, 2, 3, 4, 5].map(person));
    const text = JSON.stringify(report);
    expect(text).not.toContain('FIXTURE WINNER');
    // No single person's amount reaches the report.
    expect(text).not.toContain(String(thousand(100)));
    expect(report.own_money_conflicts).toEqual([]);
  });

  it('a refreshed benchmark drops a winner the bundle no longer carries', () => {
    const winners = [1, 2, 3, 4, 5, 6].map((n) => house('ZZ', n, 2024, n, thousand(n * 100)));
    const input = worldOf(winners, officesOf([{ state: 'ZZ', districts: 6 }]));
    const { rows } = winBenchmarks(input);
    const row = rows[0];
    if (row === undefined) throw new Error('fixture');
    expect(row.median_receipts_cents).toBe(thousand(350));
    const kept = personCyclesByKey(input.personCycles.filter((c) => c.person_key !== person(6)));
    expect(refreshWinBenchmark(row, kept)).toMatchObject({
      sample: 5,
      median_receipts_cents: thousand(300),
    });
    const four = personCyclesByKey(input.personCycles.slice(0, 4));
    expect(refreshWinBenchmark(row, four)).toMatchObject({
      sample: 4,
      median_receipts_cents: null,
    });
  });
});
