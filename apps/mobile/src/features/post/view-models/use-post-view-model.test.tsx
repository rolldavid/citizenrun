import type {
  CommentView,
  CommentViewPage,
  Me,
  PostView,
  PublicPageData,
} from '@citizenrun/shared';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { writeMeToCache } from '@/features/system';
import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { requestCommentFocus, resetPendingAction, takePendingAction } from '@/lib/pending-action';
import { resetSignUpRequest, signUpRequest } from '@/lib/sign-up-request';
import type * as PublicPageDataModule from '@/lib/public-page-data';
import {
  resetSessionPresence,
  setSessionCheckFailed,
  setSessionPresence,
} from '@/lib/session-state';
import { peekPendingShare, resetShareHandoff } from '@/lib/share-handoff';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { resetViewerPresenceForTests, setViewerPresence } from '@/lib/viewer';
import {
  FIXTURE_AMES_ID,
  FIXTURE_BELL_ID,
  FIXTURE_DIAZ_ID,
  FIXTURE_POST_ID,
  fixtureComment,
  fixturePost,
  fixtureTag,
  fixtureUser,
} from '@/lib/view-models/__fixtures__/social';
import { queryClient } from '@/platform/query-client';
import { storage } from '@/platform/storage';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply, StubRoute } from '@/test/api-stub';
import { linksFake } from '@/test/platform/links';
import { setViewport } from '@/test/render';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock, routerCalls, setCanGoBack } from '@/test/router-mock';

import type { PostData, PostViewModel } from './post.types';
import { usePostViewModel } from './use-post-view-model';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
// The page's inlined data, as a test scripts it; the id check is the screen's own.
const page = vi.hoisted((): { answer: PublicPageData | null } => ({ answer: null }));
vi.mock('@/lib/public-page-data', async (importOriginal) => ({
  ...(await importOriginal<typeof PublicPageDataModule>()),
  takePublicPageData: (route: string): PublicPageData | null =>
    page.answer !== null && page.answer.route === route ? page.answer : null,
}));
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
vi.mock('expo-splash-screen', () => ({ hideAsync: () => Promise.resolve() }));
// The system feature's index also exports its screens. react-native-safe-area-context 5.11.1 and
// react-native-svg 15.16.0 name their CommonJS builds as `main`, which load the phone files; the
// module builds are the ones that run on the web.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a view-model test loads no asset');
  },
}));

const POST_PATH = `/v1/posts/${FIXTURE_POST_ID}`;
const COMMENTS_PATH = `${POST_PATH}/comments`;
const BELL = fixtureUser({ id: FIXTURE_BELL_ID, handle: 'test_bell', name: 'Bell Fixture' });
const ESTABLISHED: Partial<Me> = {
  id: FIXTURE_AMES_ID,
  handle: 'test_ames',
  newAccountUntil: '2020-01-01T00:00:00.000Z',
};

function commentId(n: number): string {
  return `01890000-0000-7000-8000-${String(760 + n).padStart(12, '0')}`;
}

function comment(n: number, overrides: Partial<CommentView> = {}): CommentView {
  return fixtureComment({ id: commentId(n), ...overrides });
}

function commentsPage(
  items: readonly CommentView[],
  nextCursor: string | null = null,
): CommentViewPage {
  return { items: [...items], nextCursor };
}

const BELL_POST = fixturePost({ author: BELL, tags: [fixtureTag('office'), fixtureTag('user')] });

let stub: ApiStub;

function routes(extra: readonly StubRoute[] = [], post: StubReply = json(200, BELL_POST)): void {
  stub.use([
    { method: 'GET', path: POST_PATH, reply: post },
    { method: 'GET', path: COMMENTS_PATH, reply: json(200, commentsPage([comment(1)])) },
    ...extra,
  ]);
}

function requests(method: string, path: string) {
  return stub.requests.filter((request) => request.method === method && request.path === path);
}

function dataOf(vm: PostViewModel): PostData {
  if (vm.status !== 'ready') throw new Error(`expected ready, got ${vm.status}`);
  return vm.data;
}

async function loaded(options: { me?: Me | null } = {}) {
  const me = options.me === undefined ? fixtureMe(ESTABLISHED) : options.me;
  if (me !== null) {
    setSessionPresence('present');
    writeMeToCache(queryClient.get(), me);
  } else {
    setSessionPresence('absent');
  }
  const hook = renderHookWithClient(() => usePostViewModel({ id: FIXTURE_POST_ID }));
  await waitFor(() => {
    expect(hook.result.current.status).toBe('ready');
  });
  return hook;
}

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
  markNavigationReady();
  setViewport(390, 844);
});

