import { assertNever } from '@citizenrun/shared';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { AuthScreen, WholeWindow } from '@/features/auth';
import type { AuthAction, AuthNotice } from '@/features/auth';
import { errorText } from '@/features/onboarding/components/error-text';
import { territoryNameKey } from '@/features/onboarding/components/location-messages';
import { STEP_NAMESPACES } from '@/features/onboarding/components/step-translation';
import type { OnboardingLocationViewModel } from '@/features/onboarding/view-models/location.types';
import { useOnboardingLocationViewModel } from '@/features/onboarding/view-models/use-onboarding-location-view-model';
import { UnavailableInStateScreenView } from '@/features/system';
import { head } from '@/platform/head';
import { Button } from '@/ui/components/button';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';

import { LocationOr, useLocationControls } from './location-controls-view';
import { OnboardingRevealScreenView } from './onboarding-reveal-screen';

const CONTROL_IDS = {
  device: 'onboarding.location-device',
  address: 'onboarding.location-address',
  find: 'onboarding.location-find',
  settings: 'onboarding.location-settings',
  retry: 'onboarding.location-retry',
} as const;

/**
 * SCR-onboarding-location: step 5 of sign-up. Find the person's districts from a typed address or
 * the device, or skip. Where the app is not offered, that screen stands in place of the step, and
 * once the districts are found the reveal does.
 */
export function OnboardingLocationScreenView({
  vm,
}: {
  vm: OnboardingLocationViewModel;
}): JSX.Element {
  if (vm.result?.kind === 'stateUnavailable') {
    return (
      <WholeWindow>
        <UnavailableInStateScreenView vm={vm.result.view} />
      </WholeWindow>
    );
  }
  if (vm.result?.kind === 'reveal') {
    // The districts were found: the reveal stands in place of the whole step.
    return <OnboardingRevealScreenView vm={vm.result.reveal} />;
  }
  return <LocationStep vm={vm} />;
}

function LocationStep({ vm }: { vm: OnboardingLocationViewModel }): JSX.Element {
  const { t } = useTranslation(STEP_NAMESPACES);
  const { breakpoint } = useBreakpoint();
  const notCovered = vm.result?.kind === 'notCoveredYet' ? vm.result : null;
  const skipping = vm.skipStatus === 'sending';
  const running = vm.device.status !== 'idle' || vm.submit.status === 'sending';
  // On a phone a keyboard would cover the other ways on, so it waits to be asked for there.
  const typesFirst = breakpoint !== 'compact';
  const { field, device, find } = useLocationControls(
    { flow: vm, disabled: vm.offline || skipping, testIDs: CONTROL_IDS },
    typesFirst,
  );

  /** What is said above the action: one sentence at a time. */
  const noticeOf = (): AuthNotice | null => {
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

  const findAction: AuthAction = {
    label: t('onboarding:location.find'),
    ...find,
    testID: CONTROL_IDS.find,
  };
  const skip: AuthAction = {
    label: t('onboarding:location.skip'),
    onPress: vm.onSkip,
    busy: skipping,
    disabled: running && !skipping,
    testID: 'onboarding.location-skip',
  };

  return (
    <AuthScreen
      step={5}
      onBack={vm.onBack}
      title={t('onboarding:location.title')}
      body={t('onboarding:location.body')}
      offline={vm.offline}
      notice={noticeOf()}
      controlTakesFocus={typesFirst}
      action={
        notCovered === null
          ? findAction
          : {
              label: t('onboarding:location.continue'),
              onPress: vm.onContinueWithoutDistricts,
              testID: 'onboarding.location-continue',
            }
      }
      otherWay={
        device === null || notCovered !== null ? null : (
          <>
            <LocationOr />
            <Button
              variant="secondary"
              size="lg"
              icon="near"
              label={t('onboarding:location.useDevice')}
              onPress={device.onPress}
              busy={device.busy}
              disabled={device.disabled}
              fullWidth={true}
              testID={CONTROL_IDS.device}
            />
            {device.notice}
          </>
        )
      }
      // A place we do not cover yet can be typed again; going on is the action there.
      quiet={notCovered === null ? [skip] : [findAction]}
      testID="onboarding.location"
    >
      {field}
    </AuthScreen>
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
