import { assertNever, formatDate } from '@citizenrun/shared';
import { useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { AuthScreen } from '@/features/auth';
import type { AuthNotice } from '@/features/auth';
import { errorText } from '@/features/onboarding/components/error-text';
import { localDateOf } from '@/features/onboarding/components/local-date';
import { STEP_NAMESPACES } from '@/features/onboarding/components/step-translation';
import type { OnboardingHandleViewModel } from '@/features/onboarding/view-models/handle.types';
import { useOnboardingHandleViewModel } from '@/features/onboarding/view-models/use-onboarding-handle-view-model';
import { head } from '@/platform/head';
import { HandleField } from '@/ui/components/handle-field';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

const HELPER: ViewStyle = { marginTop: space.x2 };

/** SCR-onboarding-handle: step 3 of sign-up. Claim a handle. */
export function OnboardingHandleScreenView({ vm }: { vm: OnboardingHandleViewModel }): JSX.Element {
  const { t, i18n } = useTranslation(STEP_NAMESPACES);
  // What is typed stays here until Continue; the view-model hears each change.
  const [value, setValue] = useState(vm.initialHandle ?? '');

  /** What the check found, in the field's own line. */
  const statusText = (): string | null => {
    switch (vm.check) {
      case 'idle':
        return null;
      case 'checking':
        return t('common:ui.handle.checking');
      case 'free':
        return t('onboarding:handle.freeNamed', { handle: value });
      case 'taken':
        return t('onboarding:handle.taken');
      case 'reserved':
        return t('onboarding:handle.reserved');
      case 'failed':
        return t('onboarding:handle.checkFailed');
      case 'invalid':
        switch (vm.invalidReason) {
          case 'too_short':
            return t('onboarding:handle.tooShort');
          case 'too_long':
            return t('onboarding:handle.tooLong');
          case 'characters':
            return t('onboarding:handle.characters');
          case 'dots':
            return t('onboarding:handle.dots');
          case 'no_letter':
            return t('onboarding:handle.noLetter');
          case 'not_allowed':
            return t('onboarding:handle.notAllowed');
          case null:
            return null;
          default:
            return assertNever(vm.invalidReason);
        }
      default:
        return assertNever(vm.check);
    }
  };

  const noticeOf = (): AuthNotice | null => {
    const { errorCode, changeAvailableAt } = vm.submit;
    if (errorCode === null) {
      return null;
    }
    if (errorCode === 'handle_change_too_soon' && changeAvailableAt !== null) {
      // The day a new handle may be picked, as the device's own calendar has it.
      const day = localDateOf(changeAvailableAt);
      if (day !== null) {
        return {
          text: t('errors:handle_change_too_soon', {
            date: formatDate(day, i18n.language, 'long'),
          }),
        };
      }
    }
    return { text: errorText(errorCode, t) };
  };

  const unchanged = vm.initialHandle !== null && value === vm.initialHandle;
  // A check that failed leaves the answer to the server.
  const canContinue = vm.check === 'free' || vm.check === 'failed' || unchanged;

  const sending = vm.submit.status === 'sending';

  // The keyboard's own key was pressed while the check still ran: a free handle is then sent as the
  // answer comes. Any other answer, and typing on, forget the press.
  const pressedEarly = useRef(false);
  const { check, offline, onContinue } = vm;
  useEffect(() => {
    if (!pressedEarly.current || check === 'checking') return;
    pressedEarly.current = false;
    if (check === 'free' && !sending && !offline) onContinue();
  }, [check, sending, offline, onContinue]);

  return (
    <AuthScreen
      step={3}
      onBack={vm.onBack}
      title={t('onboarding:handle.title')}
      body={t('onboarding:handle.body')}
      offline={vm.offline}
      notice={noticeOf()}
      controlTakesFocus={true}
      action={{
        label: canContinue ? t('onboarding:handle.continue') : t('onboarding:handle.needHandle'),
        onPress: vm.onContinue,
        disabled: !canContinue,
        busy: sending,
        testID: 'onboarding.handle-continue',
      }}
      testID="onboarding.handle"
    >
      <HandleField
        label={t('onboarding:handle.label')}
        value={value}
        onChangeText={(typed) => {
          pressedEarly.current = false;
          setValue(typed);
          vm.onChange(typed);
        }}
        check={vm.check === 'failed' ? 'invalid' : vm.check}
        statusText={statusText()}
        autoFocus={true}
        // The handle is all the step asks for, so the keyboard's own key sends it.
        onSubmit={() => {
          if (sending || offline) return;
          if (canContinue) onContinue();
          else pressedEarly.current = check === 'checking';
        }}
        testID="onboarding.handle-field"
      />
      <View style={HELPER}>
        <Text role="caption" tone="secondary">
          {t('onboarding:handle.helper')}
        </Text>
      </View>
    </AuthScreen>
  );
}

export function OnboardingHandleScreen(): JSX.Element {
  const { t } = useTranslation(['common', 'onboarding']);
  const vm = useOnboardingHandleViewModel();
  return (
    <>
      <head.Title>{t('common:documentTitle', { title: t('onboarding:handle.title') })}</head.Title>
      <OnboardingHandleScreenView vm={vm} />
    </>
  );
}
