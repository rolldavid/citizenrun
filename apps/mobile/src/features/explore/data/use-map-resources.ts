import type { Coverage, MapMeta, OfficeType } from '@citizenrun/shared';
import { useGetCoverage, useGetMapMeta } from '@citizenrun/shared/api';
import { useCallback } from 'react';

import { useOfficeTypes } from './use-reference';

const META_STALE_MS = 60_000;
const COVERAGE_STALE_MS = 300_000;

export type MapResources = {
  meta: MapMeta | null;
  coverage: Coverage | null;
  officeTypes: readonly OfficeType[] | null;
  status: 'loading' | 'ready' | 'error';
  refetch: () => void;
};

/** What OfficeMap needs before it can mount: E-TILE-05, E-TILE-06 and E-REF-02. */
export function useMapResources(): MapResources {
  const meta = useGetMapMeta<MapMeta, Error>({ query: { staleTime: META_STALE_MS } });
  const coverage = useGetCoverage<Coverage, Error>({ query: { staleTime: COVERAGE_STALE_MS } });
  const officeTypes = useOfficeTypes();
  const { refetch: refetchMeta } = meta;
  const { refetch: refetchCoverage } = coverage;
  const { refetch: refetchTypes } = officeTypes;
  const refetch = useCallback(() => {
    void refetchMeta();
    void refetchCoverage();
    void refetchTypes();
  }, [refetchMeta, refetchCoverage, refetchTypes]);
  const queries = [meta, coverage, officeTypes];
  // A query that holds data counts as loaded, whatever a later refetch did.
  const status = queries.some((query) => query.data === undefined && query.isError)
    ? 'error'
    : queries.some((query) => query.data === undefined)
      ? 'loading'
      : 'ready';
  return {
    meta: meta.data ?? null,
    coverage: coverage.data ?? null,
    officeTypes: officeTypes.data ?? null,
    status,
    refetch,
  };
}
