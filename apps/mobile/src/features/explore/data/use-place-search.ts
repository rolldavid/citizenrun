import type { GeoSuggestionsPage } from '@citizenrun/shared';
import { useSuggestPlaces as useSuggestPlacesMutation } from '@citizenrun/shared/api';
import { useCallback } from 'react';

import { attempt } from '@/lib/view-models/query';
import type { Outcome } from '@/lib/view-models/query';

/**
 * E-GEO-01 kind 'place'. The text travels in the body only; the mutation is reset once it settles and
 * has gcTime 0, so its variables are dropped at once.
 */
export function useSuggestPlaces(): (q: string) => Promise<Outcome<GeoSuggestionsPage>> {
  const { mutateAsync, reset } = useSuggestPlacesMutation({
    mutation: { gcTime: 0, retry: false },
  });
  return useCallback(
    async (q: string) => {
      const outcome = await attempt(() => mutateAsync({ data: { q, kind: 'place' } }));
      reset();
      return outcome;
    },
    [mutateAsync, reset],
  );
}