afterEach(() => {
  page.answer = null;
  resetViewerPresenceForTests();
  resetPendingAction();
  resetSignUpRequest();
  resetSessionPresence();
  vi.unstubAllGlobals();
  resetRouterMock();
  resetNavigationState();
  setViewport(1024, 768);
});

describe('usePostViewModel', () => {
  it('reads the post and its comments', async () => {
    routes();
    const hook = await loaded();
    const data = dataOf(hook.result.current);
    expect(requests('GET', POST_PATH)).toHaveLength(1);
    expect(requests('GET', COMMENTS_PATH).map((request) => request.query)).toEqual([
      { limit: '20' },
    ]);
    expect(data.entry.post.id).toBe(FIXTURE_POST_ID);
    expect(data.entry.authorHref).toBe('/u/test_bell');
    expect(data.state).toBe('live');
    expect(data.tags.map((tag) => tag.href)).toEqual([
      `/office/${fixtureTag('office').slug ?? ''}`,
      '/u/test_diaz',
    ]);
    expect(data.comments.items.map((entry) => entry.comment.id)).toEqual([commentId(1)]);
    expect(data.comments.status).toBe('end');
    expect(data.composer.mode).toBe('open');
    expect(data.repostedBy).toBeNull();
    // Another's live post may be reposted.
    expect(data.repost).not.toBeNull();
    expect(data.presentation).toBe('page');
    // Another's post: report and block, no delete.
    expect(data.entry.menu.onReport).not.toBeNull();
    expect(data.entry.menu.onDelete).toBeNull();
  });

  it('more replies load and drop the previews', async () => {
    const parent = comment(1, {
      replyCount: 4,
      replies: [
        { ...comment(2, { parentId: commentId(1) }), replies: [] },
        { ...comment(3, { parentId: commentId(1) }), replies: [] },
      ],
    });
    const repliesPath = `/v1/comments/${commentId(1)}/replies`;
    stub.use([
      { method: 'GET', path: POST_PATH, reply: json(200, BELL_POST) },
      { method: 'GET', path: COMMENTS_PATH, reply: json(200, commentsPage([parent])) },
      {
        method: 'GET',
        path: repliesPath,
        reply: json(
          200,
          commentsPage([
            comment(2, { parentId: commentId(1) }),
            comment(3, { parentId: commentId(1) }),
            comment(4, { parentId: commentId(1) }),
            comment(5, { parentId: commentId(1) }),
          ]),
        ),
      },
    ]);
    const hook = await loaded();
    const [first] = dataOf(hook.result.current).comments.items;
    expect(first?.replies.map((entry) => entry.comment.id)).toEqual([commentId(2), commentId(3)]);
    expect(first?.moreReplies?.remaining).toBe(2);
    expect(requests('GET', repliesPath)).toHaveLength(0);

    act(() => {
      first?.moreReplies?.onLoad();
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).comments.items[0]?.moreReplies).toBeNull();
    });
    expect(
      dataOf(hook.result.current).comments.items[0]?.replies.map((entry) => entry.comment.id),
    ).toEqual([commentId(2), commentId(3), commentId(4), commentId(5)]);
    expect(requests('GET', repliesPath).map((request) => request.query)).toEqual([{ limit: '20' }]);
  });

  it('a comment is sent and the field clears', async () => {
    routes([{ method: 'POST', path: COMMENTS_PATH, reply: json(201, comment(9)) }]);
    const hook = await loaded();
    act(() => {
      dataOf(hook.result.current).composer.onReply(commentId(1));
    });
    expect(dataOf(hook.result.current).composer.replyingTo).toEqual({
      commentId: commentId(1),
      handle: 'test_bell',
    });
    act(() => {
      dataOf(hook.result.current).composer.onSend('  A fixture reply.  ');
    });
    expect(dataOf(hook.result.current).composer.sending).toBe(true);
    await waitFor(() => {
      expect(dataOf(hook.result.current).composer.sentCount).toBe(1);
    });
    expect(dataOf(hook.result.current).composer).toMatchObject({
      sending: false,
      errorCode: null,
      replyingTo: null,
    });
    expect(requests('POST', COMMENTS_PATH).map((request) => request.body)).toEqual([
      { body: 'A fixture reply.', parentId: commentId(1) },
    ]);
    // The post and its comments are read again.
    await waitFor(() => {
      expect(requests('GET', COMMENTS_PATH).length).toBeGreaterThan(1);
    });
    expect(requests('GET', POST_PATH).length).toBeGreaterThan(1);
  });

  it('a refused comment keeps its text and shows the code', async () => {
    routes([{ method: 'POST', path: COMMENTS_PATH, reply: apiError(429, 'daily_limit_reached') }]);
    const hook = await loaded();
    act(() => {
      dataOf(hook.result.current).composer.onSend('A fixture comment.');
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).composer.errorCode).toBe('daily_limit_reached');
    });
    expect(dataOf(hook.result.current).composer.sentCount).toBe(0);
  });

  it("a new account's link is refused with no request", async () => {
    routes();
    const hook = await loaded({
      me: fixtureMe({ ...ESTABLISHED, newAccountUntil: '2999-01-01T00:00:00.000Z' }),
    });
    act(() => {
      dataOf(hook.result.current).composer.onSend('See https://example.test/fixture');
    });
    expect(dataOf(hook.result.current).composer.errorCode).toBe('links_not_allowed');
    expect(requests('POST', COMMENTS_PATH)).toHaveLength(0);
  });

  it('the composer is closed on a removed post and asks visitors to sign in', async () => {
    routes(
      [],
      json(200, {
        ...BELL_POST,
        author: fixtureUser(),
        status: 'removed',
        viewer: { ...BELL_POST.viewer, isAuthor: true },
      }),
    );
    const own = await loaded();
    expect(dataOf(own.result.current).composer.mode).toBe('closed');
    expect(dataOf(own.result.current).state).toBe('removed');
    own.unmount();
    queryClient.get().clear();

    routes();
    const visitor = await loaded({ me: null });
    const data = dataOf(visitor.result.current);
    expect(data.composer.mode).toBe('signedOut');
    expect(data.composer.signInHref).toBe(
      `/sign-in?next=${encodeURIComponent(`/p/${FIXTURE_POST_ID}`)}`,
    );
    expect(data.entry.menu.onReport).toBeNull();
    expect(data.entry.menu.onShare).not.toBeNull();
  });

  it('deleting asks first, then leaves', async () => {
    const own: PostView = {
      ...BELL_POST,
      author: fixtureUser(),
      viewer: { ...BELL_POST.viewer, isAuthor: true },
    };
    routes(
      [{ method: 'DELETE', path: POST_PATH, reply: { kind: 'empty', status: 204 } }],
      json(200, own),
    );
    const hook = await loaded();
    expect(dataOf(hook.result.current).confirmDelete).toBeNull();
    act(() => {
      dataOf(hook.result.current).entry.menu.onDelete?.();
    });
    expect(dataOf(hook.result.current).confirmDelete).toMatchObject({
      kind: 'post',
      status: 'idle',
    });
    expect(requests('DELETE', POST_PATH)).toHaveLength(0);

    act(() => {
      dataOf(hook.result.current).confirmDelete?.onConfirm();
    });
    await waitFor(() => {
      expect(routerCalls).toEqual([{ op: 'replace', path: '/explore' }]);
    });
    expect(requests('DELETE', POST_PATH)).toHaveLength(1);
  });

  it('a refused delete keeps the dialog with its code', async () => {
    const own: PostView = {
      ...BELL_POST,
      author: fixtureUser(),
      viewer: { ...BELL_POST.viewer, isAuthor: true },
    };
    routes(
      [{ method: 'DELETE', path: POST_PATH, reply: apiError(503, 'unavailable') }],
      json(200, own),
    );
    const hook = await loaded();
    act(() => {
      dataOf(hook.result.current).entry.menu.onDelete?.();
    });
    act(() => {
      dataOf(hook.result.current).confirmDelete?.onConfirm();
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).confirmDelete).toMatchObject({
        status: 'error',
        errorCode: 'unavailable',
      });
    });
    expect(routerCalls).toEqual([]);
    act(() => {
      dataOf(hook.result.current).confirmDelete?.onCancel();
    });
    expect(dataOf(hook.result.current).confirmDelete).toBeNull();
  });

  it('deleting a comment reads the comments again', async () => {
    const own = comment(1, { author: fixtureUser(), viewer: { canDelete: true } });
    stub.use([
      { method: 'GET', path: POST_PATH, reply: json(200, BELL_POST) },
      { method: 'GET', path: COMMENTS_PATH, reply: json(200, commentsPage([own])) },
      {
        method: 'DELETE',
        path: `/v1/comments/${commentId(1)}`,
        reply: { kind: 'empty', status: 204 },
      },
    ]);
    const hook = await loaded();
    act(() => {
      dataOf(hook.result.current).comments.items[0]?.menu.onDelete?.();
    });
    expect(dataOf(hook.result.current).confirmDelete).toMatchObject({ kind: 'comment' });
    act(() => {
      dataOf(hook.result.current).confirmDelete?.onConfirm();
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).confirmDelete).toBeNull();
    });
    await waitFor(() => {
      expect(requests('GET', COMMENTS_PATH).length).toBeGreaterThan(1);
    });
    expect(routerCalls).toEqual([]);
  });

  it('removing my tag says so', async () => {
    routes([
      { method: 'DELETE', path: `${POST_PATH}/tags/me`, reply: { kind: 'empty', status: 204 } },
    ]);
    const hook = await loaded({ me: fixtureMe({ ...ESTABLISHED, id: FIXTURE_DIAZ_ID }) });
    expect(dataOf(hook.result.current).notice).toBeNull();
    act(() => {
      dataOf(hook.result.current).entry.menu.onRemoveTag?.();
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).notice).toEqual({
        seq: 1,
        kind: 'tagRemoved',
        code: null,
      });
    });
    expect(requests('DELETE', `${POST_PATH}/tags/me`)).toHaveLength(1);
  });

  it('a refused tag removal shows its code', async () => {
    routes([{ method: 'DELETE', path: `${POST_PATH}/tags/me`, reply: apiError(404, 'not_found') }]);
    const hook = await loaded({ me: fixtureMe({ ...ESTABLISHED, id: FIXTURE_DIAZ_ID }) });
    act(() => {
      dataOf(hook.result.current).entry.menu.onRemoveTag?.();
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).notice).toEqual({
        seq: 1,
        kind: 'error',
        code: 'not_found',
      });
    });
  });

  it('blocking the author leaves the page', async () => {
    routes([
      {
        method: 'POST',
        path: `/v1/users/${FIXTURE_BELL_ID}/block`,
        reply: json(200, { blocked: true }),
      },
    ]);
    const hook = await loaded();
    act(() => {
      dataOf(hook.result.current).entry.menu.onBlock?.();
    });
    expect(dataOf(hook.result.current).block.target).toEqual({
      userId: FIXTURE_BELL_ID,
      handle: 'test_bell',
    });
    act(() => {
      dataOf(hook.result.current).block.onConfirm();
    });
    await waitFor(() => {
      expect(routerCalls).toEqual([{ op: 'replace', path: '/explore' }]);
    });
  });

  it('reporting the post opens the sheet on it', async () => {
    routes();
    const hook = await loaded();
    act(() => {
      dataOf(hook.result.current).entry.menu.onReport?.();
    });
    expect(dataOf(hook.result.current).report.target).toEqual({
      type: 'post',
      id: FIXTURE_POST_ID,
    });
    act(() => {
      dataOf(hook.result.current).comments.items[0]?.menu.onReport?.();
    });
    expect(dataOf(hook.result.current).report.target).toEqual({
      type: 'comment',
      id: commentId(1),
    });
  });

  it('a missing post is not found', async () => {
    routes([], apiError(404, 'not_found'));
    stub.use([
      { method: 'GET', path: POST_PATH, reply: apiError(404, 'not_found') },
      { method: 'GET', path: COMMENTS_PATH, reply: apiError(404, 'not_found') },
    ]);
    setSessionPresence('absent');
    const hook = renderHookWithClient(() => usePostViewModel({ id: FIXTURE_POST_ID }));
    await waitFor(() => {
      expect(hook.result.current).toMatchObject({ status: 'error', code: 'not_found' });
    });
  });

  it('an expanded screen opened from the app is a dialog; medium is a page', async () => {
    routes();
    setViewport(1440, 900);
    // Pushed from another screen of the app: the router can go back.
    setCanGoBack(true);
    const expanded = await loaded();
    expect(dataOf(expanded.result.current).presentation).toBe('dialog');
    act(() => {
      dataOf(expanded.result.current).onClose();
    });
    expect(routerCalls).toEqual([{ op: 'back', path: null }]);
    expanded.unmount();

    // A direct load: nothing to go back to.
    setCanGoBack(false);
    const direct = await loaded();
    expect(dataOf(direct.result.current).presentation).toBe('page');
    direct.unmount();

    setCanGoBack(true);
    setViewport(820, 1180);
    const medium = await loaded();
    expect(dataOf(medium.result.current).presentation).toBe('page');
  });

  it("a failed post's retry opens Create with its caption", async () => {
    const failed: PostView = {
      ...BELL_POST,
      author: fixtureUser(),
      status: 'failed',
      caption: 'A fixture caption to post again',
      viewer: { ...BELL_POST.viewer, isAuthor: true },
    };
    routes([], json(200, failed));
    const hook = await loaded();
    const retry = dataOf(hook.result.current).onRetryMedia;
    expect(retry).not.toBeNull();
    act(() => {
      retry?.();
    });
    expect(storage.get('draft:post')?.text).toBe('A fixture caption to post again');
    expect(routerCalls).toEqual([{ op: 'push', path: '/explore' }]);

    hook.unmount();
    queryClient.get().clear();
    routes();
    const live = await loaded();
    expect(dataOf(live.result.current).onRetryMedia).toBeNull();
  });

  it('shares the post page', async () => {
    routes();
    const hook = await loaded();
    act(() => {
      dataOf(hook.result.current).entry.onShare?.();
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).shareMenu.open).toBe(true);
    });
  });

  it("repost is null on one's own post and when logged out", async () => {
    const own = fixturePost({
      author: fixtureUser({ id: FIXTURE_AMES_ID, handle: 'test_ames' }),
      viewer: { liked: false, reposted: false, isAuthor: true },
    });
    routes([], json(200, own));
    const mine = await loaded();
    expect(dataOf(mine.result.current).repost).toBeNull();
    expect(dataOf(mine.result.current).entry.onToggleRepost).toBeNull();
    mine.unmount();
    queryClient.get().clear();

    routes();
    const visitor = await loaded({ me: null });
    expect(dataOf(visitor.result.current).repost).toBeNull();
    expect(dataOf(visitor.result.current).entry.onToggleRepost).toBeNull();
    visitor.unmount();
    queryClient.get().clear();

    routes();
    const reader = await loaded();
    expect(dataOf(reader.result.current).repost).toMatchObject({
      open: false,
      reposted: false,
      sending: false,
    });
    expect(dataOf(reader.result.current).repostFlow.target).toBeNull();
  });

  it("on a repost URL the toggle acts on the original's id", async () => {
    const original = fixturePost({
      id: '01890000-0000-7000-8000-000000000799',
      author: BELL,
      viewer: { liked: false, reposted: true, isAuthor: false },
      counts: { likes: 12, comments: 3, reposts: 4 },
    });
    const repost = fixturePost({
      kind: 'repost',
      author: fixtureUser({ id: FIXTURE_DIAZ_ID, handle: 'test_diaz' }),
      caption: null,
      media: [],
      mediaCount: 0,
      viewer: original.viewer,
      counts: original.counts,
      repostOf: { ...original, repostOf: null },
    });
    const originalPath = `/v1/posts/${original.id}/repost`;
    // The server's answer follows the undo, as a read after it would.
    let server = repost;
    stub.use([
      { method: 'GET', path: POST_PATH, reply: () => json(200, server) },
      { method: 'GET', path: COMMENTS_PATH, reply: json(200, commentsPage([comment(1)])) },
      {
        method: 'DELETE',
        path: originalPath,
        reply: () => {
          const undone = { ...original, viewer: { ...original.viewer, reposted: false } };
          server = { ...repost, viewer: undone.viewer, repostOf: { ...undone, repostOf: null } };
          return json(200, { reposted: false, repostCount: 3 });
        },
      },
    ]);
    const hook = await loaded();
    expect(dataOf(hook.result.current).entry.post.id).toBe(original.id);
    expect(dataOf(hook.result.current).repost?.reposted).toBe(true);

    // A reposted original is undone with one press and no dialog.
    act(() => {
      dataOf(hook.result.current).entry.onToggleRepost?.();
    });
    expect(dataOf(hook.result.current).repostFlow.target).toBeNull();
    await waitFor(() => {
      expect(requests('DELETE', originalPath)).toHaveLength(1);
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).repost?.reposted).toBe(false);
    });
    expect(requests('DELETE', `${POST_PATH}/repost`)).toEqual([]);

    // Then the control opens the dialog on the original.
    act(() => {
      dataOf(hook.result.current).entry.onToggleRepost?.();
    });
    expect(dataOf(hook.result.current).repostFlow.target).toEqual({
      kind: 'post',
      postId: original.id,
    });
  });

  it('the share menu offers Send in a message with the original', async () => {
    routes();
    const hook = await loaded();
    act(() => {
      dataOf(hook.result.current).entry.onShare?.();
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).shareMenu.open).toBe(true);
    });
    expect(dataOf(hook.result.current).shareMenu.extraItems.map((each) => each.id)).toEqual([
      'repost',
      'sendInMessage',
    ]);
    act(() => {
      dataOf(hook.result.current).shareMenu.extraItems[1]?.onSelect();
    });
    expect(peekPendingShare()).toMatchObject({ type: 'post', post: { id: BELL_POST.id } });
    expect(routerCalls.at(-1)).toMatchObject({ path: '/chats?share=1' });
    resetShareHandoff();

    // A visitor is offered neither.
    hook.unmount();
    queryClient.get().clear();
    routes();
    const visitor = await loaded({ me: null });
    act(() => {
      dataOf(visitor.result.current).entry.onShare?.();
    });
    await waitFor(() => {
      expect(dataOf(visitor.result.current).shareMenu.open).toBe(true);
    });
    expect(dataOf(visitor.result.current).shareMenu.extraItems).toEqual([]);
  });
});

