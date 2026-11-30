// The over-itemised pick of the raw-filing self-test (PIPE-spike-fec-selftest step 2), on
// hand-made sums and summaries with fixture committee ids.
import { describe, expect, it } from 'vitest';
import type { OthRow } from '../../sources/fec/oth.ts';
import type { CommitteeSummary } from '../../sources/fec/summaries.ts';
import { addGiverRow, isOverItemised, overItemisedPick } from './over-itemised.ts';
import { SELFTEST_COMMITTEES } from './fec-selftest.ts';

function summary(
  committeeId: string,
  line23Cents: number | null,
  designation: string | null = 'U',
): [string, CommitteeSummary] {
  return [
    committeeId,
    { committeeId, committeeType: 'Q', designation, line23Cents, coverageThrough: '2026-10-14' },
  ];
}

const NONE: ReadonlySet<string> = new Set();

describe('overItemisedPick', () => {
  it('1.001001 times the summary is over and exactly 1.001 is not', () => {
    expect(isOverItemised(1_001_001, 1_000_000)).toBe(true);
    expect(isOverItemised(1_001_000, 1_000_000)).toBe(false);
    const summaries = new Map([summary('C99999901', 1_000_000), summary('C99999902', 1_000_000)]);
    expect(
      overItemisedPick(new Map([['C99999901', 1_001_001]]), summaries, NONE)?.committeeId,
    ).toBe('C99999901');
    expect(overItemisedPick(new Map([['C99999902', 1_001_000]]), summaries, NONE)).toBeNull();
  });

  it('a zero summary with rows is over', () => {
    const pick = overItemisedPick(
      new Map([['C99999901', 1]]),
      new Map([summary('C99999901', 0)]),
      NONE,
    );
    expect(pick).toEqual({
      committeeId: 'C99999901',
      rowsCents: 1,
      summaryCents: 0,
      designationChecked: true,
    });
    expect(
      overItemisedPick(new Map([['C99999901', 0]]), new Map([summary('C99999901', 0)]), NONE),
    ).toBeNull();
  });

  it('a J filer is taken out when the designation is known', () => {
    const summaries = new Map([
      summary('C99999901', 100_000, 'J'),
      summary('C99999902', 100_000, 'U'),
    ]);
    const sums = new Map([
      ['C99999901', 900_000],
      ['C99999902', 200_000],
    ]);
    expect(overItemisedPick(sums, summaries, NONE)).toEqual({
      committeeId: 'C99999902',
      rowsCents: 200_000,
      summaryCents: 100_000,
      designationChecked: true,
    });
  });

  it('without a designation column nothing is taken out and designationChecked is false', () => {
    const summaries = new Map([
      summary('C99999901', 100_000, null),
      summary('C99999902', 100_000, null),
    ]);
    const sums = new Map([
      ['C99999901', 900_000],
      ['C99999902', 200_000],
    ]);
    expect(overItemisedPick(sums, summaries, NONE)).toEqual({
      committeeId: 'C99999901',
      rowsCents: 900_000,
      summaryCents: 100_000,
      designationChecked: false,
    });
  });

  it('the six committees are excluded', () => {
    const six = new Set(SELFTEST_COMMITTEES.map((c) => c.committeeId));
    const sums = new Map<string, number>([...six].map((id) => [id, 10_000_000] as const));
    const summaries = new Map([...six].map((id) => summary(id, 1)));
    expect(overItemisedPick(sums, summaries, six)).toBeNull();
    sums.set('C99999901', 2);
    summaries.set(...summary('C99999901', 1));
    expect(overItemisedPick(sums, summaries, six)?.committeeId).toBe('C99999901');
  });

  it('ties go to the smaller id', () => {
    const summaries = new Map([
      summary('C99999903', 100_000),
      summary('C99999902', 200_000),
      summary('C99999904', 100_000),
    ]);
    const sums = new Map([
      ['C99999903', 150_000],
      ['C99999902', 250_000],
      ['C99999904', 120_000],
    ]);
    expect(overItemisedPick(sums, summaries, NONE)?.committeeId).toBe('C99999902');
  });

  it('none qualifying is null', () => {
    const summaries = new Map([summary('C99999901', 100_000), summary('C99999902', null)]);
    const sums = new Map([
      ['C99999901', 99_000],
      ['C99999902', 500_000],
      ['C99999903', 500_000],
    ]);
    expect(overItemisedPick(sums, summaries, NONE)).toBeNull();
    expect(overItemisedPick(new Map(), new Map(), NONE)).toBeNull();
  });

  it('the giver sums take the non-memo 24K and 24Z rows only', () => {
    const row = (over: Partial<OthRow>): OthRow => ({
      filer: 'C99999901',
      amendment: 'N',
      reportType: 'M10',
      transactionType: '24K',
      entityType: 'PAC',
      otherId: 'C99999902',
      date: '2026-09-15',
      cents: 100,
      memo: false,
      fileNumber: 1,
      subId: '1',
      ...over,
    });
    const sums = new Map<string, number>();
    addGiverRow(sums, row({}));
    addGiverRow(sums, row({ transactionType: '24Z', cents: 50 }));
    addGiverRow(sums, row({ transactionType: '24E', cents: 1_000 }));
    addGiverRow(sums, row({ memo: true, cents: 1_000 }));
    addGiverRow(sums, row({ cents: -30 }));
    expect(sums).toEqual(new Map([['C99999901', 120]]));
  });
});
