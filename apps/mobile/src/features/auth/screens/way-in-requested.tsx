import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { AUTH_NAMESPACES } from '@/features/auth/components/auth-translation';
import { useWayInRequested } from '@/features/auth/view-models/use-way-in-requested';
import type { WayInRequestedViewModel } from '@/features/auth/view-models/way-in-requested.types';
import { Dialog } from '@/ui/components/dialog';

import { ReauthLayer } from '../components/late-sheets';

/** Says on another device that a new way in was asked for, and offers the sign-in that ends it. */
export function WayInRequestedView({ vm }: { vm: WayInRequestedViewModel }): JSX.Element {
  const { t } = useTranslation(AUTH_NAMESPACES);
  return (
    <Dialog
      open={vm.open}
      onClose={vm.onClose}
      title={t('auth:requested.title')}
      body={t('auth:requested.body')}
      actions={[
        {
          label: t('common:close'),
          variant: 'quiet',
          onPress: vm.onClose,
          testID: 'auth.way-in-requested-close',
        },
        {
          label: t('auth:requested.signIn'),
          variant: 'primary',
          onPress: vm.onSignIn,
          testID: 'auth.way-in-requested-sign-in',
        },
      ]}
      testID="auth.way-in-requested"
    />
  );
}

export function WayInRequested({ startsAt }: { startsAt: string }): JSX.Element {
  const { vm, reauth } = useWayInRequested(startsAt);
  return (
    <>
      <WayInRequestedView vm={vm} />
      <ReauthLayer vm={reauth} />
    </>
  );
}
