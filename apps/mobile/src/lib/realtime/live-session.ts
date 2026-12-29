import type { QueryClient } from '@tanstack/react-query';

import { liveKeys } from './query-keys';

/**
 * The session a read or a pause belongs to: true until it ends. E-ME-01's query stands for it, since
 * a sign-out takes it out of the cache and the next session puts in another, also in the same turn.
 */
export function holdLive(client: QueryClient): () => boolean {
  const me = (): unknown => client.getQueryCache().find({ queryKey: liveKeys.me() });
  const held = me();
  return () => me() === held;
}
