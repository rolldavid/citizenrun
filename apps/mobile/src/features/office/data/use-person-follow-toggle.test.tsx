import type { PersonSummary } from '@citizenrun/shared';
import { getGetPersonQueryKey } from '@citizenrun/shared/api';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CAMPAIGNS_KEY } from '@/lib/campaigns-key';
import { listenToFollows } from '@/lib/follow-notices';
import type { FollowNotice } from '@/lib/follow-notices';
import { subscribeOptimisticFailures } from '@/lib/optimistic-failures';
import type { OptimisticFailure } from '@/lib/optimistic-failures';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';

import { officeCandidates } from '../view-models/office.fixtures';

import { usePersonFollowToggle } from './use-person-follow-toggle';

function leeOf(vm: typeof officeCandidates): PersonSummary {
  if (vm.status !== 'ready') throw new Error('expected a ready fixture');
  const [first] = vm.data.office.candidates;
  if (first === undefined) throw new Error('expected a candidate');
  return first.person;
}

const LEE = leeOf(officeCandidates);
const FOLLOW_PATH = `/v1/people/${LEE.id}/follow`;
const PERSON_KEY = getGetPersonQueryKey(LEE.slug);

/** The part of Lee's E-PPL-01 detail the follow changes. */
type CachedPerson = {
  id: string;
  slug: string;
  name: string;
  viewer: { following: boolean };
  followerCount: number;
};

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

function seed(following: boolean): void {
  const person: CachedPerson = {
    id: LEE.id,
    slug: LEE.slug,
    name: LEE.name,
    viewer: { following },
    followerCount: following ? 13 : 12,
  };
  queryClient.get().setQueryData(PERSON_KEY, person);
}

function cached(): CachedPerson {
  const data = queryClient.get().getQueryData<CachedPerson>(PERSON_KEY);
  if (data === undefined) throw new Error('the person is not cached');
  return data;
}

function followRequests() {
  return stub.requests.filter((request) => request.path === FOLLOW_PATH);
}

describe('usePersonFollowToggle', () => {
  it('follows a person who is not followed', async () => {
    stub.use([{ method: 'POST', path: FOLLOW_PATH, reply: { kind: 'empty', status: 204 } }]);
    seed(false);
    const release = holdRequests();
    const { result } = renderHookWithClient(() => usePersonFollowToggle());
    act(() => {
      result.current(LEE);
    });
    // Before the request answers.
    expect(cached().viewer.following).toBe(true);
    expect(cached().followerCount).toBe(13);
    release();
    await waitFor(() => {
      expect(followRequests()).toHaveLength(1);
    });
    expect(followRequests().map((request) => request.method)).toEqual(['POST']);
    expect(failures).toEqual([]);
  });

  it('unfollows a followed person', async () => {
    stub.use([{ method: 'DELETE', path: FOLLOW_PATH, reply: { kind: 'empty', status: 204 } }]);
    seed(true);
    const { result } = renderHookWithClient(() => usePersonFollowToggle());
    act(() => {
      result.current({ ...LEE, viewer: { following: true } });
    });
    expect(cached().viewer.following).toBe(false);
    await waitFor(() => {
      expect(followRequests()).toHaveLength(1);
    });
    expect(followRequests().map((request) => request.method)).toEqual(['DELETE']);
  });

  it('restores on failure', async () => {
    stub.use([{ method: 'POST', path: FOLLOW_PATH, reply: apiError(500, 'internal') }]);
    seed(false);
    const { result } = renderHookWithClient(() => usePersonFollowToggle());
    act(() => {
      result.current(LEE);
    });
    expect(cached().viewer.following).toBe(true);
    await waitFor(() => {
      expect(failures).toHaveLength(1);
    });
    expect(cached().viewer.following).toBe(false);
    expect(cached().followerCount).toBe(12);
    expect(failures[0]).toMatchObject({ action: 'follow' });
    expect(followRequests()).toHaveLength(1);
  });

  it('is one function across renders', () => {
    const { result, rerender } = renderHookWithClient(() => usePersonFollowToggle());
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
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
      result.current({ ...LEE, viewer: { following: true } });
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
