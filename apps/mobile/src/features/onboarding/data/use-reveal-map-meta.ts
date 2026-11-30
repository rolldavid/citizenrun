import type { MapMeta } from '@citizenrun/shared';
import { useGetMapMeta } from '@citizenrun/shared/api';

const META_STALE_MS = 60_000;

/** E-TILE-05 for the district reveal, under Explore's key so the two share the cache. */
export function useRevealMapMeta(enabled: boolean): {
  status: 'loading' | 'ready' | 'error';
  data: MapMeta | null;
} {
  const meta = useGetMapMeta<MapMeta, Error>({ query: { enabled, staleTime: META_STALE_MS } });
  // A query that holds data counts as loaded, whatever a later refetch did.
  if (meta.data !== undefined) return { status: 'ready', data: meta.data };
  return { status: meta.isError ? 'error' : 'loading', data: null };
}
