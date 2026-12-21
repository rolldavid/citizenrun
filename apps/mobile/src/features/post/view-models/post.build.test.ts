import type { CommentView } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import {
  FIXTURE_AMES_ID,
  fixtureComment,
  fixturePost,
  fixtureTag,
  fixtureUser,
} from '@/lib/view-models/__fixtures__/social';

import {
  buildCommentEntries,
  commentsStatusOf,
  composerMode,
  postActionEvent,
  shownPost,
  tagEntries,
  tagHref,
} from './post.build';

function id(n: number): string {
  return `01890000-0000-7000-8000-${String(730 + n).padStart(12, '0')}`;
}

function reply(n: number, parentId: string): CommentView {
  return fixtureComment({ id: id(n), parentId, body: `Reply ${String(n)}` });
}

function ctx() {
  return {
    viewerId: FIXTURE_AMES_ID,
    onReport: vi.fn(),
    onBlock: vi.fn(),
    onDelete: vi.fn(),
    onLoadReplies: vi.fn(),
  };
}

describe('the post builder', () => {
  it('links each tag to its page', () => {
    expect(tagHref(fixtureTag('office'))).toMatch(/^\/office\/zz-/);
    expect(tagHref(fixtureTag('person'))).toBe('/c/cruz-fixture');
    expect(tagHref(fixtureTag('user'))).toBe('/u/test_diaz');
    expect(tagHref({ ...fixtureTag('user'), handle: null })).toBeNull();
    const entries = tagEntries([fixtureTag('user'), { ...fixtureTag('person'), slug: null }]);
    expect(entries.map((entry) => entry.href)).toEqual(['/u/test_diaz']);
  });

  it("shows a repost's original", () => {
    const original = { ...fixturePost({ id: id(90) }), repostOf: null };
    const repost = fixturePost({ kind: 'repost', repostOf: original });
    expect(shownPost(repost)).toBe(original);
    const post = fixturePost();
    expect(shownPost(post)).toBe(post);
  });

  it('opens the composer only on a live post for a signed-in viewer while posting is open', () => {
    expect(composerMode({ signedIn: false, status: 'live', postingOpen: true })).toBe('signedOut');
    expect(composerMode({ signedIn: true, status: 'live', postingOpen: true })).toBe('open');
    expect(composerMode({ signedIn: true, status: 'removed', postingOpen: true })).toBe('closed');
    expect(composerMode({ signedIn: true, status: 'processing', postingOpen: true })).toBe(
      'closed',
    );
    expect(composerMode({ signedIn: true, status: 'live', postingOpen: false })).toBe('closed');
  });

  it('maps the comments list status', () => {
    const none = {
      hasPages: true,
      isFetchingNextPage: false,
      nextPageFailed: false,
      hasNextPage: false,
    };
    expect(commentsStatusOf({ ...none, hasPages: false })).toBe('loading');
    expect(commentsStatusOf({ ...none, isFetchingNextPage: true })).toBe('loadingMore');
    expect(commentsStatusOf({ ...none, nextPageFailed: true })).toBe('moreFailed');
    expect(commentsStatusOf({ ...none, hasNextPage: true })).toBe('ready');
    expect(commentsStatusOf(none)).toBe('end');
  });

  it('more replies load and drop the previews', () => {
    const parent = id(1);
    const previews = [reply(2, parent), reply(3, parent)];
    const comment = fixtureComment({
      id: parent,
      replyCount: 5,
      replies: previews.map((preview) => ({ ...preview, replies: [] })),
    });
    const handlers = ctx();

    const [before] = buildCommentEntries([comment], new Map(), handlers);
    expect(before?.replies.map((entry) => entry.comment.id)).toEqual([id(2), id(3)]);
    expect(before?.moreReplies).toMatchObject({ remaining: 3, loading: false });
    before?.moreReplies?.onLoad();
    expect(handlers.onLoadReplies).toHaveBeenCalledWith(parent);

    const loading = buildCommentEntries(
      [comment],
      new Map([[parent, { replies: [], loading: true }]]),
      handlers,
    );
    expect(loading[0]?.moreReplies).toMatchObject({ remaining: 3, loading: true });

    const page = [reply(2, parent), reply(3, parent), reply(4, parent), reply(5, parent)];
    const [after] = buildCommentEntries(
      [comment],
      new Map([[parent, { replies: page, loading: false }]]),
      handlers,
    );
    expect(after?.replies.map((entry) => entry.comment.id)).toEqual([id(2), id(3), id(4), id(5)]);
    expect(after?.moreReplies).toMatchObject({ remaining: 1 });

    const all = [...page, reply(6, parent)];
    const [done] = buildCommentEntries(
      [comment],
      new Map([[parent, { replies: all, loading: false }]]),
      handlers,
    );
    expect(done?.moreReplies).toBeNull();
  });

  it("wires each comment's menu and author link", () => {
    const other = fixtureComment({ id: id(10) });
    const own = fixtureComment({
      id: id(11),
      author: fixtureUser(),
      viewer: { canDelete: true },
    });
    const handlers = ctx();
    const [first, second] = buildCommentEntries([other, own], new Map(), handlers);
    expect(first?.authorHref).toBe('/u/test_bell');
    first?.menu.onReport?.();
    first?.menu.onBlock?.();
    expect(handlers.onReport).toHaveBeenCalledWith(other);
    expect(handlers.onBlock).toHaveBeenCalledWith(other);
    expect(first?.menu.onDelete).toBeNull();
    expect(second?.menu.onReport).toBeNull();
    second?.menu.onDelete?.();
    expect(handlers.onDelete).toHaveBeenCalledWith(own);
  });
});

describe('postActionEvent', () => {
  it('like reports only when it likes', () => {
    const post = fixturePost();
    expect(postActionEvent('like', { ...post, viewer: { ...post.viewer, liked: false } })).toBe(
      'like',
    );
    expect(
      postActionEvent('like', { ...post, viewer: { ...post.viewer, liked: true } }),
    ).toBeNull();
  });

  it('comment always reports', () => {
    const post = fixturePost();
    expect(postActionEvent('comment', post)).toBe('comment');
    expect(postActionEvent('comment', { ...post, viewer: { ...post.viewer, liked: true } })).toBe(
      'comment',
    );
  });
});
