import { describe, expect, it } from 'vitest';
import { dollars, groupRegister, payGroupKey } from './group.ts';
import type { MatchedRecord, TitleMapRow } from './group.ts';

const CHECKED = '2026-12-06T12:00:00.000Z';
const URL = 'https://example.test/zz/register/2025.csv';
const COUNCIL = 'census:990002';
const MAP: readonly TitleMapRow[] = [
  { position: 'Council Member', office_type_id: 'city-council', title_contains: null },
  { position: 'Mayor', office_type_id: 'mayor', title_contains: null },
];
const OPTS = { register: 'zz-register', checkedAt: CHECKED };

function record(extra: Partial<MatchedRecord> = {}): MatchedRecord {
  return {
    year: 2025,
    jurisdiction_key: COUNCIL,
    position: 'Council Member',
    rate: null,
    paid_cents: null,
    health_cents: null,
    retirement_cents: null,
    source_url: URL,
    ...extra,
  };
}

describe('groupRegister', () => {
  it('records annual coverage only for a complete matched group within this read', () => {
    const rate = { kind: 'salary', amount_cents: 720000, period: 'year' } as const;
    const old = record({ year: 2024, annual_observed: true, rate });
    const observed = record({ year: 2025, annual_observed: true });
    const run = (current: MatchedRecord[], prior = [old, old]) =>
      groupRegister([...current, ...prior], MAP, new Map(), OPTS).rows;
    expect(run([observed, observed]).map((row) => row.pay)).toEqual([rate, null]);
    expect(run([observed])).toHaveLength(1);
    expect(run([observed, { ...observed, annual_observed: false }])).toHaveLength(1);
    expect(run([{ ...observed, year: 2027 }], [old])).toHaveLength(1);
    expect(run([{ ...observed, position: 'Mayor' }], [old])).toHaveLength(1);
    expect(run([{ ...observed, jurisdiction_key: 'census:990003' }], [old])).toHaveLength(1);
    expect(run([observed], [{ ...old, rate: { ...rate, period: 'month' } }])).toHaveLength(1);
    expect(run([observed], [{ ...old, annual_observed: false }])).toHaveLength(1);
    expect(run([observed], [])).toEqual([]);
    expect(run([observed, { ...observed, rate }])).toEqual(run([{ ...observed, rate }, observed]));
  });

  it('a stated rate is the pay', () => {
    const rate = { kind: 'salary', amount_cents: 60_000, period: 'month' } as const;
    const { rows, counts } = groupRegister(
      [record({ rate }), record({ rate }), record({ rate })],
      MAP,
      new Map(),
      OPTS,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      register: 'zz-register',
      year: 2025,
      jurisdiction_key: COUNCIL,
      office_type_id: 'city-council',
      title_contains: null,
      rows_reported: 3,
      pay: { kind: 'salary', amount_cents: 60_000, period: 'month' },
      benefits: null,
      source_url: URL,
      quote: 'Council Member, 2025: rate $600 per month',
      checked_at: CHECKED,
    });
    expect(counts['register_rows:zz-register']).toBe(1);
    expect(counts['pay_varies:zz-register']).toBe(0);
  });

  it('paid amounts that agree', () => {
    const rows = groupRegister(
      Array.from({ length: 5 }, () => record({ paid_cents: 720_000 })),
      MAP,
      new Map(),
      OPTS,
    ).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.pay).toEqual({ kind: 'salary', amount_cents: 720_000, period: 'year' });
    expect(rows[0]?.quote).toBe('Council Member, 2025: $7,200 reported');
    expect(rows[0]?.rows_reported).toBe(5);
  });

  it('paid amounts that differ', () => {
    const { rows, counts } = groupRegister(
      [record({ paid_cents: 720_000 }), record({ paid_cents: 360_000 })],
      MAP,
      new Map(),
      OPTS,
    );
    expect(rows).toEqual([]);
    expect(counts['pay_varies:zz-register']).toBe(1);
  });

  it('one paid row', () => {
    const mayor = (year: number, paid: number) =>
      record({ position: 'Mayor', year, paid_cents: paid });
    // Equal to the year before in the register's own rows.
    const same = groupRegister([mayor(2024, 900_000), mayor(2025, 900_000)], MAP, new Map(), OPTS);
    expect(same.rows.find((row) => row.year === 2025)?.pay).toEqual({
      kind: 'salary',
      amount_cents: 900_000,
      period: 'year',
    });
    // Equal to the year before as the previous run kept it.
    const kept = groupRegister(
      [mayor(2025, 900_000)],
      MAP,
      new Map([[payGroupKey(COUNCIL, 'mayor', null, 2024), 900_000]]),
      OPTS,
    );
    expect(kept.rows).toHaveLength(1);
    // Unequal, or with no year before: no pay.
    const unequal = groupRegister(
      [mayor(2024, 800_000), mayor(2025, 900_000)],
      MAP,
      new Map(),
      OPTS,
    );
    expect(unequal.rows).toEqual([]);
    expect(unequal.counts['pay_varies:zz-register']).toBe(2);
    expect(groupRegister([mayor(2025, 900_000)], MAP, new Map(), OPTS).counts).toMatchObject({
      'pay_varies:zz-register': 1,
      'register_rows:zz-register': 0,
    });
  });

  it('benefits from contributions', () => {
    const both = groupRegister(
      [
        record({ paid_cents: 720_000, health_cents: 500_000, retirement_cents: 0 }),
        record({ paid_cents: 720_000, health_cents: 420_000, retirement_cents: 0 }),
      ],
      MAP,
      new Map(),
      OPTS,
    );
    expect(both.rows[0]?.benefits).toEqual({ health: true, retirement: false });
    const mixed = groupRegister(
      [
        record({ paid_cents: 720_000, health_cents: 500_000, retirement_cents: 0 }),
        record({ paid_cents: 720_000, health_cents: 0, retirement_cents: 0 }),
      ],
      MAP,
      new Map(),
      OPTS,
    );
    expect(mixed.rows[0]?.benefits).toBeNull();
    // Benefits alone, with pay that varies, still give a row with no pay.
    const varies = groupRegister(
      [
        record({ paid_cents: 720_000, health_cents: 1, retirement_cents: 1 }),
        record({ paid_cents: 360_000, health_cents: 1, retirement_cents: 1 }),
      ],
      MAP,
      new Map(),
      OPTS,
    );
    expect(varies.rows[0]).toMatchObject({
      pay: null,
      benefits: { health: true, retirement: true },
    });
  });

  it('an unmapped position', () => {
    const { rows, counts } = groupRegister(
      [
        record({ position: 'Fixture Clerk II', paid_cents: 1 }),
        record({ paid_cents: 5, rate: null }),
      ],
      MAP,
      new Map(),
      OPTS,
    );
    expect(counts['positions_unmapped:zz-register']).toBe(1);
    expect(rows.map((row) => row.office_type_id)).toEqual([]);
  });

  it('a position is mapped after normalising both sides', () => {
    const rate = { kind: 'stipend', amount_cents: 10_000, period: 'meeting' } as const;
    const { rows } = groupRegister(
      [record({ position: '  council   MEMBER. ', rate })],
      MAP,
      new Map(),
      OPTS,
    );
    expect(rows[0]?.office_type_id).toBe('city-council');
    expect(rows[0]?.quote).toBe('  council   MEMBER. , 2025: rate $100 per meeting');
  });

  it('rates that differ, or a rate on some rows only, give no pay', () => {
    const a = { kind: 'salary', amount_cents: 1_000, period: 'month' } as const;
    const b = { kind: 'salary', amount_cents: 2_000, period: 'month' } as const;
    expect(
      groupRegister([record({ rate: a }), record({ rate: b })], MAP, new Map(), OPTS).counts[
        'pay_varies:zz-register'
      ],
    ).toBe(1);
    expect(
      groupRegister([record({ rate: a }), record({ paid_cents: 12_000 })], MAP, new Map(), OPTS)
        .rows,
    ).toEqual([]);
  });
});

describe('dollars', () => {
  it('writes whole dollars without cents and other amounts with them', () => {
    expect(dollars(720_000)).toBe('$7,200');
    expect(dollars(720_050)).toBe('$7,200.50');
    expect(dollars(5)).toBe('$0.05');
  });
});
