import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import type { WaitingActionViewModel } from '@/features/auth/view-models/waiting-action.types';
import { Notice } from '@/ui/components/notice';
import { PendingActionRow } from '@/ui/components/pending-action-row';
import { pendingWords } from '@/ui/components/sign-up-words';

import { AUTH_NAMESPACES } from './auth-translation';

/**
 * What a visitor pressed before they signed up, kept in sight through sign-in and every onboarding
 * step (D-1090), or the plain sentence that it was too long ago to be done by itself.
 */
export function WaitingAction({ vm }: { vm: WaitingActionViewModel }): JSX.Element {
  const { t } = useTranslation(AUTH_NAMESPACES);
  const { t: common } = useTranslation('common');
  if (!vm.tooOld) {
    return <PendingActionRow action={vm.action} subject={vm.subject} testID="auth.waiting" />;
  }
  return (
    <Notice
      kind="info"
      text={t('auth:waiting.tooOld', {
        action: pendingWords(common, vm.action, vm.subject?.title ?? null),
      })}
      testID="auth.waiting-too-old"
    />
  );
}
