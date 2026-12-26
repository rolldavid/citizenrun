import { ApiError, ISSUE_IDS } from '@citizenrun/shared';
import type { TopicMoneyList } from '@citizenrun/shared';
import type { MoneyMethod } from '@citizenrun/shared/api';
import { line } from '@citizenrun/shared/record';
import { describe, expect, it, vi } from 'vitest';

import { METHOD_ANCHORS } from './constants';
import {
  howWeCountStatus,
  methodPart,
  methodReadOf,
  parseMethodAnchor,
  placesOf,
  statusCount,
  statusCycles,
  toTopicListState,
  topicOfAnchor,
} from './how-we-count.build';
import type { MethodQueryLike, ReadOutcome } from './how-we-count.build';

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
  places: [],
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

function query(overrides: Partial<MethodQueryLike<MoneyMethod>>): MethodQueryLike<MoneyMethod> {
  return { data: undefined, status: 'pending', error: null, ...overrides };
}

const notFoundError = new ApiError('not_found');
const unavailableError = new ApiError('unavailable');

const PENDING: ReadOutcome<unknown> = { kind: 'pending' };
const NOT_FOUND: ReadOutcome<unknown> = { kind: 'notFound' };
const FAILED: ReadOutcome<unknown> = { kind: 'error', code: 'internal' };
const DATA: ReadOutcome<unknown> = { kind: 'data', data: BASE };

describe('statusCycles', () => {
  it('gives the periods of the status rows, newest first, each once', () => {
    expect(statusCycles(WITH_ROWS)).toEqual([2026, 2024]);
  });

  it("falls back to rule M's periods, else none", () => {
    expect(statusCycles(BASE)).toEqual([2026, 2024]);
    expect(statusCycles({ ...BASE, ruleM: { ...BASE.ruleM, cycles: [] } })).toEqual([]);
  });
});

