import type { TFunction } from '@citizenrun/shared';
import { useEffect, useRef, useState } from 'react';

import type { PostStudio } from '@/features/post/view-models/create.types';
import { hideToast, showToast } from '@/ui/components/toast';

const UNDO_TOAST = 'post.undo-toast';
const NOTICE_TOAST = 'post.notice-toast';

/** Says what was taken away, with the way back, and what was refused. */
export function useStudioToasts(studio: PostStudio, t: TFunction): void {
  const latest = useRef(studio);
  useEffect(() => {
    latest.current = studio;
  });

  // How many slides the last choice brought: what is told when not all of them had room.
  const count = studio.slides.length;
  const [seen, setSeen] = useState({ count, added: count });
  if (seen.count !== count) setSeen({ count, added: Math.max(count - seen.count, 0) });
  const { added } = seen;

  const removed = studio.undo?.id ?? null;
  const kind = studio.undo?.kind ?? null;
  useEffect(() => {
    if (removed === null) return undefined;
    showToast({
      kind: 'success',
      text: kind === 'sticker' ? t('post:studio.stickerRemoved') : t('post:studio.textRemoved'),
      action: {
        label: t('common:undo'),
        onPress: () => {
          latest.current.undo?.onUndo();
        },
        testID: 'post.undo',
      },
      onGone: () => {
        latest.current.onDismissUndo();
      },
      testID: UNDO_TOAST,
    });
    return () => {
      hideToast(UNDO_TOAST);
    };
  }, [kind, removed, t]);

  const { notice } = studio;
  useEffect(() => {
    // An empty slide is told of beside the tools, where it stays until it is put right.
    if (notice === null || notice === 'emptySlide') return undefined;
    showToast({
      kind: 'info',
      text:
        notice === 'slideLimit'
          ? t('post:studio.slideLimit', { n: added })
          : notice === 'textFull'
            ? t('post:studio.textFull')
            : t('post:studio.linesFull'),
      onGone: () => {
        latest.current.onDismissNotice();
      },
      testID: NOTICE_TOAST,
    });
    return () => {
      hideToast(NOTICE_TOAST);
    };
  }, [added, notice, t]);
}
