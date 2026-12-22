import { ApiError } from '@citizenrun/shared';
import type { Page, PostView } from '@citizenrun/shared';
import { getGetOfficeQueryKey, getGetPostQueryKey } from '@citizenrun/shared/api';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { subscribeOptimisticFailures } from '@/lib/optimistic-failures';
import type { OptimisticFailure } from '@/lib/optimistic-failures';
import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { fixturePost } from '@/lib/view-models/__fixtures__/social';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';

import { useRepostMutations } from './use-repost-mutations';

const POST = fixturePost();
const REPOST_PATH = `/v1/posts/${POST.id}/repost`;
const POST_KEY = getGetPostQueryKey(POST.id);
const OFFICE = fixtureOfficeSummary();
const SHARE_PATH = `/v1/offices/${OFFICE.id}/share`;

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

function cachedPost(): PostView | undefined {
  return queryClient.get().getQueryData<PostView>(POST_KEY);
}

function requestsTo(path: string) {
  return stub.requests.filter((request) => request.path === path);
}

describe('useRepostMutations', () => {
  it('repost sends POST /v1/posts/<original>/repost with { note }', async () => {
    stub.use([{ method: 'POST', path: REPOST_PATH, reply: json(201, POST) }]);
    queryClient.get().setQueryData(POST_KEY, POST);
    const hook = renderHookWithClient(() => useRepostMutations());

    await act(async () => {
      await hook.result.current.repost(POST.id, 'Worth a read');
    });
    expect(requestsTo(REPOST_PATH)).toEqual([
      expect.objectContaining({ method: 'POST', body: { note: 'Worth a read' } }),
    ]);
    expect(cachedPost()?.viewer.reposted).toBe(true);
    expect(cachedPost()?.counts.reposts).toBe(POST.counts.reposts + 1);

    // No line is sent as null.
    await act(async () => {
      await hook.result.current.repost(POST.id, null);
    });
    expect(requestsTo(REPOST_PATH)[1]?.body).toEqual({ note: null });
    expect(failures).toEqual([]);
  });

  it('repost rejects with the ApiError and leaves no toast', async () => {
    stub.use([{ method: 'POST', path: REPOST_PATH, reply: apiError(422, 'links_not_allowed') }]);
    queryClient.get().setQueryData(POST_KEY, POST);
    const hook = renderHookWithClient(() => useRepostMutations());

    let rejected: unknown = null;
    await act(async () => {
      await hook.result.current.repost(POST.id, 'https://example.test').catch((error: unknown) => {
        rejected = error;
      });
    });
    expect(rejected).toBeInstanceOf(ApiError);
    expect((rejected as ApiError).code).toBe('links_not_allowed');
    await waitFor(() => {
      expect(cachedPost()?.viewer.reposted).toBe(false);
    });
    expect(cachedPost()?.counts.reposts).toBe(POST.counts.reposts);
    expect(failures).toEqual([]);
  });

  it("undo sends DELETE /v1/posts/<original>/repost and shows the helper's toast on failure", async () => {
    const reposted = fixturePost({
      viewer: { ...POST.viewer, reposted: true },
      counts: { ...POST.counts, reposts: 4 },
    });
    stub.use([
      {
        method: 'DELETE',
        path: REPOST_PATH,
        reply: (_request, index) =>
          index === 0 ? json(200, { reposted: false, repostCount: 3 }) : apiError(500, 'internal'),
      },
    ]);
    queryClient.get().setQueryData(POST_KEY, reposted);
    const hook = renderHookWithClient(() => useRepostMutations());

    act(() => {
      hook.result.current.undo(POST.id);
    });
    await waitFor(() => {
      expect(requestsTo(REPOST_PATH)).toHaveLength(1);
    });
    expect(requestsTo(REPOST_PATH)[0]?.method).toBe('DELETE');
    expect(cachedPost()?.viewer.reposted).toBe(false);
    expect(cachedPost()?.counts.reposts).toBe(3);
    expect(failures).toEqual([]);

    // A failed undo puts the repost back and reports unrepost.
    queryClient.get().setQueryData(POST_KEY, reposted);
    act(() => {
      hook.result.current.undo(POST.id);
    });
    await waitFor(() => {
      expect(failures).toHaveLength(1);
    });
    expect(failures[0]).toMatchObject({ action: 'unrepost', code: 'internal' });
    expect(cachedPost()?.viewer.reposted).toBe(true);
    expect(cachedPost()?.counts.reposts).toBe(4);
  });

  it('shareOffice sends POST /v1/offices/<id>/share and patches nothing', async () => {
    const shared = fixturePost({ kind: 'office_share', sharedOffice: OFFICE });
    stub.use([{ method: 'POST', path: SHARE_PATH, reply: json(201, shared) }]);
    const officeKey = getGetOfficeQueryKey(OFFICE.slug);
    const page: Page<PostView> = { items: [POST], nextCursor: null };
    queryClient.get().setQueryData(officeKey, OFFICE);
    queryClient.get().setQueryData(POST_KEY, page);
    const before = [
      queryClient.get().getQueryData(officeKey),
      queryClient.get().getQueryData(POST_KEY),
    ];
    const hook = renderHookWithClient(() => useRepostMutations());

    await act(async () => {
      await hook.result.current.shareOffice(OFFICE.id, null);
    });
    expect(requestsTo(SHARE_PATH)).toEqual([
      expect.objectContaining({ method: 'POST', body: { note: null } }),
    ]);
    expect([
      queryClient.get().getQueryData(officeKey),
      queryClient.get().getQueryData(POST_KEY),
    ]).toEqual(before);

    stub.use([{ method: 'POST', path: SHARE_PATH, reply: apiError(429, 'daily_limit_reached') }]);
    let rejected: unknown = null;
    await act(async () => {
      await hook.result.current.shareOffice(OFFICE.id, 'A line').catch((error: unknown) => {
        rejected = error;
      });
    });
    expect((rejected as ApiError).code).toBe('daily_limit_reached');
    expect(failures).toEqual([]);
  });
});
