import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { JSX, ReactNode, RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, View } from 'react-native';
import type {
  AccessibilityActionEvent,
  LayoutChangeEvent,
  ScrollViewInstance,
  TextInstance,
  ViewProps,
  ViewStyle,
} from 'react-native';
import {
  GestureDetector,
  GestureHandlerRootView,
  usePanGesture,
} from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { isWorkletFunction, scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

import { elevationStyle } from '@/ui/elevation';
import { focusRingStyle } from '@/ui/focus';
import { motion, useFade, useReducedMotion, useSettleValue } from '@/ui/motion';
import type { AnimatedStyle } from '@/ui/motion';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';
import type { LevelId } from '@/ui/tokens';

import { Button } from './button';
import { DeadlineLine } from './deadline-line';
import { Icon } from './icon';
import { IssueTile } from './issue-tile';
import { LevelMark } from './level-mark';
import { OfficeTile } from './office-tile';
import { Pressable } from './pressable';
import { Rule } from './rule';
import { Skeleton } from './skeleton';
import { Text } from './text';

/** Something that could not be read: the sentence that says so, and the button that reads it again. */
type Retry = { text: string; retry: { label: string; onPress: () => void } };

export type MapSheetProps = {
  /**
   * The selected place and its count ("1 of 6 offices"); null while it loads. A place whose name is
   * known before its count has a null `countLabel`: a quiet line stands there while the sheet loads.
   */
  place: { title: string; countLabel: string | null } | null;
  offices: readonly {
    id: string;
    illustration: string | null;
    /** The office's lead issue; null draws no issue tile. */
    issueId: string | null;
    /** The lead issue's short name, the label of its tile; the tile is decorative without it. */
    issueName?: string | null;
    title: string;
    /** Place and pay, wrapping as needed. */
    line: string;
    /** The win line (D-943, D-948) under `line`, wrapping as needed; null draws nothing. */
    win: string | null;
    /** The closing text, with the flag label at seven days or fewer; null draws no closing line. */
    deadline: { flagLabel: string | null; text: string } | null;
    /** The office's level of government and its word: draws the level mark and the word under the title. */
    level?: { id: LevelId; label: string };
    href: string;
  }[];
  /**
   * The place's offices by level of government (D-1087). With it the sheet draws one group per
   * level in place of `offices`: a head that opens and closes, the group's rows, and the button
   * that shows the rest.
   */
  groups?: readonly {
    level: LevelId;
    /** "County · 7 offices": the head's words, set in capitals. */
    heading: string;
    open: boolean;
    onToggle: () => void;
    /** The rows shown now. */
    offices: MapSheetProps['offices'];
    /** True while the group's rows load. */
    loading: boolean;
    /** How many rows are on their way, so the group keeps its height as they arrive. Default three. */
    expected?: number;
    /** The rows could not be read: the sentence that says so and the way to try again. */
    failed?: Retry | null;
    /** "Show all 7" or "Show more"; null when every row is shown. */
    more: { label: string; onPress: () => void } | null;
  }[];
  /** True moves focus to the heading when the sheet opens on a place: the wide map's side panel. */
  focusHeading?: boolean;
  status: 'loading' | 'ready' | 'empty';
  emptyText: string;
  /** With 'empty', when what is missing could not be read: the button under `emptyText` that tries again. */
  retry?: Retry['retry'] | null;
  /** "Confirm with your election office." */
  caution: string;
  /** A sideways swipe of the header, and the header's two accessibility actions. */
  onSwipePlace?: (direction: 'next' | 'previous') => void;
  /** The office under the pointer or holding focus; null when it leaves. */
  onHoverOffice?: (id: string | null) => void;
  /** The points of the screen the sheet covers, each time it settles; 0 when it closes. Never called by the panel. */
  onCoveredHeightChange?: (height: number) => void;
  /** The visible action that returns to the whole map. */
  closeLabel: string;
  onClose: () => void;
  /** The detent the sheet first rises to. Default 'half'. */
  initialDetent?: 'peek' | 'half' | 'full';
  testID: string;
};

type Office = MapSheetProps['offices'][number];
type Detent = NonNullable<MapSheetProps['initialDetent']>;
type Tops = Readonly<Record<Detent, number>>;

// A worklet takes what it reads with it: these are numbers, not the token table.
/** How far the finger travels before the drag takes an axis. */
const SLOP = space.x2;
/** The sideways travel that makes a swipe. */
const SWIPE = size.target;
/** How far ahead of its release a drag is read. */
const AHEAD_MS = motion.duration.sheet;

/** The rows a loading sheet draws. */
const LOADING_ROWS = [0, 1, 2] as const;
/** Detents in the order a top that fits two of them is read. */
const DETENTS = ['full', 'half', 'peek'] as const;

const CLIP: ViewStyle = { overflow: 'hidden' };
// The sheet stands at the top of the root and is moved down from there.
const SHEET: ViewStyle = {
  position: 'absolute',
  top: 0,
  left: 0,
  right: 0,
  borderTopLeftRadius: radius.card,
  borderTopRightRadius: radius.card,
};
const FILL: ViewStyle = { flex: 1 };
// More of the sheet's ground under its foot: the spring that lands the sheet at full carries it a
// little past, and the map must not show under it.
const UNDER: ViewStyle = { position: 'absolute', top: '100%', left: 0, right: 0 };
// The root of the gesture is as high as what it holds, not the screen.
const HANDLE_ROOT: ViewStyle = { alignSelf: 'stretch' };
const GRABBER_ROW: ViewStyle = { alignItems: 'center', paddingTop: space.x2 };
const GRABBER: ViewStyle = {
  width: size.sheetGrabber.width,
  height: size.sheetGrabber.height,
  borderRadius: radius.full,
};
const GRABBER_DRAWN = { width: size.sheetGrabber.width, height: size.sheetGrabber.height };
const HEADER: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  paddingVertical: space.x3,
};
const TITLE: ViewStyle = { flex: 1, minWidth: 0, gap: space.x1 };

