import type { FilerStatus, MoneyMethod } from '@citizenrun/shared/api';
import {
  MEDIAN_MIN_CAMPAIGNS,
  ROW_FLOOR_CENTS,
  SHORT_LIST_DIRECT_MAX,
  SHORT_LIST_DIRECT_MIN_CENTS,
  SHORT_LIST_SPENDING_MIN_CENTS,
  SMALL_GROUP_MIN,
  TYPE_BREAKDOWN_MIN_BP,
} from '@citizenrun/shared/funding';
import { line } from '@citizenrun/shared/record';

import { publicPageVisitor } from '@/features/record';
import { noop } from '@/lib/view-models/__fixtures__/common';

import type { HowWeCountViewModel } from './how-we-count.types';

type Ready = Extract<HowWeCountViewModel, { status: 'ready' }>;

const STATUSES: readonly FilerStatus[] = [
  'reconciled',
  'complete',
  'lagging',
  'over_itemised',
  'no_report',
  'not_yet_due',
  'unreconciled',
  'held',
  'partial',
];

const LINE23_COUNTS = [412, 96, 38, 11, 27, 64, 7, 5, 9];
const SPENDING_COUNTS = [138, 41, 17, 6, 12, 23, 5, 5, 19];

function notShownItem(name: string, key: string, differenceBp: number | null) {
  return {
    cycle: 2026,
    committee: { key, name },
    differenceBp,
    line: line('money.not_shown_item', { committee: name, differenceBp }),
  };
}

const MONEY: MoneyMethod = {
  ruleM: {
    directCents: 50_000_000,
    independentCents: 100_000_000,
    earmarkedCents: 100_000_000,
    cycles: [2024, 2026],
  },
  thresholds: {
    rowFloorCents: ROW_FLOOR_CENTS,
    smallGroup: SMALL_GROUP_MIN,
    medianMinCampaigns: MEDIAN_MIN_CAMPAIGNS,
    shortListDirectMinCents: SHORT_LIST_DIRECT_MIN_CENTS,
    shortListDirectMax: SHORT_LIST_DIRECT_MAX,
    shortListSpendingMinCents: SHORT_LIST_SPENDING_MIN_CENTS,
    typeBreakdownMinBp: TYPE_BREAKDOWN_MIN_BP,
  },
  platforms: [
    {
      key: 'fec:C00000101',
      name: 'Fixture Platform A',
      basis: 'Registered with the FEC as a conduit that passes on earmarked contributions.',
    },
    {
      key: 'fec:C00000102',
      name: 'Fixture Platform B',
      basis: 'Reports every contribution it passes on as earmarked for a named campaign.',
    },
  ],
  filersByStatus: STATUSES.flatMap((status, index) => [
    { cycle: 2026, line: 'line23' as const, status, count: LINE23_COUNTS[index] ?? 5 },
    { cycle: 2026, line: 'spending' as const, status, count: SPENDING_COUNTS[index] ?? 5 },
  ]),
  notShown: [
    notShownItem('Fixture Committee A PAC', 'fec:C00000001', 1240),
    notShownItem('Fixture Committee B Fund', 'fec:C00000002', 310),
    notShownItem('Fixture Committee C Action Fund', 'fec:C00000003', null),
  ],
  topics: null,
  loaded: { version: '2026-11-20.1', loadedAt: '2026-11-20T09:00:00.000Z' },
  donorCategories: null,
};

const ALL_UNKNOWN: MoneyMethod = {
  ...MONEY,
  filersByStatus: [],
  platforms: [],
  notShown: [],
  loaded: null,
};

function readyWith(money: MoneyMethod, data: Partial<Ready['data']> = {}, stale = false): Ready {
  return {
    status: 'ready',
    data: {
      money: { status: 'ready', data: money, refreshing: false, stale },
      correctionsHref: '/corrections',
      supportHref: 'https://example.test/support',
      anchor: null,
      publicPage: null,
      onRefresh: noop,
      ...data,
    },
    refreshing: false,
    stale,
  };
}

export const howWeCountLoading = { status: 'loading' } satisfies HowWeCountViewModel;

export const howWeCountMoney = readyWith(MONEY);

export const howWeCountNotShownEmpty = readyWith({ ...MONEY, notShown: [] });

export const howWeCountAnchor = readyWith(MONEY, { anchor: 'not-shown' });

export const howWeCountNotFound = { status: 'notFound' } satisfies HowWeCountViewModel;

export const howWeCountLoggedOut = readyWith(MONEY, { publicPage: publicPageVisitor });

export const howWeCountAllUnknown = readyWith(ALL_UNKNOWN);

export const howWeCountError = {
  status: 'error',
  code: 'unavailable',
  onRetry: noop,
} satisfies HowWeCountViewModel;

export const howWeCountOffline = { status: 'offline', onRetry: noop } satisfies HowWeCountViewModel;

export const howWeCountStale = readyWith(MONEY, {}, true);
