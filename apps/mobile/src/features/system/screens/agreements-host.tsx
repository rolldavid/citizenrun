import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { onDemand } from '@/lib/on-demand';
import { Dialog } from '@/ui/components/dialog';

// Only a person whose agreements are out of date sees the sheet, so its code loads when it is asked
// for and stays off every route's first load (D-448).
const agreementsCode = onDemand(() => import('./agreements-screen'));

/** The dialog is answered by its one button. */
function stay(): void {
  // nothing to do
}

/**
 * The place of SCR-system-agreements over the page. The sheet enters as its code arrives; where it
 * does not come, a dialog says so in its place and asks again, so nobody goes on unasked.
 */
export function AgreementsHost(): JSX.Element | null {
  const { t } = useTranslation(['system', 'common', 'errors']);
  const { parts, failed, retry } = agreementsCode.useParts();
  if (parts !== null) {
    return <parts.AgreementsScreen />;
  }
  return failed ? (
    <Dialog
      open={true}
      onClose={stay}
      dismissible={false}
      size="sm"
      title={t('system:agreements.title')}
      body={t('errors:generic')}
      actions={[
        {
          label: t('common:ui.retry'),
          variant: 'primary',
          onPress: retry,
          testID: 'system.agreements-retry',
        },
      ]}
      testID="system.agreements-failed"
    />
  ) : null;
}