const CLOSE: ViewStyle = { marginLeft: space.x2 };
const ROW: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  minHeight: size.listRowMin,
  paddingVertical: space.x2,
};
const LEADING: ViewStyle = { marginRight: space.x3 };
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };
const TAIL: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x2,
  marginLeft: space.x3,
};
const LEVEL_LINE: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x1 + space.pip,
  paddingVertical: space.pip,
};
const EMPTY: ViewStyle = { alignItems: 'flex-start', gap: space.x3, paddingVertical: space.x2 };
const GROUP_HEAD: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x2,
  minHeight: size.target,
  paddingVertical: space.x2,
};
const GROUP_WORDS: ViewStyle = { flex: 1, minWidth: 0 };
const GROUP_MORE: ViewStyle = { alignItems: 'flex-start', paddingBottom: space.x2 };
const CAUTION: ViewStyle = { paddingVertical: space.x3 };
const PANEL: ViewStyle = { flex: 1, borderRadius: radius.card, overflow: 'hidden' };

/** useAnimatedStyle, given its dependency array only where the library reads it (D-838). */
function useDrawn(updater: () => ViewStyle, dependencies: unknown[]): AnimatedStyle {
  return useAnimatedStyle(updater, isWorkletFunction(updater) ? undefined : dependencies);
}

/** The detent a top stands at: the one it equals, else the nearest. */
function detentAt(top: number, tops: Tops): Detent {
  let nearest: Detent = 'full';
  for (const detent of DETENTS) {
    if (Math.abs(tops[detent] - top) < Math.abs(tops[nearest] - top)) {
      nearest = detent;
    }
  }
  return nearest;
}

type HeaderProps = Pick<
  MapSheetProps,
  'place' | 'onSwipePlace' | 'testID' | 'onClose' | 'closeLabel' | 'focusHeading'
> & {
  gutter: number;
  /** The place's count is on its way. */
  counting: boolean;
};

