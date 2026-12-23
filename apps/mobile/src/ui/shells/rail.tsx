import { assertNever } from '@citizenrun/shared';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { CountBadge } from '@/ui/components/count-badge';
import { Icon } from '@/ui/components/icon';
import { Pressable } from '@/ui/components/pressable';
import { Text } from '@/ui/components/text';
import { Tooltip } from '@/ui/components/tooltip';
import { Lockup } from '@/ui/components/lockup';
import { playHaptic } from '@/ui/haptic';
import type { IconName } from '@/ui/icons';
import { elevationStyle } from '@/ui/elevation';
import { useTheme } from '@/ui/theme';
import { radius, size, space, z } from '@/ui/tokens';

import type { AppShellProps, NavItemId } from './app-shell';
import { useBreakpoint } from './use-breakpoint';

export type RailProps = {
  /** 'icons': the narrow rail of icons alone. 'labeled': the wide rail, each icon with its label. */
  variant: 'icons' | 'labeled';
  active: NavItemId | null;
  onNavigate: (item: NavItemId) => void;
  /** The active item was chosen again. */
  onReselect: (item: NavItemId) => void;
  unread: { messages: number; activity: number };
  /** The foot of the labeled rail. Null hides it. */
  place: AppShellProps['place'];
};

/** The destinations, in the order the rail lists them under the mark. */
const RAIL_ITEMS: readonly NavItemId[] = [
  'home',
  'explore',
  'post',
  'activity',
  'messages',
  'profile',
];

// Above the content beside it, so a tooltip that is wider than the rail is not drawn under it.
const RAIL: ViewStyle = {
  paddingTop: space.x6,
  paddingBottom: space.x6,
  zIndex: z.sticky,
};
const RAIL_ICONS: ViewStyle = { ...RAIL, width: size.railIcon };
const RAIL_LABELED: ViewStyle = { ...RAIL, width: size.rail, paddingHorizontal: space.x3 };

const MARK_ICONS: ViewStyle = { alignItems: 'center', marginBottom: space.x8 };
// The mark starts where the icons under it start.
const MARK_LABELED: ViewStyle = { paddingHorizontal: space.x3, marginBottom: space.x8 };

const ITEMS: ViewStyle = { gap: space.x1 };

// As wide as the rail. The width is its own: the tooltip round a cell is as large as the cell, and
// does not stretch it.
const SLOT_ICONS: ViewStyle = { width: size.railIcon, alignItems: 'center' };
// The box keeps the press target, and with it the fill and the focus ring, to the square.
const SQUARE_BOX: ViewStyle = { width: size.target };
const SQUARE: ViewStyle = {
  width: size.target,
  height: size.target,
  alignItems: 'center',
  justifyContent: 'center',
  borderRadius: radius.control,
};
const CORNER: ViewStyle = { position: 'absolute', top: -space.x1, right: -space.x2 };

const ROW: ViewStyle = {
  minHeight: size.railItem,
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x3,
  paddingHorizontal: space.x3,
  borderRadius: radius.control,
};
const ROW_LABEL: ViewStyle = { flex: 1 };
// The badges stand outside the link, so the link's visible words are its label alone and its name
// starts with them. The labeled row keeps the badge's room with a twin that has no height and is
// never seen; the badge itself is drawn over that room.
const BADGE_ROOM: ViewStyle = { height: 0, overflow: 'hidden' };
const ROW_BADGE: ViewStyle = {
  position: 'absolute',
  top: 0,
  bottom: 0,
  right: space.x3,
  justifyContent: 'center',
};
// At a larger text size a word and a wide count do not fit the row at its usual spacing: the count
// goes to the row's edge and the gap before it closes, so the word keeps its line.
const ROW_TIGHT: ViewStyle = { paddingRight: space.x1 };
const BADGE_ROOM_TIGHT: ViewStyle = { marginLeft: -space.x3 };
const ROW_BADGE_TIGHT: ViewStyle = { right: space.x1 };
// Over the square of the icons rail, with the icon's box where the square draws the icon.
const SQUARE_BADGE: ViewStyle = {
  position: 'absolute',
  top: 0,
  left: 0,
  width: size.target,
  height: size.target,
  alignItems: 'center',
  justifyContent: 'center',
};
const ICON_BOX: ViewStyle = { width: size.icon.standard, height: size.icon.standard };

