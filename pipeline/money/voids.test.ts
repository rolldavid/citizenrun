import { describe, expect, it } from 'vitest';
import { matchCancellations } from './voids.ts';
import type { Cancellation, Contribution } from './voids.ts';

// Hand-worked cases with fixture committees; amounts in cents.
const R = 'C00000001';
const OTHER = 'C00000009';

function give(id: string, date: string, amountCents: number, recipient = R): Contribution {
  return {
    id,
    recipient,
    cycle: Number(date.slice(0, 4)) + (Number(date.slice(0, 4)) % 2),
    date,
    amountCents,
  };
}

function cancel(
  id: string,
  date: string,
  amountCents: number,
  kind: 'void' | 'refund' = 'void',
  recipient = R,
): Cancellation {
  const year = Number(date.slice(0, 4));
  return { id, recipient, cycle: year + (year % 2), date, amountCents, kind };
}

describe('matchCancellations', () => {
  it('a void matches the latest earlier contribution of the same amount in its own period', () => {
    const matches = matchCancellations(
      [
        give('c1', '2025-02-01', 500_000),
        give('c2', '2025-06-01', 500_000),
        give('c3', '2025-07-01', 250_000),
        give('c4', '2025-09-01', 500_000), // after the void: never its match
        give('c5', '2025-05-01', 500_000, OTHER),
      ],
      [cancel('v1', '2025-08-01', 500_000)],
      [2024, 2026],
    );
    expect(matches).toEqual([
      { cancelId: 'v1', contributionId: 'c2', nettedCycle: 2026, outcome: 'same_period' },
    ]);
  });

  it('a $5,000 void in 2025 whose only match is a 2024 contribution is netted in 2024', () => {
    const matches = matchCancellations(
      [give('c2024', '2024-10-15', 500_000)],
      [cancel('v2025', '2025-03-10', 500_000)],
      [2024, 2026],
    );
    expect(matches).toEqual([
      { cancelId: 'v2025', contributionId: 'c2024', nettedCycle: 2024, outcome: 'earlier_period' },
    ]);
  });

  it('two voids of one amount match two contributions, latest first', () => {
    const matches = matchCancellations(
      [give('a', '2025-01-10', 100_000), give('b', '2025-02-10', 100_000)],
      [cancel('v2', '2025-04-01', 100_000), cancel('v1', '2025-03-01', 100_000)],
      [2026],
    );
    expect(matches).toEqual([
      { cancelId: 'v1', contributionId: 'b', nettedCycle: 2026, outcome: 'same_period' },
      { cancelId: 'v2', contributionId: 'a', nettedCycle: 2026, outcome: 'same_period' },
    ]);
  });

  it('a void with no match in a loaded period is void_unloaded', () => {
    const matches = matchCancellations(
      // 2022 is not loaded, so its contribution is no candidate.
      [give('old', '2022-05-01', 300_000)],
      [cancel('v', '2025-05-01', 300_000)],
      [2024, 2026],
    );
    expect(matches).toEqual([
      { cancelId: 'v', contributionId: null, nettedCycle: null, outcome: 'void_unloaded' },
    ]);
  });

  it('an unmatched refund is netted in its own period', () => {
    const matches = matchCancellations(
      [give('c', '2025-05-01', 300_000)],
      [cancel('r', '2025-06-01', 299_999, 'refund')],
      [2024, 2026],
    );
    expect(matches).toEqual([
      { cancelId: 'r', contributionId: null, nettedCycle: 2026, outcome: 'refund_own_period' },
    ]);
  });

  it('a contribution already matched is not matched twice', () => {
    const matches = matchCancellations(
      [give('only', '2025-01-05', 200_000)],
      [cancel('void', '2025-02-01', 200_000), cancel('refund', '2025-03-01', 200_000, 'refund')],
      [2026],
    );
    expect(matches).toEqual([
      { cancelId: 'void', contributionId: 'only', nettedCycle: 2026, outcome: 'same_period' },
      { cancelId: 'refund', contributionId: null, nettedCycle: 2026, outcome: 'refund_own_period' },
    ]);
  });

  it('a tie on date goes to the greater id in byte order', () => {
    const matches = matchCancellations(
      [give('B', '2025-01-05', 200_000), give('a', '2025-01-05', 200_000)],
      [cancel('v', '2025-02-01', 200_000)],
      [2026],
    );
    expect(matches[0]?.contributionId).toBe('a');
  });

  it('the own period wins over a later date in an earlier period', () => {
    const matches = matchCancellations(
      [give('own', '2025-01-02', 100_000), give('earlier', '2024-12-30', 100_000)],
      [cancel('v', '2025-03-01', 100_000)],
      [2024, 2026],
    );
    expect(matches[0]).toMatchObject({ contributionId: 'own', outcome: 'same_period' });
  });
});
