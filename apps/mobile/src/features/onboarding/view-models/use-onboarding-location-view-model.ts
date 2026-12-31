import { zipOf } from '@citizenrun/shared';
import type { ErrorCode, LocationResult, Me } from '@citizenrun/shared';
import { useEffect, useMemo, useRef, useState } from 'react';

import { stateUnavailableViewModel, writeMeToCache } from '@/features/system';
import { goBack, setRevealShowing } from '@/lib/navigation';
import { failureCode } from '@/lib/view-models/query';
import { queryClient } from '@/platform/query-client';

import { invalidateAfterLocationChange } from '../data/location-requests';
import { skipOnboardingStep } from '../data/onboarding-requests';
import { useRevealMapMeta } from '../data/use-reveal-map-meta';

import type { Territory } from './location-flow';
import type { OnboardingLocationViewModel } from './location.types';
import { buildDistrictReveal, revealMap } from './reveal.build';
import type { DistrictRevealViewModel } from './reveal.types';
import { goToNextStep } from './step-navigation';
import { useLocationFlow } from './use-location-flow';

/**
 * SCR-onboarding-location: step 5 of sign-up. A match ends sign-up; guard row 10 then leaves the
 * step. A match with an exact district shows SCR-onboarding-reveal first, and the reveal's flag keeps
 * the guard from leaving the step until "See them" is pressed.
 */
export function useOnboardingLocationViewModel(): OnboardingLocationViewModel {
  const [result, setResult] = useState<OnboardingLocationViewModel['result']>(null);
  const [skipStatus, setSkipStatus] = useState<OnboardingLocationViewModel['skipStatus']>('idle');
  const [skipErrorCode, setSkipErrorCode] = useState<ErrorCode | null>(null);
  // The account of a not_covered_yet answer or of a match the reveal shows, written only once the
  // notice has been read or the reveal left: a Me at 'done' in the cache makes the guard leave the
  // step at once.
  const heldMe = useRef<Me | null>(null);
  // SCR-onboarding-reveal, built from the E-ME-13 answer when it arrives and held in memory only. It
  // holds districts and counts, never a point; a reload lands on / and the reveal is not shown again.
  const [heldReveal, setHeldReveal] = useState<DistrictRevealViewModel | null>(null);
  const skipping = useRef(false);
  const meta = useRevealMapMeta(heldReveal !== null);

  // The flag never outlives the step.
  useEffect(
    () => () => {
      setRevealShowing(false);
    },
    [],
  );

  // "See them": works offline, as it sends nothing. A second press finds no held Me.
  const onDone = (): void => {
    const me = heldMe.current;
    if (me === null) return;
    heldMe.current = null;
    const client = queryClient.get();
    writeMeToCache(client, me);
    void invalidateAfterLocationChange(client);
    setRevealShowing(false);
  };

  // The map follows E-TILE-05; the rest of the reveal is fixed by the answer.
  const reveal = useMemo(
    () =>
      heldReveal === null
        ? null
        : { ...heldReveal, map: revealMap({ status: meta.status, data: meta.data }) },
    [heldReveal, meta.status, meta.data],
  );

  const onMatched = (answer: LocationResult): void => {
    if (answer.exactDistrictCount >= 1) {
      // The flag first, so the guard keeps the step while the reveal shows.
      setRevealShowing(true);
      heldMe.current = answer.me;
      setHeldReveal(buildDistrictReveal(answer, { status: 'loading', data: null }, onDone));
      return;
    }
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

  // The code travels in the request's body and is held nowhere (INV-04).
  const onSubmitZip = (text: string): boolean => {
    const zip = zipOf(text);
    if (zip === null) return false;
    if (!skipping.current) flow.onSubmitAddress(zip);
    return true;
  };

  const onZipChange = (): void => {
    flow.onQueryChange('');
  };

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
    submit: flow.submit,
    result: reveal === null ? result : { kind: 'reveal', reveal },
    skipStatus,
    skipErrorCode,
    offline: flow.offline,
    onZipChange,
    onSubmitZip,
    onSkip,
    onContinueWithoutDistricts,
    onBack,
  };
}