/** The place and its count. With `onSwipePlace` it carries the two actions a swipe stands for. */
function Header({
  place,
  onSwipePlace,
  testID,
  gutter,
  closeLabel,
  onClose,
  focusHeading = false,
  counting,
}: HeaderProps): JSX.Element {
  const { t } = useTranslation('common');
  const heading = useRef<TextInstance>(null);
  const title = place?.title ?? null;
  // The panel opens on a place: focus moves to its name, so a screen reader says where it is.
  useEffect(() => {
    if (focusHeading && title !== null) heading.current?.focus();
  }, [focusHeading, title]);
  const actions =
    onSwipePlace === undefined
      ? {}
      : {
          accessibilityActions: [
            { name: 'nextPlace', label: t('ui.mapSheet.next') },
            { name: 'previousPlace', label: t('ui.mapSheet.previous') },
          ],
          onAccessibilityAction: (event: AccessibilityActionEvent): void => {
            const { actionName } = event.nativeEvent;
            if (actionName === 'nextPlace') {
              onSwipePlace('next');
            } else if (actionName === 'previousPlace') {
              onSwipePlace('previous');
            }
          },
        };
  return (
    <View style={[HEADER, { paddingHorizontal: gutter }]} testID={`${testID}-header`} {...actions}>
      <View style={TITLE}>
        {place === null ? (
          <Skeleton shape="line" />
        ) : (
          <Text
            ref={heading}
            role="heading"
            heading={2}
            numberOfLines={2}
            focusTarget={focusHeading}
            testID={`${testID}-title`}
          >
            {place.title}
          </Text>
        )}
        {place === null ? null : place.countLabel === null ? (
          counting ? (
            <Skeleton shape="line" />
          ) : null
        ) : (
          <Text role="meta" tone="secondary" tabular={true}>
            {place.countLabel}
          </Text>
        )}
      </View>
      <View style={CLOSE}>
        <Button
          icon="close"
          size="sm"
          variant="quiet"
          label={closeLabel}
          onPress={onClose}
          testID={`${testID}-close`}
        />
      </View>
    </View>
  );
}

type RowProps = {
  office: Office;
  gutter: number;
  onHoverOffice: MapSheetProps['onHoverOffice'];
  testID: string;
};

/**
 * One office of the place: the row is one link, and what it says is what it prints. The box round
 * it tells the caller when a pointer or the keyboard is on the row, so the map can show its
 * district.
 */
function MapSheetRow({ office, gutter, onHoverOffice, testID }: RowProps): JSX.Element {
  const enter = (): void => {
    onHoverOffice?.(office.id);
  };
  const leave = (): void => {
    onHoverOffice?.(null);
  };
  return (
    <View onPointerEnter={enter} onPointerLeave={leave} onFocus={enter} onBlur={leave}>
      <Pressable
        role="link"
        href={office.href}
        // The row's name is its own text: the title, the line, the win line, the flag, the date.
        label=""
        hover="fill"
        feedback="moveAndFill"
        radius={radius.none}
        testID={`${testID}-${office.id}`}
      >
        {({ hovered, pressed }) => (
          <View style={[ROW, { paddingHorizontal: gutter }]}>
            <View style={LEADING}>
              <OfficeTile illustration={office.illustration} size="lg" decorative={true} />
            </View>
            <View style={WORDS}>
              <Text role="label">{office.title}</Text>
              {office.level === undefined ? null : (
                // The level's mark and its word: a level is never told by its color alone.
                <View style={LEVEL_LINE}>
                  <LevelMark level={office.level.id} size="row" />
                  <Text role="meta" tone="secondary">
                    {office.level.label}
                  </Text>
                </View>
              )}
              <Text role="caption" tone="secondary">
                {office.line}
              </Text>
              {office.win === null ? null : (
                // It wraps: a figure is never cut with an ellipsis.
                <Text role="caption" tone="secondary">
                  {office.win}
                </Text>
              )}
              {office.deadline === null ? null : (
                <DeadlineLine
                  variant="row"
                  text={office.deadline.text}
                  flagLabel={office.deadline.flagLabel}
                />
              )}
            </View>
            <View style={TAIL}>
              {office.issueId === null ? null : (
                <IssueTile
                  issueId={office.issueId}
                  size="tile"
                  keyline={hovered || pressed}
                  {...(office.issueName == null ? {} : { label: office.issueName })}
                />
              )}
              <Icon name="chevronRight" size="medium" tone="secondary" />
            </View>
          </View>
        )}
      </Pressable>
    </View>
  );
}

