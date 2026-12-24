import { useEffect, useState } from 'react';
import type { JSX } from 'react';

import type { PostViewModel } from '@/features/post/view-models/post.types';
import { Dialog } from '@/ui/components/dialog';
import { motion } from '@/ui/motion';
import { useHeroBack } from '@/ui/transition';

import { PostPanesLoading } from './post-loading';
import type { PostReadyParts } from './post-ready-loader';
import { useGuardedClose } from './use-guarded-close';
import { usePostT } from './use-post-t';

export type PostOverPageProps = {
  /** The post, or the wait for it: no other state is drawn over a page. */
  vm: Extract<PostViewModel, { status: 'loading' | 'ready' }>;
  /** The key the post shares with the grid cells that open it; null on no route of a post. */
  heroKey: string | null;
  /** What draws a loaded post, once its code has arrived. */
  parts: PostReadyParts | null;
  /** The way out while the post is not known yet. */
  onLeave: () => void;
};

/**
 * True once the dialog has come in: the length of its fade (MO-sheet) after it is first drawn. It
 * eases out, so by then it stands within a fraction of a point of where it stays. The time is
 * counted on a timer and never on the frames the page draws: while a browser holds the page for a
 * View Transition it draws none, and the box would wait for the whole of the transition's wait.
 */
function useCameIn(): boolean {
  const [cameIn, setCameIn] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => {
      setCameIn(true);
    }, motion.duration.fade);
    return () => {
      clearTimeout(timer);
    };
  }, []);
  return cameIn;
}

/**
 * The post over the page it was opened from, at expanded: one large dialog named by the screen's
 * title, from the moment the route arrives. It holds the two panes' loading blocks, then the two
 * panes, and stays the same dialog through the change: a photo that grew from a grid into the
 * loading box is standing on the post's own media when it arrives (MO-grid-to-post). Closing it
 * goes back, after the photo has been sent back to its cell where a transition opened the post;
 * while a question stands over the dialog, the dialog stays.
 */
export function PostOverPage({ vm, heroKey, parts, onLeave }: PostOverPageProps): JSX.Element {
  const { t } = usePostT();
  const data = vm.status === 'ready' ? vm.data : null;
  const close = useHeroBack(heroKey, data === null ? onLeave : data.onClose) ?? onLeave;
  const held = data !== null && parts !== null && parts.isDialogOpen(data);
  const onClose = useGuardedClose(held, close);
  // The box is where it will stay only once the dialog has stopped growing.
  const cameIn = useCameIn();
  return (
    <Dialog open={true} size="media" title={t('post:title')} onClose={onClose} testID="post.dialog">
      {vm.status === 'ready' && parts !== null ? (
        <parts.PostDialogPanes vm={vm} heroKey={heroKey} settled={cameIn} />
      ) : (
        <PostPanesLoading form="dialog" heroKey={heroKey} settled={cameIn} />
      )}
    </Dialog>
  );
}
