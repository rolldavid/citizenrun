import { describe, expect, it } from 'vitest';
import { effort, EffortSchema, type Effort, type EffortAssumption } from './effort.ts';

const FIXED: EffortAssumption[] = [
  { key: 'conversations_per_vote', value: 3, unit: 'conversations' },
  { key: 'conversations_per_hour', value: 12, unit: 'conversations_per_hour' },
  { key: 'paperwork_hours', value: 20, unit: 'hours' },
  { key: 'dollars_per_vote', value: 120, unit: 'cents' },
  { key: 'dollars_floor', value: 20000, unit: 'cents' },
];

function expected(
  hours: number,
  dollars: number,
  fee: number | null,
  ...optional: EffortAssumption[]
): Effort {
  return {
    hours,
    dollars,
    assumptions: [...FIXED, { key: 'filing_fee', value: fee, unit: 'cents' }, ...optional],
  };
}

const ROWS = [
  ['F1', 2101, 5290, null, null, expected(546, 257_410, 5290)],
  ['F2', 30, 0, null, null, expected(28, 20_000, 0)],
  ['F3', 1320, null, null, null, expected(350, 158_400, null)],
  [
    'F4',
    4523,
    150_000,
    1000,
    null,
    expected(1151, 693_760, 150_000, {
      key: 'notarization_cents',
      value: 1000,
      unit: 'cents',
    }),
  ],
  ['F5', 1, 0, null, null, expected(21, 20_000, 0)],
  ['F6', 100_000, 0, null, null, expected(25_020, 12_000_000, 0)],
  ['F7', 166, 10_000, null, null, expected(62, 29_920, 10_000)],
  [
    'F8',
    4125,
    0,
    2500,
    30_000,
    expected(
      1052,
      527_500,
      0,
      { key: 'notarization_cents', value: 2500, unit: 'cents' },
      { key: 'required_ads_cents', value: 30_000, unit: 'cents' },
    ),
  ],
  ['effort', 2000, 30_000, null, null, expected(520, 270_000, 30_000)],
  ['effort floor', 100, 0, null, null, expected(45, 20_000, 0)],
] as const;

describe('effort', () => {
  it.each(ROWS)('%s', (_name, votes, fee, notarization, ads, want) => {
    expect(effort(votes, fee, notarization, ads)).toEqual(want);
  });

  it('F9: returns null when votes to win is not known', () => {
    expect(effort(null, 5290, 1000, 30_000)).toBeNull();
  });

  it('effort: paperwork is its own row of 20 hours', () => {
    const out = effort(2000, 30_000, null, null);
    expect(out?.assumptions.find((a) => a.key === 'paperwork_hours')).toEqual({
      key: 'paperwork_hours',
      value: 20,
      unit: 'hours',
    });
  });

  it('effort floor: the floor is its own row of 20,000 cents', () => {
    const out = effort(100, 0, null, null);
    expect(out?.dollars).toBe(20_000);
    expect(out?.assumptions.find((a) => a.key === 'dollars_floor')).toEqual({
      key: 'dollars_floor',
      value: 20_000,
      unit: 'cents',
    });
  });

  it('the assumptions are in the contract order', () => {
    expect(effort(4125, 0, 2500, 30_000)?.assumptions.map((a) => a.key)).toEqual([
      'conversations_per_vote',
      'conversations_per_hour',
      'paperwork_hours',
      'dollars_per_vote',
      'dollars_floor',
      'filing_fee',
      'notarization_cents',
      'required_ads_cents',
    ]);
    expect(effort(4125, 0, null, 30_000)?.assumptions.map((a) => a.key)).toEqual([
      'conversations_per_vote',
      'conversations_per_hour',
      'paperwork_hours',
      'dollars_per_vote',
      'dollars_floor',
      'filing_fee',
      'required_ads_cents',
    ]);
  });

  it('EffortSchema accepts every output above and refuses a dollars of 1.5', () => {
    for (const [, votes, fee, notarization, ads] of ROWS) {
      expect(EffortSchema.safeParse(effort(votes, fee, notarization, ads)).success).toBe(true);
    }
    const out = effort(2000, 30_000, null, null);
    expect(EffortSchema.safeParse({ ...out, dollars: 1.5 }).success).toBe(false);
    expect(EffortSchema.safeParse({ ...out, extra: 1 }).success).toBe(false);
    expect(
      EffortSchema.safeParse({
        hours: 1,
        dollars: 1,
        assumptions: [{ key: 'other', value: 1, unit: 'cents' }],
      }).success,
    ).toBe(false);
  });
});