type Group = NonNullable<MapSheetProps['groups']>[number];

type GroupProps = {
  group: Group;
  gutter: number;
  onHoverOffice: MapSheetProps['onHoverOffice'];
  testID: string;
};

/**
 * The offices of one level of government: a head that opens and closes the group (the level's
 * mark, its word and its count), the rows, and the button that shows the rest.
 */
function LevelGroup({ group, gutter, onHoverOffice, testID }: GroupProps): JSX.Element {
  const sides: ViewStyle = { paddingHorizontal: gutter };
  const id = `${testID}-group-${group.level}`;
  return (
    <View testID={id}>
      <Pressable
        role="button"
        label={group.heading}
        state={{ expanded: group.open }}
        hover="fill"
        feedback="fill"
        radius={radius.none}
        onPress={group.onToggle}
        testID={`${id}-head`}
      >
        <View style={[GROUP_HEAD, sides]}>
          <LevelMark level={group.level} size="heading" />
          <View style={GROUP_WORDS}>
            <Text role="eyebrow" tone="secondary" tabular={true} hidden={true}>
              {group.heading}
            </Text>
          </View>
          <Icon name={group.open ? 'chevronDown' : 'chevronRight'} size="medium" tone="secondary" />
        </View>
      </Pressable>
      {group.open ? (
        <>
          {group.failed == null ? null : (
            <View style={[EMPTY, sides]} aria-live="polite">
              <Text role="body">{group.failed.text}</Text>
              <Button
                variant="secondary"
                size="sm"
                label={group.failed.retry.label}
                // Every group's button reads the same: its name says which level it reads again.
                accessibilityLabel={`${group.failed.retry.label}, ${group.heading}`}
                onPress={group.failed.retry.onPress}
                testID={`${id}-retry`}
              />
            </View>
          )}
          {group.loading && group.offices.length === 0
            ? LOADING_ROWS.slice(0, group.expected).map((index) => (
                <View key={index} style={sides}>
                  <Skeleton shape="row" />
                </View>
              ))
            : group.offices.map((office) => (
                <MapSheetRow
                  key={office.id}
                  office={office}
                  gutter={gutter}
                  onHoverOffice={onHoverOffice}
                  testID={testID}
                />
              ))}
          {group.more === null ? null : (
            <View style={[GROUP_MORE, sides]}>
              <Button
                variant="quiet"
                size="sm"
                label={group.more.label}
                accessibilityLabel={`${group.more.label}, ${group.heading}`}
                busy={group.loading}
                onPress={group.more.onPress}
                testID={`${id}-more`}
              />
            </View>
          )}
        </>
      ) : null}
      <Rule variant="soft" />
    </View>
  );
}

type ContentProps = Pick<
  MapSheetProps,
  'offices' | 'groups' | 'status' | 'emptyText' | 'retry' | 'caution' | 'testID'
> & {
  onHoverOffice: MapSheetProps['onHoverOffice'];
  gutter: number;
  /** The height of the first thing under the header, which the peek shows. */
  onFirstHeight?: (height: number) => void;
};

// The scroll area fills the box that clips it, so its ring is drawn inside its edge.
const RING_INSET = -(rule.focus + rule.focusGap);

/** What the web's scroll element has, and a phone's scroll view has not. */
type FocusHost = {
  addEventListener: (type: 'focus' | 'blur', listener: () => void) => void;
  removeEventListener: (type: 'focus' | 'blur', listener: () => void) => void;
};

function isFocusHost(host: unknown): host is FocusHost {
  return (
    typeof host === 'object' &&
    host !== null &&
    'addEventListener' in host &&
    typeof host.addEventListener === 'function' &&
    'removeEventListener' in host &&
    typeof host.removeEventListener === 'function'
  );
}

