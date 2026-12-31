import { useMemo, useState } from 'react';

import type { ChatsSeal } from '@/features/sealed';
import type { PrivateChats } from '@/lib/protected-chats';
import { storage } from '@/platform/storage';

/**
 * What the list of chats adds while a browser has not said what it keeps: one card, which stays away
 * for some days once it is closed. A private chat asks then, and the list no more.
 */
export function useKeepCard(state: PrivateChats): ChatsSeal | undefined {
  const [isClosed, setIsClosed] = useState(() => storage.get('privateChats.askedAt') !== null);
  return useMemo(() => {
    if (isClosed || state.status !== 'asking' || state.isWanted) return undefined;
    const onClose = (): void => {
      storage.set('privateChats.askedAt', new Date().toISOString());
      setIsClosed(true);
    };
    return {
      arriving: false,
      card: { kind: 'keep', onKeep: state.onKeep, onClose },
      sync: null,
      toast: null,
    };
  }, [state, isClosed]);
}
