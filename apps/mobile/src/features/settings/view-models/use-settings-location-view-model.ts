import type { LocationResult } from '@citizenrun/shared';
import { useRef, useState } from 'react';

import { invalidateAfterLocationChange, useLocationFlow } from '@/features/onboarding';
import { stateUnavailableViewModel, useMe, writeMeToCache } from '@/features/system';
import { useIsOnline, viewStateOf } from '@/lib/view-models/query';
import { queryClient } from '@/platform/query-client';

import { useClearLocation } from '../data/location-requests';

import type { SettingsLocationViewModel } from './settings-location.types';

type LocationData = Extract<SettingsLocationViewModel, { status: 'ready' }>['data'];

/** SCR-settings-location: set, change or remove the place the feed and Explore start from. */
export function useSettingsLocationViewModel(): SettingsLocationViewModel {
  const { me, source } = useMe();
  const online = useIsOnline();
  const clearLocation = useClearLocation();
  const [result, setResult] = useState<LocationData['result']>(null);
  const [removeStatus, setRemoveStatus] = useState<LocationData['removeStatus']>('idle');
  const removing = useRef(false);

  const onMatched = (answer: LocationResult): void => {
    const client = queryClient.get();
    writeMeToCache(client, answer.me);
    void invalidateAfterLocationChange(client);
    setResult({ kind: 'saved', districts: answer.districts, officeCount: answer.officeCount });
    setRemoveStatus('idle');
  };

  const flow = useLocationFlow({
    onMatched,
    onNotCoveredYet: (answer, territory) => {
      // The server has deleted the districts
      const client = queryClient.get();
      writeMeToCache(client, answer.me);
      void invalidateAfterLocationChange(client);
      setResult({ kind: 'notCoveredYet', territory });
      setRemoveStatus('idle');
    },
    onStateUnavailable: () => {
      setResult({
        kind: 'stateUnavailable',
        view: stateUnavailableViewModel({
          stateCode: null,
          signedIn: true,
          onBack: () => {
            setResult(null);
          },
        }),
      });
      setRemoveStatus('idle');
    },
  });

  // A new location request starts over from 'idle'
  const reset = (): void => {
    if (!online || flow.busy || removing.current) return;
    if (removeStatus !== 'idle') setRemoveStatus('idle');
  };

  const onRemove = (): void => {
    if (!online || flow.busy || removing.current) return;
    removing.current = true;
    setRemoveStatus('sending');
    void clearLocation().then((outcome) => {
      removing.current = false;
      if (outcome.ok) {
        setResult(null);
        setRemoveStatus('removed');
        void invalidateAfterLocationChange(queryClient.get());
      } else {
        setRemoveStatus('idle');
        const failure = outcome.failure;
        if (failure.kind === 'api' && failure.code === 'rate_limited') {
          flow.setSubmitError('rate_limited', failure.retryAfterSeconds);
        } else {
          flow.setSubmitError('generic', null);
        }
      }
    });
  };

  const view = viewStateOf<LocationData | null>(
    [source],
    () =>
      me === null
        ? null
        : {
            device: flow.device,
            suggestions: flow.suggestions,
            submit: flow.submit,
            location: me.location,
            result,
            removeStatus,
            onUseDevice: () => {
              reset();
              flow.onUseDevice();
            },
            onQueryChange: flow.onQueryChange,
            onSelectSuggestion: (id) => {
              reset();
              flow.onSelectSuggestion(id);
            },
            onSubmitAddress: (text) => {
              reset();
              flow.onSubmitAddress(text);
            },
            onOpenSettings: flow.onOpenSettings,
            onRemove,
          },
    online,
  );
  if (view.status !== 'ready') {
    return view;
  }
  if (view.data === null) {
    return { status: 'loading' };
  }
  return { ...view, data: view.data };
}
