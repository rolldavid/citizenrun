import { assertNever } from '@citizenrun/shared';
import { useEffect, useState } from 'react';
import type { JSX, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { elevationStyle } from '@/ui/elevation';
import { playHaptic } from '@/ui/haptic';
import { motion, useFade, useStamp } from '@/ui/motion';
import type { AnimatedStyle } from '@/ui/motion';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTight } from '@/ui/shells/use-tight';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space, z } from '@/ui/tokens';

import { Button } from './button';
import { Icon } from './icon';
import { IconButton } from './icon-button';
import { Text } from './text';

export type RunSlot =
  | { state: 'idle' }
  | { state: 'running' }
  /** The label says why: "Filing closed", "No election scheduled". */
  | { state: 'unavailable'; label: string };

type Part = 'run' | 'follow' | 'bookmark' | 'like' | 'comment' | 'repost' | 'share' | 'repostCount';

export type ActionRowProps = {
  kind: 'office';
  /** 'row' (default): under a card, in a sheet. 'sticky': the office page's bar. 'stacked': the desktop action card. */
  layout?: 'row' | 'sticky' | 'stacked';
  run: RunSlot;
  following: boolean;
  bookmarked: boolean;
  onRun: () => void;
  onToggleFollow: () => void;
  onToggleBookmark: () => void;
  /** The item the row acts on: a done state stamps once for each press on it. */
  itemKey: string;
  /** The ids a screen names for the row's parts; a part without one is `<testID>-<part>` (D-522). */
  partTestIDs?: Partial<Record<Part, string>>;
  testID: string;
};

type RowLayout = NonNullable<ActionRowProps['layout']>;

/**
 * The style that stamps a control's content when `done` turns on (MO-follow): from the done scale
 * onto the stamp spring, once for each change from false to true. A control that mounts done plays
 * nothing, and turning off cuts back. Under reduced motion the new content fades in.
 */
export function useDoneStamp(done: boolean): AnimatedStyle {
  const [seen, setSeen] = useState(done);
  const [playKey, setPlayKey] = useState<number | null>(null);
  // Counted while rendering, so the stamp starts in the frame the done state is first drawn in.
  if (seen !== done) {
    setSeen(done);
    if (done) setPlayKey((playKey ?? 0) + 1);
  }
  return useStamp(playKey, { scale: motion.scale.done });
}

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

export type WidthLockProps = {
  /** What the button draws in its other state: its label, and the check of a done state. */
  twin: { label: string; done: boolean };
  /** The size of the button it holds; default 'md', whose side room the large button shares. */
  size?: 'md' | 'sm';
  /** The button, at the full width of the lock. */
  children: ReactNode;
};

// The twin takes no height and is never seen: only its width counts.
const TWIN: ViewStyle = { height: 0, overflow: 'hidden' };
// The room a button keeps at each side of its label, with its outline.
const TWIN_BOX: ViewStyle = {
  flexDirection: 'row',
  alignSelf: 'flex-start',
  gap: space.x2,
  paddingHorizontal: space.x4 + rule.hairline,
};
const TWIN_BOX_SMALL: ViewStyle = { ...TWIN_BOX, paddingHorizontal: space.x3 + rule.hairline };

/**
 * Keeps a two-state button as wide as the wider of its two states, from the first frame: under the
 * button stands a copy of what its other state draws, with no height, so the box takes the larger
 * width of the two. A done state then never moves a neighbour.
 */
