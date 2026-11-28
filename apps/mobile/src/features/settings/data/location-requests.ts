import { useClearLocation as useClearLocationMutation } from '@citizenrun/shared/api';
import { useCallback } from 'react';

import { attempt } from '@/lib/view-models/query';
import type { Outcome } from '@/lib/view-models/query';

/** E-ME-14: forgets the districts. Never kept in the mutation cache (gcTime 0, reset once settled). */
export function useClearLocation(): () => Promise<Outcome<void>> {
  const { mutateAsync, reset } = useClearLocationMutation({
    mutation: { gcTime: 0, retry: false },
  });
  return useCallback(async () => {
    const outcome = await attempt(() => mutateAsync());
    reset();
    return outcome;
  }, [mutateAsync, reset]);
}
