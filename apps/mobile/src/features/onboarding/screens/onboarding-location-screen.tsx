import { assertNever } from '@citizenrun/shared';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { errorText } from '@/features/onboarding/components/error-text';
import { territoryNameKey } from '@/features/onboarding/components/location-messages';
import type { StepNotice } from '@/features/onboarding/components/step-footer';
import { StepFrame } from '@/features/onboarding/components/step-frame';
import { STEP_NAMESPACES } from '@/features/onboarding/components/step-translation';
import { useTight } from '@/features/onboarding/components/use-tight';
import type { OnboardingLocationViewModel } from '@/features/onboarding/view-models/location.types';
import { useOnboardingLocationViewModel } from '@/features/onboarding/view-models/use-onboarding-location-view-model';
import { UnavailableInStateScreenView } from '@/features/system';
import { head } from '@/platform/head';
import { EmptyChair } from '@/ui/components/empty-chair';
import type { StickyFooterProps } from '@/ui/components/sticky-footer';
import { space } from '@/ui/tokens';

import { LocationControlsView } from './location-controls-view';
import { OnboardingRevealScreenView } from './onboarding-reveal-screen';

// The chair stands at the column's left edge, over the step's control.
const CHAIR: ViewStyle = { alignItems: 'flex-start', marginBottom: space.x6 };

const CONTROL_IDS = {
  device: 'onboarding.location-device',
  address: 'onboarding.location-address',
  find: 'onboarding.location-find',
  settings: 'onboarding.location-settings',
  retry: 'onboarding.location-retry',
} as const;

/**
 * SCR-onboarding-location: step 5 of sign-up. Find the person's districts from the device or a
 * typed address, or skip. Where the app is not offered, that screen stands in place of the step,
 * and once the districts are found the reveal does.
 */
export function OnboardingLocationScreenView({
  vm,
}: {
  vm: OnboardingLocationViewModel;
}): JSX.Element {
  const { t } = useTranslation(STEP_NAMESPACES);
  const tight = useTight();

  if (vm.result?.kind === 'stateUnavailable') {
    return <UnavailableInStateScreenView vm={vm.result.view} />;
  }
  if (vm.result?.kind === 'reveal') {
    // The districts were found: the reveal stands in place of the whole step.
    return <OnboardingRevealScreenView vm={vm.result.reveal} />;
  }
  const notCovered = vm.result?.kind === 'notCoveredYet' ? vm.result : null;
  const skipping = vm.skipStatus === 'sending';
  const running = vm.device.status !== 'idle' || vm.submit.status === 'sending';

  /** What is said above the footer: one sentence at a time. */
  const noticeOf = (): StepNotice | null => {
    if (notCovered !== null) {
      return {
        kind: 'info',
        text: t('onboarding:location.notCovered', {
          territory: t(territoryNameKey(notCovered.territory)),
        }),
      };
    }
    const { errorCode } = vm.submit;
    switch (errorCode) {
      case 'age_signal_required':
        return { kind: 'info', text: t('errors:age_signal_required') };
      // The sentence of a limit names no number, so the wait is not worded.
      case 'rate_limited':
        return { text: t('errors:rate_limited') };
      case 'generic':
        return { text: t('errors:generic') };
      // Said on the field.
      case 'need_street_address':
      case 'address_not_found':
      case 'outside_us':
      case 'geocoder_unavailable':
      case null:
        return vm.skipErrorCode === null ? null : { text: errorText(vm.skipErrorCode, t) };
      default:
        return assertNever(errorCode);
    }
  };

  // The step's main action is in its content, so the footer holds the quiet way past it. The bar
  // hands its quiet button whatever it is given: the button waits while the skip is saved, and
  // takes no press while another request runs or there is no connection.
  const skip = {
    variant: 'quiet' as const,
    label: vm.offline ? t('common:states.offlineAction') : t('onboarding:location.skip'),
    onPress: vm.onSkip,
    busy: skipping,
    disabled: vm.offline || (running && !skipping),
    testID: 'onboarding.location-skip',
  };
  const footer: StickyFooterProps =
    notCovered === null
      ? { secondary: skip }
      : {
          primary: {
            label: t('onboarding:location.continue'),
            onPress: vm.onContinueWithoutDistricts,
            testID: 'onboarding.location-continue',
          },
        };

  return (
    <StepFrame
      step={5}
      onBack={vm.onBack}
      title={t('onboarding:location.title')}
      helper={t('onboarding:location.body')}
      offline={vm.offline}
      notice={noticeOf()}
      footer={footer}
      testID="onboarding.location"
    >
      {tight ? null : (
        <View style={CHAIR}>
          <EmptyChair />
        </View>
      )}
      <LocationControlsView flow={vm} disabled={vm.offline || skipping} testIDs={CONTROL_IDS} />
    </StepFrame>
  );
}

export function OnboardingLocationScreen(): JSX.Element {
  const { t } = useTranslation(['common', 'onboarding']);
  const vm = useOnboardingLocationViewModel();
  return (
    <>
      <head.Title>
        {t('common:documentTitle', { title: t('onboarding:location.title') })}
      </head.Title>
      <OnboardingLocationScreenView vm={vm} />
    </>
  );
}
