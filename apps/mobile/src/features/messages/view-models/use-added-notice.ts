import { useCallback, useState } from 'react';

import { storage } from '@/platform/storage';

import type { InboxReady } from './inbox.types';

/**
 * Whether the list says that discussions came to it from what the person follows. It says so once for
 * each time that happened, on this device, until it is closed.
 */
export function useAddedNotice(addedAt: string | null): InboxReady['added'] {
  const [seen, setSeen] = useState(() => storage.get('chats.addedSeen'));
  const at = addedAt === null ? null : Date.parse(addedAt);
  const onClose = useCallback(() => {
    if (at === null) return;
    const told = new Date(at).toISOString();
    storage.set('chats.addedSeen', told);
    setSeen(told);
  }, [at]);
  return at === null || (seen !== null && Date.parse(seen) >= at) ? null : { onClose };
}
