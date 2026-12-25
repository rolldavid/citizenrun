import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { SettingsFrame } from '@/features/settings/components/settings-frame';
import { SettingsList } from '@/features/settings/components/settings-list';
import { SETTINGS_NAMESPACES } from '@/features/settings/components/settings-translation';
import { useSettingsPanes } from '@/features/settings/components/use-settings-panes';
import type { SettingsViewModel } from '@/features/settings/view-models/settings.types';
import { useSettingsViewModel } from '@/features/settings/view-models/use-settings-view-model';
import { head } from '@/platform/head';

import { SettingsProfileScreen } from './settings-profile-screen';

/** SCR-settings on a phone: the list of settings pages, the way out of the account and its end. */
export function SettingsScreenView({ vm }: { vm: SettingsViewModel }): JSX.Element {
  const { t } = useTranslation(SETTINGS_NAMESPACES);
  return (
    <SettingsFrame
      state={vm}
      title={t('settings:title')}
      parentHref="/"
      firstGroup={t('settings:group.account')}
      marked={true}
      testID="settings"
    >
      {(data) => <SettingsList data={data} path={null} />}
    </SettingsFrame>
  );
}

function ConnectedList(): JSX.Element {
  const { t } = useTranslation(['common', 'settings']);
  const vm = useSettingsViewModel();
  return (
    <>
      <head.Title>{t('common:documentTitle', { title: t('settings:title') })}</head.Title>
      <SettingsScreenView vm={vm} />
    </>
  );
}

/**
 * SCR-settings: the route's screen. Where the layout of Settings already draws the list at the
 * left, the route draws the first page, the profile, beside it.
 */
export function SettingsScreen(): JSX.Element {
  return useSettingsPanes() === null ? <ConnectedList /> : <SettingsProfileScreen />;
}
