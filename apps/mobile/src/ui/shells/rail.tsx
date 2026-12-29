import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { badgeOf, NAV_ITEMS } from '@/lib/nav-items';
import type { NavBadges, NavItemId } from '@/lib/nav-items';
import { AccountMenu } from '@/ui/components/account-menu';
import { Button } from '@/ui/components/button';
import { CountBadge } from '@/ui/components/count-badge';
import { Icon } from '@/ui/components/icon';
import { IconButton } from '@/ui/components/icon-button';
import { Pressable } from '@/ui/components/pressable';
import { Text } from '@/ui/components/text';
import { Tooltip } from '@/ui/components/tooltip';
import { Lockup } from '@/ui/components/lockup';
import { playHaptic } from '@/ui/haptic';
import type { IconName } from '@/ui/icons';
import { elevationStyle } from '@/ui/elevation';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space, z } from '@/ui/tokens';

import { CHATS_BADGE, navIcon, useNavWords } from './nav-look';
import type { ShellViewer } from './viewer';
import { useBreakpoint } from './use-breakpoint';

export type RailProps = {
  /** 'icons': the narrow rail of icons alone. 'labeled': the wide rail, each icon with its label. */
  variant: 'icons' | 'labeled';
  active: NavItemId | null;
  onNavigate: (item: NavItemId) => void;
  /** The active item was chosen again. */
  onReselect: (item: NavItemId) => void;
  unread: NavBadges;
  /** Whose rail it is: it decides the destinations and the foot. */
  viewer: ShellViewer;
  /** The way to search, where the page has no search field of its own; null where it has one. */
  search: RailSearch | null;
};

/** Search is no destination: a small control over them, with the key that does the same. */
export type RailSearch = { onPress: () => void; hasKey: boolean };

/** A row of the rail: a destination, or "How we count", which is no tab of the app. */
type RailEntryId = NavItemId | 'method';

/** What a person with an account sees under the mark, in order. */
const ACCOUNT_ENTRIES: readonly RailEntryId[] = NAV_ITEMS.map(({ id }) => id);
/** A visitor's: only what works without an account. */
const VISITOR_ENTRIES: readonly RailEntryId[] = ['explore'];
const VISITOR_METHOD_ENTRIES: readonly RailEntryId[] = [...VISITOR_ENTRIES, 'method'];
const NO_ENTRIES: readonly RailEntryId[] = [];

// Above the content beside it, so a tooltip that is wider than the rail is not drawn under it.
const RAIL: ViewStyle = {
  paddingTop: space.x6,
  paddingBottom: space.x4,
  zIndex: z.sticky,
};
// The line down the rail's edge, over it: it takes no room from the rows.
const EDGE: ViewStyle = {
  position: 'absolute',
  top: 0,
  bottom: 0,
  right: 0,
  width: rule.hairline,
};
// The rows take what the foot leaves.
const ROWS: ViewStyle = { flex: 1 };
// A scroller cuts what leaves it, so it is as wide as the rail and a little higher than its rows:
// the ring round a row with the focus is drawn whole.
const SCROLL_LABELED: ViewStyle = { flex: 1, marginHorizontal: -space.x3, marginTop: -space.x2 };
const SCROLL_ICONS: ViewStyle = { flex: 1, marginTop: -space.x2 };
const FOOT: ViewStyle = { marginTop: space.x4, gap: space.x1 };
// The room of the person's row while it loads, so that Settings stands where it will stay.
const PERSON_ROOM_LABELED: ViewStyle = { minHeight: size.listRowMin };
const PERSON_ROOM_ICONS: ViewStyle = { minHeight: size.target };
const RAIL_ICONS: ViewStyle = { ...RAIL, width: size.railIcon };
const RAIL_LABELED: ViewStyle = { ...RAIL, width: size.rail, paddingHorizontal: space.x3 };

const MARK_ICONS: ViewStyle = { alignItems: 'center', marginBottom: space.x3 };
// The mark starts where the icons under it start.
const MARK_LABELED: ViewStyle = { paddingHorizontal: space.x3, marginBottom: space.x3 };
// The room of Search is there on every page, so the destinations never move.
const SEARCH_ROOM: ViewStyle = { minHeight: size.target, marginBottom: space.x3 };
const SEARCH_ROOM_ICONS: ViewStyle = { ...SEARCH_ROOM, alignItems: 'center' };
const SEARCH_ROW: ViewStyle = {
  minHeight: size.target,
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x3,
  paddingHorizontal: space.x3,
  borderRadius: radius.control,
};