describe('placesOf', () => {
  it('gives the places sent, and null for an older answer that has none', () => {
    expect(placesOf(BASE)).toEqual([]);
    expect(placesOf({})).toBeNull();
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

describe('a query as a read', () => {
  it('is pending until it answers', () => {
    expect(methodReadOf(query({}))).toEqual({ kind: 'pending' });
  });

  it('is notFound on a 404, even with data from before: the switch was turned off', () => {
    expect(methodReadOf(query({ status: 'error', error: notFoundError }))).toEqual({
      kind: 'notFound',
    });
    expect(methodReadOf(query({ data: BASE, status: 'error', error: notFoundError }))).toEqual({
      kind: 'notFound',
    });
  });

  it('is an error with its code on another failure with no data', () => {
    expect(methodReadOf(query({ status: 'error', error: unavailableError }))).toEqual({
      kind: 'error',
      code: 'unavailable',
    });
    expect(
      methodReadOf(query({ status: 'error', error: new TypeError('Failed to fetch') })),
    ).toEqual({ kind: 'error', code: 'unavailable' });
  });

  it('keeps its data through another failure', () => {
    expect(methodReadOf(query({ data: BASE, status: 'error', error: unavailableError }))).toEqual({
      kind: 'data',
      data: BASE,
    });
    expect(methodReadOf(query({ data: BASE, status: 'success' }))).toEqual({
      kind: 'data',
      data: BASE,
    });
  });
});

describe('screen status from three reads', () => {
  it('all pending is loading online and offline with no network', () => {
    expect(howWeCountStatus([PENDING, PENDING, PENDING], true)).toBe('loading');
    expect(howWeCountStatus([PENDING, PENDING, PENDING], false)).toBe('offline');
  });

  it('all 404 is notFound', () => {
    expect(howWeCountStatus([NOT_FOUND, NOT_FOUND, NOT_FOUND], true)).toBe('notFound');
    expect(howWeCountStatus([NOT_FOUND, NOT_FOUND, NOT_FOUND], false)).toBe('notFound');
  });

  it('no data and a failure is error', () => {
    expect(howWeCountStatus([NOT_FOUND, FAILED, FAILED], true)).toBe('error');
    expect(howWeCountStatus([NOT_FOUND, NOT_FOUND, FAILED], true)).toBe('error');
    expect(howWeCountStatus([FAILED, PENDING, PENDING], false)).toBe('error');
  });

  it('no data and no network is offline', () => {
    expect(howWeCountStatus([NOT_FOUND, PENDING, PENDING], false)).toBe('offline');
  });

  it('a read that answered makes the screen ready while the others load', () => {
    expect(howWeCountStatus([NOT_FOUND, DATA, PENDING], true)).toBe('ready');
    expect(howWeCountStatus([DATA, PENDING, PENDING], true)).toBe('ready');
    expect(howWeCountStatus([DATA, FAILED, NOT_FOUND], true)).toBe('ready');
    expect(howWeCountStatus([DATA, PENDING, PENDING], false)).toBe('ready');
    expect(howWeCountStatus([NOT_FOUND, PENDING, PENDING], true)).toBe('ready');
  });
});

describe('methodPart', () => {
  it('gives null for a 404 and the part as read otherwise', () => {
    const onRetry = vi.fn();
    const facts = { fetching: true, online: false, onRetry };
    expect(methodPart({ kind: 'notFound' }, facts)).toBeNull();
    expect(methodPart({ kind: 'pending' }, facts)).toEqual({ status: 'loading' });
    expect(methodPart({ kind: 'error', code: 'unavailable' }, facts)).toEqual({
      status: 'error',
      code: 'unavailable',
      onRetry,
    });
    expect(methodPart({ kind: 'data', data: BASE }, facts)).toEqual({
      status: 'ready',
      data: BASE,
      refreshing: true,
      stale: true,
    });
  });
});

describe('anchors parse', () => {
  it('accepts the nineteen anchors, with or without one leading #', () => {
    expect(METHOD_ANCHORS).toHaveLength(19);
    for (const anchor of METHOD_ANCHORS) {
      expect(parseMethodAnchor(anchor)).toBe(anchor);
      expect(parseMethodAnchor(`#${anchor}`)).toBe(anchor);
    }
  });

  it("accepts a real issue's topic anchor", () => {
    for (const issueId of ISSUE_IDS) {
      expect(parseMethodAnchor(`topic-${issueId}`)).toBe(`topic-${issueId}`);
    }
    expect(parseMethodAnchor('#topic-climate')).toBe('topic-climate');
  });

  it('gives null for anything else', () => {
    for (const hash of [
      'topic-xyz',
      'topic-',
      'topic',
      'x',
      '',
      '##money',
      'Money',
      'topics-climate',
    ]) {
      expect(parseMethodAnchor(hash), hash).toBeNull();
    }
    expect(parseMethodAnchor(null)).toBeNull();
    expect(parseMethodAnchor(undefined)).toBeNull();
  });

  it("topicOfAnchor gives a topic anchor's issue id or null", () => {
    expect(topicOfAnchor('topic-climate')).toBe('climate');
    expect(topicOfAnchor('topic-defund-israel')).toBe('defund-israel');
    expect(topicOfAnchor('topics')).toBeNull();
    expect(topicOfAnchor('topic-xyz')).toBeNull();
    expect(topicOfAnchor('money')).toBeNull();
    expect(topicOfAnchor(null)).toBeNull();
  });
});

function page(ids: readonly number[], nextCursor: string | null): TopicMoneyList {
  return {
    issueId: 'climate',
    topicName: 'Fixture Topic A',
    subject: 'Fixture subject',
    scanTerms: ['fixture term'],
    exclusions: [],
    counts: { queued: 5, listed: 12, rejected: 6 },
    live: true,
    items: ids.map((n) => ({
      key: `fec:C9999990${String(n)}`,
      fecId: `C9999990${String(n)}`,
      name: `Fixture Committee ${String(n)}`,
      basis: 'name' as const,
      line: line('money.basis_name', { term: 'fixture term' }),
      reviewedOn: '2027-03-02',
      underReview: false,
      itemUrl: `/committees/C9999990${String(n)}?topic=climate`,
      reportTarget: {
        targetType: 'entity_topic_link' as const,
        targetKey: `fec:C9999990${String(n)}|climate`,
      },
    })),
    nextCursor,
  };
}

const FLAGS = {
  isPending: false,
  isError: false,
  isFetchingNextPage: false,
  isFetchNextPageError: false,
  hasNextPage: false,
};

describe('topic list state', () => {
  it('two pages merge in order with the last page cursor', () => {
    const first = page([3, 1], 'cursor-2');
    const second = page([5, 2], null);
    const state = toTopicListState({ ...FLAGS, pages: [first, second] });
    expect(state.list?.items.map((item) => item.fecId)).toEqual([
      'C99999903',
      'C99999901',
      'C99999905',
      'C99999902',
    ]);
    expect(state.list?.nextCursor).toBeNull();
    expect(state.list?.topicName).toBe('Fixture Topic A');
    expect(state.list?.counts).toEqual(first.counts);
    expect(state.status).toBe('end');
    expect(toTopicListState({ ...FLAGS, pages: [first], hasNextPage: true }).list?.nextCursor).toBe(
      'cursor-2',
    );
  });

  it('gives each status from the query flags', () => {
    const one = [page([1], 'cursor-2')];
    expect(toTopicListState({ ...FLAGS, pages: [], isPending: true })).toEqual({
      list: null,
      status: 'loading',
    });
    expect(toTopicListState({ ...FLAGS, pages: one, hasNextPage: true }).status).toBe('ready');
    expect(toTopicListState({ ...FLAGS, pages: one, hasNextPage: false }).status).toBe('end');
    expect(
      toTopicListState({ ...FLAGS, pages: one, hasNextPage: true, isFetchingNextPage: true })
        .status,
    ).toBe('loadingMore');
    expect(
      toTopicListState({
        ...FLAGS,
        pages: one,
        hasNextPage: true,
        isError: true,
        isFetchNextPageError: true,
      }).status,
    ).toBe('moreFailed');
  });

  it('no page and an error give moreFailed with list null: a 404 is never an empty list', () => {
    expect(toTopicListState({ ...FLAGS, pages: [], isError: true })).toEqual({
      list: null,
      status: 'moreFailed',
    });
  });
});
