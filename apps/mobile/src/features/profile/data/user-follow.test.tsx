import type { Page, UserProfile, UserSummary } from '@citizenrun/shared';
import { getGetUserQueryKey, getListUserFollowersInfiniteQueryKey } from '@citizenrun/shared/api';
import type { InfiniteData } from '@tanstack/react-query';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CAMPAIGNS_KEY } from '@/lib/campaigns-key';
import { listenToFollows } from '@/lib/follow-notices';
import type { FollowNotice } from '@/lib/follow-notices';
import { subscribeOptimisticFailures } from '@/lib/optimistic-failures';
import type { OptimisticFailure } from '@/lib/optimistic-failures';
import { fixtureUser, fixtureUserProfile } from '@/lib/view-models/__fixtures__/social';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { queryClientFake } from '@/test/platform/query-client';
import { renderHookWithClient } from '@/test/render-hook';

import { useUserFollowToggle } from './user-follow';

const USER = fixtureUser();
const FOLLOW_PATH = `/v1/users/${USER.id}/follow`;
const PROFILE_KEY = getGetUserQueryKey(USER.handle);
// Bell's followers, a list Ames is in.
const FOLLOWERS_KEY = getListUserFollowersInfiniteQueryKey('test_bell');

let stub: ApiStub;
const failures: OptimisticFailure[] = [];
let unsubscribe: () => void = () => undefined;

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
  failures.length = 0;
  unsubscribe = subscribeOptimisticFailures((failure) => failures.push(failure));
});

afterEach(() => {
  unsubscribe();
  vi.unstubAllGlobals();
});

/** Holds every request until the returned function is called. */
function holdRequests(): () => void {
  const stubbed = globalThis.fetch;
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    await gate;
    return stubbed(input, init);
  });
  return release;
}

function cache(following: boolean): void {
  const client = queryClient.get();
  client.setQueryData(
    PROFILE_KEY,
    fixtureUserProfile({
      viewer: { following },
      counts: { posts: 6, followers: following ? 49 : 48, following: 31 },
    }),
  );
  const pages: InfiniteData<Page<UserSummary>, string | undefined> = {
    pages: [{ items: [fixtureUser({ viewer: { following } })], nextCursor: null }],
    pageParams: [undefined],
  };
  client.setQueryData(FOLLOWERS_KEY, pages);
}

function cached(): { profile: boolean; followers: number; inList: boolean } {
  const client = queryClient.get();
  const profile = client.getQueryData<UserProfile>(PROFILE_KEY);
  const list = client.getQueryData<InfiniteData<Page<UserSummary>>>(FOLLOWERS_KEY);
  const inList = list?.pages[0]?.items[0];
  if (profile === undefined || inList === undefined) throw new Error('the user is not cached');
  return {
    profile: profile.viewer.following,
    followers: profile.counts.followers,
    inList: inList.viewer.following,
  };
}

function followRequests() {
  return stub.requests.filter((request) => request.path === FOLLOW_PATH);
}

describe('useUserFollowToggle', () => {
  it('is the same at every drawing', () => {
    const hook = renderHookWithClient(() => useUserFollowToggle());
    const first = hook.result.current.toggle;
    hook.rerender();
    expect(hook.result.current.toggle).toBe(first);
  });

  it('follows at once everywhere', async () => {
    stub.use([
      {
        method: 'POST',
        path: FOLLOW_PATH,
        reply: json(200, { following: true, followerCount: 49 }),
      },
    ]);
    const release = holdRequests();
    cache(false);
    const hook = renderHookWithClient(() => useUserFollowToggle());

    act(() => {
      hook.result.current.toggle(USER);
    });

    await waitFor(() => {
      expect(cached()).toEqual({ profile: true, followers: 49, inList: true });
    });
    expect(followRequests()).toEqual([]);

    release();
    await waitFor(() => {
      expect(followRequests()).toHaveLength(1);
    });
    expect(followRequests()[0]?.method).toBe('POST');
    await waitFor(() => {
      expect(hook.result.current.pending).toBe(false);
    });
    expect(cached()).toEqual({ profile: true, followers: 49, inList: true });
    expect(failures).toEqual([]);
  });

  it('unfollows', async () => {
    stub.use([
      {
        method: 'DELETE',
        path: FOLLOW_PATH,
        reply: json(200, { following: false, followerCount: 48 }),
      },
    ]);
    cache(true);
    const hook = renderHookWithClient(() => useUserFollowToggle());

    act(() => {
      hook.result.current.toggle(fixtureUser({ viewer: { following: true } }));
    });

    await waitFor(() => {
      expect(followRequests()).toHaveLength(1);
    });
    expect(followRequests()[0]?.method).toBe('DELETE');
    expect(cached()).toEqual({ profile: false, followers: 48, inList: false });
  });

  it('puts the follow back on 429', async () => {
    stub.use([{ method: 'POST', path: FOLLOW_PATH, reply: apiError(429, 'daily_limit_reached') }]);
    cache(false);
    const hook = renderHookWithClient(() => useUserFollowToggle());

    act(() => {
      hook.result.current.toggle(USER);
    });

    await waitFor(() => {
      expect(failures).toHaveLength(1);
    });
    expect(failures[0]).toMatchObject({ action: 'follow', code: 'daily_limit_reached' });
    expect(cached()).toEqual({ profile: false, followers: 48, inList: false });
  });

  it('does nothing offline', async () => {
    queryClientFake.setOnline(false);
    cache(false);
    const hook = renderHookWithClient(() => useUserFollowToggle());

    act(() => {
      hook.result.current.toggle(USER);
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(stub.requests).toEqual([]);
    expect(cached()).toEqual({ profile: false, followers: 48, inList: false });
  });

  it('makes Campaigns read again: an unfollow ends the follow of the person it owns too', async () => {
    stub.use([{ method: 'DELETE', path: FOLLOW_PATH, reply: json(200, { following: false }) }]);
    const key = [...CAMPAIGNS_KEY, 'as read'];
    const { result, client } = renderHookWithClient(() => useUserFollowToggle());
    client.setQueryData(key, 'rows');
    act(() => {
      result.current.toggle(fixtureUser({ viewer: { following: true } }));
    });
    await waitFor(() => {
      expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    });
  });

  it('tells the shell what came of the chat, and nothing for an account without one', async () => {
    const chat = { state: 'joined', roomId: null };
    stub.use([
      { method: 'DELETE', path: FOLLOW_PATH, reply: json(200, { following: false, chat }) },
      { method: 'POST', path: FOLLOW_PATH, reply: json(200, { following: true, chat }) },
    ]);
    const notices: FollowNotice[] = [];
    const stop = listenToFollows((notice) => notices.push(notice));
    const { result, client } = renderHookWithClient(() => useUserFollowToggle());
    act(() => {
      result.current.toggle(fixtureUser({ viewer: { following: true } }));
    });
    await waitFor(() => {
      expect(notices).toHaveLength(1);
    });
    expect(notices[0]).toMatchObject({ following: false, response: { chat } });
    act(() => {
      notices[0]?.onUndo();
    });
    await waitFor(() => {
      expect(notices).toHaveLength(2);
    });
    expect(notices[1]).toMatchObject({ following: true, response: { chat } });

    stub.use([{ method: 'DELETE', path: FOLLOW_PATH, reply: json(200, { following: false }) }]);
    act(() => {
      result.current.toggle(fixtureUser({ viewer: { following: true } }));
    });
    await waitFor(() => {
      expect(stub.requests).toHaveLength(3);
      expect(client.isMutating()).toBe(0);
    });
    expect(notices).toHaveLength(2);
    stop();
  });
});