export function WidthLock({ twin, size: sizeName = 'md', children }: WidthLockProps): JSX.Element {
  const small = sizeName === 'sm';
  return (
    <View>
      {children}
      <View
        style={TWIN}
        pointerEvents="none"
        aria-hidden={true}
        accessibilityElementsHidden={true}
        importantForAccessibility="no-hide-descendants"
      >
        <View style={small ? TWIN_BOX_SMALL : TWIN_BOX}>
          {twin.done ? <Icon name="check" size="medium" /> : null}
          <Text role={small ? 'label' : 'bodyStrong'} numberOfLines={1}>
            {twin.label}
          </Text>
        </View>
      </View>
    </View>
  );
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
 * Never an icon. Becoming "Running" stamps once while the glow fades away (MO-run).
 */
function RunControl({ run, layout, onRun, testID }: RunControlProps): JSX.Element {
  const theme = useTheme();
  const { t } = useTranslation('common');
  const isRunning = run.state === 'running';
  const stamp = useRunStamp(run.state);
  const glowFade = useFade(!isRunning);
  // The same answer the button gives itself, so the bar and its button change together.
  const isTight = useTight();
  // The name holds the long form whatever the button shows.
  const name = t('ui.actions.runLong');
  const short = t('ui.actions.run');
  // The office page's bar holds the large buttons of a sticky footer.
  const buttonSize = layout === 'sticky' ? 'lg' : 'md';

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
      fullWidth={true}
      onPress={onRun}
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
  return (
    <WidthLock twin={on ? { label: follow, done: false } : { label: following, done: true }}>
      <Animated.View style={stamp}>
        <Button
          variant={on ? 'primary' : 'secondary'}
          size={buttonSize}
          label={on ? following : follow}
          done={on}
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
 * Bookmark: an icon button whose icon fills once bookmarked. Plain under a card and in the action
 * card; framed in the office page's bar, and nowhere else.
 */
function BookmarkControl({ on, onToggle, layout, testID }: ToggleProps): JSX.Element {
  const { t } = useTranslation('common');
  const stamp = useDoneStamp(on);
  return (
    <Animated.View style={stamp}>
      <IconButton
        variant={layout === 'sticky' ? 'framed' : 'plain'}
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

type FrameProps = { testID: string; children: ReactNode };

/** The row under a card: inside the card's own padding at every width. */
function RowFrame({ testID, children }: FrameProps): JSX.Element {
  return (
    <View testID={testID} style={ROW}>
      {children}
    </View>
  );
}

/** The office page's bar: the page's ground under a soft hairline, clear of the bottom inset. */
function StickyFrame({ testID, children }: FrameProps): JSX.Element {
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
          backgroundColor: theme.color.bg,
          borderTopColor: theme.color.ruleSoft,
          paddingBottom: space.x3 + insets.bottom,
          paddingHorizontal: layout.gutter,
        },
      ]}
    >
      {children}
    </View>
  );
}

/** The three office actions in the layout asked for. It draws its props and holds no state of theirs. */
function OfficeActions({
  layout = 'row',
  run,
  following,
  bookmarked,
  onRun,
  onToggleFollow,
  onToggleBookmark,
  partTestIDs,
  testID,
}: ActionRowProps): JSX.Element {
  const idOf = (part: 'run' | 'follow' | 'bookmark'): string =>
    partTestIDs?.[part] ?? `${testID}-${part}`;

  const runControl = <RunControl run={run} layout={layout} onRun={onRun} testID={idOf('run')} />;
  const follow = (
    <FollowControl
      on={following}
      onToggle={onToggleFollow}
      layout={layout}
      testID={idOf('follow')}
    />
  );
  const bookmark = (
    <View style={SLOT_FIXED}>
      <BookmarkControl
        on={bookmarked}
        onToggle={onToggleBookmark}
        layout={layout}
        testID={idOf('bookmark')}
      />
    </View>
  );

  switch (layout) {
    case 'row':
      return (
        <RowFrame testID={testID}>
          <View style={SLOT}>{runControl}</View>
          <View style={SLOT}>{follow}</View>
          {bookmark}
        </RowFrame>
      );
    case 'sticky':
      return (
        <StickyFrame testID={testID}>
          {/* Run takes the free width; Follow keeps its own. */}
          <View style={SLOT}>{runControl}</View>
          <View style={SLOT_NATURAL}>{follow}</View>
          {bookmark}
        </StickyFrame>
      );
    case 'stacked':
      return (
        <View testID={testID} style={STACKED}>
          {runControl}
          <View style={STACKED_ROW}>
            <View style={SLOT}>{follow}</View>
            {bookmark}
          </View>
        </View>
      );
    default:
      return assertNever(layout);
  }
}

/**
 * C-ActionRow: the fixed action row of an office. Run, Follow and Bookmark stand in the same three
 * places under a card, in the office page's bar and in the desktop action card. A done state is the
 * brand button with its check inside a slot that keeps its size, so no neighbour ever moves; turning
 * on stamps once, and turning off cuts back. Run is always in its slot: where it cannot be taken it
 * is a disabled button that says why.
 */
export function ActionRow(props: ActionRowProps): JSX.Element {
  // A row handed another item starts again, so a done state it arrives with never stamps.
  return <OfficeActions key={props.itemKey} {...props} />;
}
