import { newId } from '@citizenrun/shared';
import type { ErrorCode, PostView, UploadTicket } from '@citizenrun/shared';
import { getGetPostQueryKey } from '@citizenrun/shared/api';
import { slideDesign } from '@citizenrun/shared/testing';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { fixturePost } from '@/lib/view-models/__fixtures__/social';
import type { PickedPhoto, PickedVideo, PreparedFile } from '@/platform/upload';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { hapticsFake } from '@/test/platform/haptics';
import { storageFake } from '@/test/platform/storage';
import { uploadFake } from '@/test/platform/upload';

import { nextPostDraft, postUpload } from './post-upload';
import type { PostUploadJob } from './post-upload';
import { postUploadState } from './post-upload-state';

// The nudges feature's index draws its slots, which this node project does not load; the nudge the
// upload asks for is checked in nudge-triggers.test.tsx.
vi.mock('@/features/nudges', () => ({ requestNudge: (): void => undefined }));

const CAPTION = 'A fixture caption that must never reach a log';
const TICKET_EXPIRES = '2027-03-01T12:05:00.000Z';
const NOW = '2027-03-01T12:00:00.000Z';

function ticket(index: number): UploadTicket {
  return {
    uploadId: `01890000-0000-7000-8000-${String(900 + index).padStart(12, '0')}`,
    key: `incoming/fixture-${String(index)}`,
    method: 'POST',
    url: 'https://bucket.example.test/upload',
    fields: {},
    headers: {},
    maxBytes: 20_000_000,
    expiresAt: TICKET_EXPIRES,
  };
}

function prepared(size: number, kind: 'photo' | 'video' = 'photo'): PreparedFile {
  return {
    kind,
    contentType: kind === 'photo' ? 'image/jpeg' : 'video/mp4',
    size,
    width: 1080,
    height: 1350,
    durationMs: kind === 'photo' ? null : 4000,
    previewUri: `blob:fixture-${String(size)}`,
  };
}

function pickedPhoto(n: number): PickedPhoto {
  return {
    kind: 'photo',
    previewUri: `blob:fixture-picked-${String(n)}`,
    width: 1080,
    height: 1350,
    mimeType: 'image/jpeg',
    fileSize: 5_000_000,
  };
}

const VIDEO: PickedVideo = {
  kind: 'video',
  previewUri: 'blob:fixture-clip',
  width: 720,
  height: 1280,
  durationMs: 4000,
  mimeType: 'video/mp4',
  fileSize: 3_000_000,
};

function photoJob(sizes: readonly number[], overrides: Partial<PostUploadJob> = {}): PostUploadJob {
  return {
    postId: newId(),
    caption: CAPTION,
    tags: [],
    media: { kind: 'photos', files: sizes.map((size) => prepared(size)) },
    picked: sizes.map((_, index) => pickedPhoto(index)),
    ...overrides,
  };
}

function postOf(id: string): PostView {
  return fixturePost({ id, status: 'processing', caption: CAPTION });
}

let stub: ApiStub;
let client: QueryClient;

function routes(options: {
  tickets?: (index: number) => StubReply;
  posts?: (body: { id: string }, index: number) => StubReply;
}): void {
  stub.use([
    {
      method: 'POST',
      path: '/v1/uploads',
      reply: (_request, index) => options.tickets?.(index) ?? json(201, ticket(index)),
    },
    {
      method: 'POST',
      path: '/v1/posts',
      reply: (request, index) => {
        const body = request.body as { id: string }; // the stub hands the parsed JSON body
        return options.posts?.(body, index) ?? json(201, postOf(body.id));
      },
    },
  ]);
}

function requests(path: string) {
  return stub.requests.filter((request) => request.method === 'POST' && request.path === path);
}

/** The size of each file sent, in order. */
function sends(): (number | null)[] {
  return uploadFake.calls.flatMap((call) =>
    call.op === 'send' && 'size' in call ? [call.size] : [],
  );
}

function releases() {
  return uploadFake.calls.filter((call) => call.op === 'release');
}

async function untilFailed() {
  await vi.waitFor(() => {
    expect(postUpload.getState()?.status).toBe('failed');
  });
  const state = postUpload.getState();
  if (state?.status !== 'failed') throw new Error('expected a failed upload');
  return state;
}