const ITEMS: ViewStyle = { gap: space.x1 };
const SCROLLED: ViewStyle = { ...ITEMS, paddingVertical: space.x2 };
const SCROLLED_LABELED: ViewStyle = { ...SCROLLED, paddingHorizontal: space.x3 };

/** What a foot takes at 100% text: a person's two rows, or a visitor's card. */
const FOOT_ROOM = {
  account: size.railItem + size.listRowMin,
  visitor: size.listRowMin * 3,
} as const;
/** The rail's own room over and under the rows and the foot, with the mark. */
const CHROME_ROOM =
  space.x6 + size.chipSmall + space.x3 * 2 + size.target + space.x4 * 2 + space.x1;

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

/** The key that opens search, as it stands on a keyboard. */
const SEARCH_KEY = '/';

// A visitor's one standing prompt.
const PROMPT: ViewStyle = { padding: space.rowPadding, borderRadius: radius.row, gap: space.x2 };

function iconOf(item: RailEntryId | 'settings', active: boolean): IconName {
  if (item === 'method') return 'info';
  return item === 'settings' ? 'settings' : navIcon(item, active);
}

type RailItemProps = {
  item: RailEntryId | 'settings';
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
  const testID = `shell.rail-${item}`;
  const icon = <Icon name={iconOf(item, isActive)} tone={isActive ? 'brand' : 'primary'} />;
  const badgeId = item === 'chats' ? { testID: CHATS_BADGE } : {};

  if (variant === 'labeled') {
    return (
      <View>
        <Pressable
          role="link"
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
            role="link"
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

/** The way to search. The key beside the word is a hint for the eye: a screen reader hears the name. */
function SearchControl({
  variant,
  search,
}: {
  variant: RailProps['variant'];
  search: RailSearch;
}): JSX.Element {
  const { t } = useTranslation('common');
  const label = t('ui.nav.search');
  if (variant === 'icons') {
    return (
      <IconButton icon="search" label={label} testID="shell.rail-search" onPress={search.onPress} />
    );
  }
  return (
    <Pressable
      role="button"
      label={label}
      testID="shell.rail-search"
      feedback="moveAndFill"
      hover="fill"
      radius={radius.control}
      onPress={search.onPress}
    >
      <View style={SEARCH_ROW}>
        <Icon name="search" tone="secondary" />
        <View style={ROW_LABEL}>
          <Text role="body" tone="secondary" numberOfLines={1}>
            {label}
          </Text>
        </View>
        {search.hasKey ? (
          <Text role="caption" tone="secondary" hidden>
            {SEARCH_KEY}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

/** A visitor's prompt at the foot of the labeled rail; the icons rail has one icon that signs up. */
function VisitorFoot({
  variant,
  onSignUp,
  onLogIn,
}: {
  variant: RailProps['variant'];
  onSignUp: () => void;
  onLogIn: () => void;
}): JSX.Element {
  const theme = useTheme();
  const { t } = useTranslation('common');
  const signUp = t('ui.visitor.signUp');
  if (variant === 'icons') {
    return (
      <Tooltip text={signUp}>
        <View style={SLOT_ICONS}>
          <IconButton
            icon="profile"
            label={signUp}
            testID="shell.rail-sign-up"
            onPress={onSignUp}
          />
        </View>
      </Tooltip>
    );
  }
  return (
    <View
      style={[
        PROMPT,
        elevationStyle(theme.name, 'raised'),
        { backgroundColor: theme.color.surface },
      ]}
    >
      <Text role="label">{t('ui.visitor.prompt')}</Text>
      <Button
        variant="primary"
        fullWidth={true}
        label={signUp}
        testID="shell.rail-sign-up"
        onPress={onSignUp}
      />
      <Button
        variant="quiet"
        fullWidth={true}
        label={t('ui.visitor.logIn')}
        testID="shell.rail-log-in"
        onPress={onLogIn}
      />
    </View>
  );
}

/**
 * C-Rail: the left navigation of the medium and expanded shells, at the window's left edge and as
 * tall as the window. The lockup, then the destinations; the active one is a soft blue fill with
 * the filled icon, and nothing else. At its foot, the settings and the person's own menu, or a
 * visitor's one prompt. It never scrolls with the page.
 */
export function Rail({
  variant,
  active,
  onNavigate,
  onReselect,
  unread,
  viewer,
  search,
}: RailProps): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const { t } = useTranslation(['common', 'settings']);
  const words = useNavWords();
  const labeled = variant === 'labeled';
  const entries =
    viewer.kind === 'unknown'
      ? NO_ENTRIES
      : viewer.kind === 'visitor'
        ? viewer.onHowWeCount === null
          ? VISITOR_ENTRIES
          : VISITOR_METHOD_ENTRIES
        : ACCOUNT_ENTRIES;
  // On a settings page the Settings row is where the person is, not the tab it was opened from.
  const current = viewer.kind === 'account' && viewer.inSettings ? null : active;

  // The method page's own catalog loads with that page; the rail stands on every page.
  const labelOf = (item: RailEntryId): string =>
    item === 'method' ? t('common:ui.nav.method') : words.label(item);

  const countOf = (item: RailEntryId): number => {
    const entry = NAV_ITEMS.find(({ id }) => id === item);
    return entry === undefined ? 0 : badgeOf(entry, unread);
  };

  const choose = (item: RailEntryId): void => {
    if (item === 'method') {
      if (viewer.kind === 'visitor') viewer.onHowWeCount?.();
      return;
    }
    // C-AppShell's handler sends the reselect signal, so the rail sends none itself.
    if (item === current) {
      onReselect(item);
      return;
    }
    playHaptic('selection');
    onNavigate(item);
  };

  const settings = t('settings:title');
  const rows = entries.map((item) => {
    const label = labelOf(item);
    const count = countOf(item);
    return (
      <RailItem
        key={item}
        item={item}
        variant={variant}
        isActive={
          item === 'method' ? viewer.kind === 'visitor' && viewer.onMethodPage : item === current
        }
        label={label}
        name={item === 'method' ? label : words.name(item, count)}
        count={count}
        onPress={() => {
          choose(item);
        }}
      />
    );
  });
  // In a window too short for every row the rows scroll and the foot stays in reach. Otherwise
  // nothing here scrolls, so a tooltip wider than the icons rail is never cut.
  const needed =
    CHROME_ROOM +
    entries.length * (size.railItem + space.x1) +
    (viewer.kind === 'visitor' ? FOOT_ROOM.visitor : FOOT_ROOM.account) * theme.textScale;
  const scrolls = layout.freeHeight < needed;
  return (
    <View
      role="navigation"
      aria-label={t('common:ui.nav.main')}
      testID="shell.rail"
      style={[labeled ? RAIL_LABELED : RAIL_ICONS, { backgroundColor: theme.color.bg }]}
    >
      <View style={[EDGE, { backgroundColor: theme.color.ruleSoft }]} pointerEvents="none" />
      <View style={labeled ? MARK_LABELED : MARK_ICONS}>
        <Lockup form={labeled ? 'full' : 'tile'} capHeight={size.wordmarkCap.rail} />
      </View>
      <View style={labeled ? SEARCH_ROOM : SEARCH_ROOM_ICONS}>
        {search === null ? null : <SearchControl variant={variant} search={search} />}
      </View>
      {scrolls ? (
        <ScrollView
          style={labeled ? SCROLL_LABELED : SCROLL_ICONS}
          contentContainerStyle={labeled ? SCROLLED_LABELED : SCROLLED}
          showsVerticalScrollIndicator={false}
        >
          {rows}
        </ScrollView>
      ) : (
        <View style={[ROWS, ITEMS]}>{rows}</View>
      )}
      {viewer.kind === 'visitor' ? (
        <View style={FOOT}>
          <VisitorFoot variant={variant} onSignUp={viewer.onSignUp} onLogIn={viewer.onLogIn} />
        </View>
      ) : viewer.kind === 'account' ? (
        <View style={FOOT}>
          <RailItem
            item="settings"
            variant={variant}
            isActive={viewer.inSettings}
            label={settings}
            name={settings}
            count={0}
            onPress={viewer.onSettings}
          />
          {viewer.account === null ? (
            <View style={labeled ? PERSON_ROOM_LABELED : PERSON_ROOM_ICONS} />
          ) : (
            <AccountMenu
              variant={labeled ? 'labeled' : 'icon'}
              account={viewer.account}
              themeChoice={viewer.themeChoice}
              onProfile={() => {
                choose('profile');
              }}
              onSettings={viewer.onSettings}
              onAppearance={viewer.onAppearance}
              onLogOut={viewer.onLogOut}
            />
          )}
        </View>
      ) : null}
    </View>
  );
}
