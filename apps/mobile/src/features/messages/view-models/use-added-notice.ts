import { useCallback, useMemo, useState } from 'react';

import { storage } from '@/platform/storage';

import type { InboxReady } from './inbox.types';

/**
 * Whether the list says that discussions came to it from what the person follows. It says so once for
 * each time that happened, on this device, until it is closed. Null as long as it is not known who is
 * here: whose the kept instant is, is not known either.
 */
export function useAddedNotice(addedAt: string | null): InboxReady['added'] {
  const at = addedAt === null ? null : Date.parse(addedAt);
  const before = useMemo(() => (at === null ? null : storage.get('chats.addedSeen')), [at]);
  const [closed, setClosed] = useState<string | null>(null);
  const seen = closed ?? before;
  const onClose = useCallback(() => {
    if (at === null) return;
    const told = new Date(at).toISOString();
    storage.set('chats.addedSeen', told);
    setClosed(told);
  }, [at]);
  return at === null || (seen !== null && Date.parse(seen) >= at) ? null : { onClose };
}
