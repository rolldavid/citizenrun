import type { Page, UserSummary } from '@citizenrun/shared';
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { writeMeToCache } from '@/features/system';
import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { resetSessionPresence } from '@/lib/session-state';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { fixtureUser } from '@/lib/view-models/__fixtures__/social';
import { queryClient } from '@/platform/query-client';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, RecordedRequest } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock } from '@/test/router-mock';

import { FOLLOW_LIST_CAP, FOLLOW_PAGE_SIZE } from '../data/follow-list-queries';

import { useFollowList } from './use-follow-list';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));
vi.mock('expo-splash-screen', () => ({ hideAsync: () => Promise.resolve() }));
// The system feature's index also exports its screens: the web builds of these two libraries, as its
// own tests use.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a view-model test loads no asset');
  },
}));

const HANDLE = 'test_bell';
const FOLLOWERS_PATH = `/v1/users/${HANDLE}/followers`;

/** The follower at `n`, an invented account. */
function follower(n: number): UserSummary {
  return fixtureUser({
    id: `01890000-0000-7000-8000-${String(100000 + n).padStart(12, '0')}`,
    handle: `test_f${String(n)}`,
  });
}

/** Pages of 50 followers, served as the API serves a non-owner: the cursor ends at 1,000. */
function cappedPages(request: RecordedRequest) {
  const from = Number(request.query.cursor ?? '0');
  const items = Array.from({ length: FOLLOW_PAGE_SIZE }, (_, index) => follower(from + index));
  const next = from + FOLLOW_PAGE_SIZE;
  const page: Page<UserSummary> = {
    items,
    nextCursor: next >= FOLLOW_LIST_CAP ? null : String(next),
  };
  return json(200, page);
}

let stub: ApiStub;

beforeEach(() => {
  stub = installApiStub([{ method: 'GET', path: FOLLOWERS_PATH, reply: cappedPages }]);
  configureTestApiClient();
  markNavigationReady();
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetRouterMock();
  resetNavigationState();
  resetSessionPresence();
});

async function settle(): Promise<void> {
  for (let round = 0; round < 4; round += 1) {
    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
    });
  }
}

async function pageToTheEnd(isSelf: boolean) {
  writeMeToCache(queryClient.get(), fixtureMe());
  const hook = renderHookWithClient(() =>
    useFollowList({ handle: HANDLE, isSelf, signedIn: true }),
  );
  act(() => {
    hook.result.current.onOpenFollowers?.();
  });
  await settle();
  for (let page = 1; page < FOLLOW_LIST_CAP / FOLLOW_PAGE_SIZE; page += 1) {
    act(() => {
      hook.result.current.followList?.list.onEndReached();
    });
    await settle();
  }
  return hook;
}

describe('useFollowList', () => {
  it('a non-owner who reached 1,000 entries sees the list capped', async () => {
    const hook = await pageToTheEnd(false);
    const list = hook.result.current.followList;
    expect(list?.list.items).toHaveLength(FOLLOW_LIST_CAP);
    expect(list?.list.status).toBe('end');
    expect(list?.capped).toBe(true);
    expect(stub.requests).toHaveLength(FOLLOW_LIST_CAP / FOLLOW_PAGE_SIZE);
  });

  it('the owner is never capped', async () => {
    const hook = await pageToTheEnd(true);
    expect(hook.result.current.followList?.list.items).toHaveLength(FOLLOW_LIST_CAP);
    expect(hook.result.current.followList?.capped).toBe(false);
  });

  it('a visitor can open no list and nothing is asked', async () => {
    const hook = renderHookWithClient(() =>
      useFollowList({ handle: HANDLE, isSelf: false, signedIn: false }),
    );
    await settle();
    expect(hook.result.current).toEqual({
      followList: null,
      onOpenFollowers: null,
      onOpenFollowing: null,
    });
    expect(stub.requests).toEqual([]);
  });

  it('a list that ends early is not capped', async () => {
    stub.use([
      {
        method: 'GET',
        path: FOLLOWERS_PATH,
        reply: json(200, { items: [follower(1)], nextCursor: null }),
      },
    ]);
    writeMeToCache(queryClient.get(), fixtureMe());
    const hook = renderHookWithClient(() =>
      useFollowList({ handle: HANDLE, isSelf: false, signedIn: true }),
    );
    act(() => {
      hook.result.current.onOpenFollowers?.();
    });
    await settle();
    expect(hook.result.current.followList).toMatchObject({
      which: 'followers',
      capped: false,
      list: { status: 'end' },
    });
  });
});
