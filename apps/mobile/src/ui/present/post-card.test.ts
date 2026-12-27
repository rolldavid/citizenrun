import { createI18n } from '@citizenrun/shared';
import type { PostView, TFunction } from '@citizenrun/shared';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import {
  fixturePhotoMedia,
  fixturePost,
  fixturePostEntry,
  fixtureTag,
  fixtureUser,
  fixtureVideoMedia,
} from '@/lib/view-models/__fixtures__/social';

import { presentPostActions, presentPostCard, presentPostMedia } from './post-card';

// The typed t accepts catalog keys only; the presenter passes each key as a plain string.
const t = createI18n().getFixedT('en') as unknown as TFunction;

const MEDIA = createElement('div');
const openMenu = (): void => undefined;
const HOUR_MS = 60 * 60 * 1000;

/** Three hours after the post was made. */
function ctxFor(post: PostView): { locale: string; now: Date } {
  return { locale: 'en', now: new Date(Date.parse(post.createdAt) + 3 * HOUR_MS) };
}

function card(
  post: PostView,
  place: 'feed' | 'page',
  overrides: Parameters<typeof fixturePostEntry>[1] = {},
): ReturnType<typeof presentPostCard> {
  return presentPostCard(fixturePostEntry(post, overrides), t, ctxFor(post), {
    media: MEDIA,
    onOpenMenu: openMenu,
    place,
    testID: place === 'feed' ? 'feed.own-post' : 'post.card',
  });
}

