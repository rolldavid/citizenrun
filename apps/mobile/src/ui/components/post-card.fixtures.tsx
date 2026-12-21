import { repostHeaderLine } from '@citizenrun/cards';
import type { JSX } from 'react';

import type { ColorToken } from '@/ui/tokens';

import { FIXTURE_RENEE, FIXTURE_REPOSTS } from './__fixtures__/feed-items';
import { fixtureT } from './__fixtures__/fixture-canvas';
import { FIXTURE_PHOTO_1X1, FIXTURE_PHOTO_4X5 } from './__fixtures__/media';
import type { ActionRowProps } from './action-row';
import { MediaCarousel } from './media-carousel';
import type { PostCardProps } from './post-card';
import { PostStateBlock } from './post-state-block';
import { STATES as STATE_BLOCK_STATES } from './post-state-block.fixtures';
import type { InteractionPreviewState } from './pressable';
import { VideoPlayer } from './video-player';
import { STATES as VIDEO_STATES } from './video-player.fixtures';

type PostActions = Extract<ActionRowProps, { kind: 'post' }>;

const nothing = (): void => undefined;

// Dana Okafor is one of the invented people of the reference mockups.
const DANA = {
  image: null,
  name: 'Dana Okafor',
  handle: 'dana.okafor',
  href: '/u/dana.okafor',
} as const;

const ALT = 'Photo by Dana Okafor';

/** One 4:5 photo in the box; each state names its own, so no id repeats on a page. */
function onePhoto(state: string): JSX.Element {
  return (
    <MediaCarousel
      items={[{ ...FIXTURE_PHOTO_4X5, key: `fixture-post-${state}`, alt: ALT }]}
      testID={`gallery.post-card-${state}-photos`}
    />
  );
}

/** The post's actions before anyone has pressed one: 48 likes, 12 comments, no reposts. */
function actions(state: string, over: Partial<PostActions> = {}): PostActions {
  return {
    kind: 'post',
    liked: false,
    likeCount: 48,
    commentCount: 12,
    reposted: false,
    repostCount: 0,
    canRepost: false,
    onToggleLike: nothing,
    onOpenComments: nothing,
    onToggleRepost: nothing,
    onShare: nothing,
    itemKey: `fixture-post-${state}`,
    testID: `gallery.post-card-${state}-actions`,
    ...over,
  };
}

/** A post that is not live: what its author sees in the box. */
function stateBlock(state: 'processing' | 'held' | 'removed' | 'failed'): JSX.Element {
  return (
    <PostStateBlock {...STATE_BLOCK_STATES[state]} testID={`gallery.post-card-${state}-state`} />
  );
}

/** What every state shares: Dana Okafor's post with one tagged office. */
const POST = {
  author: DANA,
  context: 'Running for City Council, Ward 3',
  href: '/p/fixture-1',
  caption: 'Knocked on every door on Mill Road today. 61 signatures. I need 85 by Friday.',
  taggedOffice: {
    illustration: 'city-council',
    title: 'City Council, Ward 3',
    href: '/office/fixture-city-council-ward-3',
  },
  moreTagsLabel: null,
  commentsLabel: 'View all 12 comments',
  ageLabel: '2 h',
  onOpenMenu: nothing,
} as const;

/**
 * One state of the card as the feed draws it: the shared post cut at three lines, with its own
 * photo, actions and ids, then what the state changes.
 */
function post(slug: string, over: Partial<PostCardProps> = {}): PostCardProps {
  return {
    ...POST,
    captionLines: 3,
    media: onePhoto(slug),
    actions: actions(slug),
    itemKey: `fixture-post-${slug}`,
    testID: `gallery.post-card-${slug}`,
    ...over,
  };
}