async function untilPosted(count = 1) {
  await vi.waitFor(() => {
    expect(postUpload.postedSeq()).toBe(count);
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  stub = installApiStub([]);
  configureTestApiClient();
  routes({});
  client = new QueryClient();
  postUpload.resetForTests();
  resetSessionPresence();
  setSessionPresence('present');
});

afterEach(() => {
  postUpload.resetForTests();
  resetSessionPresence();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('the post upload', () => {
  it('photos are sent in order, then the post is created with the same id', async () => {
    const job = photoJob([100, 200, 300], {
      tags: [{ targetType: 'office', targetId: '01890000-0000-7000-8000-000000000311' }],
    });
    expect(postUpload.start(job, client)).toBe(true);
    await untilPosted();

    expect(requests('/v1/uploads').map((request) => request.body)).toEqual([
      { kind: 'photo', purpose: 'post', contentType: 'image/jpeg', size: 100 },
      { kind: 'photo', purpose: 'post', contentType: 'image/jpeg', size: 200 },
      { kind: 'photo', purpose: 'post', contentType: 'image/jpeg', size: 300 },
    ]);
    expect(sends()).toEqual([100, 200, 300]);
    expect(requests('/v1/posts').map((request) => request.body)).toEqual([
      {
        id: job.postId,
        caption: CAPTION,
        media: [
          { uploadKey: 'incoming/fixture-0' },
          { uploadKey: 'incoming/fixture-1' },
          { uploadKey: 'incoming/fixture-2' },
        ],
        tags: [{ targetType: 'office', targetId: '01890000-0000-7000-8000-000000000311' }],
      },
    ]);
  });

  it("a slide's design goes with its own file", async () => {
    const design = slideDesign('Fixture words');
    const { media, ...job } = photoJob([100, 200]);
    if (media.kind !== 'photos') throw new Error('not a photo job');
    postUpload.start({ ...job, media: { ...media, slides: [null, design] } }, client);
    await untilPosted();
    expect(requests('/v1/posts').map((request) => request.body)).toMatchObject([
      {
        media: [
          { uploadKey: 'incoming/fixture-0' },
          { uploadKey: 'incoming/fixture-1', slide: design },
        ],
      },
    ]);
  });

  it('progress counts files and bytes', async () => {
    const seen: unknown[] = [];
    postUpload.subscribe(() => {
      seen.push(postUpload.getState());
    });
    uploadFake.scriptSendProgress([{ sentBytes: 50, totalBytes: 0 }]);
    postUpload.start(photoJob([100, 200, 300]), client);
    await untilPosted();

    expect(seen).toContainEqual({
      status: 'uploading',
      current: 1,
      total: 3,
      sentBytes: 50,
      totalBytes: 600,
    });
    expect(seen).toContainEqual({
      status: 'uploading',
      current: 2,
      total: 3,
      sentBytes: 150,
      totalBytes: 600,
    });
    expect(seen).toContainEqual({
      status: 'uploading',
      current: 3,
      total: 3,
      sentBytes: 350,
      totalBytes: 600,
    });
    expect(seen.at(-1)).toBeNull();
  });

  it('a video is prepared first', async () => {
    const seen: unknown[] = [];
    postUpload.subscribe(() => {
      seen.push(postUpload.getState());
    });
    postUpload.start(
      {
        postId: newId(),
        caption: null,
        tags: [],
        media: { kind: 'video', item: VIDEO },
        picked: [VIDEO],
      },
      client,
    );
    await untilPosted();

    const preparing = seen.filter(
      (state) => (state as { status?: string } | null)?.status === 'preparing',
    );
    expect(preparing).toEqual([
      { status: 'preparing', fraction: 0 },
      { status: 'preparing', fraction: 0.5 },
      { status: 'preparing', fraction: 1 },
    ]);
    const firstUploading = seen.findIndex(
      (state) => (state as { status?: string } | null)?.status === 'uploading',
    );
    expect(firstUploading).toBeGreaterThan(seen.indexOf(preparing.at(-1)));
    const ops = uploadFake.calls.map((call) => call.op);
    expect(ops.indexOf('prepareVideo')).toBeLessThan(ops.indexOf('send'));
    expect(requests('/v1/uploads')[0]?.body).toEqual({
      kind: 'video',
      purpose: 'post',
      contentType: 'video/mp4',
      size: 3_000_000,
    });
  });

  it('a video the device refuses to prepare offers no retry', async () => {
    uploadFake.scriptVideoRejection('video_too_large');
    postUpload.start(
      {
        postId: newId(),
        caption: null,
        tags: [],
        media: { kind: 'video', item: VIDEO },
        picked: [VIDEO],
      },
      client,
    );
    const failed = await untilFailed();
    expect(failed.failure).toBe('video_too_large');
    expect(failed.onRetry).toBeNull();
    expect(requests('/v1/uploads')).toHaveLength(0);
  });

  it('an expired ticket is renewed once', async () => {
    uploadFake.scriptSend({ kind: 'expired' });
    postUpload.start(photoJob([100]), client);
    await untilPosted();
    expect(requests('/v1/uploads')).toHaveLength(2);
    expect(sends()).toHaveLength(2);

    uploadFake.scriptSend({ kind: 'expired' });
    uploadFake.scriptSend({ kind: 'expired' });
    postUpload.start(photoJob([100]), client);
    const failed = await untilFailed();
    expect(failed.failure).toBe('upload_failed');
    expect(failed.onRetry).not.toBeNull();
    expect(requests('/v1/uploads')).toHaveLength(4);
  });

  it('a network failure retries with the same ticket while it lasts', async () => {
    uploadFake.scriptSend({ kind: 'failed', code: 'upload.network' });
    postUpload.start(photoJob([100]), client);
    const failed = await untilFailed();
    expect(failed.failure).toBe('upload_failed');

    failed.onRetry?.();
    await untilPosted();
    expect(requests('/v1/uploads')).toHaveLength(1);
    expect(sends()).toHaveLength(2);
  });

  it('a network failure after the ticket expired asks a new one', async () => {
    uploadFake.scriptSend({ kind: 'failed', code: 'upload.network' });
    postUpload.start(photoJob([100]), client);
    const failed = await untilFailed();

    vi.setSystemTime(new Date(Date.parse(TICKET_EXPIRES) + 1));
    failed.onRetry?.();
    await untilPosted();
    expect(requests('/v1/uploads')).toHaveLength(2);
  });

  it('a refused upload retries with a new ticket', async () => {
    uploadFake.scriptSend({ kind: 'refused', status: 403 });
    postUpload.start(photoJob([100, 200]), client);
    const failed = await untilFailed();
    expect(failed.failure).toBe('upload_failed');
    expect(requests('/v1/uploads')).toHaveLength(1);

    failed.onRetry?.();
    await untilPosted();
    expect(requests('/v1/uploads')).toHaveLength(3);
    expect(sends()).toEqual([100, 100, 200]);
  });

  it('a lost answer to the post is retried with the same id', async () => {
    routes({
      posts: (body, index) =>
        index === 0 ? apiError(500, 'internal') : json(201, postOf(body.id)),
    });
    const job = photoJob([100]);
    postUpload.start(job, client);
    const failed = await untilFailed();
    expect(failed.failure).toBe('generic');
    expect(failed.onRetry).not.toBeNull();

    failed.onRetry?.();
    await untilPosted();
    const posts = requests('/v1/posts').map((request) => (request.body as { id: string }).id); // parsed JSON
    expect(posts).toEqual([job.postId, job.postId]);
    expect(requests('/v1/uploads')).toHaveLength(1);
    expect(postUpload.recentPostIds()).toEqual([job.postId]);
  });

  it('a post lost on the network is retried with the same id', async () => {
    routes({
      posts: (body, index) =>
        index === 0 ? { kind: 'network_error' } : json(200, postOf(body.id)),
    });
    const job = photoJob([100]);
    postUpload.start(job, client);
    const failed = await untilFailed();
    expect(failed.failure).toBe('generic');
    failed.onRetry?.();
    await untilPosted();
    expect(requests('/v1/posts')).toHaveLength(2);
  });

  it('refusals that cannot succeed offer no retry', async () => {
    const refusals: readonly [number, ErrorCode, string][] = [
      [429, 'daily_limit_reached', 'daily_limit_reached'],
      [422, 'tag_not_allowed', 'tag_not_allowed'],
      [422, 'tag_target_not_found', 'tag_not_allowed'],
      [422, 'links_not_allowed', 'links_not_allowed'],
      [503, 'posting_paused', 'posting_paused'],
      [403, 'account_suspended', 'account_suspended'],
      [409, 'id_conflict', 'generic'],
    ];
    for (const [status, code, failure] of refusals) {
      routes({ posts: () => apiError(status, code) });
      postUpload.start(photoJob([100]), client);
      const failed = await untilFailed();
      expect([code, failed.failure, failed.onRetry]).toEqual([code, failure, null]);
      failed.onDiscard();
    }

    const ticketRefusals: readonly [number, ErrorCode, string][] = [
      [413, 'upload_too_large', 'photo_too_large'],
      [503, 'uploads_paused', 'uploads_paused'],
      [429, 'daily_limit_reached', 'daily_limit_reached'],
    ];
    for (const [status, code, failure] of ticketRefusals) {
      routes({ tickets: () => apiError(status, code) });
      postUpload.start(photoJob([100]), client);
      const failed = await untilFailed();
      expect([code, failed.failure, failed.onRetry]).toEqual([code, failure, null]);
      failed.onDiscard();
    }
    expect(postUpload.recentPostIds()).toEqual([]);
  });

  it('a ticket the server could not give is retried', async () => {
    routes({
      tickets: (index) => (index === 0 ? apiError(503, 'unavailable') : json(201, ticket(index))),
    });
    postUpload.start(photoJob([100]), client);
    const failed = await untilFailed();
    expect(failed.failure).toBe('upload_failed');
    failed.onRetry?.();
    await untilPosted();
    expect(requests('/v1/uploads')).toHaveLength(2);
  });

  it('an invalid upload sends every file again', async () => {
    routes({
      posts: (body, index) =>
        index === 0 ? apiError(422, 'upload_invalid') : json(201, postOf(body.id)),
    });
    const job = photoJob([100, 200]);
    postUpload.start(job, client);
    const failed = await untilFailed();
    expect(failed.failure).toBe('upload_failed');

    failed.onRetry?.();
    await untilPosted();
    expect(requests('/v1/uploads')).toHaveLength(4);
    expect(sends()).toEqual([100, 200, 100, 200]);
    const bodies = requests('/v1/posts').map(
      (request) => request.body as { id: string; media: { uploadKey: string }[] }, // parsed JSON
    );
    expect(bodies.map((body) => body.id)).toEqual([job.postId, job.postId]);
    expect(bodies[1]?.media).toEqual([
      { uploadKey: 'incoming/fixture-2' },
      { uploadKey: 'incoming/fixture-3' },
    ]);
  });

  it('success clears the draft, releases the files and records the post', async () => {
    storageFake.seed({ 'draft:post': { text: CAPTION, savedAt: NOW } });
    const job = photoJob([100, 200]);
    postUpload.start(job, client);
    await untilPosted();

    expect(storageFake.calls).toContainEqual({ op: 'remove', key: 'draft:post' });
    expect(releases()).toHaveLength(1);
    expect(postUpload.recentPostIds()[0]).toBe(job.postId);
    expect(postUpload.postedSeq()).toBe(1);
    expect(postUpload.getState()).toBeNull();
    expect(client.getQueryData<PostView>(getGetPostQueryKey(job.postId))).toMatchObject({
      id: job.postId,
      status: 'processing',
    });

    const second = photoJob([100]);
    postUpload.start(second, client);
    await untilPosted(2);
    expect(postUpload.recentPostIds()).toEqual([second.postId, job.postId]);
  });

  it('a post that ends takes its own draft and never the next one', async () => {
    const end = async (how: 'sent' | 'discarded'): Promise<void> => {
      if (how === 'sent') return untilPosted();
      (await untilFailed()).onDiscard();
    };
    for (const how of ['sent', 'discarded'] as const) {
      postUpload.resetForTests();
      routes(how === 'sent' ? {} : { posts: () => apiError(422, 'links_not_allowed') });
      storageFake.seed({ 'draft:post': { text: CAPTION, savedAt: NOW } });
      postUpload.start(photoJob([100]), client);
      expect(nextPostDraft(), how).toBe('');
      storageFake.seed({ 'draft:post': { text: 'The next caption', savedAt: NOW } });
      await end(how);
      expect(nextPostDraft(), how).toBe('The next caption');
    }
  });

  it('a published post is felt once, with the success haptic', async () => {
    postUpload.start(photoJob([100, 200]), client);
    // Nothing is felt while the files are sent.
    expect(hapticsFake.calls).toEqual([]);
    await untilPosted();
    expect(hapticsFake.calls).toEqual([{ method: 'notify', kind: 'success' }]);
  });

  it('a post that was not created is not felt, and its retry is felt once it is', async () => {
    routes({
      posts: (body, index) =>
        index === 0 ? apiError(500, 'internal') : json(201, postOf(body.id)),
    });
    postUpload.start(photoJob([100]), client);
    const failed = await untilFailed();
    expect(hapticsFake.calls).toEqual([]);
    failed.onRetry?.();
    await untilPosted();
    expect(hapticsFake.calls).toEqual([{ method: 'notify', kind: 'success' }]);
  });

  it('discarding aborts and releases', async () => {
    storageFake.seed({ 'draft:post': { text: CAPTION, savedAt: NOW } });
    uploadFake.scriptSend({ kind: 'failed', code: 'upload.network' });
    postUpload.start(photoJob([100]), client);
    const failed = await untilFailed();

    failed.onDiscard();
    expect(postUpload.getState()).toBeNull();
    expect(releases()).toHaveLength(1);
    expect(storageFake.calls).toContainEqual({ op: 'remove', key: 'draft:post' });

    // A retry pressed after the discard does nothing.
    failed.onRetry?.();
    await Promise.resolve();
    expect(sends()).toHaveLength(1);
    expect(requests('/v1/posts')).toHaveLength(0);
    expect(postUpload.start(photoJob([100]), client)).toBe(true);
  });

  it('only one post at a time', async () => {
    routes({ tickets: () => ({ kind: 'hang' }) });
    expect(postUpload.start(photoJob([100]), client)).toBe(true);
    expect(postUpload.start(photoJob([200]), client)).toBe(false);
    await vi.waitFor(() => {
      expect(requests('/v1/uploads')).toHaveLength(1);
    });
    expect(requests('/v1/uploads')[0]?.body).toMatchObject({ size: 100 });
  });

  it('logging out ends the job and forgets the posts', async () => {
    postUpload.start(photoJob([100]), client);
    await untilPosted();
    expect(postUpload.recentPostIds()).toHaveLength(1);

    routes({ tickets: () => ({ kind: 'hang' }) });
    postUpload.start(photoJob([100]), client);
    await vi.waitFor(() => {
      expect(requests('/v1/uploads')).toHaveLength(2);
    });

    setSessionPresence('absent');
    expect(postUpload.getState()).toBeNull();
    expect(postUpload.recentPostIds()).toEqual([]);
    expect(releases()).toHaveLength(2);
    expect(postUpload.start(photoJob([100]), client)).toBe(true);
  });

  it('notifies Home synchronously when the post screen forgets a deleted post', async () => {
    const job = photoJob([100]);
    postUpload.start(job, client);
    await untilPosted();
    const notify = vi.fn();
    const unsubscribe = postUpload.subscribe(notify);
    postUploadState.forgetPost(job.postId);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(postUpload.recentPostIds()).toEqual([]);
    expect(postUpload.postedSeq()).toBe(1);
    postUploadState.forgetPost(job.postId);
    expect(notify).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it('forgets a post on request', async () => {
    const job = photoJob([100]);
    postUpload.start(job, client);
    await untilPosted();
    postUpload.forgetPost(job.postId);
    expect(postUpload.recentPostIds()).toEqual([]);
  });

  it('nothing is logged', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
      vi.spyOn(console, method),
    );
    postUpload.start(photoJob([100]), client);
    await untilPosted();
    routes({ posts: () => apiError(422, 'links_not_allowed') });
    uploadFake.scriptSend({ kind: 'failed', code: 'upload.network' });
    postUpload.start(photoJob([100]), client);
    const failed = await untilFailed();
    failed.onRetry?.();
    await vi.waitFor(() => {
      expect(postUpload.getState()).toMatchObject({ failure: 'links_not_allowed' });
    });
    for (const spy of spies) {
      expect(spy).not.toHaveBeenCalled();
    }
  });
});