/**
 * True while the list's scroll area itself has the focus (DS-focus). A browser makes an area that
 * scrolls and holds no control a Tab stop, so the keyboard can scroll it: the loading rows and the
 * empty line are such an area, and the stop shows the ring like any other. A phone's scroll view
 * hears no such event and stays as it is.
 */
function useScrollAreaFocus(scrollRef: RefObject<ScrollViewInstance | null>): boolean {
  const [focused, setFocused] = useState(false);
  useLayoutEffect(() => {
    const host: unknown = scrollRef.current?.getScrollableNode();
    if (!isFocusHost(host)) return undefined;
    const focus = (): void => {
      setFocused(true);
    };
    const blur = (): void => {
      setFocused(false);
    };
    host.addEventListener('focus', focus);
    host.addEventListener('blur', blur);
    return () => {
      host.removeEventListener('focus', focus);
      host.removeEventListener('blur', blur);
      setFocused(false);
    };
  }, [scrollRef]);
  return focused;
}

/** What stands under the header: the rows, the loading rows or the empty line, then the caution. */
function Content({
  offices,
  groups,
  status,
  emptyText,
  retry = null,
  caution,
  onHoverOffice,
  testID,
  gutter,
  onFirstHeight,
}: ContentProps): JSX.Element {
  const sides: ViewStyle = { paddingHorizontal: gutter };
  const first =
    onFirstHeight === undefined
      ? {}
      : {
          testID: `${testID}-first`,
          onLayout: (event: LayoutChangeEvent): void => {
            onFirstHeight(event.nativeEvent.layout.height);
          },
        };
  let list: ReactNode;
  if (status === 'loading') {
    list = LOADING_ROWS.map((index) => (
      <View key={index} style={sides} {...(index === 0 ? first : {})}>
        <Skeleton shape="row" />
      </View>
    ));
  } else if (status === 'empty' || (groups === undefined ? offices : groups).length === 0) {
    list = (
      <View style={[EMPTY, sides]} {...first}>
        <Text role="body">{emptyText}</Text>
        {retry === null ? null : (
          <Button
            variant="secondary"
            size="sm"
            label={retry.label}
            onPress={retry.onPress}
            testID={`${testID}-retry`}
          />
        )}
      </View>
    );
  } else if (groups !== undefined) {
    list = groups.map((group, index) => (
      <View key={group.level} {...(index === 0 ? first : {})}>
        <LevelGroup group={group} gutter={gutter} onHoverOffice={onHoverOffice} testID={testID} />
      </View>
    ));
  } else {
    list = offices.map((office, index) => (
      <View key={office.id} {...(index === 0 ? first : {})}>
        <MapSheetRow
          office={office}
          gutter={gutter}
          onHoverOffice={onHoverOffice}
          testID={testID}
        />
      </View>
    ));
  }
  return (
    <>
      {list}
      <View style={[CAUTION, sides]}>
        <Text role="caption">{caution}</Text>
      </View>
    </>
  );
}

/** Only handle an unmodified Escape from the selection, never from the map or another panel. */
function dismissal(onClose: () => void): Pick<ViewProps, 'onAccessibilityEscape' | 'onKeyDown'> {
  return {
    onAccessibilityEscape: onClose,
    onKeyDown: (event) => {
      const { key, altKey, ctrlKey, metaKey, shiftKey } = event.nativeEvent;
      if (key !== 'Escape' || altKey || ctrlKey || metaKey || shiftKey) return;
      event.preventDefault();
      onClose();
    },
  };
}

