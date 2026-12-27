import { useContext, useEffect, useState } from 'react';
import type { JSX } from 'react';

import type { PostData } from '@/features/post/view-models/post.types';
import { SharedThingBox } from '@/features/share';
import { sharedOf } from '@/lib/shared-of';
import { MediaCarousel } from '@/ui/components/media-carousel';
import { PostStateBlock } from '@/ui/components/post-state-block';
import { VideoPlayer } from '@/ui/components/video-player';
import { motion } from '@/ui/motion';
import { presentPostMedia } from '@/ui/present/post-card';

import { PostMediaTarget, PostWaitedContext } from './post-media-target';
import { usePostT } from './use-post-t';

/** How many of the post's later photos are fetched while the first is looked at. */
const AHEAD = 3;

/**
 * What stands in the post's box: its photos, its video, the card of what it shares, or the state
 * its author alone sees. The
 * video plays only while `active`: the screen is in front and nothing is open over it, so no two
 * players ever play. A post that failed offers the one way to try again.
 */
export function PostMedia({ data, active }: { data: PostData; active: boolean }): JSX.Element {
  const { t } = usePostT();
  const { post } = data.entry;
  const look = presentPostMedia(post, t);
  const shared = sharedOf(post);
  if (shared !== null && look.kind !== 'state')
    return <SharedThingBox shared={shared} testID="post.media" />;
  switch (look.kind) {
    case 'photos':
      return (
        <MediaCarousel
          items={look.items}
          prefetch={look.items.slice(1, 1 + AHEAD).map((item) => item.url)}
          testID="post.media"
        />
      );
    case 'video':
      return (
        <VideoPlayer
          poster={look.poster}
          source={look.source}
          durationMs={look.durationMs}
          active={active}
          autoplay={true}
          muted={data.muted}
          onToggleMute={data.onToggleMute}
          alt={look.alt}
          testID="post.media"
        />
      );
    case 'state': {
      const retry = look.state === 'failed' ? data.onRetryMedia : null;
      return (
        <PostStateBlock
          state={look.state}
          text={look.text}
          {...(retry === null ? {} : { onRetry: retry })}
          testID={look.state === 'processing' ? 'post.processing' : 'post.state'}
        />
      );
    }
  }
}

export type PostMediaBoxProps = {
  data: PostData;
  active: boolean;
  /** The key the post shares with the grid cells that open it; null on no route of a post. */
  heroKey: string | null;
  /** False while what the box stands in is still coming into place. Default true. */
  settled?: boolean;
};

/** True `wait` after `from` first holds, and from then on. */
function useAfter(from: boolean, wait: number): boolean {
  const [after, setAfter] = useState(false);
  useEffect(() => {
    if (!from) return undefined;
    const timer = setTimeout(() => {
      setAfter(true);
    }, wait);
    return () => {
      clearTimeout(timer);
    };
  }, [from, wait]);
  return after;
}

/**
 * The post's media as the place MO-grid-to-post lands: a live post's photos or video, standing in
 * the 4:5 box a grid cell's photo grows into. The box is ready once it stands where it stays and,
 * where the post took the place of its loading box, once its media has faded in. A video shows
 * its poster while a photo may still be flying to the box, and its player mounts once the photo
 * has landed and its copy has gone (D-177). A post that is not live shows its state in the box, and nothing lands there.
 */
export function PostMediaBox({
  data,
  active,
  heroKey,
  settled = true,
}: PostMediaBoxProps): JSX.Element {
  // A photo that grew into the box has landed the length of MO-grid-to-post after the box stood
  // where it stays, and its copy has left the box a fade later. The box cannot tell whether a
  // photo is on its way, so every box waits.
  const landed = useAfter(settled, motion.duration.gridToPost + motion.duration.fade);
  // The media fades in over its flat color when it is first drawn (MO-loading). Where the post
  // arrived after its loading box, a photo may be standing on that box: the box holds it until the
  // fade is over, so the photo never gives way to the flat color. A post that was there when its
  // screen was first drawn fades in under the photo's flight, and is ready at once.
  const waited = useContext(PostWaitedContext);
  const drawn = useAfter(waited, motion.duration.photoFade);
  const media = <PostMedia data={data} active={active && landed} />;
  if (data.state !== 'live') return media;
  return (
    <PostMediaTarget heroKey={heroKey} ready={settled && (drawn || !waited)}>
      {media}
    </PostMediaTarget>
  );
}
