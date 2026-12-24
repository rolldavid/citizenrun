import type { PostView, TFunction } from '@citizenrun/shared';

import type { Href } from '@/lib/view-models/common.types';
import type { MediaGridProps } from '@/ui/components/media-grid';

type PhotoCell = Extract<MediaGridProps['cells'][number], { kind: 'photo' }>;

/** A handle as it is written. */
const AT = '@';

/**
 * The picture of a post's first photo or video: the 320-wide copy, which for a video is its
 * poster's; else the poster of a video; else the photo itself. A post with no finished media draws
 * its cell's flat color.
 */
function imageOf(post: PostView): PhotoCell['image'] {
  const first = post.media[0];
  if (first === undefined) {
    return { key: post.id, url: '', blurhash: null };
  }
  const { display } = first;
  const picture = display.thumb ?? (first.kind === 'video' ? display.poster : null) ?? display;
  return { key: picture.key, url: picture.url, blurhash: display.blurhash };
}

/**
 * C-MediaGrid's photo cell for a post: its first photo, or its video's poster, named by who posted
 * it or by the words on it, and a link to the post. A post of several slides and a video are marked.
 */
export function presentPostCell(cell: { post: PostView; href: Href }, t: TFunction): PhotoCell {
  const { post } = cell;
  const name = post.author.name ?? AT + post.author.handle;
  const first = post.media[0];
  const mark = first?.kind === 'video' ? 'video' : post.media.length > 1 ? 'slides' : null;
  return {
    kind: 'photo',
    id: post.id,
    image: imageOf(post),
    alt:
      first?.description ??
      (first?.kind === 'video'
        ? t('post:media.videoAlt', { name })
        : t('post:media.alt', { name })),
    href: cell.href,
    ...(mark === null ? {} : { mark }),
  };
}
