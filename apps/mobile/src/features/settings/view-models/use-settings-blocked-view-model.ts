import type { ErrorCode } from '@citizenrun/shared';
import { useEffect, useRef, useState } from 'react';

import { useUnblockUser } from '@/features/safety';
import { failureCode, useIsOnline, viewStateOf } from '@/lib/view-models/query';

import { useMyBlockPages } from '../data/blocked-queries';

import type { SettingsBlockedViewModel } from './settings-blocked.types';

type BlockedData = Extract<SettingsBlockedViewModel, { status: 'ready' }>['data'];

/** SCR-settings-blocked: the blocked accounts (E-USR-09) with Unblock (E-USR-08), not optimistic (R-047). */
export function useSettingsBlockedViewModel(): SettingsBlockedViewModel {
  const blocks = useMyBlockPages();
  const online = useIsOnline();
  const { unblock, pendingId } = useUnblockUser();
  const [errorCode, setErrorCode] = useState<ErrorCode | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const unblockRow = (userId: string): void => {
    // Offline is also the stale state; one row at a time
    if (!online || pendingId !== null) return;
    setErrorCode(null);
    void unblock(userId).then((outcome) => {
      // A success leaves the row to the refetch the unblock's invalidation starts
      if (outcome.ok || !mounted.current || outcome.failure.kind === 'aborted') return;
      setErrorCode(failureCode(outcome.failure));
    });
  };

  return viewStateOf<BlockedData>(
    [blocks.source],
    () => ({
      blocked: {
        items: blocks.items.map((view) => ({
          view,
          unblocking: pendingId === view.user.id,
          onUnblock: () => {
            unblockRow(view.user.id);
          },
        })),
        status: blocks.status,
        onEndReached: blocks.onEndReached,
        onRetryMore: blocks.onRetryMore,
      },
      errorCode,
    }),
    online,
  );
}