describe('presentPostCard', () => {
  it('gives square photos a square box in the feed', () => {
    const square = fixturePhotoMedia(1);
    square.display = { ...square.display, width: 1080, height: 1080 };
    const tall = fixturePhotoMedia(1);
    tall.display = { ...tall.display, width: 1080, height: 1350 };
    expect(card(fixturePost({ media: [square] }), 'feed').mediaRatio).toBe(1);
    // One taller photo in the set, a video, and a post still in work keep the shared shape.
    expect(card(fixturePost({ media: [square, tall] }), 'feed').mediaRatio).toBe(4 / 5);
    expect(card(fixturePost({ media: [fixtureVideoMedia()] }), 'feed').mediaRatio).toBe(4 / 5);
    expect(card(fixturePost({ media: [square], status: 'processing' }), 'feed').mediaRatio).toBe(
      4 / 5,
    );
    // On the page the box stood there before the post did.
    expect(card(fixturePost({ media: [square] }), 'page').mediaRatio).toBeUndefined();
  });

  it('words a feed post', () => {
    const post = fixturePost();
    const props = card(post, 'feed');
    expect(props.author).toEqual({
      image: { key: post.author.avatar?.key, url: post.author.avatar?.url },
      name: 'Ames Fixture',
      handle: 'test_ames',
      href: '/u/test_ames',
    });
    expect(props.context).toBeNull();
    expect(props.caption).toBe(post.caption);
    expect(props.captionLines).toBe(2);
    expect(props.commentsLabel).toBe('View all 3 comments');
    expect(props.ageLabel).toBe(relativeAgeOf(post));
    expect(props.href).toBe(`/p/${post.id}`);
    expect(props.media).toBe(MEDIA);
    expect(props.onOpenMenu).toBe(openMenu);
    expect(props.itemKey).toBe(`post:${post.id}`);
    expect(props.testID).toBe('feed.own-post');
    expect(props.actions).toMatchObject({
      kind: 'post',
      liked: false,
      likeCount: 12,
      commentCount: 3,
      testID: 'feed.item',
      partTestIDs: { like: 'feed.item-like' },
    });
  });

  it('counts the pages of a carousel, and a video or a post not yet live is one', () => {
    const media = [fixturePhotoMedia(0), fixturePhotoMedia(1)];
    expect(card(fixturePost({ media, mediaCount: 2 }), 'feed').pages).toBe(2);
    expect(card(fixturePost({ media: [fixtureVideoMedia()], mediaCount: 1 }), 'feed').pages).toBe(
      1,
    );
    expect(card(fixturePost({ media, mediaCount: 2, status: 'held' }), 'feed').pages).toBe(1);
  });

  it('one comment is not all of them, and none has no line', () => {
    const one = fixturePost({ counts: { likes: 0, comments: 1, reposts: 0 } });
    expect(card(one, 'feed').commentsLabel).toBe('View 1 comment');
    const none = fixturePost({ counts: { likes: 0, comments: 0, reposts: 0 } });
    expect(card(none, 'feed').commentsLabel).toBeNull();
  });

  it('the page shows the whole caption and no comments line', () => {
    const props = card(fixturePost(), 'page');
    expect('captionLines' in props).toBe(false);
    expect(props.commentsLabel).toBeNull();
    // The post's own page links nowhere.
    expect(props.href).toBeNull();
    expect(props.actions).toMatchObject({
      testID: 'post.actions',
      partTestIDs: {
        like: 'post.like',
        repost: 'post.repost-button',
        repostCount: 'post.repost-count',
      },
    });
  });

  it('an author with no photo and no name is known by the handle', () => {
    const post = fixturePost({ author: fixtureUser({ name: null, avatar: null }) });
    expect(card(post, 'feed').author).toMatchObject({
      image: null,
      name: null,
      handle: 'test_ames',
    });
  });

  it('the row acts through the entry', () => {
    const onToggleLike = vi.fn();
    const onOpenComments = vi.fn();
    const onShare = vi.fn();
    const liked = fixturePost({ viewer: { liked: true, reposted: false, isAuthor: false } });
    const { actions } = card(liked, 'page', { onToggleLike, onOpenComments, onShare });
    expect(actions?.liked).toBe(true);
    actions?.onToggleLike();
    actions?.onOpenComments();
    actions?.onShare();
    expect(onToggleLike).toHaveBeenCalledTimes(1);
    expect(onOpenComments).toHaveBeenCalledTimes(1);
    expect(onShare).toHaveBeenCalledTimes(1);
  });

  it('a processing post has no action row', () => {
    const processing = fixturePost({ status: 'processing' });
    expect(card(processing, 'feed').actions).toBeNull();
    expect(card(processing, 'page').actions).toBeNull();
    expect(presentPostActions(fixturePostEntry(processing))).toBeNull();
    for (const status of ['held', 'removed', 'failed', 'live'] as const) {
      const post = fixturePost({ status });
      expect(card(post, 'feed').actions, status).not.toBeNull();
      expect(card(post, 'page').actions, status).not.toBeNull();
      expect(presentPostActions(fixturePostEntry(post))?.testID, status).toBe('post.actions');
    }
  });

  it('one office tag and two more', () => {
    const office = fixtureTag('office');
    const post = fixturePost({ tags: [fixtureTag('user'), office, fixtureTag('person')] });
    const props = card(post, 'feed');
    expect(props.taggedOffice).toEqual({
      illustration: null,
      title: office.label,
      href: `/office/${office.slug ?? ''}`,
    });
    expect(props.moreTagsLabel).toBe('and 2 more tags');

    const two = card(fixturePost({ tags: [office, fixtureTag('user')] }), 'feed');
    expect(two.moreTagsLabel).toBe('and 1 more tag');
    const alone = card(fixturePost({ tags: [office] }), 'feed');
    expect(alone.taggedOffice?.title).toBe(office.label);
    expect(alone.moreTagsLabel).toBeNull();
    // With no office among them the tags have no row on the card: the page lists them.
    const people = card(fixturePost({ tags: [fixtureTag('user'), fixtureTag('person')] }), 'feed');
    expect(people.taggedOffice).toBeNull();
    expect(people.moreTagsLabel).toBeNull();
    // The post's page lists every tag under the card, so the card there names none.
    const page = card(post, 'page');
    expect(page.taggedOffice).toBeNull();
    expect(page.moreTagsLabel).toBeNull();
  });

  it('repost stays disabled', () => {
    for (const place of ['feed', 'page'] as const) {
      const { actions } = card(fixturePost(), place);
      expect(actions?.canRepost, place).toBe(false);
      expect(actions?.reposted, place).toBe(false);
      // The control keeps its place and a press does nothing.
      expect(() => actions?.onToggleRepost()).not.toThrow();
    }
  });
});

