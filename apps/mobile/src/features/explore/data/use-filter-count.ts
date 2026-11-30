import type { OfficeListPage } from '@citizenrun/shared';
import { getListOfficesQueryKey, useListOffices } from '@citizenrun/shared/api';
import type { ListOfficesParams } from '@citizenrun/shared/api';
import { hashKey, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';

const COUNT_STALE_MS = 30_000;

/**
 * The filter sheet's count: E-EXP-01 with the pending filters and limit=1 (D-518). A change of the
 * filters cancels the earlier request, so an earlier count is never shown.
 */
export function useFilterCount(params: ListOfficesParams | null): {
  total: number | null;
  fetching: boolean;
} {
  const client = useQueryClient();
  const counted = params === null ? null : { ...params, limit: 1 };
  const query = useListOffices<OfficeListPage, Error>(counted ?? undefined, {
    query: { enabled: counted !== null, staleTime: COUNT_STALE_MS, retry: false },
  });
  const key = counted === null ? null : getListOfficesQueryKey(counted);
  const keyHash = key === null ? null : hashKey(key);
  const previous = useRef<{ key: readonly unknown[]; hash: string } | null>(null);
  useEffect(() => {
    const before = previous.current;
    previous.current = key === null || keyHash === null ? null : { key, hash: keyHash };
    if (before !== null && before.hash !== keyHash) {
      void client.cancelQueries({ queryKey: before.key, exact: true });
    }
    // A new array of the same key is the same request: only a change of its hash cancels.
  }, [client, key, keyHash]);
  const fetching = params !== null && query.isFetching;
  return {
    total: params === null || fetching ? null : (query.data?.total ?? null),
    fetching,
  };
}
