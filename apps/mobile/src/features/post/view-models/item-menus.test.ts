import { describe, expect, it, vi } from 'vitest';

import {
  FIXTURE_AMES_ID,
  FIXTURE_BELL_ID,
  FIXTURE_DIAZ_ID,
  fixtureComment,
  fixturePost,
  fixtureTag,
} from '@/lib/view-models/__fixtures__/social';

import { commentMenu, postMenu } from './item-menus';

function postCtx(viewerId: string | null) {
  return {
    viewerId,
    onShare: vi.fn(),
    onReport: vi.fn(),
    onBlock: vi.fn(),
    onRemoveTag: vi.fn(),
    onDelete: vi.fn(),
  };
}

function commentCtx(viewerId: string | null) {
  return { viewerId, onReport: vi.fn(), onBlock: vi.fn(), onDelete: vi.fn() };
}

describe('the item menus', () => {
  it('the author can delete but not report', () => {
    const post = fixturePost({ viewer: { liked: false, reposted: false, isAuthor: true } });
    const ctx = postCtx(FIXTURE_AMES_ID);
    const menu = postMenu(post, ctx);
    expect(menu.onDelete).toBe(ctx.onDelete);
    expect(menu.onShare).toBe(ctx.onShare);
    expect(menu.onReport).toBeNull();
    expect(menu.onBlock).toBeNull();
    expect(menu.onRemoveTag).toBeNull();
    expect(menu.onWhy).toBeNull();
    expect(menu.onHide).toBeNull();
  });

  it('another viewer reports and blocks', () => {
    const ctx = postCtx(FIXTURE_BELL_ID);
    const menu = postMenu(fixturePost(), ctx);
    expect(menu.onReport).toBe(ctx.onReport);
    expect(menu.onBlock).toBe(ctx.onBlock);
    expect(menu.onDelete).toBeNull();
    expect(menu.onRemoveTag).toBeNull();
  });

  it('a tagged viewer can remove the tag', () => {
    const post = fixturePost({ tags: [fixtureTag('office'), fixtureTag('user')] });
    const ctx = postCtx(FIXTURE_DIAZ_ID);
    expect(postMenu(post, ctx).onRemoveTag).toBe(ctx.onRemoveTag);
    // A person tag is not the viewer's account tag.
    const personOnly = fixturePost({ tags: [fixtureTag('person')] });
    expect(postMenu(personOnly, postCtx(FIXTURE_DIAZ_ID)).onRemoveTag).toBeNull();
  });

  it('a visitor can only share', () => {
    const ctx = postCtx(null);
    expect(postMenu(fixturePost(), ctx)).toEqual({
      onShare: ctx.onShare,
      onWhy: null,
      onHide: null,
      onReport: null,
      onBlock: null,
      onRemoveTag: null,
      onDelete: null,
    });
  });

  it('a processing post cannot be shared', () => {
    for (const status of ['processing', 'held', 'removed', 'failed'] as const) {
      const post = fixturePost({
        status,
        viewer: { liked: false, reposted: false, isAuthor: true },
      });
      const menu = postMenu(post, postCtx(FIXTURE_AMES_ID));
      expect([status, menu.onShare]).toEqual([status, null]);
      expect(menu.onDelete).not.toBeNull();
    }
  });

  it("the post's author can delete any comment", () => {
    const comment = fixtureComment({ viewer: { canDelete: true } });
    const ctx = commentCtx(FIXTURE_AMES_ID);
    const menu = commentMenu(comment, ctx);
    expect(menu.onDelete).toBe(ctx.onDelete);
    // It is another's comment, so it can also be reported and its author blocked.
    expect(menu.onReport).toBe(ctx.onReport);
    expect(menu.onBlock).toBe(ctx.onBlock);
    expect(menu.onShare).toBeNull();
  });

  it("one's own comment is deleted, never reported", () => {
    const own = fixtureComment({ viewer: { canDelete: true } });
    const ctx = commentCtx(FIXTURE_BELL_ID);
    const menu = commentMenu(own, ctx);
    expect(menu.onDelete).toBe(ctx.onDelete);
    expect(menu.onReport).toBeNull();
    expect(menu.onBlock).toBeNull();
  });

  it("a visitor gets nothing on a comment, and another's comment offers no delete", () => {
    const comment = fixtureComment();
    expect(
      Object.values(commentMenu(comment, commentCtx(null))).every((value) => value === null),
    ).toBe(true);
    expect(commentMenu(comment, commentCtx(FIXTURE_AMES_ID)).onDelete).toBeNull();
  });
});
