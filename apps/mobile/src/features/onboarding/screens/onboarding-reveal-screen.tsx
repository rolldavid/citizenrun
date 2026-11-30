import type { JSX } from 'react';

import { Screen } from '@/ui/components/screen';
import { Skeleton } from '@/ui/components/skeleton';

import type { DistrictRevealViewModel } from '../view-models/reveal.types';

/** SCR-onboarding-reveal: drawn by SCR-onboarding-location in place of its content; no route of its own. */
export function OnboardingRevealScreenView(props: { vm: DistrictRevealViewModel }): JSX.Element {
  return (
    <Screen testID="onboarding.reveal">
      <Skeleton shape="row" />
      <Skeleton shape="row" />
      <Skeleton shape="row" />
    </Screen>
  );
}