/** The id of the Messages badge: the one count a journey reads on the way into Messages. */
const MESSAGES_BADGE = 'messages.unread-badge';

const SPACER: ViewStyle = { flex: 1 };
// The foot is a row card: the place and its counts.
const FOOT: ViewStyle = {
  marginTop: space.x6,
  padding: space.rowPadding,
  borderRadius: radius.row,
};
const FOOT_COUNTS: ViewStyle = { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.x1 };

/** A middle dot between the two counts of the foot: it holds no letter, so it is not a string of the catalog. */
const DOT = '·';

function iconOf(item: NavItemId, active: boolean): IconName {
  switch (item) {
    case 'home':
      return active ? 'homeFilled' : 'home';
    case 'explore':
      return active ? 'exploreFilled' : 'explore';
    case 'post':
      return 'plus';
    case 'activity':
      return active ? 'activityFilled' : 'activity';
    case 'messages':
      return active ? 'messagesFilled' : 'messages';
    case 'profile':
      return active ? 'profileFilled' : 'profile';
    default:
      return assertNever(item);
  }
}

type RailItemProps = {
  item: NavItemId;
  variant: RailProps['variant'];
  isActive: boolean;
  /** The word the labeled rail shows, and the tooltip of a cell of the icons rail. */
  label: string;
  /** The accessible name: the label, with the unread count when there is one. */
  name: string;
  /** The unread count; 0 draws no badge. */
  count: number;
  onPress: () => void;
};

/** One destination: a row in the labeled rail, a square in the icons rail. */
function RailItem({
  item,
  variant,
  isActive,
  label,
  name,
  count,
  onPress,
}: RailItemProps): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  // True when text is drawn larger than the type roles give it, by the app's scale or the system's.
  const tight = count > 0 && theme.textScale * layout.fontScale > 1;
  // Post opens the create dialog and goes nowhere itself.
  const role = item === 'post' ? 'button' : 'link';
  const testID = `shell.rail-${item}`;
  const icon = <Icon name={iconOf(item, isActive)} tone={isActive ? 'brand' : 'primary'} />;
  const badgeId = item === 'messages' ? { testID: MESSAGES_BADGE } : {};

  if (variant === 'labeled') {
    return (
      <View>
        <Pressable
          role={role}
          current={isActive}
          label={name}
          testID={testID}
          feedback="moveAndFill"
          hover="fill"
          radius={radius.control}
          onPress={onPress}
        >
          <View
            style={[
              ROW,
              tight ? ROW_TIGHT : null,
              isActive ? { backgroundColor: theme.color.tintBlue } : null,
            ]}
          >
            {icon}
            <View style={ROW_LABEL}>
              {/* One word on one line: it is cut at the row's end, never broken inside itself. */}
              <Text
                role={isActive ? 'bodyStrong' : 'body'}
                tone={isActive ? 'brand' : 'primary'}
                numberOfLines={1}
              >
                {label}
              </Text>
            </View>
            {count > 0 ? (
              <View style={[BADGE_ROOM, tight ? BADGE_ROOM_TIGHT : null]} pointerEvents="none">
                <CountBadge count={count} size="row" />
              </View>
            ) : null}
          </View>
        </Pressable>
        {count > 0 ? (
          <View style={[ROW_BADGE, tight ? ROW_BADGE_TIGHT : null]} pointerEvents="none">
            <CountBadge count={count} size="row" {...badgeId} />
          </View>
        ) : null}
      </View>
    );
  }

  return (
    // The icons rail shows no word, so a tooltip names each cell.
    <Tooltip text={label}>
      <View style={SLOT_ICONS}>
        <View style={SQUARE_BOX}>
          <Pressable
            role={role}
            current={isActive}
            label={name}
            testID={testID}
            feedback="move"
            hover="fill"
            radius={radius.control}
            onPress={onPress}
          >
            {({ swapsFill }) => (
              <View
                style={[
                  SQUARE,
                  isActive ? { backgroundColor: theme.color.tintBlue } : null,
                  // Under reduced motion the press shows as a fill (PC6A-21).
                  swapsFill ? { backgroundColor: theme.color.pressedBg } : null,
                ]}
              >
                {icon}
              </View>
            )}
          </Pressable>
          {count > 0 ? (
            <View style={SQUARE_BADGE} pointerEvents="none">
              <View style={ICON_BOX}>
                <View style={CORNER}>
                  <CountBadge count={count} size="corner" {...badgeId} />
                </View>
              </View>
            </View>
          ) : null}
        </View>
      </View>
    </Tooltip>
  );
}