/** The expanded form: a card beside the map. It covers none of the map and has no drag. */
function Panel({
  place,
  offices,
  groups,
  focusHeading,
  status,
  emptyText,
  retry = null,
  caution,
  onSwipePlace,
  onHoverOffice,
  closeLabel,
  onClose,
  testID,
}: MapSheetProps): JSX.Element {
  const theme = useTheme();
  const { gutter } = useBreakpoint();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const scrollFocused = useScrollAreaFocus(scrollRef);
  return (
    <View
      {...dismissal(onClose)}
      style={[PANEL, { backgroundColor: theme.color.surface }, elevationStyle(theme.name, 'card')]}
      testID={testID}
    >
      <Header
        place={place}
        counting={status === 'loading'}
        testID={testID}
        gutter={gutter}
        {...(onSwipePlace === undefined ? {} : { onSwipePlace })}
        closeLabel={closeLabel}
        onClose={onClose}
        {...(focusHeading === undefined ? {} : { focusHeading })}
      />
      <Rule variant="soft" />
      <ScrollView
        ref={scrollRef}
        style={
          scrollFocused
            ? [FILL, focusRingStyle(theme, radius.none), { outlineOffset: RING_INSET }]
            : FILL
        }
        nestedScrollEnabled={true}
        showsVerticalScrollIndicator={false}
      >
        <Content
          offices={offices}
          {...(groups === undefined ? {} : { groups })}
          status={status}
          emptyText={emptyText}
          retry={retry}
          caution={caution}
          onHoverOffice={onHoverOffice}
          testID={testID}
          gutter={gutter}
        />
      </ScrollView>
    </View>
  );
}

type SheetProps = MapSheetProps & {
  /** The height of the box the sheet moves in. */
  height: number;
};

/**
 * The sheet itself, once the height of its box is known. It is as high as the box and is moved
 * down by `top`, so what shows of it is `height - top`; nothing but that one transform follows the
 * finger, and nothing inside it is laid out again until it has settled (MO-sheet).
 */