/** The post page's own data for this post (E-WEB-18). */
function postPage(post: PostView): PublicPageData {
  return { v: 1, route: 'post', params: { id: post.id }, mode: 'initial', data: post };
}

function nextOf(href: string): string | null {
  return new URL(href, 'http://app.test').searchParams.get('next');
}

function heroRemovals(): number {
  return linksFake.calls.filter((call) => call.op === 'removePublicHero').length;
}

/** Lets the answers and the effects that follow them arrive. */
async function settle(): Promise<void> {
  for (let round = 0; round < 8; round += 1) {
    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
    });
  }
}

describe('usePostViewModel on a public page', () => {
  it('initial data renders ready with no post request on mount', async () => {
    page.answer = postPage(BELL_POST);
    routes();
    const hook = await loaded({ me: null });
    expect(hook.result.current.status === 'ready' && hook.result.current.refreshing).toBe(false);
    expect(dataOf(hook.result.current).entry.post.id).toBe(FIXTURE_POST_ID);
    expect(requests('GET', POST_PATH)).toEqual([]);
    hook.rerender();
    await settle();
    expect(requests('GET', POST_PATH)).toEqual([]);
  });

  it('the comments still load', async () => {
    page.answer = postPage(BELL_POST);
    routes();
    const hook = renderHookWithClient(() => usePostViewModel({ id: FIXTURE_POST_ID }));
    // The post is there at once; the screen waits for the comments.
    expect(hook.result.current.status).toBe('loading');
    await waitFor(() => {
      expect(hook.result.current.status).toBe('ready');
    });
    expect(requests('GET', COMMENTS_PATH)).toHaveLength(1);
    expect(dataOf(hook.result.current).comments.items.map((entry) => entry.comment.id)).toEqual([
      commentId(1),
    ]);
  });

  it('an answer for another post is ignored', async () => {
    page.answer = postPage({ ...BELL_POST, id: '01890000-0000-7000-8000-000000009999' });
    routes();
    await loaded();
    expect(requests('GET', POST_PATH)).toHaveLength(1);
  });

  it('signed out: composer signedOut with signInHref next /p/<id>; publicPage set on the web', async () => {
    linksFake.appPromotionSupported = true;
    setViewerPresence('signedOut');
    page.answer = postPage(BELL_POST);
    routes();
    const hook = await loaded({ me: null });
    const data = dataOf(hook.result.current);
    expect(data.composer.mode).toBe('signedOut');
    expect(nextOf(data.composer.signInHref)).toBe(`/p/${FIXTURE_POST_ID}`);
    expect(data.repost).toBeNull();
    expect(data.publicPage).not.toBeNull();
    expect(nextOf(data.publicPage?.signUpHref ?? '')).toBe(`/p/${FIXTURE_POST_ID}`);
    // The footer's own onReady removes the hero, not the hook.
    expect(heroRemovals()).toBe(0);
  });

  it("a visitor's like and comment ask for an account in place", async () => {
    setViewerPresence('signedOut');
    page.answer = postPage(BELL_POST);
    routes();
    const hook = await loaded({ me: null });
    const subject = {
      kind: 'post',
      title: BELL_POST.author.name,
      detail: BELL_POST.caption,
      thumbnail: null,
    };
    act(() => {
      dataOf(hook.result.current).entry.onToggleLike();
    });
    expect(signUpRequest()).toMatchObject({
      action: { kind: 'like_post', postId: FIXTURE_POST_ID },
      subject,
    });
    act(() => {
      dataOf(hook.result.current).composer.onAskToComment();
    });
    expect(signUpRequest()).toMatchObject({
      action: { kind: 'comment', postId: FIXTURE_POST_ID },
      subject,
    });
    // The page is not left, and nothing is kept until a way in is chosen.
    expect(routerCalls).toEqual([]);
    expect(takePendingAction()).toBeNull();
  });

  it("an answered Me makes the page its person's before the app has noted the session", async () => {
    // On the web Me alone says who is here, and the root notes the session only after it has come.
    resetSessionPresence();
    writeMeToCache(queryClient.get(), fixtureMe(ESTABLISHED));
    routes([{ method: 'POST', path: `${POST_PATH}/like`, reply: json(200, {}) }]);
    const hook = renderHookWithClient(() => usePostViewModel({ id: FIXTURE_POST_ID }));
    await waitFor(() => {
      expect(hook.result.current.status).toBe('ready');
    });
    const data = dataOf(hook.result.current);
    expect(data.composer.mode).toBe('open');
    expect(data.repost).not.toBeNull();
    act(() => {
      data.entry.onToggleLike();
    });
    expect(signUpRequest()).toBeNull();
    await waitFor(() => {
      expect(requests('POST', `${POST_PATH}/like`)).toHaveLength(1);
    });
  });

  it("the page is a visitor's where nobody can say who is here", async () => {
    resetSessionPresence();
    setSessionCheckFailed(true);
    routes();
    const hook = renderHookWithClient(() => usePostViewModel({ id: FIXTURE_POST_ID }));
    await waitFor(() => {
      expect(hook.result.current.status).toBe('ready');
    });
    const data = dataOf(hook.result.current);
    expect(data.composer.mode).toBe('signedOut');
    expect(data.repost).toBeNull();
    act(() => {
      data.entry.onToggleLike();
    });
    expect(signUpRequest()).toMatchObject({ action: { kind: 'like_post' } });
  });

  it('the field is asked to take the focus while the page stands open, once', async () => {
    routes();
    const hook = await loaded();
    const composer = () => dataOf(hook.result.current).composer;
    expect(composer().focusAsked).toBe(false);
    act(() => {
      requestCommentFocus(FIXTURE_POST_ID);
    });
    expect(composer().focusAsked).toBe(true);
    expect(composer().takeFocus()).toBe(true);
    expect(composer().takeFocus()).toBe(false);
  });

  it('publicPage is null when signed in and in the phone apps', async () => {
    routes();
    linksFake.appPromotionSupported = true;
    setViewerPresence('signedIn');
    const signedIn = await loaded();
    expect(dataOf(signedIn.result.current).publicPage).toBeNull();
    signedIn.unmount();

    linksFake.appPromotionSupported = false;
    setViewerPresence('signedOut');
    const phone = await loaded({ me: null });
    expect(dataOf(phone.result.current).publicPage).toBeNull();
  });

  it("a signed-in visitor's hero is removed once on the first ready render", async () => {
    linksFake.appPromotionSupported = true;
    setViewerPresence('signedIn');
    page.answer = postPage(BELL_POST);
    routes();
    setSessionPresence('present');
    writeMeToCache(queryClient.get(), fixtureMe(ESTABLISHED));
    const hook = renderHookWithClient(() => usePostViewModel({ id: FIXTURE_POST_ID }));
    // The hero stays until the comments make the screen ready.
    expect(hook.result.current.status).toBe('loading');
    expect(heroRemovals()).toBe(0);
    await waitFor(() => {
      expect(hook.result.current.status).toBe('ready');
    });
    expect(heroRemovals()).toBe(1);
    hook.rerender();
    await settle();
    expect(heroRemovals()).toBe(1);
    expect(requests('GET', POST_PATH)).toEqual([]);
  });
});
