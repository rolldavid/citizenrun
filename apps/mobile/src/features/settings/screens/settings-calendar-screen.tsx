import { useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { CalendarFeedBlock } from '@/features/settings/components/calendar-feed-block';
import { errorText } from '@/features/settings/components/error-text';
import { SettingsFrame } from '@/features/settings/components/settings-frame';
import { SETTINGS_NAMESPACES } from '@/features/settings/components/settings-translation';
import { useToastOn } from '@/features/settings/components/use-toast-on';
import type { SettingsCalendarViewModel } from '@/features/settings/view-models/settings-calendar.types';
import { useSettingsCalendarViewModel } from '@/features/settings/view-models/use-settings-calendar-view-model';
import { head } from '@/platform/head';
import { Dialog } from '@/ui/components/dialog';

/**
 * SCR-settings-calendar: the private feed of the person's filing deadlines. Making a new link
 * stops the old one, so that asks first; what became of a subscribe press or a failed request is
 * said once.
 */
export function SettingsCalendarScreenView({ vm }: { vm: SettingsCalendarViewModel }): JSX.Element {
  const { t } = useTranslation(SETTINGS_NAMESPACES);
  const [asking, setAsking] = useState(false);
  const openStatus = vm.status === 'ready' ? vm.data.openStatus : 'idle';
  const errorCode = vm.status === 'ready' ? vm.data.errorCode : null;

  // 'opened' and 'shared' say nothing: the calendar app or the share sheet took over.
  useToastOn(openStatus === 'copied', {
    kind: 'success',
    text: t('common:device.calendar.linkCopied'),
  });
  useToastOn(openStatus === 'failed', {
    kind: 'error',
    text: t('common:device.calendar.linkFailed'),
  });
  useToastOn(errorCode !== null, {
    kind: 'error',
    text: errorText(errorCode ?? 'generic', t),
  });

  const close = (): void => {
    setAsking(false);
  };

  return (
    <SettingsFrame
      state={vm}
      title={t('settings:row.calendar')}
      parentHref="/settings"
      firstGroup={null}
      testID="settings.calendar"
    >
      {(data, stale) => (
        <>
          <CalendarFeedBlock
            data={data}
            stale={stale}
            onAskRotate={() => {
              setAsking(true);
            }}
          />
          <Dialog
            open={asking}
            onClose={close}
            title={t('settings:calendar.rotateTitle')}
            body={t('settings:calendar.rotateBody')}
            actions={[
              {
                label: t('common:cancel'),
                variant: 'quiet',
                onPress: close,
                testID: 'settings.calendar-rotate-cancel',
              },
              {
                label: t('settings:calendar.rotate'),
                variant: 'primary',
                onPress: () => {
                  close();
                  data.onRotate();
                },
                testID: 'settings.calendar-rotate-confirm',
              },
            ]}
            testID="settings.calendar-rotate-dialog"
          />
        </>
      )}
    </SettingsFrame>
  );
}

export function SettingsCalendarScreen(): JSX.Element {
  const { t } = useTranslation(['common', 'settings']);
  const vm = useSettingsCalendarViewModel();
  return (
    <>
      <head.Title>{t('common:documentTitle', { title: t('settings:row.calendar') })}</head.Title>
      <SettingsCalendarScreenView vm={vm} />
    </>
  );
}
