import { newId } from '@citizenrun/shared';
import type { PostView } from '@citizenrun/shared';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { postUpload } from '@/features/post';
import { fixturePost } from '@/lib/view-models/__fixtures__/social';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';

import { deleteOwnPost, useOwnRecentPosts } from './own-posts';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
vi.mock('expo-splash-screen', () => ({ hideAsync: () => Promise.resolve() }));
// The post feature's index also exports its screens. react-native-safe-area-context 5.11.1 and
// react-native-svg 15.16.0 name their CommonJS builds as `main`, which load the phone files; the
// module builds are the ones that run on the web:
// https://github.com/AppAndFlow/react-native-safe-area-context/blob/v5.11.1/package.json
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module only the app's bundler provides on the web; no
// hook of these tests draws.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a data test loads no asset');
  },
}));

const prefetch = vi.hoisted(() => vi.fn<(url: string) => Promise<boolean>>());
vi.mock('expo-image', () => ({ Image: { prefetch } }));

let stub: ApiStub;

function postOf(id: string, status: PostView['status']): PostView {
  return fixturePost({ id, status, viewer: { liked: false, reposted: false, isAuthor: true } });
}

/** Creates a post through the upload, whose E-POST-01 answers it in `processing`. */
async function createPost(): Promise<string> {
  const postId = newId();
  postUpload.start(
    {
      postId,
      caption: null,
      tags: [],
      media: {
        kind: 'photos',
        files: [
          {
            kind: 'photo',
            contentType: 'image/jpeg',
            size: 100,
            width: 1080,
            height: 1350,
            durationMs: null,
            previewUri: 'blob:fixture',
          },
        ],
      },
      picked: [],
      making: {
        media: [],
        ratio: 'portrait',
        slideId: null,
        tags: [],
        caption: '',
        picked: new Map(),
        serial: 0,
      },
    },
    queryClient.get(),
  );
  await waitFor(() => {
    expect(postUpload.recentPostIds()[0]).toBe(postId);
  });
  return postId;
}

function routes(read: (id: string, index: number) => StubReply): void {
  stub.use([
    {
      method: 'POST',
      path: '/v1/uploads',
      reply: json(201, {
        uploadId: '01890000-0000-7000-8000-000000000990',
        key: 'incoming/fixture',
        method: 'POST',
        url: 'https://bucket.example.test/upload',
        fields: {},
        headers: {},
        maxBytes: 20_000_000,
        expiresAt: '2999-01-01T00:00:00.000Z',
      }),
    },
    {
      method: 'POST',
      path: '/v1/posts',
      reply: (request) => json(201, postOf((request.body as { id: string }).id, 'processing')), // parsed JSON
    },
    ...postUpload.recentPostIds().map((id) => ({
      method: 'GET' as const,
      path: `/v1/posts/${id}`,
      reply: (_request: unknown, index: number) => read(id, index),
    })),
  ]);
}

function reads() {
  return stub.requests.filter((request) => request.method === 'GET');
}

const NOW = new Date('2027-03-01T12:00:00.000Z');

beforeEach(() => {
  // A frozen clock: a post the upload writes after Home mounts is written in the same instant.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  prefetch.mockReset().mockResolvedValue(true);
  stub = installApiStub([]);
  configureTestApiClient();
  postUpload.resetForTests();
  routes(() => json(200, {}));
});

