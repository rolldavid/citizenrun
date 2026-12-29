import type { Query, QueryClient, QueryKey } from '@tanstack/react-query';

import { oweWhole } from './page-reads-holder';

// First loads an event has to be read after.
const behind = new WeakSet<Query>();

/**
 * Only mounted queries refetch; the others are marked stale. An invalidation starts a refetch that is
 * under way again, but joins a first load, which may have been answered before the event: that one is
 * read once more when it is done.
 */
export function readAgain(client: QueryClient, queryKey: QueryKey): void {
  const loading = client.getQueryCache().findAll({
    queryKey,
    type: 'active',
    fetchStatus: 'fetching',
    predicate: (query) => query.state.data === undefined && !behind.has(query),
  });
  for (const query of loading) behind.add(query);
  void client.invalidateQueries({ queryKey, refetchType: 'active' }).then(() => {
    for (const query of loading) {
      behind.delete(query);
      // One that failed is read anew when it is tried again.
      if (query.state.data !== undefined) {
        // The code that saves pages may have come meanwhile, and does not know of the event.
        oweWhole(query);
        void client.invalidateQueries({
          queryKey: query.queryKey,
          exact: true,
          refetchType: 'active',
        });
      }
    }
  });
}

export function readAllAgain(client: QueryClient, queryKeys: readonly QueryKey[]): void {
  for (const queryKey of queryKeys) readAgain(client, queryKey);
}
