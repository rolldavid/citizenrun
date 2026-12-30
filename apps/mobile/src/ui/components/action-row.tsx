import { assertNever } from '@citizenrun/shared';
import { useEffect, useState } from 'react';
import type { JSX, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { DiscussForm } from '@/lib/discuss-slot';
import { useRunPress } from '@/lib/run-request';
import { elevationStyle } from '@/ui/elevation';
import { playHaptic } from '@/ui/haptic';
import { motion, useFade, useStamp } from '@/ui/motion';
import type { AnimatedStyle } from '@/ui/motion';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTight } from '@/ui/shells/use-tight';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space, z } from '@/ui/tokens';

import { Button } from './button';
import { useLargerText } from './crowded-beside';
import { IconButton } from './icon-button';
import { ShareIconButton } from './share-icon-button';
import { useDoneStamp, WidthLock } from './width-lock';

export type RunSlot =
  | { state: 'idle' }
  | { state: 'running' }
  /** The label says why: "Filing closed", "No date yet". */
  | { state: 'unavailable'; label: string };

type Part = 'run' | 'follow' | 'bookmark' | 'share';

export type ActionRowProps =
  | {
      kind: 'office';
      /** 'row' (default): under a card, in a sheet. 'sticky': the office page's bar. 'stacked': the desktop action card. */
      layout?: 'row' | 'sticky' | 'stacked';
      /** 'sticky' only: room past the gutter at each side, where the bar is wider than the page's content. */
      sideRoom?: number;
      run: RunSlot;
      following: boolean;
      bookmarked: boolean;
      onRun: () => void;
      /** Null: the control is not offered and is not drawn. */
      onToggleFollow: (() => void) | null;
      onToggleBookmark: (() => void) | null;
      /**
       * 'sticky' and 'stacked': the way into the office's conversation, beside Follow, drawn in the
       * form asked for. Left out, or null, its place is not kept.
       */
      discuss?: ((form: DiscussForm) => ReactNode) | null;
      /** 'row' only: the share icon beside the bookmark. Left out, or null, it is not drawn; 'held' keeps its place empty. */
      onShare?: (() => void) | 'held' | null;
      /** The item the row acts on: a done state stamps once for each press on it. */
      itemKey: string;
      /** The ids a screen names for the row's parts; a part without one is `<testID>-<part>` (D-522). */
      partTestIDs?: Partial<Record<Part, string>>;
      testID: string;
    }
  | {
      /** A title page, the Nationwide story: one button across the two slots, and the empty third slot. */
      kind: 'single';
      label: string;
      onPress?: () => void;
      href?: string;
      /** The button's own id; the row round it is `<testID>-row`. */
      testID: string;
    }
  | {
      /** A prompt for the viewer's place: two buttons in the two slots, and the empty third slot. */
      kind: 'location';
      partTestIDs?: Partial<Record<'primary' | 'secondary', string>>;
      primaryLabel: string;
      primaryDisabled?: boolean;
      onPrimary: () => void;
      secondaryLabel: string;
      onSecondary: () => void;
      /** The row's id; the buttons are `<testID>-primary` and `<testID>-secondary`. */
      testID: string;
    };

type OfficeRowProps = Extract<ActionRowProps, { kind: 'office' }>;
type SingleRowProps = Extract<ActionRowProps, { kind: 'single' }>;
type LocationRowProps = Extract<ActionRowProps, { kind: 'location' }>;
type RowLayout = NonNullable<OfficeRowProps['layout']>;

/**
 * The style that stamps Run's content when it becomes "Running" (MO-run): from the run scale onto
 * the stamp spring, with the success haptic, once for each change from idle to running while the
 * row is mounted. A row that mounts running plays nothing, and a run that ends cuts back.
 */
function useRunStamp(state: RunSlot['state']): AnimatedStyle {
  const [seen, setSeen] = useState(state);
  const [playKey, setPlayKey] = useState<number | null>(null);
  // Counted while rendering, so the stamp starts in the frame "Running" is first drawn in.
  if (seen !== state) {
    setSeen(state);
    if (seen === 'idle' && state === 'running') setPlayKey((playKey ?? 0) + 1);
  }
  useEffect(() => {
    // The commitment is felt once, when it lands; a mount has no key.
    if (playKey !== null) playHaptic('success');
  }, [playKey]);
  return useStamp(playKey, { scale: motion.scale.run });
}

type RunControlProps = {
  run: RunSlot;
  layout: RowLayout;
  onRun: () => void;
  testID: string;
};

