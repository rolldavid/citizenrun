import { usePathname } from 'expo-router';
import type { JSX, ReactNode } from 'react';

import { SignInFirstLayer } from '@/features/auth';
import { CHATS_PASSKEY_OPEN } from '@/lib/chats-passkey-open';

import { SettingsListPane, SettingsSplitView } from '../components/settings-split';
import { useSettingsPanes } from '../components/use-settings-panes';
import { useSettingsViewModel } from '../view-models/use-settings-view-model';

/** The list pane of a wide screen, from the route: the row of the page shown is marked. */
function ConnectedListPane(): JSX.Element {
  const vm = useSettingsViewModel();
  return <SettingsListPane vm={vm} path={usePathname()} />;
}

/**
 * The frame of every Settings route. Where two panes do not fit it is the stack alone: the list
 * and each page are screens of their own. On a wider screen the list stands at the left of
 * whatever page the stack shows.
 */
export function SettingsLayout({ children }: { children: ReactNode }): JSX.Element {
  const panes = useSettingsPanes();
  return (
    <SettingsSplitView list={panes === null ? null : <ConnectedListPane />}>
      {children}
      {CHATS_PASSKEY_OPEN ? <SignInFirstLayer /> : null}
    </SettingsSplitView>
  );
}
