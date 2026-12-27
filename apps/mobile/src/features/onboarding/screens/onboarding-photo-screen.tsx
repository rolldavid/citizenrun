import { assertNever } from '@citizenrun/shared';
import { useRef } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import type { ViewInstance } from 'react-native';

import { AuthScreen } from '@/features/auth';
import type { AuthAction, AuthNotice } from '@/features/auth';
import { PhotoControl } from '@/features/onboarding/components/photo-control';
import { photoFailureText } from '@/features/onboarding/components/photo-failure';
import { STEP_NAMESPACES } from '@/features/onboarding/components/step-translation';
import type { OnboardingPhotoViewModel } from '@/features/onboarding/view-models/photo.types';
import { useOnboardingPhotoViewModel } from '@/features/onboarding/view-models/use-onboarding-photo-view-model';
import { head } from '@/platform/head';
import { focusTarget, useFocusOnMount } from '@/ui/focus';

type Photo = OnboardingPhotoViewModel['photo'];

/** Whether there is a photo to send: one that was picked and prepared. */
function hasPhoto(photo: Photo): boolean {
  switch (photo.status) {
    case 'none':
      return false;
    case 'ready':
    case 'uploading':
      return true;
    case 'failed':
      return photo.previewUri !== null;
    default:
      return assertNever(photo);
  }
}

/**
 * SCR-onboarding-photo: step 2 of sign-up. Add a profile photo, or skip. Choosing is the action until
 * there is a photo; sending it is the action after that, and skipping is quiet both times.
 */
export function OnboardingPhotoScreenView({ vm }: { vm: OnboardingPhotoViewModel }): JSX.Element {
  const { t } = useTranslation(STEP_NAMESPACES);
  const { photo } = vm;
  const ready = hasPhoto(photo);
  const uploading = photo.status === 'uploading';
  const skipping = vm.skipStatus === 'sending';
  const actionRef = useRef<ViewInstance>(null);
  // Nothing is typed here, so the step's action starts with the focus.
  useFocusOnMount(actionRef);

  const noticeOf = (): AuthNotice | null => {
    if (photo.status !== 'failed') {
      return null;
    }
    const text = photoFailureText(photo.failure, t);
    switch (photo.failure) {
      case 'photos_blocked':
        return {
          text,
          action: {
            label: t('common:device.openSettings'),
            onPress: vm.onOpenSettings,
            testID: 'onboarding.photo-settings',
          },
        };
      case 'upload_failed':
        return {
          text,
          action: {
            label: t('common:ui.retry'),
            onPress: vm.onContinue,
            testID: 'onboarding.photo-retry',
          },
        };
      case 'unsupported_format':
      case 'photo_too_large':
      case 'prepare_failed':
      case 'rate_limited':
      case 'generic':
        return { text };
      default:
        return assertNever(photo.failure);
    }
  };

  const choose: AuthAction = {
    label: ready ? t('onboarding:photo.chooseAnother') : t('onboarding:photo.choose'),
    onPress: vm.onChoose,
    disabled: uploading || skipping,
    testID: 'onboarding.photo-choose',
  };
  const skip: AuthAction = {
    label: t('onboarding:photo.skip'),
    onPress: vm.onSkip,
    disabled: uploading,
    busy: skipping,
    testID: 'onboarding.photo-skip',
  };
  const send: AuthAction = {
    label: t('onboarding:photo.continue'),
    onPress: vm.onContinue,
    disabled: skipping,
    busy: uploading,
    testID: 'onboarding.photo-continue',
  };

  return (
    <AuthScreen
      step={2}
      onBack={null}
      title={t('onboarding:photo.title')}
      body={t('onboarding:photo.body')}
      offline={vm.offline}
      notice={noticeOf()}
      controlTakesFocus={true}
      action={ready ? { ...send, ref: actionRef } : { ...choose, icon: 'image', ref: actionRef }}
      quiet={ready ? [choose, skip] : [skip]}
      testID="onboarding.photo"
    >
      <PhotoControl
        photo={photo}
        onChoose={
          uploading || skipping || vm.offline
            ? null
            : () => {
                // The disc is no stop of a keyboard, so the focus goes on to the step's button.
                if (actionRef.current !== null) focusTarget(actionRef.current);
                vm.onChoose();
              }
        }
      />
    </AuthScreen>
  );
}

export function OnboardingPhotoScreen(): JSX.Element {
  const { t } = useTranslation(['common', 'onboarding']);
  const vm = useOnboardingPhotoViewModel();
  return (
    <>
      <head.Title>{t('common:documentTitle', { title: t('onboarding:photo.title') })}</head.Title>
      <OnboardingPhotoScreenView vm={vm} />
    </>
  );
}
