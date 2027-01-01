import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { SignInFirstLayer } from '@/features/auth';
import { PlacesPart } from '@/features/sealed';
import { SettingsFrame } from '@/features/settings/components/settings-frame';
import { SETTINGS_NAMESPACES } from '@/features/settings/components/settings-translation';
import type { SettingsPrivateChatsViewModel } from '@/features/settings/view-models/settings-private-chats.types';
import { useSettingsPrivateChatsViewModel } from '@/features/settings/view-models/use-settings-private-chats-view-model';

/** SCR-settings-private-chats, connected. */
export function SettingsPrivateChatsScreen({
  asksToLeave,
}: {
  /** The address asks whether the chats shall leave this place. */
  asksToLeave: boolean;
}): JSX.Element {
  return (
    <>
      <SettingsPrivateChatsScreenView vm={useSettingsPrivateChatsViewModel(asksToLeave)} />
      {/* Taking something off the list may want a new sign-in. */}
      <SignInFirstLayer />
    </>
  );
}

/** The settings page of private chats. */
export function SettingsPrivateChatsScreenView({
  vm,
}: {
  vm: SettingsPrivateChatsViewModel;
}): JSX.Element {
  const { t } = useTranslation(SETTINGS_NAMESPACES);
  return (
    <SettingsFrame
      state={vm}
      title={t('settings:row.privateChats')}
      parentHref="/settings"
      firstGroup={null}
      testID="settings.private-chats"
    >
      {(data, stale) => <PlacesPart data={data} stale={stale} />}
    </SettingsFrame>
  );
}
