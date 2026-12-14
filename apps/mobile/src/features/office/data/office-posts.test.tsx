import type { Page, PostView } from '@citizenrun/shared';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fixturePhotoMedia, fixturePost } from '@/lib/view-models/__fixtures__/social';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';

import { OFFICE_POSTS_PAGE_SIZE, useOfficePostPages } from './office-posts';

const OFFICE_ID = '01890000-0000-7000-8000-000000000101';
const POSTS_PATH = `/v1/offices/${OFFICE_ID}/posts`;

function post(n: number): PostView {
  return fixturePost({
    id: `01890000-0000-7000-8000-${String(1900 + n).padStart(12, '0')}`,
    media: [fixturePhotoMedia(n)],
  });
}

const FIRST: Page<PostView> = {
  items: [1, 2, 3, 4, 5, 6].map(post),
  nextCursor: 'cursor-2',
};
const SECOND: Page<PostView> = { items: [7, 8].map(post), nextCursor: null };

let stub: ApiStub;

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function requests() {
  return stub.requests.filter((request) => request.path === POSTS_PATH);
}

describe('useOfficePostPages', () => {
  it('asks six posts at a time', async () => {
    stub.use([
      {
        method: 'GET',
        path: POSTS_PATH,
        reply: (request) => json(200, request.query.cursor === 'cursor-2' ? SECOND : FIRST),
      },
    ]);
    const hook = renderHookWithClient(() => useOfficePostPages(OFFICE_ID));
    expect(hook.result.current.status).toBe('loading');

    await waitFor(() => {
      expect(hook.result.current.posts).toHaveLength(6);
    });
    expect(OFFICE_POSTS_PAGE_SIZE).toBe(6);
    expect(requests().map((request) => request.query)).toEqual([{ limit: '6' }]);
    expect(hook.result.current.status).toBe('ready');
    expect(hook.result.current.hasMore).toBe(true);

    act(() => {
      hook.result.current.onEndReached();
    });
    await waitFor(() => {
      expect(hook.result.current.posts).toHaveLength(8);
    });
    expect(requests().map((request) => request.query)).toEqual([
      { limit: '6' },
      { limit: '6', cursor: 'cursor-2' },
    ]);
    expect(hook.result.current.posts.map((each) => each.id)).toEqual(
      [...FIRST.items, ...SECOND.items].map((each) => each.id),
    );
    expect(hook.result.current.status).toBe('end');
    expect(hook.result.current.hasMore).toBe(false);

    // At the end, Show more asks for nothing.
    act(() => {
      hook.result.current.onEndReached();
    });
    expect(requests()).toHaveLength(2);
  });

  it('an office with no tagged posts has no block', async () => {
    stub.use([
      { method: 'GET', path: POSTS_PATH, reply: json(200, { items: [], nextCursor: null }) },
    ]);
    const hook = renderHookWithClient(() => useOfficePostPages(OFFICE_ID));
    await waitFor(() => {
      expect(hook.result.current.status).toBe('end');
    });
    expect(hook.result.current.posts).toEqual([]);
    expect(hook.result.current.hasMore).toBe(false);
  });

  it('asks nothing before the office is known', async () => {
    const hook = renderHookWithClient(() => useOfficePostPages(null));
    await act(async () => {
      await Promise.resolve();
    });
    expect(hook.result.current.posts).toEqual([]);
    expect(stub.requests).toEqual([]);
  });
});