/**
 * C-Rail: the left navigation of the medium and expanded shells. The lockup, then the six
 * destinations; the active one is a soft blue fill with the filled icon, and nothing else. It has
 * no edge line, is as tall as the row it sits in and never scrolls with the page.
 */
export function Rail({
  variant,
  active,
  onNavigate,
  onReselect,
  unread,
  place,
}: RailProps): JSX.Element {
  const theme = useTheme();
  const { t } = useTranslation('common');
  const labeled = variant === 'labeled';

  const labelOf = (item: NavItemId): string => {
    switch (item) {
      case 'home':
        return t('ui.nav.home');
      case 'explore':
        return t('ui.nav.explore');
      case 'post':
        return t('ui.nav.post');
      case 'activity':
        return t('ui.nav.activity');
      case 'messages':
        return t('ui.nav.messages');
      case 'profile':
        return t('ui.nav.profile');
      default:
        return assertNever(item);
    }
  };

  const countOf = (item: NavItemId): number => {
    if (item === 'messages') return unread.messages;
    if (item === 'activity') return unread.activity;
    return 0;
  };

  const choose = (item: NavItemId): void => {
    // C-AppShell's handler sends the reselect signal, so the rail sends none itself.
    if (item === active) {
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
      testID="shell.rail"
      style={[labeled ? RAIL_LABELED : RAIL_ICONS, { backgroundColor: theme.color.bg }]}
    >
      <View style={labeled ? MARK_LABELED : MARK_ICONS}>
        <Lockup form={labeled ? 'full' : 'tile'} capHeight={size.wordmarkCap.rail} />
      </View>
      <View style={ITEMS}>
        {RAIL_ITEMS.map((item) => {
          const label = labelOf(item);
          const count = countOf(item);
          return (
            <RailItem
              key={item}
              item={item}
              variant={variant}
              isActive={item === active}
              label={label}
              name={count > 0 ? t('ui.nav.itemUnread', { item: label, count }) : label}
              count={count}
              onPress={() => {
                choose(item);
              }}
            />
          );
        })}
      </View>
      {labeled && place !== null ? (
        <>
          <View style={SPACER} />
          <View
            style={[
              FOOT,
              elevationStyle(theme.name, 'raised'),
              { backgroundColor: theme.color.surface },
            ]}
          >
            {/* A long place takes two lines and never pushes the counts off the foot. */}
            <Text role="eyebrow" tone="secondary" numberOfLines={2}>
              {place.name}
            </Text>
            <View style={FOOT_COUNTS}>
              <Text role="caption" tone="secondary">
                {t('ui.nav.districts', { count: place.districtCount })}
              </Text>
              <Text role="caption" tone="secondary" hidden>
                {DOT}
              </Text>
              <Text role="caption" tone="secondary">
                {t('ui.nav.offices', { count: place.officeCount })}
              </Text>
            </View>
          </View>
        </>
      ) : null}
    </View>
  );
}
