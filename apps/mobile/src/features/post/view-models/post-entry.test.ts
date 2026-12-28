import { describe, expect, it, vi } from 'vitest';
import { sharedHeld, sharedVote } from '@/ui/present/shared-thing.fixtures';

import { fixtureItemMenu, fixturePost, fixtureUser } from '@/lib/view-models/__fixtures__/social';

import { buildPostEntry, postShareRequest } from './post-entry';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));

function ctx() {
  return {
    onToggleLike: vi.fn(),
    onOpenComments: vi.fn(),
    onShare: vi.fn(),
    menu: fixtureItemMenu({ onShare: () => undefined }),
  };
}

describe('a post entry', () => {
  it('links to the post and the author', () => {
    const post = fixturePost();
    const entry = buildPostEntry(post, ctx());
    expect(entry.post).toBe(post);
    expect(entry.href).toBe(`/p/${post.id}`);
    expect(entry.authorHref).toBe('/u/test_ames');
    expect(entry.itemKey).toBe(`post:${post.id}`);
    expect(entry.onToggleRepost).toBeNull();

    const claimed = fixturePost({
      author: fixtureUser({
        claimedPerson: { id: '01890000-0000-7000-8000-000000000703', slug: 'cruz-fixture' },
      }),
    });
    expect(buildPostEntry(claimed, ctx()).authorHref).toBe('/c/cruz-fixture');
  });

  it('hands its post to the controls', () => {
    const post = fixturePost();
    const handlers = ctx();
    const entry = buildPostEntry(post, handlers);
    entry.onToggleLike();
    entry.onOpenComments();
    entry.onShare?.();
    expect(handlers.onToggleLike).toHaveBeenCalledWith(post);
    expect(handlers.onOpenComments).toHaveBeenCalledWith(post.id);
    expect(handlers.onShare).toHaveBeenCalledWith(post);
    expect(entry.menu).toBe(handlers.menu);
  });

  it('shares the post page under the author handle', () => {
    const request = postShareRequest(fixturePost());
    expect(request).toMatchObject({ kind: 'link', title: '@test_ames' });
    expect(request.url.endsWith(`/p/${fixturePost().id}`)).toBe(true);
  });
});

describe('sharing a share again', () => {
  const share = fixturePost({ kind: 'share', shared: sharedVote });
  const held = fixturePost({ kind: 'share', shared: sharedHeld });

  it('is offered for what stands on record, and for nothing held', () => {
    expect(buildPostEntry(share, ctx()).onShare).not.toBeNull();
    expect(buildPostEntry(held, ctx()).onShare).toBeNull();
  });
});
