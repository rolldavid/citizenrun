import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { onDemand } from '@/lib/on-demand';
import { Button } from '@/ui/components/button';
import { Sheet } from '@/ui/components/sheet';
import { Text } from '@/ui/components/text';

// Few people ever see the sheet, so its code stays off every route's first load (D-448).
const agreementsCode = onDemand(() => import('./agreements-screen'));

/** The sheet is answered, never closed. */
function stay(): void {
  // nothing to do
}

/**
 * SCR-system-agreements for as long as an answer is needed. Where its code does not come, a sheet
 * that cannot be closed either offers another try, so nobody goes on without the answer (CTL-77).
 */
export function AgreementsHost(): JSX.Element | null {
  const { t } = useTranslation(['common', 'errors']);
  const { parts, failed, retry } = agreementsCode.useParts();
  if (parts !== null) return <parts.AgreementsScreen />;
  if (!failed) return null;
  return (
    <Sheet
      open={true}
      onClose={stay}
      dismissible={false}
      title={t('common:states.errorTitle')}
      footer={
        <Button
          variant="primary"
          fullWidth={true}
          label={t('common:ui.retry')}
          onPress={retry}
          testID="system.agreements-retry"
        />
      }
      testID="system.agreements-failed"
    >
      <Text role="body">{t('errors:generic')}</Text>
    </Sheet>
  );
}
