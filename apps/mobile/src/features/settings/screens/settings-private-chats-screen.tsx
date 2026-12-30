import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { DevicesPart } from '@/features/sealed';
import { SettingsFrame } from '@/features/settings/components/settings-frame';
import { SETTINGS_NAMESPACES } from '@/features/settings/components/settings-translation';
import type { SettingsPrivateChatsViewModel } from '@/features/settings/view-models/settings-private-chats.types';

/** The settings page of private chats. No address leads to it while they are not open. */
export function SettingsPrivateChatsScreenView({
  vm,
}: {
  vm: SettingsPrivateChatsViewModel;
}): JSX.Element {
  const { t } = useTranslation(SETTINGS_NAMESPACES);
  return (
    <SettingsFrame
      state={vm}
      title={t('sealed:settings.devices')}
      parentHref="/settings"
      firstGroup={null}
      testID="settings.private-chats"
    >
      {(data, stale) => <DevicesPart data={data} stale={stale} />}
    </SettingsFrame>
  );
}