/** The age the shared helper gives three hours on, so the case follows its wording. */
function relativeAgeOf(post: PostView): string {
  const label = card(post, 'page').ageLabel;
  expect(label).toMatch(/^3\s?h$/u);
  return label;
}

describe('presentPostMedia', () => {
  it("a photo's alt names the author", () => {
    const named = presentPostMedia(
      fixturePost({ media: [fixturePhotoMedia(0), fixturePhotoMedia(1)], mediaCount: 2 }),
      t,
    );
    if (named.kind !== 'photos') throw new Error('a photo post draws photos');
    expect(named.items.map((item) => item.alt)).toEqual([
      'Photo by Ames Fixture',
      'Photo by Ames Fixture',
    ]);
    const first = fixturePhotoMedia(0).display;
    expect(named.items[0]).toEqual({
      key: first.key,
      url: first.url,
      width: first.width,
      height: first.height,
      blurhash: first.blurhash,
      alt: 'Photo by Ames Fixture',
    });

    const handle = presentPostMedia(fixturePost({ author: fixtureUser({ name: null }) }), t);
    if (handle.kind !== 'photos') throw new Error('a photo post draws photos');
    expect(handle.items[0]?.alt).toBe('Photo by @test_ames');
  });

  it('a slide says the words on it, and one with none names the author', () => {
    const look = presentPostMedia(
      fixturePost({
        media: [
          { ...fixturePhotoMedia(0), description: 'Vote Tuesday' },
          { ...fixturePhotoMedia(1), description: null },
        ],
        mediaCount: 2,
      }),
      t,
    );
    if (look.kind !== 'photos') throw new Error('a photo post draws photos');
    expect(look.items.map((item) => item.alt)).toEqual(['Vote Tuesday', 'Photo by Ames Fixture']);
  });

  it('a video uses its poster and source', () => {
    const video = fixtureVideoMedia();
    const look = presentPostMedia(fixturePost({ media: [video], mediaCount: 1 }), t);
    expect(look).toEqual({
      kind: 'video',
      poster: {
        key: video.display.poster?.key,
        url: video.display.poster?.url,
        blurhash: video.display.blurhash,
      },
      source: { key: video.display.key, url: video.display.url },
      durationMs: 4000,
      alt: 'Video by Ames Fixture',
    });
  });

  it('a video with no poster falls back to its small copy', () => {
    const video = fixtureVideoMedia();
    const look = presentPostMedia(
      fixturePost({ media: [{ ...video, display: { ...video.display, poster: null } }] }),
      t,
    );
    if (look.kind !== 'video') throw new Error('a video post draws a video');
    expect(look.poster.key).toBe(video.display.thumb?.key);
  });

  it('a processing post draws its state', () => {
    expect(presentPostMedia(fixturePost({ status: 'processing' }), t)).toEqual({
      kind: 'state',
      state: 'processing',
      text: 'Processing',
    });
    expect(presentPostMedia(fixturePost({ status: 'held' }), t)).toEqual({
      kind: 'state',
      state: 'held',
      text: 'Being reviewed. Only you can see this for now.',
    });
    expect(presentPostMedia(fixturePost({ status: 'removed' }), t)).toMatchObject({
      state: 'removed',
      text: 'This post was removed for breaking the content policy.',
    });
    expect(presentPostMedia(fixturePost({ status: 'failed' }), t)).toMatchObject({
      state: 'failed',
      text: 'We could not process this post.',
    });
  });
});