afterEach(() => {
  postUpload.resetForTests();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('the own recent posts', () => {
  it('a new post appears first, as E-POST-01 answered it', async () => {
    const hook = renderHookWithClient(() => useOwnRecentPosts());
    expect(hook.result.current.posts).toEqual([]);

    const first = await createPost();
    routes(() => json(200, {}));
    const second = await createPost();
    await waitFor(() => {
      expect(hook.result.current.posts.map((post) => post.id)).toEqual([second, first]);
    });
    expect(hook.result.current.posts.map((post) => post.status)).toEqual([
      'processing',
      'processing',
    ]);
    expect(reads()).toEqual([]);

    routes((id) => json(200, postOf(id, 'live')));
    act(() => {
      for (const source of hook.result.current.sources) void source.refetch();
    });
    await waitFor(() => {
      expect(hook.result.current.posts.map((post) => post.status)).toEqual(['live', 'live']);
    });
    expect(reads().map((request) => request.path)).toEqual([
      `/v1/posts/${second}`,
      `/v1/posts/${first}`,
    ]);
  });

  it('a post is read again until the server has finished it, and then no more', async () => {
    const hook = renderHookWithClient(() => useOwnRecentPosts());
    const id = await createPost();
    routes((_, index) => json(200, postOf(id, index < 2 ? 'processing' : 'live')));
    await waitFor(
      () => {
        expect(hook.result.current.posts[0]?.status).toBe('live');
      },
      { timeout: 4000 },
    );
    expect(reads()).toHaveLength(3);
    // Its first picture was loaded before it was shown.
    expect(prefetch).toHaveBeenCalledTimes(1);
    expect(prefetch).toHaveBeenCalledWith(postOf(id, 'live').media[0]?.display.url);
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(reads()).toHaveLength(3);
  });

  it.each(['held', 'failed'] as const)(
    'a post that became %s is not asked after',
    async (status) => {
      const hook = renderHookWithClient(() => useOwnRecentPosts());
      const id = await createPost();
      routes(() => json(200, postOf(id, status)));
      await waitFor(() => {
        expect(hook.result.current.posts[0]?.status).toBe(status);
      });
      await new Promise((resolve) => setTimeout(resolve, 600));
      expect(reads()).toHaveLength(1);
      expect(prefetch).not.toHaveBeenCalled();
    },
  );

  it('a picture that does not load holds the post back only for a moment', async () => {
    prefetch.mockReturnValue(new Promise<boolean>(() => undefined));
    const hook = renderHookWithClient(() => useOwnRecentPosts());
    const id = await createPost();
    routes(() => json(200, postOf(id, 'live')));
    await waitFor(
      () => {
        expect(hook.result.current.posts[0]?.status).toBe('live');
      },
      { timeout: 4000 },
    );
  });

  it('reads the posts again when Home mounts', async () => {
    const id = await createPost();
    routes(() => json(200, postOf(id, 'held')));
    vi.setSystemTime(NOW.getTime() + 1000);
    const hook = renderHookWithClient(() => useOwnRecentPosts());
    await waitFor(() => {
      expect(hook.result.current.posts[0]?.status).toBe('held');
    });
    expect(reads()).toHaveLength(1);
  });

  it('a deleted own post leaves the list', async () => {
    const id = await createPost();
    routes(() => apiError(404, 'not_found'));
    vi.setSystemTime(NOW.getTime() + 1000);
    const hook = renderHookWithClient(() => useOwnRecentPosts());
    await waitFor(() => {
      expect(postUpload.recentPostIds()).toEqual([]);
    });
    expect(hook.result.current.posts.map((post) => post.id)).not.toContain(id);
  });

  it('a post whose read failed is left out and kept', async () => {
    const id = await createPost();
    routes(() => apiError(500, 'internal'));
    queryClient.get().clear();
    const hook = renderHookWithClient(() => useOwnRecentPosts());
    await waitFor(() => {
      expect(hook.result.current.sources[0]?.status).toBe('error');
    });
    expect(hook.result.current.posts).toEqual([]);
    expect(postUpload.recentPostIds()).toEqual([id]);
  });

  it('deletes an own post', async () => {
    const id = newId();
    stub.use([
      { method: 'DELETE', path: `/v1/posts/${id}`, reply: { kind: 'empty', status: 204 } },
    ]);
    expect(await deleteOwnPost(id)).toEqual({ ok: true, value: undefined });
    stub.use([{ method: 'DELETE', path: `/v1/posts/${id}`, reply: apiError(404, 'not_found') }]);
    expect(await deleteOwnPost(id)).toMatchObject({ ok: false, failure: { code: 'not_found' } });
  });
});
