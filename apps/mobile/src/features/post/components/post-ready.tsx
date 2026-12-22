import type { JSX } from 'react';

import type { PostViewModel } from '@/features/post/view-models/post.types';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';

import { PostPageBody } from './post-page-body';
import { PostDialog, PostPanesPage } from './post-panes';

type ReadyPost = Extract<PostViewModel, { status: 'ready' }>;

/**
 * The post once it has loaded: a page with the card above its comments on a phone and in the
 * medium shell, and two panes at expanded, in a dialog over the page it was opened from or as a
 * page of its own. The screen loads this module on demand (D-1058).
 */
export function PostReady({ vm, onBack }: { vm: ReadyPost; onBack: () => void }): JSX.Element {
  const layout = useBreakpoint();
  // The two panes are the expanded shell's. In the medium shell a post is a page in the column,
  // however it was opened.
  if (layout.breakpoint !== 'expanded') {
    return <PostPageBody vm={vm} onBack={onBack} />;
  }
  return vm.data.presentation === 'dialog' ? (
    <PostDialog vm={vm} />
  ) : (
    <PostPanesPage vm={vm} onBack={onBack} />
  );
}
