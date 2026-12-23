import type { JSX } from 'react';

import type { PostViewModel } from '@/features/post/view-models/post.types';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';

import { PostPageBody } from './post-page-body';
import { PostPanesPage } from './post-panes';

type ReadyPost = Extract<PostViewModel, { status: 'ready' }>;

/**
 * The post once it has loaded, as a page: its card above its comments on a phone and in the medium
 * shell, and two panes at expanded. The post drawn over the page it was opened from is the
 * screen's own dialog, which holds `PostDialogPanes`. The screen loads this module on demand
 * (D-1058).
 */
export function PostReady({
  vm,
  onBack,
  heroKey,
}: {
  vm: ReadyPost;
  onBack: () => void;
  /** The key the post shares with the grid cells that open it; null on no route of a post. */
  heroKey: string | null;
}): JSX.Element {
  const layout = useBreakpoint();
  // The two panes are the expanded shell's. In the medium shell a post is a page in the column,
  // however it was opened.
  if (layout.breakpoint !== 'expanded') {
    return <PostPageBody vm={vm} onBack={onBack} heroKey={heroKey} />;
  }
  return <PostPanesPage vm={vm} onBack={onBack} heroKey={heroKey} />;
}

export { isDialogOpen } from './post-menus';
export { PostDialogPanes } from './post-panes';
