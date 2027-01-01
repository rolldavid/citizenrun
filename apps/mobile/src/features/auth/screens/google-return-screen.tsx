import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { AUTH_NAMESPACES } from '@/features/auth/components/auth-translation';
import { AuthScreen } from '@/features/auth/components/auth-screen';
import { signInNoticeText } from '@/features/auth/components/notice-text';
import { useGoogleReturn } from '@/features/auth/view-models/use-google-return';
import type { GoogleReturnViewModel } from '@/features/auth/view-models/use-google-return';
import { head } from '@/platform/head';
import { Skeleton } from '@/ui/components/skeleton';

/** The page Google leads back to: it works, and only a sign-in again that failed has something to say. */
export function GoogleReturnScreenView({ vm }: { vm: GoogleReturnViewModel }): JSX.Element {
  const { t, i18n } = useTranslation(AUTH_NAMESPACES);
  const { notice } = vm;
  return (
    <AuthScreen
      step={null}
      onBack={null}
      offline={false}
      title={notice === null ? t('auth:wait.signingIn') : t('auth:reauth.title')}
      notice={notice === null ? null : signInNoticeText(notice, t, i18n.language)}
      action={
        notice === null
          ? null
          : {
              label: t('common:ui.nav.back'),
              onPress: vm.onBack,
              testID: 'auth.google-return-back',
            }
      }
      testID="auth.google-return"
    >
      {notice === null ? <Skeleton shape="line" lines={2} /> : null}
    </AuthScreen>
  );
}

export function GoogleReturnScreen(): JSX.Element {
  const { t } = useTranslation(AUTH_NAMESPACES);
  const vm = useGoogleReturn();
  return (
    <>
      <head.Title>
        {t('common:documentTitle', { title: t('auth:methods.documentTitle') })}
      </head.Title>
      <GoogleReturnScreenView vm={vm} />
    </>
  );
}