/**
 * The name of a Run button whose words are not in the long form ("Running", or why it cannot be
 * taken): the words it shows, then the long form, so what a person sees is in what is read out.
 */
function namedWith(shown: string, name: string): string {
  return `${shown}. ${name}`;
}

// Run's glow, left behind for a moment when the button becomes "Running": under the button, as
// large as it at any height, and never in the way of a press.
const RUN_GLOW: ViewStyle = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  borderRadius: radius.control,
  pointerEvents: 'none',
};

/**
 * Run: the accent button on its glow, its brand done state, or a disabled button that says why.
 * Never an icon. Pressed, it waits until the question stands. Becoming "Running" stamps once while
 * the glow fades away (MO-run).
 */
function RunControl({ run, layout, onRun, testID }: RunControlProps): JSX.Element {
  const theme = useTheme();
  const { t } = useTranslation('common');
  const isRunning = run.state === 'running';
  const { waiting, press } = useRunPress(onRun, run.state === 'idle');
  const stamp = useRunStamp(run.state);
  const glowFade = useFade(!isRunning);
  // The same answer the button gives itself, so the bar and its button change together.
  const isTight = useTight();
  // The name holds the long form whatever the button shows.
  const name = t('ui.actions.runLong');
  const short = t('ui.actions.run');
  // On the office page, in the bar and in the card, Run is the large button.
  const buttonSize = layout === 'row' ? 'md' : 'lg';

  if (run.state === 'unavailable') {
    return (
      <Button
        variant="run"
        size={buttonSize}
        label={run.label}
        accessibilityLabel={namedWith(run.label, name)}
        disabled={true}
        fullWidth={true}
        testID={testID}
      />
    );
  }

  const running = isRunning;
  const idleLabel = layout === 'row' ? short : name;
  const runningLabel = t('ui.actions.running');
  const drawn = running ? (
    <Button
      variant="primary"
      size={buttonSize}
      label={runningLabel}
      done={true}
      accessibilityLabel={namedWith(runningLabel, name)}
      selected={true}
      fullWidth={true}
      onPress={onRun}
      testID={testID}
    />
  ) : (
    <Button
      variant="run"
      size={buttonSize}
      label={idleLabel}
      {...(layout === 'row' ? {} : { shortLabel: short })}
      accessibilityLabel={name}
      busy={waiting}
      fullWidth={true}
      onPress={press}
      testID={testID}
    />
  );
  const button = (
    <View>
      {/* The glow is the idle button's own; this copy shows only while it fades after the change. */}
      <Animated.View
        style={[RUN_GLOW, running ? elevationStyle(theme.name, 'run') : null, glowFade]}
        aria-hidden={true}
        accessibilityElementsHidden={true}
        importantForAccessibility="no-hide-descendants"
      />
      <Animated.View style={stamp}>{drawn}</Animated.View>
    </View>
  );
  // Under a card the two slots are equal whatever they hold.
  if (layout === 'row') {
    return button;
  }
  const twin = running
    ? { label: isTight ? short : idleLabel, done: false }
    : { label: runningLabel, done: true };
  return <WidthLock twin={twin}>{button}</WidthLock>;
}

type ToggleProps = { on: boolean; onToggle: () => void; layout: RowLayout; testID: string };

/** Follow: a surface button, and the brand button with the check once following. */
function FollowControl({ on, onToggle, layout, testID }: ToggleProps): JSX.Element {
  const { t } = useTranslation('common');
  const stamp = useDoneStamp(on);
  const follow = t('ui.actions.follow');
  const following = t('ui.actions.following');
  // The haptic marks the commitment, never its undoing (MO-follow).
  const turning = on
    ? { accessibilityHint: t('ui.actions.unfollowHint') }
    : { haptic: 'medium' as const };
  // Beside the bar's large Run, Follow is as high as it.
  const buttonSize = layout === 'sticky' ? 'lg' : 'md';
  // In the bar the check would take the room of Run's own words on a phone: there the brand fill and
  // "Following" say it.
  const checked = layout !== 'sticky';
  return (
    <WidthLock twin={on ? { label: follow, done: false } : { label: following, done: checked }}>
      <Animated.View style={stamp}>
        <Button
          variant={on ? 'primary' : 'secondary'}
          size={buttonSize}
          label={on ? following : follow}
          done={on && checked}
          selected={on}
          fullWidth={true}
          onPress={onToggle}
          testID={testID}
          {...turning}
        />
      </Animated.View>
    </WidthLock>
  );
}

/**
 * Bookmark: an icon button whose icon fills once bookmarked. Plain under a card; framed on the office
 * page, in its bar and in its action card.
 */
