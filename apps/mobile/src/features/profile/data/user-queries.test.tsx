import type { Page, PostView, UserSummary } from '@citizenrun/shared';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  fixturePost,
  fixtureUser,
  fixtureUserProfile,
} from '@/lib/view-models/__fixtures__/social';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, RecordedRequest } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';

import {
  FOLLOW_LIST_CAP,
  FOLLOW_PAGE_SIZE,
  useFollowerPages,
  useFollowingPages,
} from './follow-list-queries';
import { usePersonPostPages } from './person-posts';
import { USER_POSTS_PAGE_SIZE, useUserPostPages, useUserProfileQuery } from './user-queries';

const HANDLE = 'test_ames';
const PROFILE_PATH = `/v1/users/${HANDLE}`;
const POSTS_PATH = `/v1/users/${HANDLE}/posts`;
const FOLLOWERS_PATH = `/v1/users/${HANDLE}/followers`;
const FOLLOWING_PATH = `/v1/users/${HANDLE}/following`;
const PERSON_ID = '01890000-0000-7000-8000-000000000703';
const PERSON_POSTS_PATH = `/v1/people/${PERSON_ID}/posts`;

const FIRST = fixturePost({ id: '01890000-0000-7000-8000-000000009501' });
const SECOND = fixturePost({ id: '01890000-0000-7000-8000-000000009502' });

let stub: ApiStub;

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function requestsTo(path: string): RecordedRequest[] {
  return stub.requests.filter((request) => request.method === 'GET' && request.path === path);
}

/** Lets the answers arrive. */
async function settle(): Promise<void> {
  for (let round = 0; round < 6; round += 1) {
    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
    });
  }
}

/** Two pages: FIRST with a cursor, then SECOND at the end. */
function twoPages(request: RecordedRequest) {
  const page: Page<PostView> =
    request.query.cursor === undefined
      ? { items: [FIRST], nextCursor: 'c1' }
      : { items: [SECOND], nextCursor: null };
  return json(200, page);
}

describe('useUserProfileQuery', () => {
  it('reads the profile by handle', async () => {
    const profile = fixtureUserProfile();
    stub.use([{ method: 'GET', path: PROFILE_PATH, reply: json(200, profile) }]);
    const hook = renderHookWithClient(() => useUserProfileQuery(HANDLE));
    await waitFor(() => {
      expect(hook.result.current.status).toBe('success');
    });
    expect(hook.result.current.data).toEqual(profile);
    expect(hook.result.current.notFound).toBe(false);
  });

  it('a 404 is not found', async () => {
    stub.use([{ method: 'GET', path: PROFILE_PATH, reply: apiError(404, 'not_found') }]);
    const hook = renderHookWithClient(() => useUserProfileQuery(HANDLE));
    await waitFor(() => {
      expect(hook.result.current.status).toBe('error');
    });
    expect(hook.result.current.notFound).toBe(true);
  });

  it('another failure is not a missing user', async () => {
    stub.use([{ method: 'GET', path: PROFILE_PATH, reply: apiError(500, 'internal') }]);
    const hook = renderHookWithClient(() => useUserProfileQuery(HANDLE));
    await waitFor(() => {
      expect(hook.result.current.status).toBe('error');
    });
    expect(hook.result.current.notFound).toBe(false);
  });

  it('asks nothing without a handle', async () => {
    renderHookWithClient(() => useUserProfileQuery(''));
    await settle();
    expect(stub.requests).toEqual([]);
  });
});

