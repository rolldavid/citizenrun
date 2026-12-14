import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { Banner } from '@/ui/components/banner';

export type SuspendedBannerProps = {
  /** Opens the appeal; null where there is nowhere to send one, and no action is drawn. */
  onAppeal: (() => void) | null;
};

/**
 * The shell's banner while the account is suspended: one sentence on every screen, and the way to
 * appeal where there is one. The shell draws it; no screen draws a copy of its own.
 */
export function SuspendedBanner({ onAppeal }: SuspendedBannerProps): JSX.Element {
  const { t } = useTranslation(['system']);
  return (
    <Banner
      kind="warning"
      text={t('system:suspended.banner')}
      {...(onAppeal === null
        ? {}
        : {
            action: {
              label: t('system:suspended.appeal'),
              onPress: onAppeal,
              testID: 'system.suspended-banner-appeal',
            },
          })}
      testID="system.suspended-banner"
    />
  );
}
