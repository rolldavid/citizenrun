import { useState } from 'react';
import type { JSX, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import type { ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Text } from '@/ui/components/text';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';

import type { SettingsViewModel } from '../view-models/settings.types';

import { PaneLinkContext, newPaneLink } from './pane-link';
import { SettingsList } from './settings-list';
import { SETTINGS_NAMESPACES } from './settings-translation';
import { useSettingsPanes } from './use-settings-panes';

const ROW: ViewStyle = {
  flex: 1,
  minHeight: 0,
  flexDirection: 'row',
  justifyContent: 'center',
};
const ALONE: ViewStyle = { flex: 1, minWidth: 0, minHeight: 0 };
const TITLE: ViewStyle = { marginBottom: space.x6 };
// The room a card's shadow needs beside it inside a scroll area, which cuts what leaves it.
const SHADOW_ROOM = space.x3;

/** The settings list as the left pane: its title over the rows, with a scroll of its own. */
export function SettingsListPane({
  vm,
  path,
}: {
  vm: SettingsViewModel;
  path: string;
}): JSX.Element {
  const { t } = useTranslation(SETTINGS_NAMESPACES);
  return (
    <>
      <View style={TITLE}>
        <Text role="title" heading={1}>
          {t('settings:title')}
        </Text>
      </View>
      <SettingsList data={vm.status === 'ready' ? vm.data : null} path={path} />
    </>
  );
}

/**
 * The frame of Settings: the list, where there is one, beside whatever page the stack shows, as
 * one block in the middle of the slot. Each pane scrolls by itself, so the page stays in view while
 * the list moves. The tree is the same with a list and without, so the page is never drawn anew
 * when the window crosses a breakpoint.
 */
export function SettingsSplitView({
  list,
  children,
}: {
  list: ReactNode | null;
  children: ReactNode;
}): JSX.Element {
  const { t } = useTranslation(SETTINGS_NAMESPACES);
  const layout = useBreakpoint();
  const insets = useSafeAreaInsets();
  const panes = useSettingsPanes();
  const [link] = useState(newPaneLink);
  const beside = panes !== null && list !== null ? panes : null;
  return (
    <PaneLinkContext.Provider value={beside === null ? null : link}>
      <View style={ROW}>
        {beside === null ? null : (
          <View
            style={{ width: layout.gutter + beside.list + SHADOW_ROOM, minHeight: 0 }}
            role="navigation"
            aria-label={t('settings:title')}
            testID="settings.list-pane"
          >
            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{
                paddingTop: insets.top + space.x6,
                paddingBottom: insets.bottom + space.x8,
                paddingLeft: layout.gutter,
                paddingRight: SHADOW_ROOM,
              }}
            >
              {list}
            </ScrollView>
          </View>
        )}
        <View
          style={
            beside === null
              ? ALONE
              : {
                  ...ALONE,
                  // The page keeps a gutter at each side; what the gap has beyond it stands here.
                  marginLeft: beside.gap - layout.gutter - SHADOW_ROOM,
                  maxWidth: size.settingsPane + 2 * layout.gutter,
                }
          }
        >
          {children}
        </View>
      </View>
    </PaneLinkContext.Provider>
  );
}
