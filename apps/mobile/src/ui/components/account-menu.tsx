import { usePathname } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import type { ThemeChoice } from '@/ui/theme';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import { menuCode } from './account-menu-loader';
import { Avatar, avatarInitials, avatarSide } from './avatar';
import type { AvatarProps } from './avatar';
import { WordSpace } from './fact-row';
import { Icon } from './icon';
import { OverTarget } from './list-row';
import { Pressable } from './pressable';
import { Text } from './text';
import { showToast } from './toast';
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
  const { t } = useTranslation(['common', 'settings', 'errors']);
  const path = usePathname();
  // The page the press was made on. The wish ends with it, so a menu that comes late opens over no other.
  const [wantedOn, setWantedOn] = useState<string | null>(null);
  if (wantedOn !== null && wantedOn !== path) setWantedOn(null);
  const wanted = wantedOn === path;
  const button = useRef<ViewInstance>(null);
  menuCode.useAhead(true);
  const { parts, failed, retry } = menuCode.useParts(wanted);
  // Where the code did not come the button is as before the press, and a toast offers it again.
  const open = wanted && !failed;
  const onPress = (): void => {
    // A second press before the menu is here takes the first one back.
    if (open && parts === null) {
      setWantedOn(null);
      return;
    }
    setWantedOn(path);
    if (failed) retry();
  };
  useEffect(() => {
    if (!failed) return;
    showToast({
      kind: 'error',
      text: t('errors:generic'),
      action: { label: t('common:ui.retry'), onPress: retry, testID: `${testID}-retry` },
      testID: `${testID}-failed`,
    });
  }, [failed, retry, t, testID]);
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
  const avatarSize = labeled ? 'sm' : 'xs';
  const side = avatarSide(avatarSize);
  // Initials are for the eye alone: they lie over the button and never in it, so the button's name
  // holds every word in it (C-ListRow).
  const lettered = account.image === null && avatarInitials(account.name, account.handle) !== '';
  const held = open ? { backgroundColor: theme.color.hoverBg } : null;
  const avatar = (
    <Avatar
      size={avatarSize}
      image={account.image}
      name={account.name}
      handle={account.handle}
      decorative={true}
    />
  );
  const face = lettered ? <View style={{ width: side, height: side }} /> : avatar;
  const target = (
    <Pressable
      ref={button}
      role="button"
      label={label}
      state={{ expanded: open }}
      testID={testID}
      feedback="fill"
      hover="fill"
      radius={radius.control}
      onPress={onPress}
    >
      {labeled ? (
        <View style={[ROW, held]}>
          {face}
          <View style={WORDS}>
            {shown === null ? null : (
              <Text role="label" numberOfLines={1}>
                {shown}
              </Text>
            )}
            {account.name === null || handle === null ? null : <WordSpace />}
            {account.name === null || handle === null ? null : (
              <Text role="meta" tone="secondary" numberOfLines={1}>
                {handle}
              </Text>
            )}
          </View>
          <Icon name="chevronUp" size="small" tone="secondary" />
        </View>
      ) : (
        <View style={[SQUARE, held]}>{face}</View>
      )}
    </Pressable>
  );
  const control = lettered ? (
    <View>
      {target}
      <OverTarget left={labeled ? space.x2 : (size.target - side) / 2}>{avatar}</OverTarget>
    </View>
  ) : (
    target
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
      {parts === null ? null : (
        <parts.Menu
          open={open}
          onClose={() => {
            setWantedOn(null);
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
      )}
    </>
  );
}
