import type { CommentViewPage } from '@citizenrun/shared';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  FIXTURE_POST_ID,
  fixtureComment,
  fixturePost,
} from '@/lib/view-models/__fixtures__/social';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';

import { useCommentPages, usePostQuery, useReplyPages } from './post-queries';
import type { ReplyRequest } from './post-queries';

function id(n: number): string {
  return `01890000-0000-7000-8000-${String(740 + n).padStart(12, '0')}`;
}

function page(ids: readonly number[], nextCursor: string | null = null): CommentViewPage {
  return { items: ids.map((n) => fixtureComment({ id: id(n) })), nextCursor };
}

let stub: ApiStub;

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the post queries', () => {
  it('reads the post', async () => {
    stub.use([
      { method: 'GET', path: `/v1/posts/${FIXTURE_POST_ID}`, reply: json(200, fixturePost()) },
    ]);
    const hook = renderHookWithClient(() => usePostQuery(FIXTURE_POST_ID));
    await waitFor(() => {
      expect(hook.result.current.post?.id).toBe(FIXTURE_POST_ID);
    });
    expect(hook.result.current.notFound).toBe(false);
  });

  it('reads a missing post as not found', async () => {
    stub.use([
      { method: 'GET', path: `/v1/posts/${FIXTURE_POST_ID}`, reply: apiError(404, 'not_found') },
    ]);
    const hook = renderHookWithClient(() => usePostQuery(FIXTURE_POST_ID));
    await waitFor(() => {
      expect(hook.result.current.notFound).toBe(true);
    });
    expect(hook.result.current.post).toBeNull();
  });

  it('reads the comments 20 a page and keeps the first of a repeat', async () => {
    stub.use([
      {
        method: 'GET',
        path: `/v1/posts/${FIXTURE_POST_ID}/comments`,
        reply: (request) =>
          json(200, request.query.cursor === undefined ? page([1, 2], 'c2') : page([2, 3])),
      },
    ]);
    const hook = renderHookWithClient(() => useCommentPages(FIXTURE_POST_ID));
    await waitFor(() => {
      expect(hook.result.current.comments).toHaveLength(2);
    });
    expect(hook.result.current.hasNextPage).toBe(true);
    act(() => {
      hook.result.current.fetchNext();
    });
    await waitFor(() => {
      expect(hook.result.current.comments?.map((comment) => comment.id)).toEqual([
        id(1),
        id(2),
        id(3),
      ]);
    });
    expect(stub.requests.map((request) => request.query)).toEqual([
      { limit: '20' },
      { limit: '20', cursor: 'c2' },
    ]);
  });

  it('reads the reply pages asked for', async () => {
    const parent = id(10);
    stub.use([
      {
        method: 'GET',
        path: `/v1/comments/${parent}/replies`,
        reply: (request) =>
          json(200, request.query.cursor === undefined ? page([11, 12], 'r2') : page([13])),
      },
    ]);
    const hook = renderHookWithClient(
      (requests: readonly ReplyRequest[]) => useReplyPages(requests),
      {
        initialProps: [] as readonly ReplyRequest[],
      },
    );
    expect(hook.result.current.size).toBe(0);
    expect(stub.requests).toHaveLength(0);

    hook.rerender([{ commentId: parent, cursors: [null] }]);
    expect(hook.result.current.get(parent)?.loading).toBe(true);
    await waitFor(() => {
      expect(hook.result.current.get(parent)?.replies).toHaveLength(2);
    });
    expect(hook.result.current.get(parent)?.nextCursor).toBe('r2');

    hook.rerender([{ commentId: parent, cursors: [null, 'r2'] }]);
    await waitFor(() => {
      expect(hook.result.current.get(parent)?.replies.map((reply) => reply.id)).toEqual([
        id(11),
        id(12),
        id(13),
      ]);
    });
    expect(hook.result.current.get(parent)).toMatchObject({ loading: false, nextCursor: null });
    expect(stub.requests.map((request) => request.query)).toEqual([
      { limit: '20' },
      { limit: '20', cursor: 'r2' },
    ]);
  });
});
