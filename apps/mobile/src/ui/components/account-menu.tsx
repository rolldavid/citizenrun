import { useRef, useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import type { ThemeChoice } from '@/ui/theme';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import { Avatar } from './avatar';
import type { AvatarProps } from './avatar';
import { Icon } from './icon';
import { Menu } from './menu';
import { Pressable } from './pressable';
import { Text } from './text';
import { Tooltip } from './tooltip';

/** The signed-in person, as the foot of the rail shows them. */
export type ShellAccount = {
  name: string | null;
  /** Null until the handle step of onboarding is done. */
  handle: string | null;
  image: AvatarProps['image'];
};

export type AccountMenuProps = {
  /** 'labeled': the avatar, the name and the handle. 'icon': the avatar alone, with a tooltip. */
  variant: 'labeled' | 'icon';
  account: ShellAccount;
  /** The theme in use, named at the end of the Appearance row. */
  themeChoice: ThemeChoice;
  onProfile: () => void;
  onSettings: () => void;
  onAppearance: () => void;
  onLogOut: () => void;
  testID?: string;
};

const ROW: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x3,
  minHeight: size.listRowMin,
  paddingHorizontal: space.x2,
  paddingVertical: space.x2,
  borderRadius: radius.control,
};
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };
const SLOT: ViewStyle = { width: size.railIcon, alignItems: 'center' };
const SQUARE_BOX: ViewStyle = { width: size.target };
const SQUARE: ViewStyle = {
  width: size.target,
  height: size.target,
  alignItems: 'center',
  justifyContent: 'center',
  borderRadius: radius.control,
};

/**
 * C-AccountMenu: the signed-in person at the foot of the rail, and the menu it opens above itself:
 * their profile, the settings, the theme in use and the way out.
 */
export function AccountMenu({
  variant,
  account,
  themeChoice,
  onProfile,
  onSettings,
  onAppearance,
  onLogOut,
  testID = 'shell.account',
}: AccountMenuProps): JSX.Element {
  const theme = useTheme();
  const { t } = useTranslation(['common', 'settings']);
  const [open, setOpen] = useState(false);
  const button = useRef<ViewInstance>(null);
  // The @ is part of a handle as it is written, not a word of the catalog.
  const handle = account.handle === null ? null : `@${account.handle}`;
  const shown = account.name ?? handle;
  // The name holds every word the button shows, the handle too, as a person says what they see.
  const words = [account.name, handle].filter((word) => word !== null).join(' ');
  const label =
    words === '' ? t('common:ui.account.menu') : t('common:ui.account.button', { name: words });
  const themeWord = {
    system: t('settings:appearance.system'),
    light: t('settings:appearance.light'),
    dark: t('settings:appearance.dark'),
  }[themeChoice];
  const labeled = variant === 'labeled';
  const held = open ? { backgroundColor: theme.color.hoverBg } : null;
  const avatar = (
    <Avatar
      size={labeled ? 'sm' : 'xs'}
      image={account.image}
      name={account.name}
      handle={account.handle}
      decorative={true}
    />
  );
  const control = (
    <Pressable
      ref={button}
      role="button"
      label={label}
      state={{ expanded: open }}
      testID={testID}
      feedback="fill"
      hover="fill"
      radius={radius.control}
      onPress={() => {
        setOpen(true);
      }}
    >
      {labeled ? (
        <View style={[ROW, held]}>
          {avatar}
          <View style={WORDS}>
            {shown === null ? null : (
              <Text role="label" numberOfLines={1}>
                {shown}
              </Text>
            )}
            {account.name === null || handle === null ? null : (
              <Text role="meta" tone="secondary" numberOfLines={1}>
                {handle}
              </Text>
            )}
          </View>
          <Icon name="chevronUp" size="small" tone="secondary" />
        </View>
      ) : (
        <View style={[SQUARE, held]}>{avatar}</View>
      )}
    </Pressable>
  );
  return (
    <>
      {labeled ? (
        control
      ) : (
        <Tooltip text={shown ?? label}>
          <View style={SLOT}>
            <View style={SQUARE_BOX}>{control}</View>
          </View>
        </Tooltip>
      )}
      <Menu
        open={open}
        onClose={() => {
          setOpen(false);
        }}
        anchor={button}
        placement="above-start"
        width={size.accountMenu}
        form="panel"
        label={t('common:ui.account.menu')}
        items={[
          {
            id: 'profile',
            label: t('common:ui.nav.profile'),
            icon: 'profile',
            onSelect: onProfile,
          },
          { id: 'settings', label: t('settings:title'), icon: 'settings', onSelect: onSettings },
          {
            id: 'appearance',
            label: t('settings:row.appearance'),
            icon: 'moon',
            value: themeWord,
            onSelect: onAppearance,
          },
          { id: 'log-out', label: t('settings:logout'), icon: 'logOut', onSelect: onLogOut },
        ]}
        testID={`${testID}-menu`}
      />
    </>
  );
}
