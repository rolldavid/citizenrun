import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

import { clearRetiredPage, useRetiredPage } from '@/lib/retired-page';
import { showToast } from '@/ui/components/toast';

/** Says once, over the page the person was led to, that the one they asked for is gone (D-1175). */
export function RetiredPageNotice(): null {
  const { t } = useTranslation('common');
  const waiting = useRetiredPage();
  useEffect(() => {
    if (!waiting) return;
    clearRetiredPage();
    showToast({ kind: 'info', text: t('ui.retiredPosting'), testID: 'retired-page.notice' });
  }, [waiting, t]);
  return null;
}
