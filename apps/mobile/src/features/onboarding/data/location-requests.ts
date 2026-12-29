import { MeSchema } from '@citizenrun/shared';
import type { GeoSuggestionsPage, LocationResult, Me } from '@citizenrun/shared';
import {
  getGetMeQueryKey,
  getGetMyDistrictsQueryKey,
  getListOfficesInfiniteQueryKey,
  getListOfficesQueryKey,
  useRecordAgeSignal,
  useSetLocation as useSetLocationMutation,
  useSuggestPlaces,
} from '@citizenrun/shared/api';
import type { QueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

import { attempt } from '@/lib/view-models/query';
import type { Outcome } from '@/lib/view-models/query';
import { restartFeed } from '@/lib/optimistic-feed';

// INV-04: a point or a typed address travels in the request body only. Each mutation is reset once it
// settles and has gcTime 0, so the mutation cache drops its variables at once; no query key holds them.

export type SetLocationBody =
  { lat: number; lng: number; precision: 'exact' | 'approx' } | { address: string };

/** E-GEO-01 kind 'address'; the text travels in the body only. */
export function useSuggestAddresses(): (q: string) => Promise<Outcome<GeoSuggestionsPage>> {
  const { mutateAsync, reset } = useSuggestPlaces({ mutation: { gcTime: 0, retry: false } });
  return useCallback(
    async (q: string) => {
      const outcome = await attempt(() => mutateAsync({ data: { q, kind: 'address' } }));
      reset();
      return outcome;
    },
    [mutateAsync, reset],
  );
}

/** E-ME-13. */
export function useSetLocation(): (body: SetLocationBody) => Promise<Outcome<LocationResult>> {
  const { mutateAsync, reset } = useSetLocationMutation({ mutation: { gcTime: 0, retry: false } });
  return useCallback(
    async (body: SetLocationBody) => {
      const outcome = await attempt(() => mutateAsync({ data: body }));
      reset();
      return outcome;
    },
    [mutateAsync, reset],
  );
}

/** E-ME-12 with an adult store signal; the location flow's retry after age_signal_required (D-569 item 5). */
export function useRecordAdultSignal(): (
  sourceTier: 'confirmed' | 'declared',
) => Promise<Outcome<Me>> {
  const { mutateAsync } = useRecordAgeSignal({ mutation: { retry: false } });
  return useCallback(
    async (sourceTier: 'confirmed' | 'declared') => {
      const outcome = await attempt(() => mutateAsync({ data: { result: 'adult', sourceTier } }));
      if (!outcome.ok) {
        return outcome;
      }
      // An adult signal answers the account; anything else is not an answer this call can use.
      const parsed = MeSchema.safeParse(outcome.value);
      return parsed.success
        ? { ok: true, value: parsed.data }
        : { ok: false, failure: { kind: 'network' } };
    },
    [mutateAsync],
  );
}

/**
 * After a location change: refetch Me, every cached office list (E-EXP-01, query and infinite) and
 * the viewer's districts (E-ME-18), which the map keeps with no stale time. The feed made from the
 * old districts starts over.
 */
export async function invalidateAfterLocationChange(client: QueryClient): Promise<void> {
  restartFeed(client);
  await Promise.all([
    client.invalidateQueries({ queryKey: getGetMeQueryKey() }),
    client.invalidateQueries({ queryKey: getGetMyDistrictsQueryKey() }),
    client.invalidateQueries({ queryKey: getListOfficesInfiniteQueryKey() }),
    client.invalidateQueries({ queryKey: getListOfficesQueryKey() }),
  ]);
}
