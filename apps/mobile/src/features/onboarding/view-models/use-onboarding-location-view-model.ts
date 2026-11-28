import type { ErrorCode, LocationResult, Me } from '@citizenrun/shared';
import { useRef, useState } from 'react';

import { stateUnavailableViewModel, writeMeToCache } from '@/features/system';
import { goBack } from '@/lib/navigation';
import { failureCode } from '@/lib/view-models/query';
import { queryClient } from '@/platform/query-client';

import { invalidateAfterLocationChange } from '../data/location-requests';
import { skipOnboardingStep } from '../data/onboarding-requests';

import type { Territory } from './location-flow';
import type { OnboardingLocationViewModel } from './location.types';
import { goToNextStep } from './step-navigation';
import { useLocationFlow } from './use-location-flow';

/** SCR-onboarding-location: step 5 of sign-up. A match ends sign-up; guard row 10 then leaves the step. */
export function useOnboardingLocationViewModel(): OnboardingLocationViewModel {
  const [result, setResult] = useState<OnboardingLocationViewModel['result']>(null);
  const [skipStatus, setSkipStatus] = useState<OnboardingLocationViewModel['skipStatus']>('idle');
  const [skipErrorCode, setSkipErrorCode] = useState<ErrorCode | null>(null);
  // The account of a not_covered_yet answer, written only once the notice has been read: a Me at
  // 'done' in the cache makes the guard leave the step at once.
  const heldMe = useRef<Me | null>(null);
  const skipping = useRef(false);

  const onMatched = (answer: LocationResult): void => {
    const client = queryClient.get();
    writeMeToCache(client, answer.me);
    void invalidateAfterLocationChange(client).then(() => {
      goToNextStep(answer.me);
    });
  };

  const onNotCoveredYet = (answer: LocationResult, territory: Territory): void => {
    heldMe.current = answer.me;
    setResult({ kind: 'notCoveredYet', territory });
  };

  const onStateUnavailable = (): void => {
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
  };

  const flow = useLocationFlow({ onMatched, onNotCoveredYet, onStateUnavailable });

  const onContinueWithoutDistricts = (): void => {
    const me = heldMe.current;
    if (me === null) return;
    heldMe.current = null;
    const client = queryClient.get();
    writeMeToCache(client, me);
    void invalidateAfterLocationChange(client);
    goToNextStep(me);
  };

  const onSkip = (): void => {
    if (flow.busy || flow.offline || skipping.current) return;
    skipping.current = true;
    setSkipStatus('sending');
    setSkipErrorCode(null);
    void skipOnboardingStep('location').then((outcome) => {
      skipping.current = false;
      setSkipStatus('idle');
      if (outcome.ok) {
        writeMeToCache(queryClient.get(), outcome.value);
        goToNextStep(outcome.value);
        return;
      }
      setSkipErrorCode(failureCode(outcome.failure));
    });
  };

  const onBack = (): void => {
    goBack('/onboarding/issues');
  };

  return {
    device: flow.device,
    suggestions: flow.suggestions,
    submit: flow.submit,
    result,
    skipStatus,
    skipErrorCode,
    offline: flow.offline,
    onUseDevice: flow.onUseDevice,
    onQueryChange: flow.onQueryChange,
    onSelectSuggestion: flow.onSelectSuggestion,
    onSubmitAddress: flow.onSubmitAddress,
    onOpenSettings: flow.onOpenSettings,
    onSkip,
    onContinueWithoutDistricts,
    onBack,
  };
}