function BookmarkControl({ on, onToggle, layout, testID }: ToggleProps): JSX.Element {
  const { t } = useTranslation('common');
  const stamp = useDoneStamp(on);
  return (
    <Animated.View style={stamp}>
      <IconButton
        variant={layout === 'row' ? 'plain' : 'framed'}
        icon="bookmark"
        selectedIcon="bookmarkFilled"
        selected={on}
        label={on ? t('ui.actions.bookmarked') : t('ui.actions.bookmark')}
        onPress={onToggle}
        testID={testID}
        {...(on ? {} : { haptic: 'light' as const })}
      />
    </Animated.View>
  );
}

const SLOT: ViewStyle = { flex: 1, minWidth: 0 };
// As wide as its button's wider state, and never squeezed.
const SLOT_NATURAL: ViewStyle = { flexShrink: 0 };
const SLOT_FIXED: ViewStyle = { width: size.target };
// Two icons at the edge stand target to target, which leaves the buttons their words on a phone.
const PAIR: ViewStyle = { flexDirection: 'row' };

const ROW: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x2,
  minHeight: size.actionRow,
  paddingVertical: space.x2,
  paddingHorizontal: space.cardPadding,
};
const STICKY: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x2,
  borderTopWidth: rule.hairline,
  paddingTop: space.x3,
  zIndex: z.sticky,
};
const STACKED: ViewStyle = { gap: space.x2 };
const STACKED_ROW: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x2 };

type FrameProps = { testID: string; children: ReactNode; sideRoom?: number };

/** The row under a card: inside the card's own padding at every width. */
function RowFrame({ testID, children }: FrameProps): JSX.Element {
  return (
    <View testID={testID} style={ROW}>
      {children}
    </View>
  );
}

type RowGridProps = {
  testID: string;
  /** Slot 1; with `second` null it spans slots 1 and 2 and the gap between them. */
  first: ReactNode;
  second: ReactNode | null;
  /** Slot 3, at the right edge: the bookmark, or null for the slot left empty (D-513). */
  third: ReactNode | null;
  /** A second fixed slot at the edge, before the bookmark: the share icon. Left out, it takes no room. */
  share?: ReactNode;
};

/**
 * The grid of every row under a card: two equal slots, then the fixed slot at the right edge. One
 * layout for an office's three actions, a title page's one button and a prompt's two, so the three
 * can never differ. The third slot is always there, as wide as a target, whatever it holds.
 */
function RowGrid({ testID, first, second, third, share = null }: RowGridProps): JSX.Element {
  return (
    <RowFrame testID={testID}>
      <View style={SLOT}>{first}</View>
      {second === null ? null : <View style={SLOT}>{second}</View>}
      {share === null ? (
        <View style={SLOT_FIXED}>{third}</View>
      ) : (
        <View style={PAIR}>
          <View style={SLOT_FIXED}>{share}</View>
          <View style={SLOT_FIXED}>{third}</View>
        </View>
      )}
    </RowFrame>
  );
}

/**
 * The bar of actions under an office's page and a person's: the tab bar's ground under a soft
 * hairline, clear of the bottom inset.
 */
export function BarGround({ testID, children, sideRoom = 0 }: FrameProps): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  // The one layout that reads an inset: the bar fills the bottom one with its own ground.
  const insets = useSafeAreaInsets();
  return (
    <View
      testID={testID}
      style={[
        STICKY,
        {
          backgroundColor: theme.color.tabBarBg,
          borderTopColor: theme.color.ruleSoft,
          paddingBottom: space.x3 + insets.bottom,
          paddingHorizontal: layout.gutter + sideRoom,
        },
      ]}
    >
      {children}
    </View>
  );
}

/**
 * Whether the bar's third action is its sign alone: on a small phone, on any phone with larger text,
 * and beside a first button that says why nobody can run, which would break into two lines. Run and
 * Follow keep their words.
 */
function useSignAlone(run: RunSlot): boolean {
  const layout = useBreakpoint();
  const larger = useLargerText();
  return (
    layout.breakpoint === 'compact' && (layout.isNarrow || larger || run.state === 'unavailable')
  );
}

