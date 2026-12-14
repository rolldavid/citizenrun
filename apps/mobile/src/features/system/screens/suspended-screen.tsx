import { assertNever } from '@citizenrun/shared';
import type { SuspendedReason } from '@citizenrun/shared';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import type { SuspendedViewModel } from '@/features/system/view-models/suspended.types';
import { SystemScreen } from '@/ui/components/system-screen';

/**
 * SCR-system-suspended: the account is suspended, why, and what it can still do. Continue is the
 * one way on; an appeal is offered where there is somewhere to send it. The screen names the
 * reason in one sentence and says nothing of how it was decided (D-281).
 */
export function SuspendedScreenView({ vm }: { vm: SuspendedViewModel }): JSX.Element {
  const { t } = useTranslation(['system']);

  const reasonText = (reason: SuspendedReason): string => {
    switch (reason) {
      case 'content_policy':
        return t('system:suspended.reason.contentPolicy');
      case 'spam':
        return t('system:suspended.reason.spam');
      case 'impersonation':
        return t('system:suspended.reason.impersonation');
      case 'copyright':
        return t('system:suspended.reason.copyright');
      case 'under_18':
        return t('system:suspended.reason.under18');
      case 'legal':
      case 'other':
        return t('system:suspended.reason.other');
      default:
        return assertNever(reason);
    }
  };

  const { onAppeal } = vm;
  return (
    <SystemScreen
      testID="system.suspended"
      title={t('system:suspended.title')}
      body={t('system:suspended.body', {
        reason: reasonText(vm.reason),
        canDo: t('system:suspended.canDo'),
      })}
      {...(onAppeal === null
        ? {}
        : {
            action: {
              label: t('system:suspended.appeal'),
              onPress: onAppeal,
              variant: 'secondary',
              testID: 'system.suspended-appeal',
            },
          })}
      secondaryAction={{
        label: t('system:suspended.continue'),
        onPress: vm.onContinue,
        testID: 'system.suspended-continue',
      }}
    />
  );
}
