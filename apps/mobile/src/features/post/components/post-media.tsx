import type { JSX } from 'react';

import type { PostData } from '@/features/post/view-models/post.types';
import { MediaCarousel } from '@/ui/components/media-carousel';
import { PostStateBlock } from '@/ui/components/post-state-block';
import { VideoPlayer } from '@/ui/components/video-player';
import { presentPostMedia } from '@/ui/present/post-card';

import { usePostT } from './use-post-t';

/** How many of the post's later photos are fetched while the first is looked at. */
const AHEAD = 3;

/**
 * What stands in the post's box: its photos, its video, or the state its author alone sees. The
 * video plays only while `active`: the screen is in front and nothing is open over it, so no two
 * players ever play. A post that failed offers the one way to try again.
 */
export function PostMedia({ data, active }: { data: PostData; active: boolean }): JSX.Element {
  const { t } = usePostT();
  const look = presentPostMedia(data.entry.post, t);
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
