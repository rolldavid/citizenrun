import type { PersonSummary } from '@citizenrun/shared';
import { getGetPersonQueryKey } from '@citizenrun/shared/api';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CAMPAIGNS_KEY } from '@/lib/campaigns-key';
import { listenToFollows } from '@/lib/follow-notices';
import type { FollowNotice } from '@/lib/follow-notices';
import { subscribeOptimisticFailures } from '@/lib/optimistic-failures';
import type { OptimisticFailure } from '@/lib/optimistic-failures';
import { feedQueryKey } from '@/lib/optimistic-feed';
import type { FeedInfiniteData } from '@/lib/optimistic-feed';
import {
  fixtureFeedData,
  fixtureFeedOffice,
  fixtureFeedPage,
  fixtureFeedPerson,
  newFilingItem,
} from '@/lib/optimistic-feed.fixtures';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';

import { usePersonFollowToggle } from './use-person-follow-toggle';

const LEE: PersonSummary = {
  ...fixtureFeedPerson(41),
  slug: 'fixture-candidate-lee',
  name: 'Fixture Candidate Lee',
};
const FOLLOW_PATH = `/v1/people/${LEE.id}/follow`;
const PERSON_KEY = getGetPersonQueryKey(LEE.slug);

/** The list of Campaigns as it was read before a press, and whether a press made it old. */
const CAMPAIGNS = [...CAMPAIGNS_KEY, 'as read'];
const readCampaigns = (): unknown => queryClient.get().setQueryData(CAMPAIGNS, 'rows');
const isCampaignsOld = (): boolean | undefined =>
  queryClient.get().getQueryState(CAMPAIGNS)?.isInvalidated;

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

function withFollowing(following: boolean): PersonSummary {
  return { ...LEE, viewer: { following } };
}

/** The person's page (E-PPL-01, the fields the follow changes) and a feed page that holds the person. */
function cache(following: boolean): void {
  const client = queryClient.get();
  client.setQueryData(PERSON_KEY, { ...withFollowing(following), followerCount: 7 });
  client.setQueryData(
    feedQueryKey(),
    fixtureFeedData([
      fixtureFeedPage([newFilingItem(0, fixtureFeedOffice(42), withFollowing(following))]),
    ]),
  );
}

function cached(): { page: boolean; feed: boolean } {
  const client = queryClient.get();
  const page = client.getQueryData<{ viewer: { following: boolean } }>(PERSON_KEY);
  const item = client.getQueryData<FeedInfiniteData>(feedQueryKey())?.pages[0]?.items[0];
  if (page === undefined || item?.type !== 'new_filing')
    throw new Error('the person is not cached');
  return { page: page.viewer.following, feed: item.candidacy.person.viewer.following };
}

function followRequests() {
  return stub.requests.filter((request) => request.path === FOLLOW_PATH);
}

describe('usePersonFollowToggle', () => {
  it('follows a person who is not followed', async () => {
    stub.use([{ method: 'POST', path: FOLLOW_PATH, reply: json(200, { following: true }) }]);
    cache(false);
    const release = holdRequests();
    const hook = renderHookWithClient(() => usePersonFollowToggle());

    act(() => {
      hook.result.current(withFollowing(false));
    });

    await waitFor(() => {
      expect(cached()).toEqual({ page: true, feed: true });
    });
    expect(followRequests()).toEqual([]);
    release();
    await waitFor(() => {
      expect(followRequests()).toHaveLength(1);
    });
    expect(followRequests()[0]?.method).toBe('POST');
    await waitFor(() => {
      expect(hook.client.isMutating()).toBe(0);
    });
    expect(failures).toEqual([]);
  });

  it('unfollows a followed person', async () => {
    stub.use([{ method: 'DELETE', path: FOLLOW_PATH, reply: json(200, { following: false }) }]);
    cache(true);
    const hook = renderHookWithClient(() => usePersonFollowToggle());

    act(() => {
      hook.result.current(withFollowing(true));
    });

    await waitFor(() => {
      expect(followRequests()).toHaveLength(1);
    });
    expect(followRequests()[0]?.method).toBe('DELETE');
    expect(cached()).toEqual({ page: false, feed: false });
  });

  it('restores on failure', async () => {
    stub.use([{ method: 'POST', path: FOLLOW_PATH, reply: apiError(500, 'internal') }]);
    cache(false);
    const hook = renderHookWithClient(() => usePersonFollowToggle());

    act(() => {
      hook.result.current(withFollowing(false));
    });

    await waitFor(() => {
      expect(failures).toHaveLength(1);
    });
    expect(failures[0]).toMatchObject({ action: 'follow', code: 'internal' });
    expect(cached()).toEqual({ page: false, feed: false });
    expect(followRequests()).toHaveLength(1);
  });

  it('is one function across renders', () => {
    const hook = renderHookWithClient(() => usePersonFollowToggle());
    const first = hook.result.current;
    hook.rerender(undefined);
    expect(hook.result.current).toBe(first);
  });

  it('tells the shell of an unfollow, and its Undo follows again', async () => {
    const chat = { state: 'joined', roomId: null };
    stub.use([
      { method: 'DELETE', path: FOLLOW_PATH, reply: json(200, { following: false, chat }) },
      { method: 'POST', path: FOLLOW_PATH, reply: json(200, { following: true, chat }) },
    ]);
    const notices: FollowNotice[] = [];
    const stop = listenToFollows((notice) => notices.push(notice));
    const { result } = renderHookWithClient(() => usePersonFollowToggle());
    readCampaigns();
    act(() => {
      result.current(withFollowing(true));
    });
    expect(notices).toEqual([]);
    await waitFor(() => {
      expect(notices).toHaveLength(1);
    });
    expect(notices[0]).toMatchObject({ following: false, response: { chat } });
    await waitFor(() => {
      expect(isCampaignsOld()).toBe(true);
    });
    readCampaigns();
    expect(isCampaignsOld()).toBe(false);
    act(() => {
      notices[0]?.onUndo();
    });
    await waitFor(() => {
      expect(notices).toHaveLength(2);
    });
    expect(notices[1]).toMatchObject({ following: true, response: { chat } });
    await waitFor(() => {
      expect(isCampaignsOld()).toBe(true);
    });
    expect(
      stub.requests.filter(({ path }) => path === FOLLOW_PATH).map(({ method }) => method),
    ).toEqual(['DELETE', 'POST']);
    stop();
  });
});
