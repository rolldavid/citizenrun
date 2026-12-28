import { assertNever, relativeAge } from '@citizenrun/shared';
import type { PostView, TFunction } from '@citizenrun/shared';
import type { ReactElement } from 'react';

import type { PostEntry } from '@/lib/view-models/common.types';
import type { ActionRowProps } from '@/ui/components/action-row';
import type { MediaCarouselProps } from '@/ui/components/media-carousel';
import { photosRatio } from '@/ui/components/photo-shape';
import type { PostCardProps } from '@/ui/components/post-card';
import type { VideoPlayerProps } from '@/ui/components/video-player';

type PostActions = Extract<ActionRowProps, { kind: 'post' }>;

/** What a post's box draws: its photos, its video, or the state its author alone sees. */
export type PostMediaLook =
  | { kind: 'photos'; items: MediaCarouselProps['items'] }
  | {
      kind: 'video';
      poster: VideoPlayerProps['poster'];
      source: VideoPlayerProps['source'];
      durationMs: number | null;
      alt: string;
    }
  | { kind: 'state'; state: 'processing' | 'held' | 'removed' | 'failed'; text: string };

/** A handle as it is written. */
const AT = '@';

/** The ids the post page names for the parts of its action row (D-522). */
const PAGE_PARTS = {
  like: 'post.like',
  repost: 'post.repost-button',
  repostCount: 'post.repost-count',
} as const;
const FEED_PARTS = { like: 'feed.item-like' } as const;

/** Reposts are not offered: the control keeps its place and a press does nothing. */
function noRepost(): void {
  // Nothing to do.
}

/** The thing of a share is held or gone: the control keeps its place and a press does nothing. */
function noShare(): void {
  // Nothing to do.
}

/** Who a post's media is by: the name, or the handle of an author with none. */
function byline(post: PostView): string {
  return post.author.name ?? AT + post.author.handle;
}

function stateText(state: 'processing' | 'held' | 'removed' | 'failed', t: TFunction): string {
  switch (state) {
    case 'processing':
      return t('post:state.processing');
    case 'held':
      return t('post:state.held');
    case 'removed':
      return t('post:state.removed');
    case 'failed':
      return t('post:state.failed');
    default:
      return assertNever(state);
  }
}

/**
 * What stands in a post's 4:5 box. A post that is not live draws its state and none of its media.
 * A video is its poster and its source; anything else is its photos, each named by the
 * words on it, or by who posted it.
 */
export function presentPostMedia(post: PostView, t: TFunction): PostMediaLook {
  if (post.status !== 'live') {
    return { kind: 'state', state: post.status, text: stateText(post.status, t) };
  }
  const name = byline(post);
  const first = post.media[0];
  if (first?.kind === 'video') {
    const { display, description } = first;
    // The poster, else the small copy of it; a video with neither shows its flat color.
    const picture = display.poster ?? display.thumb;
    return {
      kind: 'video',
      poster: {
        key: picture?.key ?? display.key,
        url: picture?.url ?? '',
        blurhash: display.blurhash,
      },
      source: { key: display.key, url: display.url },
      durationMs: display.durationMs,
      alt: description ?? t('post:media.videoAlt', { name }),
    };
  }
  const alt = t('post:media.alt', { name });
  return {
    kind: 'photos',
    items: post.media.map(({ display, description }) => ({
      key: display.key,
      url: display.url,
      width: display.width,
      height: display.height,
      blurhash: display.blurhash,
      // The words a person put on the slide are what it says.
      alt: description ?? alt,
    })),
  };
}

/** The post's action row; none while the post is processing (D-642). */
function actionsOf(entry: PostEntry, place: 'feed' | 'page'): PostActions | null {
  const { post } = entry;
  if (post.status === 'processing') {
    return null;
  }
  return {
    kind: 'post',
    liked: post.viewer.liked,
    likeCount: post.counts.likes,
    commentCount: post.counts.comments,
    reposted: post.viewer.reposted,
    repostCount: post.counts.reposts,
    canRepost: entry.onToggleRepost !== null,
    onToggleLike: entry.onToggleLike,
    onOpenComments: entry.onOpenComments,
    onToggleRepost: entry.onToggleRepost ?? noRepost,
    canShare: entry.onShare !== null,
    onShare: entry.onShare ?? noShare,
    itemKey: entry.itemKey,
    partTestIDs: place === 'page' ? PAGE_PARTS : FEED_PARTS,
    testID: place === 'page' ? 'post.actions' : 'feed.item',
  };
}

/**
 * The action row of a post where it is drawn outside a card: the panes of the post's dialog.
 * None while the post is processing.
 */
export function presentPostActions(entry: PostEntry): PostActions | null {
  return actionsOf(entry, 'page');
}

/**
 * C-PostCard's props for a post, in the feed and at the top of its own page. In the feed the
 * caption is cut at two lines and a line under it opens the comments; on the page the whole
 * caption is drawn and the card links nowhere. In the feed the first office a post tags is its
 * tagged-office row, and the tags after it are counted beside it; the page lists every tag itself.
 */
export function presentPostCard(
  entry: PostEntry,
  t: TFunction,
  ctx: { locale: string; now: Date },
  input: {
    media: ReactElement;
    onOpenMenu: () => void;
    place: 'feed' | 'page';
    testID: string;
  },
): PostCardProps {
  const { post } = entry;
  const { place } = input;
  const inFeed = place === 'feed';
  const avatar = post.author.avatar;
  const office = inFeed
    ? post.tags.find((tag) => tag.targetType === 'office' && tag.slug !== null)
    : undefined;
  const others = office === undefined ? 0 : post.tags.length - 1;
  const comments = post.counts.comments;
  const photos = post.status === 'live' && post.media[0]?.kind !== 'video' ? post.media : [];
  return {
    author: {
      image: avatar === null ? null : { key: avatar.key, url: avatar.url },
      name: post.author.name,
      handle: post.author.handle,
      href: entry.authorHref,
    },
    // A post carries no running entry of its author.
    context: null,
    media: input.media,
    // On its own page the box keeps the shape of the one that stood there while the post loaded.
    ...(inFeed ? { mediaRatio: photosRatio(photos.map(({ display }) => display)) } : {}),
    pages: Math.max(1, photos.length),
    href: inFeed ? entry.href : null,
    actions: actionsOf(entry, place),
    caption: post.caption,
    ...(inFeed ? { captionLines: 2 } : {}),
    taggedOffice:
      office === undefined
        ? null
        : // A tag carries no office type, so the tile is the plain one.
          { illustration: null, title: office.label, href: `/office/${office.slug ?? ''}` },
    moreTagsLabel: others > 0 ? t('post:card.moreTags', { count: others }) : null,
    commentsLabel: inFeed && comments > 0 ? t('post:comments.viewAll', { count: comments }) : null,
    ageLabel: relativeAge(post.createdAt, ctx.now, ctx.locale, t),
    onOpenMenu: input.onOpenMenu,
    itemKey: entry.itemKey,
    testID: input.testID,
  };
}
