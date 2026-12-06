import type { PersonMoney } from '@citizenrun/shared';
import { line } from '@citizenrun/shared/record';
import { describe, expect, it, vi } from 'vitest';

import { allKey, initialCycle, locateRow, toShowAllStatus } from './funding-section.build';
import {
  COMMITTEE_A,
  COMMITTEE_B,
  TEN_COMMITTEES,
  directRow,
  moneyGroup,
  moneyPeriod,
  personMoney,
  spendingRow,
} from './money-fixture-builders';

vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));

const SHORT = directRow(COMMITTEE_A, 2_000_000);
const IN_SHOW_ALL = directRow(COMMITTEE_B, 300_000);
const OLDER = directRow(COMMITTEE_A, 1_500_000, { cycle: 2024 });

/** Three periods: a new one not yet the default, the default, and an older one. */
const MONEY: PersonMoney = personMoney({
  defaultCycle: 2026,
  periods: [
    moneyPeriod({
      cycle: 2028,
      soFar: true,
      heading: line('money.so_far', { cycle: 2028 }),
      groups: [
        moneyGroup('campaign', [
          directRow(TEN_COMMITTEES[0] ?? COMMITTEE_A, 1_000_000, { cycle: 2028 }),
        ]),
      ],
    }),
    moneyPeriod({
      cycle: 2026,
      groups: [
        moneyGroup('campaign', [SHORT], { rowCount: 40, showAll: true }),
        moneyGroup('others', [spendingRow(COMMITTEE_B, 'ie_support', 900_000)]),
      ],
    }),
    moneyPeriod({ cycle: 2024, groups: [moneyGroup('campaign', [OLDER])] }),
  ],
});

describe('allKey', () => {
  it('is the cycle and the group', () => {
    expect(allKey(2026, 'campaign')).toBe('2026:campaign');
    expect(allKey(2024, 'others')).toBe('2024:others');
  });
});

describe('locateRow', () => {
  it('finds a row in a short list', () => {
    expect(locateRow(MONEY, OLDER.key)).toEqual({
      cycle: 2024,
      group: 'campaign',
      inShortList: true,
    });
  });

  it('finds the group whose "Show all" holds a row that is not in a short list', () => {
    expect(locateRow(MONEY, IN_SHOW_ALL.key)).toEqual({
      cycle: 2026,
      group: 'campaign',
      inShortList: false,
    });
  });

  it('gives null for a key the parser rejects', () => {
    expect(locateRow(MONEY, 'not-a-row-key')).toBeNull();
    expect(locateRow(MONEY, 'fec:2026:C00000009:C00000002')).toBeNull();
  });

  it('gives null for a period outside the answer', () => {
    expect(locateRow(MONEY, directRow(COMMITTEE_B, 300_000, { cycle: 2020 }).key)).toBeNull();
  });

  it('gives null when no group, or two groups, could hold the channel', () => {
    // The 2024 period has no "Show all" at all.
    expect(locateRow(MONEY, directRow(COMMITTEE_B, 300_000, { cycle: 2024 }).key)).toBeNull();
    const twoHolders = personMoney({
      periods: [
        moneyPeriod({
          groups: [
            moneyGroup('campaign', [], { showAll: true }),
            moneyGroup('leadership', [], { showAll: true }),
          ],
        }),
      ],
    });
    expect(locateRow(twoHolders, IN_SHOW_ALL.key)).toBeNull();
  });
});

describe('initialCycle', () => {
  const none = { cycle: null, focus: null };

  it('no periods give null', () => {
    expect(initialCycle(personMoney({ periods: [] }), none)).toBeNull();
  });

  it('a focused row in a short list selects its period', () => {
    expect(initialCycle(MONEY, { cycle: 2026, focus: { param: 'row', value: OLDER.key } })).toBe(
      2024,
    );
  });

  it('a focused row found only through its key selects its period', () => {
    const later = personMoney({
      defaultCycle: 2026,
      periods: [
        moneyPeriod({ cycle: 2026, groups: [moneyGroup('campaign', [SHORT])] }),
        moneyPeriod({
          cycle: 2024,
          groups: [moneyGroup('campaign', [OLDER], { rowCount: 30, showAll: true })],
        }),
      ],
    });
    const row = directRow(COMMITTEE_B, 300_000, { cycle: 2024 });
    expect(initialCycle(later, { cycle: null, focus: { param: 'row', value: row.key } })).toBe(
      2024,
    );
  });

  it('a "none" line with a cycle in the window selects it', () => {
    expect(initialCycle(MONEY, { cycle: 2024, focus: { param: 'none', value: 'ie_none' } })).toBe(
      2024,
    );
  });

  it('?cycle= in the window selects it', () => {
    expect(initialCycle(MONEY, { cycle: 2024, focus: null })).toBe(2024);
    expect(initialCycle(MONEY, { cycle: 2028, focus: null })).toBe(2028);
  });

  it('?cycle= outside the window is ignored', () => {
    expect(initialCycle(MONEY, { cycle: 2018, focus: null })).toBe(2026);
    expect(initialCycle(MONEY, { cycle: 2018, focus: { param: 'none', value: 'ie_none' } })).toBe(
      2026,
    );
  });

  it('otherwise the default period', () => {
    expect(initialCycle(MONEY, none)).toBe(2026);
    // A row the answer does not hold changes nothing.
    expect(initialCycle(MONEY, { cycle: null, focus: { param: 'row', value: 'nothing' } })).toBe(
      2026,
    );
  });

  it('a so-far period is not chosen unless asked for', () => {
    expect(MONEY.periods[0]?.soFar).toBe(true);
    expect(initialCycle(MONEY, none)).not.toBe(2028);
  });

  it('with no default, or one outside the window, the first period', () => {
    expect(initialCycle({ ...MONEY, defaultCycle: null }, none)).toBe(2028);
    expect(initialCycle({ ...MONEY, defaultCycle: 2016 }, none)).toBe(2028);
  });
});

describe('toShowAllStatus', () => {
  const idle = {
    isPending: false,
    isError: false,
    isFetchingNextPage: false,
    hasNextPage: true,
    isFetchNextPageError: false,
  };

  it('reads each state', () => {
    expect(toShowAllStatus({ ...idle, isPending: true })).toBe('loading');
    expect(toShowAllStatus({ ...idle, isError: true })).toBe('moreFailed');
    expect(toShowAllStatus({ ...idle, isFetchNextPageError: true })).toBe('moreFailed');
    expect(toShowAllStatus({ ...idle, isFetchingNextPage: true })).toBe('loadingMore');
    expect(toShowAllStatus({ ...idle, hasNextPage: false })).toBe('end');
    expect(toShowAllStatus(idle)).toBe('ready');
  });

  it('takes the first rule that applies', () => {
    expect(toShowAllStatus({ ...idle, isPending: true, isError: true })).toBe('loading');
    expect(toShowAllStatus({ ...idle, isFetchNextPageError: true, isFetchingNextPage: true })).toBe(
      'moreFailed',
    );
    expect(toShowAllStatus({ ...idle, isFetchingNextPage: true, hasNextPage: false })).toBe(
      'loadingMore',
    );
  });
});
