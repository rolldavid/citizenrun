import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

import { useWayRemovedNotice } from '@/features/system/view-models/use-way-removed';
import { showToast } from '@/ui/components/toast';

/** Says once why this device was logged out, where a way to sign in was taken off (D-1251). */
export function WayRemovedNotice(): null {
  const { t } = useTranslation('errors');
  const { waiting, onTold } = useWayRemovedNotice();
  useEffect(() => {
    if (!waiting) return;
    onTold();
    showToast({ kind: 'info', text: t('session_closed_way_removed'), testID: 'way-removed' });
  }, [waiting, onTold, t]);
  return null;
}