function Sheet({
  place,
  offices,
  groups,
  status,
  emptyText,
  retry = null,
  caution,
  onSwipePlace,
  onHoverOffice,
  onCoveredHeightChange,
  closeLabel,
  onClose,
  initialDetent = 'half',
  testID,
  height,
}: SheetProps): JSX.Element {
  const theme = useTheme();
  const { t } = useTranslation('common');
  const { gutter } = useBreakpoint();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const scrollFocused = useScrollAreaFocus(scrollRef);
  const reduced = useReducedMotion();
  const { value: top, settle } = useSettleValue(height);

  /** The measured height of the grabber zone with the header, and of the first thing under it. */
  const [handleHeight, setHandleHeight] = useState<number | null>(null);
  const [firstHeight, setFirstHeight] = useState<number | null>(null);
  /** The detent the sheet stands at, or is rising to. */
  const [detent, setDetent] = useState<Detent>(initialDetent);
  /** The sheet has settled once: it can be dragged, and it follows its box. */
  const [opened, setOpened] = useState(false);

  // The peek shows the header and one row, and never more than half of the box.
  const peekHeight =
    handleHeight === null || firstHeight === null
      ? null
      : Math.min(handleHeight + firstHeight, height / 2);
  const tops = useMemo<Tops | null>(
    () =>
      peekHeight === null
        ? null
        : { full: 0, half: Math.round(height / 2), peek: height - peekHeight },
    [height, peekHeight],
  );
  const target = tops === null ? null : tops[detent];

  /** What the caller asked for, as the callbacks that outlive a render read it. */
  const latest = useRef({ onClose, onCoveredHeightChange, onSwipePlace, tops, height });
  useEffect(() => {
    latest.current = { onClose, onCoveredHeightChange, onSwipePlace, tops, height };
  });
  /** Where the sheet last settled, in the box it settled in; null until it has. */
  const settled = useRef<{ height: number; top: number } | null>(null);
  const rising = useRef(false);
  const closed = useRef(false);
  const reported = useRef(0);

  // What the worklets read of the box.
  const frame = useSharedValue({ height, half: 0, peek: height, peekHeight: 0 });
  const startTop = useSharedValue(height);
  const vertical = useSharedValue(true);
  /** Where the finger went down, on the screen. */
  const downX = useSharedValue(0);
  const downY = useSharedValue(0);

  const report = useCallback((covered: number): void => {
    reported.current = covered;
    latest.current.onCoveredHeightChange?.(covered);
  }, []);

  const onSettled = useCallback(
    (to: number): void => {
      const now = latest.current;
      settled.current = { height: now.height, top: to };
      if (now.tops !== null) {
        setDetent(detentAt(to, now.tops));
      }
      setOpened(true);
      report(now.height - to);
    },
    [report],
  );

  const onClosed = useCallback((): void => {
    closed.current = true;
    report(0);
    latest.current.onClose();
  }, [report]);

  const swipe = useCallback((direction: 'next' | 'previous'): void => {
    latest.current.onSwipePlace?.(direction);
  }, []);

  const close = useCallback((): void => {
    scheduleOnUI(settle, latest.current.height, 'standard', onClosed);
  }, [settle, onClosed]);

  useEffect(() => {
    if (tops === null || target === null || closed.current) {
      return;
    }
    frame.set({ height, half: tops.half, peek: tops.peek, peekHeight: height - tops.peek });
    if (!rising.current) {
      // MO-sheet: the sheet rises once its content is laid out.
      rising.current = true;
      scheduleOnUI(settle, target, 'standard', onSettled);
      return;
    }
    const last = settled.current;
    if (!opened || last === null || (last.height === height && last.top === target)) {
      return;
    }
    // The box or the peek changed under a settled sheet: it stands at the same detent's new top.
    settled.current = { height, top: target };
    top.set(target);
    report(height - target);
  }, [tops, target, height, opened, frame, top, settle, onSettled, report]);

  // The screen removes the sheet when the selection is cleared: the map gets its room back.
  useEffect(
    () => () => {
      if (reported.current !== 0) {
        report(0);
      }
    },
    [report],
  );

  const pan = usePanGesture({
    minDistance: SLOP,
    // From the moment the detents are known: a sheet still rising can be caught.
    enabled: tops !== null,
    onBegin: (event) => {
      'worklet';
      downX.set(event.absoluteX);
      downY.set(event.absoluteY);
    },
    onActivate: (event) => {
      'worklet';
      // The gesture starts once the finger has travelled the slop, and the travel is counted from
      // there. The way the finger went to get there is the axis of the whole gesture.
      vertical.set(
        Math.abs(event.absoluteY - downY.get()) >= Math.abs(event.absoluteX - downX.get()),
      );
      startTop.set(top.get());
    },
    onUpdate: (event) => {
      'worklet';
      if (!vertical.get()) return;
      top.set(Math.min(Math.max(startTop.get() + event.translationY, 0), frame.get().height));
    },
    onDeactivate: (event) => {
      'worklet';
      const box = frame.get();
      if (!vertical.get()) {
        const across = event.translationX;
        if (
          !event.canceled &&
          Math.abs(across) >= SWIPE &&
          Math.abs(across) > Math.abs(event.translationY)
        ) {
          scheduleOnRN(swipe, across < 0 ? 'next' : 'previous');
        }
        return;
      }
      const at = top.get();
      // Where the sheet would be a moment after the release, at the speed it was let go.
      const projected = event.canceled ? at : at + (event.velocityY * AHEAD_MS) / 1000;
      if (!event.canceled && box.height - projected < box.peekHeight / 2) {
        settle(box.height, 'standard', onClosed);
        return;
      }
      let to = 0;
      if (Math.abs(box.half - projected) < Math.abs(to - projected)) to = box.half;
      if (Math.abs(box.peek - projected) < Math.abs(to - projected)) to = box.peek;
      settle(to, 'standard', onSettled);
    },
  });

  const moved = useDrawn(() => {
    'worklet';
    return { transform: [{ translateY: top.get() }] };
  }, [top]);
  // MO-sheet under reduced motion: the sheet is in place at once and its content fades in.
  const fade = useFade(reduced ? opened : true);

  // The list is laid out to the foot of the sheet, so a drag upward uncovers rows that are already
  // drawn. What stands under the box at the settled detent is added after the last row, so every
  // row can be scrolled into view; it changes only once the sheet has settled.
  const hidden = target ?? 0;

  return (
    <Animated.View
      style={[
        SHEET,
        { height, backgroundColor: theme.color.surface },
        elevationStyle(theme.name, 'overlay'),
        moved,
      ]}
      testID={`${testID}-sheet`}
    >
      <Animated.View style={[FILL, fade]} testID={`${testID}-content`}>
        {/* A gesture needs a root view above it, and this component cannot know that its caller has one. */}
        <GestureHandlerRootView style={HANDLE_ROOT}>
          <GestureDetector gesture={pan}>
            <View
              collapsable={false}
              testID={`${testID}-handle`}
              onLayout={(event) => {
                setHandleHeight(event.nativeEvent.layout.height);
              }}
            >
              <View style={GRABBER_ROW}>
                <Pressable
                  role="button"
                  label={detent === 'full' ? t('ui.mapSheet.collapse') : t('ui.mapSheet.expand')}
                  state={{ expanded: detent === 'full' }}
                  onPress={() => {
                    if (tops === null) return;
                    scheduleOnUI(
                      settle,
                      detent === 'full' ? tops.half : tops.full,
                      'standard',
                      onSettled,
                    );
                  }}
                  drawn={GRABBER_DRAWN}
                  radius={radius.full}
                  testID={`${testID}-grabber`}
                >
                  <View style={[GRABBER, { backgroundColor: theme.color.rule }]} />
                </Pressable>
              </View>
              <Header
                place={place}
                counting={status === 'loading'}
                closeLabel={closeLabel}
                onClose={close}
                testID={testID}
                gutter={gutter}
                {...(onSwipePlace === undefined ? {} : { onSwipePlace })}
              />
            </View>
          </GestureDetector>
        </GestureHandlerRootView>
        <View style={FILL} testID={`${testID}-list`}>
          <ScrollView
            ref={scrollRef}
            style={
              scrollFocused
                ? [focusRingStyle(theme, radius.none), { outlineOffset: RING_INSET }]
                : undefined
            }
            nestedScrollEnabled={true}
            scrollIndicatorInsets={{ bottom: hidden }}
            showsVerticalScrollIndicator={false}
          >
            <Content
              offices={offices}
              {...(groups === undefined ? {} : { groups })}
              status={status}
              emptyText={emptyText}
              retry={retry}
              caution={caution}
              onHoverOffice={onHoverOffice}
              testID={testID}
              gutter={gutter}
              onFirstHeight={setFirstHeight}
            />
            <View style={{ height: hidden }} testID={`${testID}-foot`} />
          </ScrollView>
        </View>
      </Animated.View>
      <View
        style={[UNDER, { height, backgroundColor: theme.color.surface }]}
        pointerEvents="none"
      />
    </Animated.View>
  );
}

