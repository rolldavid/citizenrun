import { ZIP_TEXT_MAX, assertNever } from '@citizenrun/shared';
import { useRef, useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import type { TextInputInstance } from 'react-native';

import { AuthScreen, WholeWindow } from '@/features/auth';
import type { AuthAction, AuthNotice } from '@/features/auth';
import { errorText } from '@/features/onboarding/components/error-text';
import { territoryNameKey, zipMessageOf } from '@/features/onboarding/components/location-messages';
import { STEP_NAMESPACES } from '@/features/onboarding/components/step-translation';
import type { OnboardingLocationViewModel } from '@/features/onboarding/view-models/location.types';
import { useOnboardingLocationViewModel } from '@/features/onboarding/view-models/use-onboarding-location-view-model';
import { UnavailableInStateScreenView } from '@/features/system';
import { head } from '@/platform/head';
import { TextField } from '@/ui/components/text-field';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';

import { OnboardingRevealScreenView } from './onboarding-reveal-screen';

/**
 * SCR-onboarding-location: step 5 of sign-up. Find the person's districts from a ZIP code, or
 * skip. Where the app is not offered, that screen stands in place of the step, and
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
  const field = useRef<TextInputInstance>(null);
  // What is typed lives here and in the request, and nowhere else (INV-04).
  const [text, setText] = useState('');
  // Sent on as it stands, and no ZIP code.
  const [isInvalid, setInvalid] = useState(false);
  const notCovered = vm.result?.kind === 'notCoveredYet' ? vm.result : null;
  const skipping = vm.skipStatus === 'sending';
  const sending = vm.submit.status === 'sending';
  // On a phone a keyboard would cover the way past, so it waits to be asked for there.
  const typesFirst = breakpoint !== 'compact';

  const submit = (): void => {
    if (sending || skipping || vm.offline) return;
    const isZip = vm.onSubmitZip(text);
    setInvalid(!isZip);
    if (!isZip) field.current?.focus();
  };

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
      case 'need_street_address':
      case 'geocoder_unavailable':
      case 'generic':
        return { text: t('errors:generic') };
      // Said on the field.
      case 'address_not_found':
      case 'outside_us':
      case null:
        return vm.skipErrorCode === null ? null : { text: errorText(vm.skipErrorCode, t) };
      default:
        return assertNever(errorCode);
    }
  };

  const refusal = isInvalid ? 'common:ui.zip.invalid' : zipMessageOf(vm.submit.errorCode);
  const find: AuthAction = {
    label: t('onboarding:location.find'),
    onPress: submit,
    busy: sending,
    disabled: skipping,
    testID: 'onboarding.location-find',
  };
  const skip: AuthAction = {
    label: t('onboarding:location.skip'),
    onPress: vm.onSkip,
    busy: skipping,
    disabled: sending,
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
          ? find
          : {
              label: t('onboarding:location.continue'),
              onPress: vm.onContinueWithoutDistricts,
              testID: 'onboarding.location-continue',
            }
      }
      // A place we do not cover yet can be typed again; going on is the action there.
      quiet={notCovered === null ? [skip] : [find]}
      testID="onboarding.location"
    >
      <TextField
        kind="zip"
        label={t('common:ui.zip.label')}
        value={text}
        onChangeText={(typed) => {
          setText(typed);
          setInvalid(false);
          vm.onZipChange();
        }}
        maxLength={ZIP_TEXT_MAX}
        submitLabel="next"
        onSubmit={submit}
        staysOnSubmit={true}
        autoFocus={typesFirst}
        disabled={vm.offline || skipping}
        {...(refusal === null ? {} : { status: 'error' as const, statusText: t(refusal) })}
        ref={field}
        testID="onboarding.location-zip"
      />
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
