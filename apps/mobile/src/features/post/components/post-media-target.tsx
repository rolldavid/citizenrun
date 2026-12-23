import { createContext } from 'react';
import type { JSX, ReactNode } from 'react';

import { HeroTarget } from '@/ui/transition';

/**
 * True under a screen that drew the loading box before the post arrived: a photo that flew there
 * may be standing on that box when the post's own media takes its place.
 */
export const PostWaitedContext = createContext(false);

export type PostMediaTargetProps = {
  /** The key the post shares with the grid cells that open it; null on no route of a post. */
  heroKey: string | null;
  /** True once the box holds the post's own media, standing where it will stay. */
  ready: boolean;
  children: ReactNode;
};

/**
 * Where MO-grid-to-post lands: the post's 4:5 media box, on the page and in the dialog, and the
 * box that stands for it while the post loads. It is as large as what it holds and draws nothing
 * of its own.
 */
export function PostMediaTarget({ heroKey, ready, children }: PostMediaTargetProps): JSX.Element {
  return (
    <HeroTarget kind="gridToPost" heroKey={heroKey} ready={ready} testID="post.media-hero">
      {children}
    </HeroTarget>
  );
}
