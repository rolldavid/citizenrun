import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { Nudge } from '@/ui/components/nudge';

/** The card for whoever has one passkey and no other way in; its button leads to `/settings/account`. */
export function EmailReminder({
  onGo,
  onClose,
}: {
  onGo: () => void;
  onClose: () => void;
}): JSX.Element {
  const { t } = useTranslation(['auth']);
  return (
    <Nudge
      text={t('auth:emailReminder.text')}
      buttonLabel={t('auth:emailReminder.go')}
      onPress={onGo}
      onDismiss={onClose}
      testID="auth.email-reminder"
    />
  );
}