export const STATES = {
  // One 4:5 photo, a caption, a tagged office, then the comments and the age.
  photo: post('photo'),
  carousel: post('carousel', {
    media: (
      <MediaCarousel
        items={[
          {
            ...FIXTURE_PHOTO_4X5,
            key: 'fixture-post-carousel-1',
            alt: 'Photo 1 of 3 by Dana Okafor',
          },
          {
            ...FIXTURE_PHOTO_1X1,
            key: 'fixture-post-carousel-2',
            alt: 'Photo 2 of 3 by Dana Okafor',
          },
          {
            ...FIXTURE_PHOTO_4X5,
            key: 'fixture-post-carousel-3',
            alt: 'Photo 3 of 3 by Dana Okafor',
          },
        ]}
        testID="gallery.post-card-carousel-photos"
      />
    ),
  }),
  // A square photo stands whole at the middle of the box, on the well.
  square: post('square', {
    media: (
      <MediaCarousel
        items={[{ ...FIXTURE_PHOTO_1X1, key: 'fixture-post-square', alt: ALT }]}
        testID="gallery.post-card-square-photos"
      />
    ),
  }),
  // A video that is not the active one: its poster.
  video: post('video', {
    media: <VideoPlayer {...VIDEO_STATES.inactive} testID="gallery.post-card-video-player" />,
  }),
  // No name: the handle is the title, and nothing repeats it under it.
  noName: post('no-name', { author: { ...DANA, name: null } }),
  noContext: post('no-context', { context: null }),
  // 600 characters with a link, cut at three lines, with the word that draws the rest.
  longCaption: post('long-caption', {
    caption:
      'Knocked on every door on Mill Road today. 61 signatures so far, and I need 85 by Friday at 5 pm, when the clerk stops taking petitions. If you live in Ward 3 and you are registered to vote here, you can sign: https://example.test/petition has the form, the hours I will be at the library, and the 3 questions people asked most this week. The big one was the water bill, so I wrote down what the council can change and what it cannot. Thank you to everyone who opened the door, even the ones who said no, and to the neighbor who lent me a pen when mine ran dry on the second block, by the school gate.',
  }),
  liked: post('liked', { actions: actions('liked', { liked: true, likeCount: 49 }) }),
  // Counts from ten thousand are compact.
  bigCounts: post('big-counts', {
    actions: actions('big-counts', { likeCount: 12_400, commentCount: 10_250 }),
    commentsLabel: 'View all 10,250 comments',
  }),
  moreTags: post('more-tags', { moreTagsLabel: 'and 2 more tags' }),
  noComments: post('no-comments', {
    actions: actions('no-comments', { commentCount: 0 }),
    commentsLabel: null,
  }),
  // At the top of its own page: no link to itself, the whole caption, no comments line.
  postPage: {
    ...POST,
    href: null,
    commentsLabel: null,
    media: onePhoto('post-page'),
    actions: actions('post-page'),
    itemKey: 'fixture-post-post-page',
    testID: 'gallery.post-card-post-page',
  },
  // Not live yet, to its author alone: no action row (D-642).
  processing: post('processing', {
    media: stateBlock('processing'),
    actions: null,
  }),
  held: post('held', { media: stateBlock('held') }),
  removed: post('removed', { media: stateBlock('removed') }),
  failed: post('failed', { media: stateBlock('failed') }),
  // A name of 60 characters and a handle of 30: each is cut on its own line.
  longName: post('long-name', {
    author: {
      image: null,
      name: 'Alexandrina Montgomery-Fitzgerald of the Riverbend Neighbors',
      handle: 'alexandrina.montgomery.riverbd',
      href: '/u/alexandrina.montgomery.riverbd',
    },
  }),
  // Reposted by three people: their one line above the header, and no note of a group.
  reposted: post('reposted', {
    repost: { text: repostHeaderLine({ reposts: FIXTURE_REPOSTS, repostCount: 3 }, fixtureT()) },
  }),
  // One reposter, who wrote a note: it is the first meta row, drawn as a caption is.
  repostedWithNote: post('reposted-with-note', {
    repost: {
      text: repostHeaderLine({ reposts: FIXTURE_REPOSTS, repostCount: 1 }, fixtureT()),
      href: `/u/${FIXTURE_RENEE.handle}`,
    },
    note: {
      handle: FIXTURE_RENEE.handle,
      text: 'She is the only one who has knocked on our street. 2 seats are up, and nobody has filed.',
    },
  }),
} as const satisfies Readonly<Record<string, PostCardProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
