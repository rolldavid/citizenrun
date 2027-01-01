import { useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { badgeOf, NAV_ITEMS } from '@/lib/nav-items';
import type { NavBadges, NavItemId } from '@/lib/nav-items';
import { CountBadge } from '@/ui/components/count-badge';
import { Icon } from '@/ui/components/icon';
import { Pressable } from '@/ui/components/pressable';
import { Text, TextScaleLimit } from '@/ui/components/text';
import { playHaptic } from '@/ui/haptic';
import { useKeyboardOpen } from '@/ui/keyboard';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space, wordsFrom, z } from '@/ui/tokens';
import type { TypeRole } from '@/ui/typography';

import { useReportBottomChrome } from './bottom-chrome';
import { CHATS_BADGE, navIcon, useNavWords } from './nav-look';
import { emitReselect } from './reselect';
import { useBreakpoint } from './use-breakpoint';

export type TabBarProps = {
  /** The destination the person is in; null on a page that belongs to none. */
  active: NavItemId | null;
  onNavigate: (item: NavItemId) => void;
  /** The active tab was chosen again. */
  onReselect: (item: NavItemId) => void;
  unread: NavBadges;
};

/** The base of each tab's test id: `shell.tab-<item>`. */
const TAB_TEST_ID = 'shell.tab';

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
// The pill the active tab's icon stands in; an idle tab keeps the same box, clear.
const ICON_PILL: ViewStyle = {
  paddingHorizontal: space.x4,
  paddingVertical: space.pip,
  borderRadius: radius.full,
};
const CORNER: ViewStyle = { position: 'absolute', top: -space.x1, right: space.x2 };
// In a window too narrow for the words at their size the pill takes little more room than its icon, and
// the badge stays where it is on the icon.
const PILL_SMALL: ViewStyle = { paddingHorizontal: space.x2, marginHorizontal: -space.x1 };
const CORNER_SMALL: ViewStyle = { right: 0 };
const BAR_SMALL: ViewStyle = { paddingHorizontal: 0 };
// The badge stands outside the link, so the link's visible words are its label alone and its name
// starts with them. It is laid out over the cell as the cell lays out its content: the pill's box
// with the icon's room, then a twin of the label that keeps the label's room, so the pill sits where
// the cell's own pill does. The twin is drawn a bar's height below its room, which clips it.
const CELL_BADGE: ViewStyle = { ...CELL_CONTENT, position: 'absolute', top: 0, left: 0, right: 0 };
const ICON_BOX: ViewStyle = { width: size.icon.standard, height: size.icon.standard };
const LABEL_ROOM: ViewStyle = { alignSelf: 'stretch', overflow: 'hidden' };
const OUT_OF_ROOM: ViewStyle = { transform: [{ translateY: size.tabBar }] };

/**
 * On a narrow phone and with larger text the five equal cells are too narrow for the longest word,
 * while the short ones leave room beside theirs: each cell then starts from what its own word takes.
 */
const CELL_BY_WORD: ViewStyle = { flexGrow: 1, flexShrink: 1, flexBasis: 'auto' };
/** What the longest word takes, on the tab where the person is, at the size of its role. */
const LONGEST_WORD = size.target + space.x6 + space.x1;
/** What the five words take side by side at the size of their role, with a little air between them. */
const WORDS_WIDTH = 5 * size.target + space.x6;

/**
 * C-TabBar: the bottom navigation of the compact shell: the five destinations, the active one a
 * filled icon in a soft blue pill, a count on Chats and one on Activity. Changing tabs is a cut. It
 * leaves while the software keyboard is open, and reports the height it covers at the bottom edge.
 */
export function TabBar({
  active,
  onNavigate,
  onReselect,
  unread,
}: TabBarProps): JSX.Element | null {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { t } = useTranslation('common');
  const { width, fontScale } = useBreakpoint();
  const words = useNavWords();
  const keyboardOpen = useKeyboardOpen();
  const [height, setHeight] = useState(0);

  useReportBottomChrome(keyboardOpen ? 0 : height);

  if (keyboardOpen) {
    return null;
  }

  // Past this the words no longer stand side by side, and a cut word says less than a smaller one.
  const room = width - 2 * space.x2;
  const largest = room / WORDS_WIDTH;
  const isTight = room / NAV_ITEMS.length < LONGEST_WORD * theme.textScale * fontScale;

  // A page enlarged in a browser is narrower than any phone: its words take the smaller step.
  const small = width < wordsFrom.tabWords;
  const pill = small ? [ICON_PILL, PILL_SMALL] : [ICON_PILL];
  const roleOf = (isActive: boolean): TypeRole =>
    small ? 'meta' : isActive ? 'captionStrong' : 'caption';

  const choose = (item: NavItemId): void => {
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
        small ? BAR_SMALL : null,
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
      <TextScaleLimit max={largest}>
        {NAV_ITEMS.map((entry) => {
          const item = entry.id;
          const isActive = item === active;
          const label = words.label(item);
          const count = badgeOf(entry, unread);
          return (
            <View key={item} style={isTight ? CELL_BY_WORD : CELL}>
              <Pressable
                role="link"
                current={isActive}
                label={words.name(item, count)}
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
                    <View
                      style={[...pill, isActive ? { backgroundColor: theme.color.tintBlue } : null]}
                    >
                      <Icon
                        name={navIcon(item, isActive)}
                        tone={isActive ? 'brand' : 'secondary'}
                      />
                    </View>
                    <Text
                      role={roleOf(isActive)}
                      tone={isActive ? 'brand' : 'secondary'}
                      align="center"
                      numberOfLines={1}
                    >
                      {label}
                    </Text>
                  </View>
                )}
              </Pressable>
              {count !== 0 ? (
                <View style={CELL_BADGE} pointerEvents="none">
                  <View style={pill}>
                    <View style={ICON_BOX} />
                    <View style={small ? [CORNER, CORNER_SMALL] : CORNER}>
                      <CountBadge
                        count={count}
                        size="corner"
                        {...(item === 'chats' ? { testID: CHATS_BADGE } : {})}
                      />
                    </View>
                  </View>
                  <View style={LABEL_ROOM}>
                    <View style={OUT_OF_ROOM}>
                      <Text role={roleOf(isActive)} align="center" numberOfLines={1} hidden>
                        {label}
                      </Text>
                    </View>
                  </View>
                </View>
              ) : null}
            </View>
          );
        })}
      </TextScaleLimit>
    </View>
  );
}
