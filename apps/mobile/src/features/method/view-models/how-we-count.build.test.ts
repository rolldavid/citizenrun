import { ApiError } from '@citizenrun/shared';
import type { MoneyMethod } from '@citizenrun/shared/api';
import { describe, expect, it, vi } from 'vitest';

import { METHOD_ANCHORS } from './constants';
import {
  howWeCountStatus,
  methodAnchor,
  methodPart,
  methodReadOf,
  newestStatusCycle,
  statusCount,
} from './how-we-count.build';
import type { MethodQueryLike } from './how-we-count.build';

const BASE: MoneyMethod = {
  ruleM: {
    directCents: 50_000_000,
    independentCents: 100_000_000,
    earmarkedCents: 100_000_000,
    cycles: [2024, 2026],
  },
  thresholds: {
    rowFloorCents: 100_000,
    smallGroup: 5,
    medianMinCampaigns: 10,
    shortListDirectMinCents: 1_000_000,
    shortListDirectMax: 10,
    shortListSpendingMinCents: 1_000_000,
    typeBreakdownMinBp: 500,
  },
  platforms: [],
  filersByStatus: [],
  notShown: [],
  topics: null,
  loaded: null,
  donorCategories: null,
};

const WITH_ROWS: MoneyMethod = {
  ...BASE,
  filersByStatus: [
    { cycle: 2024, line: 'line23', status: 'reconciled', count: 301 },
    { cycle: 2026, line: 'line23', status: 'reconciled', count: 412 },
    { cycle: 2026, line: 'spending', status: 'reconciled', count: 0 },
    { cycle: 2026, line: 'line23', status: 'lagging', count: 38 },
  ],
};

function query(overrides: Partial<MethodQueryLike>): MethodQueryLike {
  return { data: undefined, status: 'pending', fetchStatus: 'fetching', error: null, ...overrides };
}

const notFoundError = new ApiError('not_found');
const unavailableError = new ApiError('unavailable');

describe('newestStatusCycle', () => {
  it('reads the greatest cycle among the status rows', () => {
    expect(newestStatusCycle(WITH_ROWS)).toBe(2026);
  });

  it("falls back to rule M's periods, else null", () => {
    expect(newestStatusCycle(BASE)).toBe(2026);
    expect(newestStatusCycle({ ...BASE, ruleM: { ...BASE.ruleM, cycles: [] } })).toBeNull();
  });
});

describe('statusCount', () => {
  it('gives the count of the row sent, zero included', () => {
    expect(statusCount(WITH_ROWS, 2026, 'line23', 'reconciled')).toBe(412);
    expect(statusCount(WITH_ROWS, 2026, 'spending', 'reconciled')).toBe(0);
    expect(statusCount(WITH_ROWS, 2024, 'line23', 'reconciled')).toBe(301);
  });

  it('gives null for a status with no row, never zero', () => {
    expect(statusCount(WITH_ROWS, 2026, 'spending', 'lagging')).toBeNull();
    expect(statusCount(WITH_ROWS, 2026, 'line23', 'held')).toBeNull();
    expect(statusCount(BASE, 2026, 'line23', 'reconciled')).toBeNull();
  });
});

describe('status from the one read', () => {
  it('is loading while the read is pending', () => {
    expect(howWeCountStatus([methodReadOf(query({}))], true)).toEqual({ status: 'loading' });
  });

  it('is notFound on a 404', () => {
    const read = methodReadOf(
      query({ status: 'error', fetchStatus: 'idle', error: notFoundError }),
    );
    expect(read).toEqual({ kind: 'notFound' });
    expect(howWeCountStatus([read], true)).toEqual({ status: 'notFound' });
  });

  it('is notFound on a 404 even with data from before: the switch was turned off', () => {
    const read = methodReadOf(
      query({ data: BASE, status: 'error', fetchStatus: 'idle', error: notFoundError }),
    );
    expect(howWeCountStatus([read], true)).toEqual({ status: 'notFound' });
  });

  it('is error on another failure', () => {
    const read = methodReadOf(
      query({ status: 'error', fetchStatus: 'idle', error: unavailableError }),
    );
    expect(howWeCountStatus([read], true)).toEqual({ status: 'error', code: 'unavailable' });
    const network = methodReadOf(
      query({ status: 'error', fetchStatus: 'idle', error: new TypeError('Failed to fetch') }),
    );
    expect(howWeCountStatus([network], true)).toEqual({ status: 'error', code: 'unavailable' });
  });

  it('is offline with no network and no data', () => {
    expect(howWeCountStatus([methodReadOf(query({ fetchStatus: 'paused' }))], true)).toEqual({
      status: 'offline',
    });
    expect(howWeCountStatus([methodReadOf(query({}))], false)).toEqual({ status: 'offline' });
  });

  it('is ready with data', () => {
    const read = methodReadOf(query({ data: BASE, status: 'success', fetchStatus: 'idle' }));
    expect(howWeCountStatus([read], true)).toEqual({ status: 'ready' });
    expect(howWeCountStatus([read], false)).toEqual({ status: 'ready' });
  });

  it('orders several reads as the screen does', () => {
    expect(howWeCountStatus([{ kind: 'notFound' }, { kind: 'notFound' }], true)).toEqual({
      status: 'notFound',
    });
    expect(howWeCountStatus([{ kind: 'notFound' }, { kind: 'data' }], true)).toEqual({
      status: 'ready',
    });
    expect(
      howWeCountStatus([{ kind: 'notFound' }, { kind: 'failed', code: 'rate_limited' }], true),
    ).toEqual({ status: 'error', code: 'rate_limited' });
    expect(
      howWeCountStatus([{ kind: 'notFound' }, { kind: 'pending', paused: false }], true),
    ).toEqual({ status: 'loading' });
  });
});

describe('methodPart', () => {
  it('gives null for a 404 and the part as read otherwise', () => {
    const onRetry = vi.fn();
    const facts = { fetching: true, online: false, onRetry };
    expect(methodPart({ kind: 'notFound' }, undefined, facts)).toBeNull();
    expect(methodPart({ kind: 'pending', paused: false }, undefined, facts)).toEqual({
      status: 'loading',
    });
    expect(methodPart({ kind: 'failed', code: 'unavailable' }, undefined, facts)).toEqual({
      status: 'error',
      code: 'unavailable',
      onRetry,
    });
    expect(methodPart({ kind: 'data' }, BASE, facts)).toEqual({
      status: 'ready',
      data: BASE,
      refreshing: true,
      stale: true,
    });
  });
});

describe('the anchor', () => {
  it('accepts the ten anchors', () => {
    expect(METHOD_ANCHORS).toHaveLength(10);
    for (const anchor of METHOD_ANCHORS) {
      expect(methodAnchor(anchor)).toBe(anchor);
    }
  });

  it('gives null for anything else', () => {
    expect(methodAnchor('topic-1')).toBeNull();
    expect(methodAnchor('x')).toBeNull();
    expect(methodAnchor('')).toBeNull();
    expect(methodAnchor('#money')).toBeNull();
    expect(methodAnchor(null)).toBeNull();
  });
});
