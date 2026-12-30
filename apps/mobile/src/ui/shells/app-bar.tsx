import { assertNever } from '@citizenrun/shared';
import { useRef } from 'react';
import type { JSX, ReactNode, RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { HostInstance, TextInstance, ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { IconButton } from '@/ui/components/icon-button';
import type { IconButtonProps } from '@/ui/components/icon-button';
import { Lockup } from '@/ui/components/lockup';
import { useOnGradientSurface } from '@/ui/components/pressable';
import { ShareIconButton } from '@/ui/components/share-icon-button';
import { Text } from '@/ui/components/text';
import { useFocusOnMount } from '@/ui/focus';
import type { IconName } from '@/ui/icons';
import { useTheme } from '@/ui/theme';
import { size, space, z } from '@/ui/tokens';

import { useBreakpoint } from './use-breakpoint';

type BarAction = {
  icon: IconName;
  label: string;
  /** The action is on: a page that is saved. Its icon is the filled one the caller gives. */
  selected?: boolean;
  onPress: () => void;
  testID: string;
};

type BarLook = Pick<IconButtonProps, 'variant' | 'ringInside'>;

/**
 * How the controls of the bar are drawn: on a hero as glass discs with room all round. Everywhere
 * else they stand closer to the window's edges than a focus ring is wide, so the ring is inside them.
 */
function barLook(onHero: boolean): BarLook {
  return onHero ? { variant: 'glass' } : { ringInside: true };
}

/** An action of the bar. The share icon says that it waits while its window is on the way. */
function BarButton({ icon, ...button }: BarAction & BarLook): JSX.Element {
  return icon === 'share' ? (
    <ShareIconButton {...button} />
  ) : (
    <IconButton {...button} icon={icon} />
  );
}

export type AppBarProps =
  | {
      variant: 'home';
      /** One compact action beside the wordmark when the message shortcut is absent. */
      discovery?: ReactNode;
      unreadMessages: number;
      /** Where Messages is: the button is then a link to it, and `onOpenMessages` is not called. */
      messagesHref?: string;
      /** The ids of the button and of its badge, in place of the bar's own. */
      partTestIDs?: Partial<Record<'messages' | 'messagesBadge', string>>;
      /** Null: no Messages button and no badge. */
      onOpenMessages: (() => void) | null;
    }
  | {
      variant: 'screen';
      title: string | null;
      /** Null: no back button. */
      onBack: (() => void) | null;
      /** The back button's name, in place of the usual one. */
      backLabel?: string;
      action?: BarAction | null;
      /** A second action, before the other: the share icon of a person's page. */
      lead?: BarAction | null;
      /** Set on the box that holds the action: what a menu the action opens stands by. */
      actionRef?: RefObject<HostInstance | null>;
      /** Replaces the title. */
      center?: ReactNode;
      /** The bar of a pane: its line stands on the line of the head of the pane beside it. */
      besidePane?: boolean;
    };

type HomeBarProps = Extract<AppBarProps, { variant: 'home' }>;
type ScreenBarProps = Extract<AppBarProps, { variant: 'screen' }>;

const HOME_BAR: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'space-between',
};
const SCREEN_BAR: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  zIndex: z.sticky,
};
// Both slots are drawn even when empty, so a title stays centered.
const SLOT: ViewStyle = { width: size.target, minHeight: size.target };
// With two actions both slots are as wide as the two.
const SLOT_OF_TWO: ViewStyle = { ...SLOT, width: 2 * size.target };
const TWO: ViewStyle = { flexDirection: 'row' };
const TITLE: ViewStyle = { flex: 1 };
const INSET_COVER: ViewStyle = {
  position: 'absolute',
  top: 0,
  left: 0,
  right: 0,
  zIndex: z.sticky,
};

/**
 * The bar's own room at a side that holds a control. A plain icon button draws nothing around its
 * glyph, so the glyph is what lines up with the gutter; a glass disc is drawn to the edge of its
 * target, so on a hero the target itself stands on the gutter.
 */
function sideRoom(onHero: boolean, gutter: number): number {
  return onHero ? gutter : space.x1;
}

/**
 * The bar's height and the room above and under its controls. On a hero the controls stand 8 under
 * the status bar, and the room the bar keeps around a target is all under them. Beside a pane its
 * controls stand as far under the edge as the controls of that pane's head.
 */
function barHeight(onHero: boolean, top: number, besidePane = false): ViewStyle {
  if (besidePane) {
    const above = top + space.x6 - (size.appBar - size.target) / 2;
    return { minHeight: above + size.appBar, paddingTop: above };
  }
  return onHero
    ? {
        minHeight: top + space.x2 + size.appBar,
        paddingTop: top + space.x2,
        paddingBottom: size.appBar - size.target,
      }
    : { minHeight: size.appBar + top, paddingTop: top };
}

