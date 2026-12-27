import { newId } from '@citizenrun/shared';
import type { ErrorCode, PostView, UploadTicket } from '@citizenrun/shared';
import { getGetPostQueryKey } from '@citizenrun/shared/api';
import { slideDesign } from '@citizenrun/shared/testing';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { subscribeOptimisticFailures } from '@/lib/optimistic-failures';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { fixturePost } from '@/lib/view-models/__fixtures__/social';
import { upload } from '@/platform/upload';
import type { PickedPhoto, PickedVideo, PreparedFile } from '@/platform/upload';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { hapticsFake } from '@/test/platform/haptics';
import { queryClientFake } from '@/test/platform/query-client';
import { storageFake } from '@/test/platform/storage';
import { uploadFake } from '@/test/platform/upload';

import type { PostInMaking } from '../view-models/create.types';

import { nextPostDraft, postUpload } from './post-upload';
import type { PostUploadJob } from './post-upload';
import { postUploadState } from './post-upload-state';

// The nudges feature's index draws its slots, which this node project does not load; the nudge the
// upload asks for is checked in nudge-triggers.test.tsx.
const prefetch = vi.hoisted(() => vi.fn<(url: string) => Promise<boolean>>());
vi.mock('expo-image', () => ({ Image: { prefetch } }));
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

const MAKING: PostInMaking = {
  media: [],
  ratio: 'portrait',
  slideId: null,
  tags: [],
  caption: CAPTION,
  picked: new Map(),
  serial: 0,
};
/** The way out that every state of a post on its way carries. */
const onDiscard: unknown = expect.any(Function);