/** The compact and medium form: the box the sheet moves in, laid over the map's box. */
function SheetBox(props: MapSheetProps): JSX.Element {
  const [height, setHeight] = useState<number | null>(null);
  return (
    // Touches that land on no part of the sheet go to the map under it.
    <View
      style={[StyleSheet.absoluteFill, CLIP]}
      pointerEvents="box-none"
      {...dismissal(props.onClose)}
      testID={props.testID}
      onLayout={(event) => {
        setHeight(event.nativeEvent.layout.height);
      }}
    >
      {height === null || height <= 0 ? null : <Sheet {...props} height={height} />}
    </View>
  );
}

/**
 * C-MapSheet: the offices of the place selected on the map. On a phone and a tablet it is a sheet
 * over the map with three detents (a peek that shows the heading and one row, half, and full),
 * dragged by its grabber and its heading; it never dims the map, which stays in use above it, and
 * it tells the caller how much of the map it covers each time it settles. On a desktop it is a
 * card beside the map with a close button. Swiping the heading sideways asks for the next or the
 * previous place. Its rows are its own: an office tile, the office, one line and its closing date,
 * with the lead issue's tile where the caller names one. A day count is never drawn without its
 * date.
 */
export function MapSheet(props: MapSheetProps): JSX.Element {
  const { breakpoint } = useBreakpoint();
  return breakpoint === 'expanded' ? <Panel {...props} /> : <SheetBox {...props} />;
}