/** The bar of Home at compact: the lockup at the gutter and the way to Messages. It scrolls away with the page. */
function HomeBar({
  unreadMessages,
  messagesHref,
  partTestIDs,
  onOpenMessages,
  discovery,
}: HomeBarProps): JSX.Element | null {
  const theme = useTheme();
  const layout = useBreakpoint();
  const insets = useSafeAreaInsets();
  const { t } = useTranslation('common');
  const onHero = useOnGradientSurface();
  // At medium and expanded the mark and Messages are in the rail: only the top inset is kept.
  if (layout.breakpoint !== 'compact') {
    return onHero ? <View style={{ height: insets.top }} /> : <AppBarInset />;
  }
  const messages = t('ui.nav.messages');
  return (
    <View
      style={[
        HOME_BAR,
        barHeight(onHero, insets.top),
        { paddingLeft: layout.gutter, paddingRight: sideRoom(onHero, layout.gutter) },
        // On a hero the bar has no ground of its own.
        onHero ? null : { backgroundColor: theme.color.bg },
      ]}
    >
      <Lockup form="full" capHeight={size.wordmarkCap.appBar} />
      {onOpenMessages === null ? (
        discovery
      ) : (
        <IconButton
          icon="messages"
          {...barLook(onHero)}
          badge={unreadMessages}
          label={
            unreadMessages > 0
              ? t('ui.nav.itemUnread', { item: messages, count: unreadMessages })
              : messages
          }
          testID={partTestIDs?.messages ?? 'shell.app-bar-messages'}
          {...(partTestIDs?.messagesBadge === undefined
            ? {}
            : { badgeTestID: partTestIDs.messagesBadge })}
          {...(messagesHref === undefined ? { onPress: onOpenMessages } : { href: messagesHref })}
        />
      )}
    </View>
  );
}

/**
 * The bar of every other screen: back, the title as the screen's heading, one action. It stays at
 * the top. What stands in the title's place runs to the gutter at a side with no control: a slot is
 * kept empty only to hold a title in the middle.
 */
function ScreenBar({
  title,
  onBack,
  backLabel,
  action,
  lead = null,
  actionRef,
  center,
  besidePane = false,
}: ScreenBarProps): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const insets = useSafeAreaInsets();
  const { t } = useTranslation('common');
  const onHero = useOnGradientSurface();
  const titleRef = useRef<TextInstance>(null);
  // A screen reader announces the screen by its heading.
  useFocusOnMount(titleRef);
  // One action alone stands in the slot at the edge, whichever of the two it is.
  const atEdge = action ?? lead;
  const before = action === undefined || action === null ? null : lead;
  const slot = before === null ? SLOT : SLOT_OF_TWO;
  const replaced = center !== undefined && center !== null;
  const side = sideRoom(onHero, layout.gutter);
  // The rest of the gutter beside the bar's own padding.
  const toGutter: ViewStyle = { width: Math.max(0, layout.gutter - side) };
  return (
    <View
      style={[
        SCREEN_BAR,
        barHeight(onHero, insets.top, besidePane),
        { paddingLeft: side, paddingRight: side },
        // On a hero the bar has no ground of its own.
        onHero ? null : { backgroundColor: theme.color.bg },
      ]}
    >
      <View style={replaced && onBack === null ? toGutter : slot}>
        {onBack === null ? null : (
          <IconButton
            icon="back"
            {...barLook(onHero)}
            label={backLabel ?? t('ui.nav.back')}
            testID="shell.app-bar-back"
            onPress={onBack}
          />
        )}
      </View>
      <View style={TITLE}>
        {center ??
          // On a hero the title is the hero's own line: the bar draws no second one.
          (title === null || onHero ? null : (
            <Text ref={titleRef} role="bodyStrong" heading={1} numberOfLines={1} align="center">
              {title}
            </Text>
          ))}
      </View>
      <View
        style={replaced && atEdge === null ? toGutter : before === null ? slot : [slot, TWO]}
        {...(actionRef === undefined ? {} : { ref: actionRef })}
      >
        {[before, atEdge].map((each) =>
          each === null ? null : (
            <BarButton
              key={each.testID}
              icon={each.icon}
              {...barLook(onHero)}
              label={each.label}
              {...(each.selected === undefined ? {} : { selected: each.selected })}
              testID={each.testID}
              onPress={each.onPress}
            />
          ),
        )}
      </View>
    </View>
  );
}

/**
 * C-AppBar: the bar at the top of a screen. It fills the top inset with its own ground and has no
 * rule under it. On a hero it has no ground: its icons are glass discs on the hero's gutter, 8 under
 * the status bar, and the hero's title line is the screen's heading.
 */
export function AppBar(props: AppBarProps): JSX.Element | null {
  switch (props.variant) {
    case 'home':
      return <HomeBar {...props} />;
    case 'screen':
      return <ScreenBar {...props} />;
    default:
      return assertNever(props);
  }
}

/**
 * The top inset alone, filled with the bar's ground: what stands in the bar's place on a screen that
 * draws none, so its first line never sits under the status bar. It draws nothing where there is no
 * inset.
 */
export function AppBarInset(): JSX.Element | null {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  if (insets.top <= 0) {
    return null;
  }
  return <View style={{ height: insets.top, backgroundColor: theme.color.bg }} />;
}

/**
 * The ground under the status bar, for a screen whose bar scrolls away: content never shows there.
 * It draws nothing where there is no inset.
 */
export function AppBarInsetCover(): JSX.Element | null {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  if (insets.top <= 0) {
    return null;
  }
  return (
    <View
      style={[INSET_COVER, { height: insets.top, backgroundColor: theme.color.bg }]}
      pointerEvents="none"
      aria-hidden={true}
      accessibilityElementsHidden={true}
      importantForAccessibility="no-hide-descendants"
    />
  );
}
