import { describe, expect, it } from 'vitest';
import type { MoneyCoverage } from '../schemas/funding.ts';
import { ieNoneSafe, noCommitteeMoneySafe } from './none.ts';

const NOT_COVERED: MoneyCoverage[] = [
  'no_committee_link',
  'no_registration',
  'race_pending',
  'window_gap',
  'not_covered',
  'no_data_source',
];

const committee = (over: Partial<Parameters<typeof noCommitteeMoneySafe>[0]>) =>
  noCommitteeMoneySafe({ coverage: 'covered', committeeMoneyCents: 0, lineHeld: false, ...over });

const spending = (over: Partial<Parameters<typeof ieNoneSafe>[0]>) =>
  ieNoneSafe({
    coverage: 'covered',
    spendingThrough: '2026-10-14',
    listedSpendingRows: 0,
    heldSpendingRows: 0,
    lineHeld: false,
    ...over,
  });

describe('L-money-none', () => {
  it('no committee money prints at zero and below', () => {
    expect(committee({ committeeMoneyCents: 0 })).toBe(true);
    expect(committee({ committeeMoneyCents: -1 })).toBe(true);
    expect(committee({ committeeMoneyCents: 1 })).toBe(false);
    expect(committee({ committeeMoneyCents: null })).toBe(false);
  });

  it.each(NOT_COVERED)('it never prints for an uncovered period: %s', (coverage) => {
    expect(committee({ coverage })).toBe(false);
    expect(spending({ coverage })).toBe(false);
  });

  it('independent spending none needs loaded spending data', () => {
    expect(spending({})).toBe(true);
    expect(spending({ spendingThrough: null })).toBe(false);
  });

  it('a listed spending row blocks the none', () => {
    expect(spending({ listedSpendingRows: 1 })).toBe(false);
  });

  it('a held spending row blocks the none', () => {
    expect(spending({ heldSpendingRows: 1 })).toBe(false);
  });

  it('a held line blocks both', () => {
    expect(committee({ lineHeld: true })).toBe(false);
    expect(spending({ lineHeld: true })).toBe(false);
  });
});
