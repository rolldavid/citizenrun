import type { JSX, ReactNode } from 'react';

import { SettingsListPane, SettingsSplitView } from '../components/settings-split';
import { useSettingsPanes } from '../components/use-settings-panes';
import type { SettingsViewModel } from '../view-models/settings.types';

import { SettingsScreenView } from './settings-screen';

/**
 * A settings page as the screen registry draws it: by itself on a phone, and on a wider screen as
 * the right pane beside the list, as the layout of Settings frames it. No route uses this.
 */
export function SettingsPagePreview({
  list,
  path,
  children,
}: {
  list: SettingsViewModel;
  path: string;
  children?: ReactNode;
}): JSX.Element {
  const panes = useSettingsPanes();
  return (
    <SettingsSplitView list={panes === null ? null : <SettingsListPane vm={list} path={path} />}>
      {children}
    </SettingsSplitView>
  );
}

/**
 * `/settings` as the screen registry draws it: the list alone on a phone, and on a wider screen the
 * list beside the first page. No route uses this.
 */
export function SettingsHomePreview({
  vm,
  page,
}: {
  vm: SettingsViewModel;
  page: ReactNode;
}): JSX.Element {
  return useSettingsPanes() === null ? (
    <SettingsScreenView vm={vm} />
  ) : (
    <SettingsPagePreview list={vm} path="/settings">
      {page}
    </SettingsPagePreview>
  );
}
