import { assertNever } from '@citizenrun/shared';
import { useEffect, useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard, View } from 'react-native';
import type { ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CountBadge } from '@/ui/components/count-badge';
import { Icon } from '@/ui/components/icon';
import { Pressable } from '@/ui/components/pressable';
import { Text } from '@/ui/components/text';
import { playHaptic } from '@/ui/haptic';
import type { IconName } from '@/ui/icons';
import { elevationStyle } from '@/ui/elevation';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space, z } from '@/ui/tokens';

import type { NavItemId } from './app-shell';
import { useReportBottomChrome } from './bottom-chrome';
import { emitReselect } from './reselect';

export type TabBarProps = {
  active: NavItemId;
  onNavigate: (item: NavItemId) => void;
  /** The active tab was chosen again. */
  onReselect: (item: NavItemId) => void;
  unreadActivity: number;
};

/** The five tabs, in the order the bar draws them. Messages is not among them. */
const TAB_ITEMS = ['home', 'explore', 'post', 'activity', 'profile'] as const;

/** The base of each tab's test id: `shell.tab-<item>`. */
const TAB_TEST_ID = 'shell.tab';

type TabItem = (typeof TAB_ITEMS)[number];

const BAR: ViewStyle = {
  flexDirection: 'row',
  paddingTop: space.x1,
  paddingHorizontal: space.x2,
  borderTopWidth: rule.hairline,
  zIndex: z.sticky,
};
const CELL: ViewStyle = { flex: 1 };
// What the bar leaves a cell under its rule and the space above the icons.
const CELL_CONTENT: ViewStyle = {
  minHeight: size.tabBar - space.x1 - rule.hairline,
  alignItems: 'center',
  justifyContent: 'center',
};
const POST_BLOCK: ViewStyle = {
  width: size.postTabBlock.width,
  height: size.postTabBlock.height,
  borderRadius: radius.tile,
  alignItems: 'center',
  justifyContent: 'center',
};
// The pill the active tab's icon stands in; an idle tab keeps the same box, clear.
const ICON_PILL: ViewStyle = {
  paddingHorizontal: space.x4,
  paddingVertical: space.pip,
  borderRadius: radius.full,
};
const CORNER: ViewStyle = { position: 'absolute', top: -space.x1, right: space.x2 };
// The badge stands outside the link, so the link's visible words are its label alone and its name
// starts with them. It is laid out over the cell as the cell lays out its content: the pill's box
// with the icon's room, then a twin of the label that keeps the label's room, so the pill sits where
// the cell's own pill does. The twin is drawn a bar's height below its room, which clips it.
const CELL_BADGE: ViewStyle = { ...CELL_CONTENT, position: 'absolute', top: 0, left: 0, right: 0 };
const ICON_BOX: ViewStyle = { width: size.icon.standard, height: size.icon.standard };
const LABEL_ROOM: ViewStyle = { alignSelf: 'stretch', overflow: 'hidden' };
const OUT_OF_ROOM: ViewStyle = { transform: [{ translateY: size.tabBar }] };

function iconOf(item: Exclude<TabItem, 'post'>, active: boolean): IconName {
  switch (item) {
    case 'home':
      return active ? 'homeFilled' : 'home';
    case 'explore':
      return active ? 'exploreFilled' : 'explore';
    case 'activity':
      return active ? 'activityFilled' : 'activity';
    case 'profile':
      return active ? 'profileFilled' : 'profile';
    default:
      return assertNever(item);
  }
}

/**
 * C-TabBar: the bottom navigation of the compact shell. Five links, the active one a filled icon in
 * a soft blue pill, Post as a brand block with no label. Changing tabs is a cut. It leaves while the software
 * keyboard is open, and reports the height it covers at the bottom edge.
 */
export function TabBar({
  active,
  onNavigate,
  onReselect,
  unreadActivity,
}: TabBarProps): JSX.Element | null {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { t } = useTranslation('common');
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [height, setHeight] = useState(0);

  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', () => {
      setKeyboardOpen(true);
    });
    const hidden = Keyboard.addListener('keyboardDidHide', () => {
      setKeyboardOpen(false);
    });
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);

  useReportBottomChrome(keyboardOpen ? 0 : height);

  if (keyboardOpen) {
    return null;
  }

  const labelOf = (item: TabItem): string => {
    switch (item) {
      case 'home':
        return t('ui.nav.home');
      case 'explore':
        return t('ui.nav.explore');
      case 'post':
        return t('ui.nav.post');
      case 'activity':
        return t('ui.nav.activity');
      case 'profile':
        return t('ui.nav.profile');
      default:
        return assertNever(item);
    }
  };

  const choose = (item: TabItem): void => {
    if (item === active) {
      // The bar stands outside the shell's handler, so it sends the signal itself.
      emitReselect(item);
      onReselect(item);
      return;
    }
    playHaptic('selection');
    onNavigate(item);
  };

  return (
    <View
      role="navigation"
      aria-label={t('ui.nav.main')}
      style={[
        BAR,
        {
          minHeight: size.tabBar + insets.bottom,
          paddingBottom: insets.bottom,
          backgroundColor: theme.color.tabBarBg,
          borderTopColor: theme.color.ruleSoft,
        },
      ]}
      onLayout={(event) => {
        setHeight(event.nativeEvent.layout.height);
      }}
    >
      {TAB_ITEMS.map((item) => {
        const isActive = item === active;
        const label = labelOf(item);
        const unread = item === 'activity' ? unreadActivity : 0;
        return (
          <View key={item} style={CELL}>
            <Pressable
              role="link"
              current={isActive}
              label={unread > 0 ? t('ui.nav.itemUnread', { item: label, count: unread }) : label}
              testID={`${TAB_TEST_ID}-${item}`}
              feedback="move"
              hover="fill"
              onPress={() => {
                choose(item);
              }}
            >
              {({ swapsFill }) => (
                <View
                  style={[
                    CELL_CONTENT,
                    // Under reduced motion the press shows as a fill (PC6A-21).
                    swapsFill
                      ? { backgroundColor: theme.color.pressedBg, borderRadius: radius.control }
                      : null,
                  ]}
                >
                  {item === 'post' ? (
                    <View
                      style={[
                        POST_BLOCK,
                        elevationStyle(theme.name, 'brand'),
                        { backgroundColor: theme.color.brand },
                      ]}
                    >
                      <Icon name="plus" tone="onBrand" />
                    </View>
                  ) : (
                    <>
                      <View
                        style={[
                          ICON_PILL,
                          isActive ? { backgroundColor: theme.color.tintBlue } : null,
                        ]}
                      >
                        <Icon
                          name={iconOf(item, isActive)}
                          tone={isActive ? 'brand' : 'secondary'}
                        />
                      </View>
                      <Text
                        role={isActive ? 'captionStrong' : 'caption'}
                        tone={isActive ? 'brand' : 'secondary'}
                        align="center"
                      >
                        {label}
                      </Text>
                    </>
                  )}
                </View>
              )}
            </Pressable>
            {unread > 0 ? (
              <View style={CELL_BADGE} pointerEvents="none">
                <View style={ICON_PILL}>
                  <View style={ICON_BOX} />
                  <View style={CORNER}>
                    <CountBadge count={unread} size="corner" />
                  </View>
                </View>
                <View style={LABEL_ROOM}>
                  <View style={OUT_OF_ROOM}>
                    <Text role={isActive ? 'captionStrong' : 'caption'} align="center" hidden>
                      {label}
                    </Text>
                  </View>
                </View>
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}
