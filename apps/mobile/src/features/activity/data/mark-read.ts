import { markNotificationsRead } from '@citizenrun/shared/api';
import { useQueryClient } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';

import { writeUnreadNotificationsToCache } from '@/features/system';
import { attempt } from '@/lib/view-models/query';

export const READ_BATCH = 50; // E-NOTIF-02: 1..50 ids a call

/**
 * Posts E-NOTIF-02 { ids } in batches of READ_BATCH and writes each answer's unread into Me. Resolves
 * the ids whose batch failed. The read rule is quiet: a failure shows nothing (D-435).
 */
export async function markNotificationsReadByIds(
  client: QueryClient,
  ids: readonly string[],
): Promise<readonly string[]> {
  const failed: string[] = [];
  for (let start = 0; start < ids.length; start += READ_BATCH) {
    const batch = ids.slice(start, start + READ_BATCH);
    const outcome = await attempt(() => markNotificationsRead({ ids: batch }));
    if (outcome.ok) {
      writeUnreadNotificationsToCache(client, outcome.value.unread);
    } else {
      failed.push(...batch);
    }
  }
  return failed;
}

export function useMarkRead(): { markIds: (ids: readonly string[]) => Promise<readonly string[]> } {
  const client = useQueryClient();
  const markIds = useCallback(
    (ids: readonly string[]) => markNotificationsReadByIds(client, ids),
    [client],
  );
  return useMemo(() => ({ markIds }), [markIds]);
}
