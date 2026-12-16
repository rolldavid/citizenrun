import { ApiError } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { useHideFeedItem as useHideFeedItemMutation } from '@citizenrun/shared/api';
import { onlineManager, useQueryClient } from '@tanstack/react-query';
import { useCallback, useRef, useState } from 'react';

import type { FeedOrigin } from '@/lib/navigation';
import { feedQueryKey } from '@/lib/optimistic-feed';
import type { FeedInfiniteData } from '@/lib/optimistic-feed';

import { removeFeedItemsByKey } from './feed-pages';

export type HideResult = { ok: true } | { ok: false; code: ErrorCode };

/**
 * "Not interested" (E-FEED-03). Not optimistic: the item stays cached while the request is in
 * flight and leaves every page once the server answers. The server records the hide itself, so
 * nothing goes to the event tracker.
 */
export function useHideFeedItem(): {
  hide: (target: FeedOrigin) => Promise<HideResult>;
  pendingKeys: ReadonlySet<string>;
} {
  const client = useQueryClient();
  const { mutateAsync } = useHideFeedItemMutation({
    mutation: { networkMode: 'always', retry: false },
  });
  const inFlight = useRef(new Map<string, Promise<HideResult>>());
  const [pendingKeys, setPendingKeys] = useState<ReadonlySet<string>>(() => new Set());

  const hide = useCallback(
    (target: FeedOrigin): Promise<HideResult> => {
      if (!onlineManager.isOnline()) return Promise.resolve({ ok: false, code: 'internal' });
      const { snapshotId, position, itemKey } = target;
      const pending = inFlight.current.get(itemKey);
      if (pending !== undefined) {
        return pending;
      }
      const cache = client.getQueryCache();
      const query = cache.find({ queryKey: feedQueryKey() });
      const send = async (): Promise<HideResult> => {
        try {
          await mutateAsync({ data: { snapshotId, position, itemKey } });
          if (!query || cache.get(query.queryHash) !== query) return { ok: true };
          void query.cancel({ revert: true });
          client.setQueryData<FeedInfiniteData>(
            feedQueryKey(),
            (data) => data && removeFeedItemsByKey(data, itemKey),
          );
          return { ok: true };
        } catch (caught) {
          return { ok: false, code: caught instanceof ApiError ? caught.code : 'internal' };
        } finally {
          inFlight.current.delete(itemKey);
          setPendingKeys((keys) => {
            const next = new Set(keys);
            next.delete(itemKey);
            return next;
          });
        }
      };
      const promise = send();
      inFlight.current.set(itemKey, promise);
      setPendingKeys((keys) => new Set(keys).add(itemKey));
      return promise;
    },
    [client, mutateAsync],
  );

  return { hide, pendingKeys };
}
