import { repostPost, shareOffice, unrepostPost } from '@citizenrun/shared/api';
import { useMemo } from 'react';

import { useOptimisticToggle } from '@/lib/optimistic';
import { repostCachePlaces, repostInvalidations } from '@/lib/optimistic-repost';

type RepostVars = { postId: string; note: string | null };
type UndoVars = { postId: string };

export type RepostMutations = {
  /** E-POST-07 through the optimistic helper with errorToast false; resolves on 200 or 201, rejects with the ApiError. */
  repost: (originalId: string, note: string | null) => Promise<void>;
  /** E-POST-08 through the optimistic helper with its toast and warning haptic on failure. */
  undo: (originalId: string) => void;
  /** E-POST-09; not optimistic (no viewer flag to flip); resolves on 200 or 201, rejects with the ApiError. */
  shareOffice: (officeId: string, note: string | null) => Promise<void>;
};

/** The repost, its undo and the office share. Each acts on an original's id, never a repost's. */
export function useRepostMutations(): RepostMutations {
  // The dialog shows a refusal inline, so the confirm path plays no toast.
  const repost = useOptimisticToggle<RepostVars>({
    mutationFn: ({ postId, note }) => repostPost(postId, { note }),
    action: () => 'repost',
    field: ({ postId }) => `post:${postId}:repost`,
    places: ({ postId }) => repostCachePlaces(postId, true),
    invalidate: () => repostInvalidations(),
    errorToast: false,
  });
  const undo = useOptimisticToggle<UndoVars>({
    mutationFn: ({ postId }) => unrepostPost(postId),
    action: () => 'unrepost',
    field: ({ postId }) => `post:${postId}:repost`,
    places: ({ postId }) => repostCachePlaces(postId, false),
    invalidate: () => repostInvalidations(),
  });
  const { toggleAsync: sendRepost } = repost;
  const { toggle: sendUndo } = undo;
  return useMemo<RepostMutations>(
    () => ({
      repost: async (originalId, note) => {
        await sendRepost({ postId: originalId, note });
      },
      undo: (originalId) => {
        sendUndo({ postId: originalId });
      },
      shareOffice: async (officeId, note) => {
        await shareOffice(officeId, { note });
      },
    }),
    [sendRepost, sendUndo],
  );
}