/** The office's actions in the layout asked for. It draws its props and holds no state of theirs. */
function OfficeActions({
  layout = 'row',
  sideRoom = 0,
  run,
  following,
  bookmarked,
  onRun,
  onToggleFollow,
  onToggleBookmark,
  discuss = null,
  onShare = null,
  partTestIDs,
  testID,
}: OfficeRowProps): JSX.Element {
  const { t } = useTranslation('common');
  const signAlone = useSignAlone(run);
  const idOf = (part: Part): string => partTestIDs?.[part] ?? `${testID}-${part}`;

  const runControl = <RunControl run={run} layout={layout} onRun={onRun} testID={idOf('run')} />;
  const follow =
    onToggleFollow === null ? null : (
      <FollowControl
        on={following}
        onToggle={onToggleFollow}
        layout={layout}
        testID={idOf('follow')}
      />
    );
  const bookmarkControl =
    onToggleBookmark === null ? null : (
      <BookmarkControl
        on={bookmarked}
        onToggle={onToggleBookmark}
        layout={layout}
        testID={idOf('bookmark')}
      />
    );
  const bookmark =
    bookmarkControl === null ? null : <View style={SLOT_FIXED}>{bookmarkControl}</View>;

  switch (layout) {
    case 'row':
      return (
        <RowGrid
          testID={testID}
          first={runControl}
          second={follow}
          third={bookmarkControl}
          share={
            onShare === null ? null : onShare === 'held' ? (
              <View testID={`${idOf('share')}-held`} />
            ) : (
              <ShareIconButton
                label={t('ui.actions.share')}
                onPress={onShare}
                testID={idOf('share')}
              />
            )
          }
        />
      );
    case 'sticky':
      return (
        <BarGround testID={testID} sideRoom={sideRoom}>
          {/* Run takes the free width; Follow keeps its own. */}
          <View style={SLOT}>{runControl}</View>
          {follow === null ? null : <View style={SLOT_NATURAL}>{follow}</View>}
          {discuss === null ? null : (
            <View style={SLOT_NATURAL}>
              {discuss({ look: signAlone ? 'icon' : 'button', size: 'lg', fullWidth: false })}
            </View>
          )}
          {bookmark}
        </BarGround>
      );
    case 'stacked':
      return (
        <View testID={testID} style={STACKED}>
          {runControl}
          {follow === null && bookmark === null && discuss === null ? null : (
            <View style={STACKED_ROW}>
              {follow === null ? null : <View style={SLOT}>{follow}</View>}
              {discuss === null ? null : (
                <View style={SLOT}>{discuss({ look: 'button', size: 'md', fullWidth: true })}</View>
              )}
              {bookmark}
            </View>
          )}
        </View>
      );
    default:
      return assertNever(layout);
  }
}

/**
 * A title page's row: one primary button across the two slots, which may take two lines, and the
 * third slot empty (D-513): a set of offices has nothing to bookmark.
 */
function SingleAction({ label, onPress, href, testID }: SingleRowProps): JSX.Element {
  return (
    <RowGrid
      testID={`${testID}-row`}
      first={
        <Button
          variant="primary"
          label={label}
          fullWidth={true}
          {...(onPress === undefined ? {} : { onPress })}
          {...(href === undefined ? {} : { href })}
          testID={testID}
        />
      }
      second={null}
      third={null}
    />
  );
}

/** A prompt's row: the primary and the secondary button in the two slots, and the third slot empty. */
function LocationActions({
  partTestIDs,
  primaryLabel,
  primaryDisabled = false,
  onPrimary,
  secondaryLabel,
  onSecondary,
  testID,
}: LocationRowProps): JSX.Element {
  return (
    <RowGrid
      testID={testID}
      first={
        <Button
          variant="primary"
          label={primaryLabel}
          disabled={primaryDisabled}
          fullWidth={true}
          onPress={onPrimary}
          testID={partTestIDs?.primary ?? `${testID}-primary`}
        />
      }
      second={
        <Button
          variant="secondary"
          label={secondaryLabel}
          fullWidth={true}
          onPress={onSecondary}
          testID={partTestIDs?.secondary ?? `${testID}-secondary`}
        />
      }
      third={null}
    />
  );
}

/**
 * C-ActionRow: the fixed action row of an office. Run, Follow and Bookmark stand in the same three
 * places under a card, in the office page's bar and in the desktop action card. A done state is the
 * brand button with its check inside a slot that keeps its size, so no neighbour ever moves; turning
 * on stamps once, and turning off cuts back. Run is always in its slot: where it cannot be taken it
 * is a disabled button that says why. A title page's one button, which spans the two slots, and a
 * prompt's two leave the bookmark's slot empty.
 */
export function ActionRow(props: ActionRowProps): JSX.Element {
  switch (props.kind) {
    case 'office':
      // A row handed another item starts again, so a done state it arrives with never stamps.
      return <OfficeActions key={props.itemKey} {...props} />;
    case 'single':
      return <SingleAction {...props} />;
    case 'location':
      return <LocationActions {...props} />;
    default:
      return assertNever(props);
  }
}