describe('useUserPostPages', () => {
  it('pages through the grid 24 at a time', async () => {
    stub.use([{ method: 'GET', path: POSTS_PATH, reply: twoPages }]);
    const hook = renderHookWithClient(() => useUserPostPages(HANDLE, true));
    await settle();
    expect(hook.result.current.posts).toEqual([FIRST]);
    expect(hook.result.current.status).toBe('ready');
    act(() => {
      hook.result.current.onEndReached();
    });
    await settle();
    expect(requestsTo(POSTS_PATH).map((request) => request.query)).toEqual([
      { limit: String(USER_POSTS_PAGE_SIZE) },
      { limit: String(USER_POSTS_PAGE_SIZE), cursor: 'c1' },
    ]);
    expect(hook.result.current.posts).toEqual([FIRST, SECOND]);
    expect(hook.result.current.status).toBe('end');
    // Nothing is left to ask for.
    act(() => {
      hook.result.current.onEndReached();
    });
    await settle();
    expect(requestsTo(POSTS_PATH)).toHaveLength(2);
  });

  it('asks nothing while not enabled', async () => {
    const hook = renderHookWithClient(() => useUserPostPages(HANDLE, false));
    await settle();
    expect(stub.requests).toEqual([]);
    expect(hook.result.current.posts).toEqual([]);
    expect(hook.result.current.status).toBe('loading');
  });

  it('a failed first page is asked again', async () => {
    stub.use([{ method: 'GET', path: POSTS_PATH, reply: apiError(500, 'internal') }]);
    const hook = renderHookWithClient(() => useUserPostPages(HANDLE, true));
    await settle();
    expect(hook.result.current.status).toBe('moreFailed');
    stub.use([{ method: 'GET', path: POSTS_PATH, reply: twoPages }]);
    act(() => {
      hook.result.current.onRetryMore();
    });
    await settle();
    expect(hook.result.current.posts).toEqual([FIRST]);
    expect(requestsTo(POSTS_PATH).map((request) => request.query.cursor)).toEqual([
      undefined,
      undefined,
    ]);
  });
});

describe('usePersonPostPages', () => {
  it('reads the posts that tag the person', async () => {
    stub.use([{ method: 'GET', path: PERSON_POSTS_PATH, reply: twoPages }]);
    const hook = renderHookWithClient(() => usePersonPostPages(PERSON_ID));
    await settle();
    expect(requestsTo(PERSON_POSTS_PATH).map((request) => request.query)).toEqual([
      { limit: '24' },
    ]);
    expect(hook.result.current.posts).toEqual([FIRST]);
  });

  it('asks nothing without a person', async () => {
    renderHookWithClient(() => usePersonPostPages(null));
    await settle();
    expect(stub.requests).toEqual([]);
  });
});

describe('the follow lists', () => {
  it('reads followers 50 at a time and keeps the last cursor', async () => {
    const page: Page<UserSummary> = { items: [fixtureUser()], nextCursor: 'f1' };
    stub.use([{ method: 'GET', path: FOLLOWERS_PATH, reply: json(200, page) }]);
    const hook = renderHookWithClient(() => useFollowerPages(HANDLE, true));
    await settle();
    expect(requestsTo(FOLLOWERS_PATH).map((request) => request.query)).toEqual([
      { limit: String(FOLLOW_PAGE_SIZE) },
    ]);
    expect(FOLLOW_PAGE_SIZE).toBe(50);
    expect(FOLLOW_LIST_CAP).toBe(1000);
    expect(hook.result.current.items).toEqual([fixtureUser()]);
    expect(hook.result.current.nextCursor).toBe('f1');
    expect(hook.result.current.status).toBe('ready');
  });

  it('reads the following list', async () => {
    const followed = [
      { targetType: 'user', followedAt: '2027-01-10T12:00:00.000Z', user: fixtureUser() },
    ];
    stub.use([
      {
        method: 'GET',
        path: FOLLOWING_PATH,
        reply: json(200, { items: followed, nextCursor: null }),
      },
    ]);
    const hook = renderHookWithClient(() => useFollowingPages(HANDLE, true));
    await settle();
    expect(requestsTo(FOLLOWING_PATH).map((request) => request.query)).toEqual([{ limit: '50' }]);
    expect(hook.result.current.items).toEqual(followed);
    expect(hook.result.current.nextCursor).toBeNull();
    expect(hook.result.current.status).toBe('end');
  });

  it('asks nothing while closed', async () => {
    const followers = renderHookWithClient(() => useFollowerPages(HANDLE, false));
    renderHookWithClient(() => useFollowingPages(HANDLE, false));
    await settle();
    expect(stub.requests).toEqual([]);
    expect(followers.result.current.nextCursor).toBeNull();
  });
});
