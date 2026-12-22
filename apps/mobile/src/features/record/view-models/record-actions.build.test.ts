import type { ExecutiveActionRowPage, PersonDetail } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import { noop } from '@/lib/view-models/__fixtures__/common';
import type { ViewState } from '@/lib/view-state';

import { GOVERNOR, executiveRow } from './depth-fixture-builders';
import { actionItems, buildRecordActions, recordActionsParams } from './record-actions.build';
import type { RecordActionsReadyData } from './record-actions.types';
import { personDetail } from './record-fixture-builders';
import { toPagedStatus } from './record-issue.build';
import { reportIdleSignedIn } from './report-flow-states';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));

const FIRST = executiveRow({ kind: 'bill_signed', n: 141, date: '2026-05-12', title: 'Act 141' });
const SECOND = executiveRow({ kind: 'bill_vetoed', n: 139, date: '2026-05-08', title: 'Act 139' });
const THIRD = executiveRow({ kind: 'executive_order', n: 7, date: '2026-03-02', title: 'Order 7' });

const PAGE_ONE: ExecutiveActionRowPage = { items: [FIRST, SECOND], nextCursor: 'cursor-2' };
const PAGE_TWO: ExecutiveActionRowPage = { items: [THIRD], nextCursor: null };

const GOVERNOR_DETAIL: PersonDetail = personDetail({ person: GOVERNOR });

const BIND: Omit<RecordActionsReadyData, 'person'> = {
  items: { items: [FIRST], status: 'ready', onEndReached: noop, onRetryMore: noop },
  issueId: null,
  report: reportIdleSignedIn,
  onOpenLink: noop,
};

function readyPerson(
  data: PersonDetail = GOVERNOR_DETAIL,
): Extract<ViewState<PersonDetail>, { status: 'ready' }> {
  return { status: 'ready', data, refreshing: false, stale: false };
}

const READY_LIST: Extract<ViewState<null>, { status: 'ready' }> = {
  status: 'ready',
  data: null,
  refreshing: false,
  stale: false,
};

describe('paging', () => {
  it('the rows of every page in the order sent', () => {
    expect(actionItems(undefined)).toEqual([]);
    expect(actionItems({ pages: [PAGE_ONE] })).toEqual([FIRST, SECOND]);
    // A later page adds its rows after the first's, and nothing is sorted by date or kind.
    const reversed = { items: [SECOND, FIRST], nextCursor: 'cursor-2' };
    expect(actionItems({ pages: [reversed, PAGE_TWO] })).toEqual([SECOND, FIRST, THIRD]);
  });

  it("each page's status", () => {
    const base = {
      isPending: false,
      isError: false,
      hasData: true,
      isFetchingNextPage: false,
      isRefetching: false,
      hasNextPage: true,
      isFetchNextPageError: false,
    };
    expect(toPagedStatus({ ...base, isPending: true, hasData: false })).toBe('loading');
    expect(toPagedStatus(base)).toBe('ready');
    expect(toPagedStatus({ ...base, isFetchingNextPage: true })).toBe('loadingMore');
    expect(toPagedStatus({ ...base, isFetchNextPageError: true })).toBe('moreFailed');
    expect(toPagedStatus({ ...base, hasNextPage: false })).toBe('end');
  });
});

describe('the issue filter', () => {
  it('keeps an issue of the reference list and drops anything else', () => {
    expect(recordActionsParams({ issueId: 'climate' })).toEqual({ issueId: 'climate' });
    expect(recordActionsParams({ issueId: 'not-an-issue' })).toEqual({ issueId: null });
    expect(recordActionsParams({ issueId: ['climate', 'schools'] })).toEqual({ issueId: null });
    expect(recordActionsParams({})).toEqual({ issueId: null });
  });

  it('the page carries the issue it was opened with, and the list as sent', () => {
    const vm = buildRecordActions({
      person: readyPerson(),
      list: READY_LIST,
      bind: { ...BIND, issueId: 'climate' },
    });
    expect(vm).toMatchObject({ status: 'ready', data: { issueId: 'climate', items: BIND.items } });
  });
});

describe('every generic state', () => {
  it('ready names the person and links back', () => {
    const vm = buildRecordActions({ person: readyPerson(), list: READY_LIST, bind: BIND });
    expect(vm).toEqual({
      status: 'ready',
      data: {
        ...BIND,
        person: {
          name: GOVERNOR.name,
          slug: GOVERNOR.slug,
          href: `/c/${GOVERNOR.slug}`,
          recordHref: `/c/${GOVERNOR.slug}/record`,
        },
      },
      refreshing: false,
      stale: false,
    });
  });

  it("the person's states come first", () => {
    const onRetry = noop;
    for (const person of [
      { status: 'loading' } as const,
      { status: 'error', code: 'internal', onRetry } as const,
      { status: 'offline', onRetry } as const,
      { status: 'notFound' } as const,
    ]) {
      expect(buildRecordActions({ person, list: READY_LIST, bind: BIND })).toBe(person);
    }
  });

  it('a person whose Record does not show is not found', () => {
    const hidden = personDetail({ person: GOVERNOR, record: null });
    const retired = personDetail({ person: GOVERNOR, retiredAt: '2026-01-01T00:00:00.000Z' });
    const roster = personDetail({ person: GOVERNOR, rosterOnly: true });
    for (const data of [hidden, retired, roster]) {
      expect(
        buildRecordActions({ person: readyPerson(data), list: READY_LIST, bind: BIND }),
      ).toEqual({ status: 'notFound' });
    }
  });

  it("the list's states follow", () => {
    const onRetry = noop;
    for (const list of [
      { status: 'loading' } as const,
      { status: 'error', code: 'rate_limited', onRetry } as const,
      { status: 'offline', onRetry } as const,
      { status: 'notFound' } as const,
    ]) {
      expect(buildRecordActions({ person: readyPerson(), list, bind: BIND })).toBe(list);
    }
  });

  it('refreshing and stale come from either read', () => {
    const vm = buildRecordActions({
      person: { ...readyPerson(), refreshing: true },
      list: { ...READY_LIST, stale: true },
      bind: BIND,
    });
    expect(vm).toMatchObject({ status: 'ready', refreshing: true, stale: true });
  });

  it('an empty list is ready with no rows', () => {
    const empty = { ...BIND, items: { ...BIND.items, items: [], status: 'end' as const } };
    expect(
      buildRecordActions({ person: readyPerson(), list: READY_LIST, bind: empty }),
    ).toMatchObject({ status: 'ready', data: { items: { items: [], status: 'end' } } });
  });
});
