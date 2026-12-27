import type { MapMeta } from '@citizenrun/shared';
import { useGetMapMeta } from '@citizenrun/shared/api';

export function useMapStyle(enabled: boolean) {
  const meta = useGetMapMeta<MapMeta, Error>({ query: { staleTime: 60_000, enabled } });
  return { data: enabled ? (meta.data ?? null) : null, status: meta.status };
}
