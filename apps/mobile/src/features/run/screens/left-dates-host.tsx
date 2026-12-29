import { useTranslation } from 'react-i18next';

import { showToast } from '@/ui/components/toast';

import { useLeftDates } from '../view-models/use-left-dates';
import type { LeftDates } from '../view-models/use-left-dates';

/** Takes the dates of ended runs out of the phone's calendar, and says so where some stay. */
export function LeftDatesHost(): null {
  const { t } = useTranslation(['common']);
  useLeftDates((left: LeftDates) => {
    const words = {
      left: t('common:device.calendar.left'),
      kept: t('common:device.calendar.kept'),
      stays: t('common:device.calendar.stays'),
    };
    showToast({
      kind: left === 'stays' ? 'info' : 'warning',
      text: words[left],
      testID: 'run.calendar-left',
    });
  });
  return null;
}
