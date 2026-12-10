import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useIsOnline } from '@/lib/view-models/query';
import type { Outcome } from '@/lib/view-models/query';

import { unblockUser } from './block-requests';

/**
 * Unblock (E-USR-08), one request at a time: a call while one is in flight is refused with an
 * `aborted` failure and sends nothing, and so is a call while offline, with a `network` failure.
 * After an unblock every cached query is marked stale, as after a block.
 */
export function useUnblockUser(): {
  unblock: (userId: string) => Promise<Outcome<void>>;
  pendingId: string | null;
} {
  const client = useQueryClient();
  const online = useIsOnline();
  const [pendingId, setPendingId] = useState<string | null>(null);
  const busy = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const unblock = useCallback(
    async (userId: string): Promise<Outcome<void>> => {
      if (busy.current) return { ok: false, failure: { kind: 'aborted' } };
      if (!online) return { ok: false, failure: { kind: 'network' } };
      busy.current = true;
      setPendingId(userId);
      try {
        const outcome = await unblockUser(userId);
        if (outcome.ok) {
          void client.invalidateQueries();
        }
        return outcome;
      } finally {
        busy.current = false;
        if (mounted.current) setPendingId(null);
      }
    },
    [client, online],
  );

  return { unblock, pendingId };
}