function photoJob(sizes: readonly number[], overrides: Partial<PostUploadJob> = {}): PostUploadJob {
  return {
    postId: newId(),
    caption: CAPTION,
    tags: [],
    media: { kind: 'photos', files: sizes.map((size) => prepared(size)) },
    picked: sizes.map((_, index) => pickedPhoto(index)),
    making: MAKING,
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

function deletedUnder(path: string): string[] {
  return stub.requests
    .filter((request) => request.method === 'DELETE' && request.path.startsWith(path))
    .map((request) => request.path);
}

/** The path of each post deleted, in order. */
function deletes(): string[] {
  return deletedUnder('/v1/posts/');
}

/** The path of each file thrown away, in order. */
function discards(): string[] {
  return deletedUnder('/v1/uploads/');
}

/** Every file said to have arrived, with the post it was named for. */
function announced(): [path: string, body: unknown][] {
  return stub.requests
    .filter((request) => request.path.endsWith('/ready'))
    .map((request) => [request.path, request.body]);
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
  prefetch.mockReset().mockResolvedValue(true);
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
      onDiscard,
    });
    expect(seen).toContainEqual({
      status: 'uploading',
      current: 2,
      total: 3,
      sentBytes: 150,
      totalBytes: 600,
      onDiscard,
    });
    expect(seen).toContainEqual({
      status: 'uploading',
      current: 3,
      total: 3,
      sentBytes: 350,
      totalBytes: 600,
      onDiscard,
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
        making: MAKING,
      },
      client,
    );
    await untilPosted();

    const preparing = seen.filter(
      (state) => (state as { status?: string } | null)?.status === 'preparing',
    );
    expect(preparing).toEqual([
      { status: 'preparing', fraction: 0, onDiscard },
      { status: 'preparing', fraction: 0.5, onDiscard },
      { status: 'preparing', fraction: 1, onDiscard },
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
        making: MAKING,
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

  it('a post can be discarded while it is prepared and while it is sent', async () => {
    routes({ tickets: () => ({ kind: 'hang' }) });
    postUpload.start(photoJob([100, 200]), client);
    await vi.waitFor(() => {
      expect(requests('/v1/uploads')).toHaveLength(1);
    });
    const sending = postUpload.getState();
    if (sending?.status !== 'uploading') throw new Error('expected a post on its way');
    sending.onDiscard();
    expect(postUpload.getState()).toBeNull();
    expect(releases()).toHaveLength(1);
    // Nothing reached the server, so there is nothing to take back there.
    expect(deletes()).toEqual([]);

    postUpload.start(
      photoJob([100], { media: { kind: 'video', item: VIDEO }, picked: [VIDEO] }),
      client,
    );
    const preparing = postUpload.getState();
    if (preparing?.status !== 'preparing') throw new Error('expected a video being prepared');
    preparing.onDiscard();
    expect(postUpload.getState()).toBeNull();
    expect(postUpload.start(photoJob([100]), client)).toBe(true);
  });

  it('a post discarded while it is being created is deleted once the answer is there', async () => {
    let answered: (() => void) | null = null;
    const job = photoJob([100]);
    const answer = new Promise<void>((resolve) => {
      answered = resolve;
    });
    const fetchNow = globalThis.fetch;
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      const response = await fetchNow(input, init);
      if (input.endsWith('/v1/posts')) await answer;
      return response;
    });
    postUpload.start(job, client);
    await vi.waitFor(() => {
      expect(requests('/v1/posts')).toHaveLength(1);
    });
    const sending = postUpload.getState();
    if (sending?.status !== 'uploading') throw new Error('expected a post on its way');
    sending.onDiscard();
    expect(postUpload.getState()).toBeNull();
    expect(deletes()).toEqual([]);
    (answered as (() => void) | null)?.();
    await vi.waitFor(() => {
      expect(deletes()).toEqual([`/v1/posts/${job.postId}`]);
    });
    expect(postUpload.recentPostIds()).toEqual([]);
    expect(hapticsFake.calls).toEqual([]);
  });

  it('a discard after a lost answer deletes the post that may have been made', async () => {
    routes({ posts: () => ({ kind: 'network_error' }) });
    const lost = photoJob([100]);
    postUpload.start(lost, client);
    (await untilFailed()).onDiscard();
    expect(deletes()).toEqual([`/v1/posts/${lost.postId}`]);

    // Nor does a refusal of the retry say that the first request made none.
    routes({
      posts: (_body, index) =>
        index === 0 ? { kind: 'network_error' } : apiError(429, 'rate_limited'),
    });
    const doubted = photoJob([100]);
    postUpload.start(doubted, client);
    (await untilFailed()).onRetry?.();
    await vi.waitFor(() => {
      expect(postUpload.getState()).toMatchObject({ failure: 'rate_limited' });
    });
    (await untilFailed()).onDiscard();
    expect(deletes()).toEqual([`/v1/posts/${lost.postId}`, `/v1/posts/${doubted.postId}`]);

    // Its file may be in the post, so nothing is said of it.
    expect(discards()).toEqual([]);

    // A refusal made no post: its file goes.
    routes({ posts: () => apiError(422, 'links_not_allowed') });
    postUpload.start(photoJob([100]), client);
    (await untilFailed()).onDiscard();
    expect(deletes()).toHaveLength(2);
    expect(discards()).toEqual([`/v1/uploads/${ticket(0).uploadId}`]);
  });

  it('a request to the API with no answer for a minute can be tried again', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: new Date(NOW) });
    routes({ tickets: (index) => (index === 0 ? { kind: 'hang' } : json(201, ticket(index))) });
    postUpload.start(photoJob([100]), client);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(postUpload.getState()?.status).toBe('uploading');
    await vi.advanceTimersByTimeAsync(1);
    const failed = postUpload.getState();
    if (failed?.status !== 'failed') throw new Error('expected a failed upload');
    expect(failed.failure).toBe('upload_failed');

    const posts = [{ kind: 'hang' as const }];
    routes({ posts: (body) => posts.pop() ?? json(200, postOf(body.id)) });
    failed.onRetry?.();
    await vi.advanceTimersByTimeAsync(60_000);
    const unanswered = postUpload.getState();
    if (unanswered?.status !== 'failed') throw new Error('expected a failed upload');
    expect(unanswered.failure).toBe('generic');
    unanswered.onRetry?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(postUpload.postedSeq()).toBe(1);
  });

  it('a post whose content was refused, or that met the limit of the day, can be edited', async () => {
    const answers: readonly [number, ErrorCode, boolean][] = [
      [429, 'daily_limit_reached', true],
      [422, 'tag_not_allowed', true],
      [422, 'tag_target_not_found', true],
      [422, 'links_not_allowed', true],
      [400, 'invalid_request', true],
      [409, 'id_conflict', false],
      [503, 'posting_paused', false],
      [403, 'account_suspended', false],
      [503, 'unavailable', false],
    ];
    for (const [status, code, editable] of answers) {
      routes({ posts: () => apiError(status, code) });
      postUpload.start(photoJob([100]), client);
      const failed = await untilFailed();
      expect([code, failed.onEdit !== null]).toEqual([code, editable]);
      failed.onDiscard();
    }
  });

  it('a refusal that names no reason the app knows can be edited, or tried again', async () => {
    const first = [json(422, { error: { code: 'from_a_later_server' } })];
    routes({ posts: (body) => first.pop() ?? json(201, postOf(body.id)) });
    postUpload.start(photoJob([100]), client);
    const failed = await untilFailed();
    expect(failed.failure).toBe('generic');
    expect(failed.onEdit).not.toBeNull();
    failed.onRetry?.();
    await vi.waitFor(() => {
      expect(postUpload.postedSeq()).toBe(1);
    });
  });

  it('gives a refused post back whole to be edited, and only when it was asked for', async () => {
    routes({ posts: () => apiError(422, 'links_not_allowed') });
    const job = photoJob([100]);
    postUpload.start(job, client);
    const failed = await untilFailed();
    expect(postUpload.isWantedBack()).toBe(false);
    expect(postUpload.takeBack()).toBeNull();

    failed.onEdit?.();
    expect(postUpload.isWantedBack()).toBe(true);
    // Asked for and not taken yet, it still stands in the row.
    expect(postUpload.getState()?.status).toBe('failed');
    postUpload.leaveIt();
    expect(postUpload.isWantedBack()).toBe(false);

    failed.onEdit?.();
    expect(postUpload.takeBack()).toBe(job);
    expect(postUpload.getState()).toBeNull();
    expect(postUpload.isWantedBack()).toBe(false);
    expect(releases()).toEqual([]);
    expect(deletes()).toEqual([]);
    // The files are the device's again; what was sent of them goes.
    expect(discards()).toEqual([`/v1/uploads/${ticket(0).uploadId}`]);
  });

  it('a video given back keeps the file that was picked and frees the smaller copy', async () => {
    const released = vi.spyOn(upload, 'release');
    routes({ tickets: () => apiError(429, 'daily_limit_reached') });
    const copy: PreparedFile = { ...prepared(300, 'video'), previewUri: 'blob:fixture-smaller' };
    for (const [file, freed] of [
      [copy, [copy]],
      // The web sends the picked file itself.
      [{ ...copy, previewUri: VIDEO.previewUri }, []],
    ] as const) {
      released.mockClear();
      uploadFake.scriptPrepare({ kind: 'ready', file });
      postUpload.start(
        photoJob([], { media: { kind: 'video', item: VIDEO }, picked: [VIDEO] }),
        client,
      );
      (await untilFailed()).onEdit?.();
      expect(postUpload.takeBack()).not.toBeNull();
      expect(released.mock.calls.flatMap(([items]) => items)).toEqual(freed);
    }
    released.mockRestore();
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

describe('a discarded post that may have been made', () => {
  const MINUTE = 60_000;
  /** What the person is told, by the name of its sentence. */
  let told: string[];
  let stopListening: () => void;

  /** Answers each delete of `postId` in turn, the last one for every later delete as well. */
  function answerDeletes(postId: string, ...replies: StubReply[]): void {
    stub.use([
      { method: 'POST', path: '/v1/uploads', reply: (_request, index) => json(201, ticket(index)) },
      { method: 'POST', path: '/v1/posts', reply: { kind: 'network_error' } },
      {
        method: 'DELETE',
        path: `/v1/posts/${postId}`,
        reply: (_request, index) => replies[Math.min(index, replies.length - 1)] ?? GONE,
      },
    ]);
  }
  const LOST: StubReply = { kind: 'network_error' };
  const GONE: StubReply = { kind: 'empty', status: 204 };

  /** Sends a post whose answer is lost and discards it; the deletes are answered as given. */
  async function discardLost(...replies: StubReply[]): Promise<PostUploadJob> {
    const job = photoJob([100]);
    answerDeletes(job.postId, ...replies);
    postUpload.start(job, client);
    await vi.advanceTimersByTimeAsync(0);
    const failed = postUpload.getState();
    if (failed?.status !== 'failed') throw new Error('expected a failed upload');
    failed.onDiscard();
    expect(postUpload.getState()).toBeNull();
    await vi.advanceTimersByTimeAsync(0);
    expect(deletes()).toEqual([`/v1/posts/${job.postId}`]);
    return job;
  }

  async function connection(isOnline: boolean): Promise<void> {
    queryClientFake.setOnline(isOnline);
    await vi.advanceTimersByTimeAsync(0);
  }

  async function inFront(isFocused: boolean): Promise<void> {
    queryClientFake.setFocused(isFocused);
    await vi.advanceTimersByTimeAsync(0);
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: new Date(NOW) });
    queryClientFake.reset();
    told = [];
    stopListening = subscribeOptimisticFailures(({ action }) => {
      told.push(action);
    });
  });

  afterEach(() => {
    stopListening();
    queryClientFake.reset();
  });

  it('is deleted when the connection comes back, with the same id', async () => {
    const { postId } = await discardLost(LOST, GONE);
    await connection(false);
    await vi.advanceTimersByTimeAsync(5 * MINUTE);
    // With no connection nothing is tried.
    expect(deletes()).toHaveLength(1);
    await connection(true);
    expect(deletes()).toEqual([`/v1/posts/${postId}`, `/v1/posts/${postId}`]);
    // Deleted: nothing is asked again and nothing is said.
    await connection(false);
    await connection(true);
    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(deletes()).toHaveLength(2);
    expect(told).toEqual([]);
  });

  it('is deleted when the app comes back to the front', async () => {
    await discardLost(LOST, GONE);
    await inFront(false);
    await inFront(true);
    expect(deletes()).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(deletes()).toHaveLength(2);
    expect(told).toEqual([]);
  });

  it('is tried again by itself where nothing tells that the connection was lost', async () => {
    for (const busy of [LOST, apiError(503, 'unavailable'), apiError(429, 'rate_limited')]) {
      stub.requests.length = 0;
      await discardLost(busy, GONE);
      await vi.advanceTimersByTimeAsync(MINUTE);
      expect(deletes()).toHaveLength(2);
    }
    expect(told).toEqual([]);
  });

  it('is done with when the server knows no such post', async () => {
    await discardLost(LOST, apiError(404, 'not_found'));
    await connection(false);
    await connection(true);
    expect(deletes()).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(deletes()).toHaveLength(2);
    expect(told).toEqual([]);
  });

  it('gives up a delete whose answer stays away, and asks again at once if the connection came back', async () => {
    await discardLost({ kind: 'hang' }, GONE);
    await connection(false);
    await connection(true);
    expect(deletes()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(deletes()).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(told).toEqual([]);
  });

  it('is told of once when no try is answered', async () => {
    await discardLost(LOST);
    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    const tries = deletes().length;
    expect(tries).toBe(5);
    expect(told).toEqual(['discardPost']);
    await connection(false);
    await connection(true);
    await inFront(false);
    await inFront(true);
    expect(deletes()).toHaveLength(tries);
    expect(told).toHaveLength(1);
  });

  it('is told of when the connection stays away for ten minutes', async () => {
    await discardLost(LOST);
    await connection(false);
    await vi.advanceTimersByTimeAsync(10 * MINUTE - 1000);
    expect(told).toEqual([]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(told).toEqual(['discardPost']);
    await connection(true);
    expect(deletes()).toHaveLength(1);
  });

  it('is told of when the server refuses to delete it', async () => {
    await discardLost(apiError(403, 'account_suspended'));
    expect(told).toEqual(['discardPost']);
    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(deletes()).toHaveLength(1);
  });

  it('is told of only once the person is there to read it', async () => {
    await discardLost(LOST);
    await inFront(false);
    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(told).toEqual([]);
    await inFront(true);
    expect(told).toEqual(['discardPost']);
  });

  it('is left alone after a sign-out, whoever signs in next', async () => {
    await discardLost(LOST);
    setSessionPresence('absent');
    setSessionPresence('present');
    await connection(false);
    await connection(true);
    await inFront(false);
    await inFront(true);
    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(deletes()).toHaveLength(1);
    expect(told).toEqual([]);
  });

  it('is left alone after a sign-out while a delete or the post itself waits for its answer', async () => {
    await discardLost({ kind: 'hang' });
    setSessionPresence('absent');
    setSessionPresence('present');
    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(deletes()).toHaveLength(1);

    stub.requests.length = 0;
    routes({ posts: () => ({ kind: 'hang' }) });
    postUpload.start(photoJob([100]), client);
    await vi.advanceTimersByTimeAsync(0);
    const sending = postUpload.getState();
    if (sending?.status !== 'uploading') throw new Error('expected a post on its way');
    sending.onDiscard();
    setSessionPresence('absent');
    setSessionPresence('present');
    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(requests('/v1/posts')).toHaveLength(1);
    expect(deletes()).toEqual([]);
    expect(told).toEqual([]);
  });

  it('is kept when the person sends it again', async () => {
    const job = await discardLost(LOST);
    routes({});
    expect(postUpload.start(job, client)).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(postUpload.recentPostIds()).toEqual([job.postId]);
    await connection(false);
    await connection(true);
    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(deletes()).toHaveLength(1);
    expect(told).toEqual([]);
  });

  it('nothing of it is logged', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
      vi.spyOn(console, method),
    );
    await discardLost(LOST);
    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(told).toEqual(['discardPost']);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});

describe('the files sent while the caption is written', () => {
  const videoJob = (): PostUploadJob => ({
    postId: newId(),
    caption: null,
    tags: [],
    media: { kind: 'video', item: VIDEO },
    picked: [VIDEO],
    making: MAKING,
  });

  function filesOf(job: PostUploadJob): readonly PreparedFile[] {
    if (job.media.kind !== 'photos') throw new Error('expected photos');
    return job.media.files;
  }

  function keysOf(index = 0): unknown {
    const body = requests('/v1/posts')[index]?.body as { media: { uploadKey: string }[] };
    return body.media.map((item) => item.uploadKey);
  }

  it('are not sent again at "Post", and nothing of them shows before it', async () => {
    const job = photoJob([100, 200, 300]);
    postUpload.sendAhead(filesOf(job), job.postId);
    await vi.waitFor(() => {
      expect(sends()).toHaveLength(3);
    });
    expect(postUpload.getState()).toBeNull();
    expect(requests('/v1/posts')).toHaveLength(0);

    postUpload.start(job, client);
    await untilPosted();
    expect(requests('/v1/uploads')).toHaveLength(3);
    expect(sends()).toHaveLength(3);
    expect(keysOf()).toEqual(['incoming/fixture-0', 'incoming/fixture-1', 'incoming/fixture-2']);
  });

  it('at "Post" what is still on its way is waited for, not started anew', async () => {
    let answer: () => void = () => undefined;
    const ready = new Promise<void>((resolve) => {
      answer = resolve;
    });
    routes({ tickets: () => ({ kind: 'held', ready, reply: json(201, ticket(7)) }) });
    const job = photoJob([100]);
    postUpload.sendAhead(filesOf(job), job.postId);
    postUpload.start(job, client);
    expect(postUpload.getState()).toMatchObject({ status: 'uploading', current: 1, total: 1 });
    answer();
    await untilPosted();
    expect(requests('/v1/uploads')).toHaveLength(1);
    expect(keysOf()).toEqual(['incoming/fixture-7']);
  });

  it('one that did not arrive is sent by the post, which says nothing of it', async () => {
    uploadFake.scriptSend({ kind: 'failed', code: 'upload.network' });
    const job = photoJob([100]);
    postUpload.sendAhead(filesOf(job), job.postId);
    await vi.waitFor(() => {
      expect(sends()).toHaveLength(1);
    });
    postUpload.start(job, client);
    await untilPosted();
    expect(sends()).toHaveLength(2);
    expect(keysOf()).toEqual(['incoming/fixture-1']);
  });

  it('a video is prepared once', async () => {
    const job = videoJob();
    postUpload.sendAhead([VIDEO], newId());
    await vi.waitFor(() => {
      expect(sends()).toHaveLength(1);
    });
    postUpload.start(job, client);
    await untilPosted();
    expect(uploadFake.calls.filter((call) => call.op === 'prepareVideo')).toHaveLength(1);
    expect(sends()).toHaveLength(1);
  });

  it('a video the device refuses is told at "Post"', async () => {
    uploadFake.scriptVideoRejection('video_too_large');
    postUpload.sendAhead([VIDEO], newId());
    postUpload.start(videoJob(), client);
    expect((await untilFailed()).failure).toBe('video_too_large');
    expect(requests('/v1/uploads')).toHaveLength(0);
  });

  it('a person who changes their mind once more spends no second video of the day', async () => {
    postUpload.sendAhead([VIDEO], newId());
    await vi.waitFor(() => {
      expect(sends()).toHaveLength(1);
    });
    postUpload.stopAhead([VIDEO]);
    const other: PickedVideo = { ...VIDEO, previewUri: 'blob:fixture-other-clip' };
    postUpload.sendAhead([other], newId());
    postUpload.start({ ...videoJob(), media: { kind: 'video', item: other } }, client);
    await untilPosted();
    // The second one was sent, once, by its post.
    expect(requests('/v1/uploads')).toHaveLength(2);
  });

  it('each is announced for its post as it arrives, and no answer to that is waited for', async () => {
    const job = photoJob([100, 200]);
    // The stub refuses the announcement: nothing of it shows.
    postUpload.sendAhead(filesOf(job), job.postId);
    await vi.waitFor(() => {
      expect(announced()).toHaveLength(2);
    });
    expect(announced()).toEqual([
      [`/v1/uploads/${ticket(0).uploadId}/ready`, { postId: job.postId }],
      [`/v1/uploads/${ticket(1).uploadId}/ready`, { postId: job.postId }],
    ]);
    postUpload.start(job, client);
    await untilPosted();
    expect(announced()).toHaveLength(2);
  });

  it('of the files sent by the post itself all but the last are announced', async () => {
    const job = photoJob([100, 200]);
    postUpload.start(job, client);
    await untilPosted();
    expect(announced()).toEqual([
      [`/v1/uploads/${ticket(0).uploadId}/ready`, { postId: job.postId }],
    ]);
  });

  it('one that is not wanted any more is thrown away on the server', async () => {
    const job = photoJob([100, 200]);
    const [first] = filesOf(job);
    if (first === undefined) throw new Error('expected a file');
    postUpload.sendAhead(filesOf(job), job.postId);
    await vi.waitFor(() => {
      expect(announced()).toHaveLength(2);
    });
    postUpload.stopAhead([first]);
    postUpload.stopAhead([first]);
    expect(discards()).toEqual([`/v1/uploads/${ticket(0).uploadId}`]);
  });

  it('one whose ticket comes after it was stopped is thrown away then', async () => {
    let answer: () => void = () => undefined;
    const ready = new Promise<void>((resolve) => {
      answer = resolve;
    });
    routes({ tickets: () => ({ kind: 'held', ready, reply: json(201, ticket(7)) }) });
    const job = photoJob([100]);
    postUpload.sendAhead(filesOf(job), job.postId);
    await vi.waitFor(() => {
      expect(requests('/v1/uploads')).toHaveLength(1);
    });
    postUpload.stopAhead(filesOf(job));
    expect(discards()).toEqual([]);
    answer();
    await vi.waitFor(() => {
      expect(discards()).toEqual([`/v1/uploads/${ticket(7).uploadId}`]);
    });
    expect(sends()).toEqual([]);
  });

  it('a sign-out throws nothing away: there is no session left to say so', async () => {
    const job = photoJob([100]);
    postUpload.sendAhead(filesOf(job), job.postId);
    await vi.waitFor(() => {
      expect(announced()).toHaveLength(1);
    });
    setSessionPresence('absent');
    expect(discards()).toEqual([]);
  });

  it('a post that is live in its first answer enters the feed with its picture loaded', async () => {
    let loaded: () => void = () => undefined;
    prefetch.mockReturnValueOnce(
      new Promise<boolean>((resolve) => {
        loaded = () => {
          resolve(true);
        };
      }),
    );
    routes({
      posts: (body) => json(201, fixturePost({ id: body.id, status: 'live', caption: CAPTION })),
    });
    const job = photoJob([100]);
    postUpload.start(job, client);
    await vi.waitFor(() => {
      expect(prefetch).toHaveBeenCalledTimes(1);
    });
    expect(postUpload.postedSeq()).toBe(0);
    loaded();
    await untilPosted();
    expect(postUpload.recentPostIds()).toEqual([job.postId]);
  });

  it('a sign-out stops them, and the next post sends its own', async () => {
    stub.use([{ method: 'POST', path: '/v1/uploads', reply: { kind: 'hang' } }]);
    const job = photoJob([100]);
    postUpload.sendAhead(filesOf(job), job.postId);
    setSessionPresence('absent');
    setSessionPresence('present');
    routes({});
    postUpload.start(job, client);
    await untilPosted();
    expect(sends()).toHaveLength(1);
  });
});
