import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { errorText } from '@/features/settings/components/error-text';
import { NotificationSwitches } from '@/features/settings/components/notification-switches';
import { SettingsFrame } from '@/features/settings/components/settings-frame';
import { SETTINGS_NAMESPACES } from '@/features/settings/components/settings-translation';
import { ThisDeviceGroup } from '@/features/settings/components/this-device-group';
import { useToastOn } from '@/features/settings/components/use-toast-on';
import type { SettingsNotificationsViewModel } from '@/features/settings/view-models/settings-notifications.types';
import { useSettingsNotificationsViewModel } from '@/features/settings/view-models/use-settings-notifications-view-model';
import { head } from '@/platform/head';
import { SectionHeader } from '@/ui/components/section-header';

/**
 * SCR-settings-notifications: whether this device gets notifications, then one switch per kind,
 * the email switches and message previews. A change that could not be saved leaves its switch as
 * it was and says so once.
 */
export function SettingsNotificationsScreenView({
  vm,
}: {
  vm: SettingsNotificationsViewModel;
}): JSX.Element {
  const { t } = useTranslation(SETTINGS_NAMESPACES);
  const errorCode = vm.status === 'ready' ? vm.data.errorCode : null;

  useToastOn(errorCode !== null, {
    kind: 'error',
    text: errorText(errorCode ?? 'generic', t),
  });

  return (
    <SettingsFrame
      state={vm}
      title={t('settings:row.notifications')}
      parentHref="/settings"
      firstGroup={t('settings:notifications.groupDevice')}
      testID="settings.notifications"
    >
      {(data, stale) => (
        <>
          <SectionHeader label={t('settings:notifications.groupDevice')} level={2} />
          <ThisDeviceGroup
            push={data.push}
            onEnablePush={data.onEnablePush}
            onOpenSettings={data.onOpenSettings}
          />
          <NotificationSwitches data={data} stale={stale} />
        </>
      )}
    </SettingsFrame>
  );
}

export function SettingsNotificationsScreen(): JSX.Element {
  const { t } = useTranslation(['common', 'settings']);
  const vm = useSettingsNotificationsViewModel();
  return (
    <>
      <head.Title>
        {t('common:documentTitle', { title: t('settings:row.notifications') })}
      </head.Title>
      <SettingsNotificationsScreenView vm={vm} />
    </>
  );
}
