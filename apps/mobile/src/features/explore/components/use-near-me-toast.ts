import { useEffect, useRef } from 'react';

import { showToast } from '@/ui/components/toast';

import type { ExploreMap } from '../view-models/explore.types';

import { presentNearMeFailure } from './present-explore';
import { useExploreT } from './use-explore-t';

type NearMeFailure = ExploreMap['nearMe']['failure'];

/** Says why "Near me" failed, in a toast, once each time a failure arrives. */
export function useNearMeToast(failure: NearMeFailure): void {
  const { t } = useExploreT();
  const said = useRef<NearMeFailure>(null);

  useEffect(() => {
    if (failure !== null && failure !== said.current) {
      showToast({ kind: 'warning', text: presentNearMeFailure(failure, t) });
    }
    said.current = failure;
  }, [failure, t]);
}
