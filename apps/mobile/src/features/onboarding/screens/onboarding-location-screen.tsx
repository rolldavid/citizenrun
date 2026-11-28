import type { JSX } from 'react';

import type { OnboardingLocationViewModel } from '@/features/onboarding/view-models/location.types';
import { useOnboardingLocationViewModel } from '@/features/onboarding/view-models/use-onboarding-location-view-model';
import { Screen } from '@/ui/components/screen';
import { Skeleton } from '@/ui/components/skeleton';

/** SCR-onboarding-location: step 5 of sign-up. A scaffold until the step is drawn. */
export function OnboardingLocationScreenView(_props: {
  vm: OnboardingLocationViewModel;
}): JSX.Element {
  return (
    <Screen testID="onboarding.location">
      <Skeleton shape="row" />
      <Skeleton shape="row" />
      <Skeleton shape="row" />
    </Screen>
  );
}

export function OnboardingLocationScreen(): JSX.Element {
  const vm = useOnboardingLocationViewModel();
  return <OnboardingLocationScreenView vm={vm} />;
}
