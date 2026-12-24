import { describe, expect, it } from 'vitest';
import { holdersUpNext, type ScoringHolder } from './holders.ts';

function holder(personId: string, overrides: Partial<ScoringHolder> = {}): ScoringHolder {
  return {
    personId,
    since: null,
    until: null,
    seatUpNext: null,
    termLimited: null,
    notRunning: null,
    cashOnHandCents: null,
    cashAsOf: null,
    cashSourceUrl: null,
    ...overrides,
  };
}

const ids = (list: readonly ScoringHolder[]): string[] => list.map((h) => h.personId);

describe('holdersUpNext', () => {
  it("a single seat's current holder is up whatever seatUpNext says", () => {
    expect(ids(holdersUpNext([holder('a', { seatUpNext: false })], 1, 1, true))).toEqual(['a']);
  });

  it('a board keeps only holders with seatUpNext true', () => {
    const board = [
      holder('a', { seatUpNext: true }),
      holder('b', { seatUpNext: false }),
      holder('c', { seatUpNext: null }),
    ];
    expect(ids(holdersUpNext(board, 1, 7, true))).toEqual(['a']);
  });

  it('a holder who left is not current', () => {
    expect(holdersUpNext([holder('a', { until: '2026-01-05' })], 1, 1, true)).toEqual([]);
    expect(
      holdersUpNext([holder('a', { until: '2026-01-05', seatUpNext: true })], 3, 7, true),
    ).toEqual([]);
  });

  it('a single seat with body_size null counts as single', () => {
    expect(ids(holdersUpNext([holder('a', { seatUpNext: null })], 1, null, true))).toEqual(['a']);
  });

  it('one seat stated for an unknown number of seats is not a single seat', () => {
    const members = [holder('a', { seatUpNext: null }), holder('b', { seatUpNext: true })];
    expect(ids(holdersUpNext(members, 1, null, false))).toEqual(['b']);
    expect(ids(holdersUpNext(members, 1, null, true))).toEqual(['a', 'b']);
  });

  it('several seats with body_size null read seatUpNext', () => {
    expect(
      ids(holdersUpNext([holder('a', { seatUpNext: true }), holder('b')], 2, null, true)),
    ).toEqual(['a']);
  });
});
