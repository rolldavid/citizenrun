import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  FIXTURE_COMMENT_ID,
  FIXTURE_POST_ID,
  fixtureComment,
} from '@/lib/view-models/__fixtures__/social';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';

import { sendComment, sendDeleteComment, sendDeletePost, sendRemoveMyTag } from './post-writes';

let stub: ApiStub;

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the post writes', () => {
  it('sends a comment and a reply', async () => {
    stub.use([
      {
        method: 'POST',
        path: `/v1/posts/${FIXTURE_POST_ID}/comments`,
        reply: json(201, fixtureComment()),
      },
    ]);
    const outcome = await sendComment(FIXTURE_POST_ID, 'A fixture comment.', null);
    expect(outcome).toMatchObject({ ok: true, value: { id: FIXTURE_COMMENT_ID } });
    await sendComment(FIXTURE_POST_ID, 'A fixture reply.', FIXTURE_COMMENT_ID);
    expect(stub.requests.map((request) => request.body)).toEqual([
      { body: 'A fixture comment.', parentId: null },
      { body: 'A fixture reply.', parentId: FIXTURE_COMMENT_ID },
    ]);
  });

  it('answers a refusal with its code', async () => {
    stub.use([
      {
        method: 'POST',
        path: `/v1/posts/${FIXTURE_POST_ID}/comments`,
        reply: apiError(422, 'links_not_allowed'),
      },
    ]);
    const outcome = await sendComment(FIXTURE_POST_ID, 'https://example.test', null);
    expect(outcome).toMatchObject({
      ok: false,
      failure: { kind: 'api', code: 'links_not_allowed' },
    });
  });

  it('deletes a comment, a post and a tag', async () => {
    stub.use([
      {
        method: 'DELETE',
        path: `/v1/comments/${FIXTURE_COMMENT_ID}`,
        reply: { kind: 'empty', status: 204 },
      },
      {
        method: 'DELETE',
        path: `/v1/posts/${FIXTURE_POST_ID}`,
        reply: { kind: 'empty', status: 204 },
      },
      {
        method: 'DELETE',
        path: `/v1/posts/${FIXTURE_POST_ID}/tags/me`,
        reply: { kind: 'empty', status: 204 },
      },
    ]);
    expect(await sendDeleteComment(FIXTURE_COMMENT_ID)).toEqual({ ok: true, value: undefined });
    expect(await sendDeletePost(FIXTURE_POST_ID)).toEqual({ ok: true, value: undefined });
    expect(await sendRemoveMyTag(FIXTURE_POST_ID)).toEqual({ ok: true, value: undefined });
    expect(stub.requests.map((request) => `${request.method} ${request.path}`)).toEqual([
      `DELETE /v1/comments/${FIXTURE_COMMENT_ID}`,
      `DELETE /v1/posts/${FIXTURE_POST_ID}`,
      `DELETE /v1/posts/${FIXTURE_POST_ID}/tags/me`,
    ]);
  });

  it('answers a lost request as a network failure', async () => {
    stub.use([
      { method: 'DELETE', path: `/v1/posts/${FIXTURE_POST_ID}`, reply: { kind: 'network_error' } },
    ]);
    expect(await sendDeletePost(FIXTURE_POST_ID)).toEqual({
      ok: false,
      failure: { kind: 'network' },
    });
  });
});
