import type { LocationResult } from '@citizenrun/shared';
import { getGetMeQueryKey, useSetLocation } from '@citizenrun/shared/api';
import { onlineManager, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

import { location } from '@/platform/location';

import { runFeedLocationFlow } from './feed-location-flow';
import type { FeedLocationOutcome } from './feed-location-flow';

/**
 * A prompt card's device location: PM-location's sequence, then E-ME-13. The mutation keeps no
 * variables once it settles: gcTime 0, then reset (INV-04).
 */
export function useFeedLocation(): {
  run: (onStatus: (s: 'asking' | 'locating') => void) => Promise<FeedLocationOutcome>;
  supported: boolean;
} {
  const client = useQueryClient();
  const { mutateAsync, reset } = useSetLocation({
    mutation: { gcTime: 0, retry: false, networkMode: 'always' },
  });

  const run = useCallback(
    async (onStatus: (s: 'asking' | 'locating') => void): Promise<FeedLocationOutcome> => {
      if (!onlineManager.isOnline()) return { kind: 'failure', failure: 'failed' };
      const setLocation = async (body: {
        lat: number;
        lng: number;
        precision: 'exact' | 'approx';
      }): Promise<LocationResult> => {
        // A permission prompt may outlive the connection. Never pause or replay coordinates.
        if (!onlineManager.isOnline()) throw new Error('offline');
        try {
          return await mutateAsync({ data: body });
        } finally {
          reset();
        }
      };
      const outcome = await runFeedLocationFlow({ location, setLocation }, onStatus);
      if (outcome.kind === 'saved' || outcome.kind === 'notCovered') {
        // The rail's foot reads Me.location.
        client.setQueryData(getGetMeQueryKey(), outcome.result.me);
      }
      return outcome;
    },
    [client, mutateAsync, reset],
  );

  return { run, supported: location.supported };
}
