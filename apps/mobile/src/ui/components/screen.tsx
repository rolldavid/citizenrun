import { assertNever } from '@citizenrun/shared';
import { useIsFocused, useNavigation } from 'expo-router';
import {
  Children,
  Fragment,
  createContext,
  isValidElement,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { JSX, ReactNode, RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { KeyboardAvoidingView, View } from 'react-native';
import type {
  HostInstance,
  NativeScrollEvent,
  NativeSyntheticEvent,
  ScrollViewInstance,
  ViewStyle,
} from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DrawnWidthContext, focusRingStyle, useDrawnWidth } from '@/ui/focus';
import {
  EntranceScope,
  ScreenFocusScope,
  ambientTouch,
  motion,
  useEntrance,
  useReducedMotion,
} from '@/ui/motion';
import { AppBar, AppBarInset, AppBarInsetCover } from '@/ui/shells/app-bar';
import type { AppBarProps } from '@/ui/shells/app-bar';
import { useMainLandmark, useShell } from '@/ui/shells/app-shell';
import { useReportBottomChrome } from '@/ui/shells/bottom-chrome';
import { useOnReselect } from '@/ui/shells/reselect';
import { RightColumn } from '@/ui/shells/right-column';
import { SideInsetsProvider, useBreakpoint } from '@/ui/shells/use-breakpoint';
import type { Layout } from '@/ui/shells/use-breakpoint';
import { useFollowsFocus } from '@/ui/opening-focus';
import { StatusBar } from '@/ui/status-bar';
import { useTheme } from '@/ui/theme';
import { gutter, radius, rule, size, space, z } from '@/ui/tokens';

import { BannerSlotContext } from './banner-slot';
import { isElement } from './focus-rest';
import { FormScroll } from './form-scroll';
import { Notice } from './notice';

export type ScreenProps = {
  /** Null where the screen has no app bar. */
  appBar?: AppBarProps | null;
  /**
   * Default 'column'. Every width but 'full' and 'split' is one block in the middle of the slot.
   * 'settings' holds the settings list and its pane side by side. 'center' stands its content in
   * the middle of the slot both ways, for an empty state that is the whole screen.
   */
  width?:
    'feed' | 'column' | 'profile' | 'page' | 'settings' | 'split' | 'longForm' | 'center' | 'full';
  /**
   * Default true; false when the child is a C-List or a map. Under the bar of Home a screen that
   * does not scroll hands its top to the C-List inside it, which draws it above its first item.
   */
  scroll?: boolean;
  /** The right column at expanded, beside a 'feed' or a 'page'. */
  aside?: ReactNode;
  /** A sticky footer, a composer or a sticky action row. */
  footer?: ReactNode;
  /** True shows the offline line under the app bar. */
  offline?: boolean;
  onRetry?: () => void;
  testID: string;
  children: ReactNode;
};

type Width = NonNullable<ScreenProps['width']>;

/** Where the parts of a screen sit in the content slot. */
type Frame = {
  /** Holds the main column and, beside it, the right column. */
  row: ViewStyle;
  /** The main column: the scroll area, or the view that stands in for it. */
  column: ViewStyle;
  /** The children's box inside the main column. */
  box: ViewStyle;
  /** The offline line's box inside the main column. */
  line: ViewStyle;
  /** The block of a screen whose right column stands beside its content: what its bar is as wide as. */
  block?: ViewStyle;
};

const FILL: ViewStyle = { flex: 1 };
// The app bar's ground runs the width of the slot; the bar itself is as wide as the content.
const BAR_GROUND: ViewStyle = { zIndex: z.sticky };
const GROW: ViewStyle = { flexGrow: 1 };
const ROW: ViewStyle = { flex: 1, flexDirection: 'row' };
const OFFLINE: ViewStyle = { paddingVertical: space.x3 };
// Under the shell's banner where a list's first item follows it: the band of ground between feed items.
const UNDER_BANNER: ViewStyle = { height: space.feedGap };
// Above the first item of a feed that has no bar over it: the room the right column keeps above its
// first module, so the two start on one line. It scrolls away with the feed.
const FEED_TOP: ViewStyle = { height: space.x6 };
/**
 * The scroll area fills the box that clips it, so its focus ring is drawn inside its edge, with the
 * ring's gap between the two.
 */
const RING_INSET = -(rule.focus + rule.focusGap);
// A state alone on a screen stands a little over the middle, where the eye takes the middle to be.
const CENTER: ViewStyle = {
  width: '100%',
  alignItems: 'center',
  justifyContent: 'center',
  paddingVertical: space.x12,
};
/** The settings list, the column gap and the settings pane, side by side. */
const SETTINGS_BLOCK = size.settingsList + size.columnGap + size.settingsPane;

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
 * True while the screen's scroll area itself has the focus, which on the web a keyboard gives it as
 * it gives any Tab stop (DS-focus). A phone's scroll view hears no such event and stays as it is.
 */
function useScrollAreaFocus(
  scrollRef: RefObject<ScrollViewInstance | null>,
  on: boolean,
  label: string,
): boolean {
  const [focused, setFocused] = useState(false);
  useLayoutEffect(() => {
    if (!on) return undefined;
    const host: unknown = scrollRef.current?.getScrollableNode();
    if (!isFocusHost(host)) return undefined;
    // A Tab stop says what it is: the area is a named group, as the scroll element of a list is.
    if (isElement(host)) {
      host.setAttribute('role', 'group');
      host.setAttribute('aria-label', label);
    }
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
  }, [scrollRef, on, label]);
  return focused;
}

// One key for each visit of a screen: a screen that is opened again is a new visit.
let visits = 0;

function nextVisit(): string {
  visits += 1;
  return `screen-${String(visits)}`;
}

const VisitContext = createContext<string | null>(null);

/**
 * One visit for the screens drawn under it (MO-entrance). A view that draws one C-Screen while it
 * loads and another once it is ready stands inside it, so the second is the same visit and does
 * not enter again.
 */
export function ScreenVisit({ children }: { children: ReactNode }): JSX.Element {
  const [visit] = useState(nextVisit);
  const drawnWidth = useDrawnWidth();
  return (
    <VisitContext.Provider value={visit}>
      <DrawnWidthContext.Provider value={drawnWidth}>{children}</DrawnWidthContext.Provider>
    </VisitContext.Provider>
  );
}

/** The visit a screen belongs to: the one around it, or its own, kept for as long as it is mounted. */
function useVisit(): string {
  const around = useContext(VisitContext);
  const [own] = useState(nextVisit);
  return around ?? own;
}

/** What a screen reads of the navigators round it, to reach the stack screen that holds it. */
type Navigator = {
  /** One of a stack's own actions: a navigator of another kind has none of this name. */
  popToTop?: unknown;
  getParent(): Navigator | undefined;
  setOptions(options: { statusBarStyle: 'light' | 'dark' }): void;
};

/**
 * Sets the status bar's content, light or dark, for the screen in front. A phone's stack draws the
 * status bar from the options of its top screen and asks nothing else, so the style is written
 * there: on the nearest stack, which for a screen of a tab is the stack that holds the tabs. A
 * stack is known by its actions, because the state an app opens with from a link names no kind
 * of navigator. Only the screen in front writes, so a covered screen never sets the bar of the one
 * over it, and a screen that comes back to the front sets its own again.
 */
function useStatusBarStyle(style: 'light' | 'dark', focused: boolean): void {
  const navigation = useNavigation<Navigator>();
  useEffect(() => {
    if (!focused) return;
    for (let at: Navigator | undefined = navigation; at !== undefined; at = at.getParent()) {
      if (typeof at.popToTop === 'function') {
        at.setOptions({ statusBarStyle: style });
        return;
      }
    }
  }, [navigation, style, focused]);
}

/** What a screen and the hero at its top tell each other (C-Hero). */
export type HeroTop = {
  /**
   * True where the hero reaches up under the status bar and the screen leaves the top inset to it:
   * a phone, with no bar, banner or offline line above the content. False where the screen keeps
   * the inset clear above the hero, which then adds none of its own.
   */
  reaches: boolean;
  /** A hero is drawn at the top of the content. It returns what to call when the hero is gone. */
  claim: () => () => void;
  /** How tall the hero's gradient is: how far the content scrolls before it has left the status bar. */
  measured: (height: number) => void;
};

const HeroTopContext = createContext<HeroTop | null>(null);

/** The screen a hero stands in; null outside a screen, where a hero keeps the top inset itself. */
export function useHeroTop(): HeroTop | null {
  return useContext(HeroTopContext);
}

/** How often a scroll area under a hero says where it stands, in milliseconds: once a frame. */
const SCROLL_EVENTS_MS = 16;

export type ScreenScrollProps = {
  scrollsChildToFocus: boolean;
  onScroll?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  scrollEventThrottle?: number;
};

type ScreenScroll = {
  props: ScreenScrollProps;
  /** Tells the screen of the page's own scroll area; the returned function takes it back. */
  keepArea: (area: ScrollViewInstance | null) => () => void;
};

const ScreenScrollContext = createContext<ScreenScroll | null>(null);

/**
 * For the scroll area of a screen that does not scroll itself (`scroll={false}`): the props that
 * keep it at its top while the screen opens, and that tell the screen how far its content has
 * scrolled where it has a use for that, so the status bar leaves the hero's colors when the hero
 * has scrolled away. Null outside a screen.
 */
export function useScreenScrollProps(
  scrollRef: RefObject<ScrollViewInstance | null>,
): ScreenScrollProps | null {
  const scroll = useContext(ScreenScrollContext);
  const keepArea = scroll?.keepArea;
  useEffect(() => keepArea?.(scrollRef.current), [keepArea, scrollRef]);
  return scroll?.props ?? null;
}

/** Brings a view of the content to the top of the screen's scroll area. */
export type ScreenScrollTo = (target: HostInstance) => void;

const ScreenScrollToContext = createContext<ScreenScrollTo | null>(null);

/** For a control that leads to a part of its own page; null where the screen does not scroll itself. */
export function useScreenScrollTo(): ScreenScrollTo | null {
  return useContext(ScreenScrollToContext);
}

const ScreenTopContext = createContext<ReactNode>(null);

/**
 * For the C-List of a screen that does not scroll itself (`scroll={false}`) under the bar of Home:
 * what stands above the content and scrolls away with it, for the list to draw above its first
 * item. It is the bar, the shell's banner and the offline line, in that order. Null on every other
 * screen, which keeps its top to itself.
 */
export function useScreenTop(): ReactNode {
  return useContext(ScreenTopContext);
}

/** The margins that take a block drawn inside a box back out to the edges of the box. */
function outOf(box: ViewStyle): ViewStyle {
  const out = (own: ViewStyle['paddingLeft']): number => {
    const padding = own ?? box.paddingHorizontal;
    return typeof padding === 'number' ? 0 - padding : 0;
  };
  return { marginLeft: out(box.paddingLeft), marginRight: out(box.paddingRight) };
}

type Block = { key: string; node: ReactNode };

/**
 * The top-level blocks of a screen's content: its direct children, a fragment among them opened.
 * A block keeps its key while the content around it changes, so nothing in it is mounted again.
 */
function blocksOf(children: ReactNode, under = ''): Block[] {
  return Children.toArray(children).flatMap((child, index): Block[] => {
    const key = `${under}${isValidElement(child) && child.key !== null ? child.key : String(index)}`;
    return isValidElement<{ children?: ReactNode }>(child) && child.type === Fragment
      ? blocksOf(child.props.children, `${key}/`)
      : [{ key, node: child }];
  });
}

type EnteringProps = { index: number; children: ReactNode };

/**
 * One block of a screen in the view it enters in (MO-entrance). A screen animates six views at
 * most: a block after the sixth stands under the first screen, and is drawn where it rests.
 */
function Entering({ index, children }: EnteringProps): JSX.Element {
  const entrance = useEntrance(index);
  return (
    <Animated.View style={index < motion.count.entranceSteps ? entrance : null}>
      {children}
    </Animated.View>
  );
}

/** A screen's content with each of its top-level blocks entering in turn. */
function entering(children: ReactNode): ReactNode {
  return blocksOf(children).map((block, index) => (
    <Entering key={block.key} index={index}>
      {block.node}
    </Entering>
  ));
}

/** A box at most `max` wide between its gutters, in the middle of the slot. */
function centered(max: number, sides: ViewStyle): ViewStyle {
  return { width: '100%', maxWidth: max, alignSelf: 'center', ...sides };
}

function frameFor(
  width: Width,
  layout: Layout,
  insets: { left: number; right: number },
  besideAside: boolean,
): Frame {
  const left = layout.gutter + insets.left;
  const sides: ViewStyle = { paddingLeft: left, paddingRight: layout.gutter + insets.right };
  const single = (box: ViewStyle, line: ViewStyle = box): Frame => ({
    row: FILL,
    column: FILL,
    box,
    line,
  });
  switch (width) {
    case 'column':
      return single(centered(size.feedColumn, sides));
    case 'longForm':
      return single(centered(size.longForm, sides));
    case 'profile':
      return single(centered(size.profileColumn + left + layout.gutter + insets.right, sides));
    case 'settings':
      return single(centered(SETTINGS_BLOCK + left + layout.gutter + insets.right, sides));
    case 'center':
      return single({ ...CENTER, ...sides }, sides);
    case 'full':
      return single(sides);
    case 'split':
      // The screen draws its own panes and the rule between them.
      return single({ flexDirection: 'row' }, sides);
    case 'feed': {
      if (layout.breakpoint === 'compact') {
        // Edge to edge, where the edges are the safe ones: a side inset is never drawn under.
        const safe: ViewStyle =
          insets.left > 0 || insets.right > 0
            ? { paddingLeft: insets.left, paddingRight: insets.right }
            : {};
        return single(safe, sides);
      }
      const inside: ViewStyle = { paddingHorizontal: gutter.feedColumnWide };
      if (besideAside) {
        return {
          row: { ...ROW, justifyContent: 'center' },
          column: { flexGrow: 0, flexShrink: 1, width: layout.feedColumnWidth },
          box: inside,
          line: inside,
        };
      }
      return single({
        width: layout.feedColumnWidth,
        maxWidth: '100%',
        alignSelf: 'center',
        ...inside,
      });
    }
    case 'page': {
      if (besideAside) {
        // The column keeps a gutter at its end as at its start, inside its scroll area, and takes
        // that room back out of the gap before the right column. So the content and the right
        // column stand where they would with no end gutter, and what reaches out to the gutter,
        // or draws a focus ring past the content's edge, is not cut at the column's end.
        const end = layout.gutter;
        const inside: ViewStyle = { paddingLeft: left, paddingRight: end };
        const block = centered(size.pageBlock + left + end + insets.right, {});
        return {
          row: { ...ROW, ...block, paddingRight: end + insets.right },
          column: { flex: 1, maxWidth: size.officeContent + left + end, marginRight: -end },
          box: inside,
          line: inside,
          block,
        };
      }
      return single(centered(size.officeContent + left + layout.gutter + insets.right, sides));
    }
    default:
      return assertNever(width);
  }
}

/**
 * The box of a screen's app bar at medium and expanded: as wide as the content under it and in
 * the same place. Null where the bar runs the width of the slot: at compact, and for a width whose
 * content does too.
 */
function barBoxFor(frame: Frame, layout: Layout): ViewStyle | null {
  const { width, maxWidth, alignSelf } = frame.block ?? frame.box;
  if (layout.breakpoint === 'compact' || alignSelf === undefined) {
    return null;
  }
  return { width: width ?? '100%', maxWidth: maxWidth ?? '100%', alignSelf };
}

/**
 * C-Screen: the frame of one screen inside the shell's content slot. From the top: the app bar, or
 * the top inset alone where the screen has no bar, the shell's banner, the offline line, the
 * children at the width asked for, and a footer that the keyboard pushes up. At expanded the right
 * column stands beside the main column and scrolls by itself. The bar of Home is not sticky: it
 * scrolls away with the page, with the banner and the offline line under it, in the screen's own
 * scroll area or, on a screen that does not scroll, in the C-List inside it (`useScreenTop`), and
 * the top inset stays covered. Its content is the page's `main` where no shell above marks one.
 * It gives the side insets it reads to the layout of everything under it. The first time it is
 * shown in a visit, the top-level blocks of a screen that scrolls enter in turn (MO-entrance); a
 * screen whose child fills it marks the visit and leaves the entrance to that child's own blocks.
 * It tells what is under it whether its navigator has it in front, so the ambient motion of a
 * screen that another one covers stops (MO-drift). While it is in front it sets the status bar's
 * content for its place in the stack: the theme's, or light content on a hero under the bar.
 */
export function Screen({
  appBar,
  width = 'column',
  scroll = true,
  aside,
  footer,
  offline = false,
  onRetry,
  testID,
  children,
}: ScreenProps): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const insets = useSafeAreaInsets();
  const shell = useShell();
  const { t } = useTranslation('common');
  const reducedMotion = useReducedMotion();
  // False while another screen of the navigator covers this one, which stays mounted on a phone.
  const focused = useIsFocused();
  const visit = useVisit();
  const drawnWidth = useDrawnWidth();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const contentRef = useRef<HostInstance>(null);
  const scrollFocused = useScrollAreaFocus(scrollRef, scroll, t('ui.screen.scroll'));
  // MO-tab-restore: the tab this screen belongs to is the one that was active when it first drew.
  const [tab] = useState(shell.active);
  const [footerHeight, setFooterHeight] = useState(0);
  // The heroes drawn at the top of the content, and whether the one there has scrolled away.
  const [heroes, setHeroes] = useState(0);
  const [heroGone, setHeroGone] = useState(false);
  const heroHeight = useRef<number | null>(null);
  const scrolledTo = useRef(0);

  useOnReselect(scroll ? tab : null, () => {
    scrollRef.current?.scrollTo({ x: 0, y: 0, animated: !reducedMotion });
  });
  useReportBottomChrome(footer === undefined || footer === null ? 0 : footerHeight);
  // The landmark comes and goes with the shell's mode, and the content stays mounted through it.
  useMainLandmark(contentRef, !shell.mainProvided);

  // Only the two widths that leave room for a right column draw one, and only at expanded: a page
  // always there, a feed while the column it is left is wide enough for a card.
  const showsAside =
    aside !== undefined &&
    aside !== null &&
    ((width === 'feed' && layout.showsFeedAside) || (width === 'page' && layout.showsRightColumn));
  const frame = frameFor(width, layout, insets, showsAside);

  // A hero is as wide as the screen only on a phone. There, with nothing above the content, it
  // reaches up under the status bar, and the screen leaves the top inset to it.
  const reaches =
    (appBar === undefined || appBar === null) &&
    layout.breakpoint === 'compact' &&
    !offline &&
    shell.banner === null;
  const heroOnTop = reaches && heroes > 0;
  const topInset = insets.top;
  const judge = useCallback((): void => {
    const height = heroHeight.current;
    setHeroGone(
      height !== null && scrolledTo.current > 0 && scrolledTo.current >= height - topInset,
    );
  }, [topInset]);
  const claim = useCallback((): (() => void) => {
    setHeroes((count) => count + 1);
    return () => {
      setHeroes((count) => count - 1);
    };
  }, []);
  const measured = useCallback(
    (height: number): void => {
      heroHeight.current = height;
      judge();
    },
    [judge],
  );
  const heroTop = useMemo<HeroTop>(
    () => ({ reaches, claim, measured }),
    [reaches, claim, measured],
  );
  const onScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>): void => {
      scrolledTo.current = event.nativeEvent.contentOffset.y;
      judge();
    },
    [judge],
  );
  const scrollTo = useCallback<ScreenScrollTo>((target) => {
    const content = scrollRef.current?.getInnerViewRef();
    if (content === null || content === undefined) return;
    target.measureLayout(content, (_x, y) => {
      scrollRef.current?.scrollTo({ x: 0, y, animated: false });
    });
  }, []);
  // Only where there is a status bar to stand on the hero: on the web nothing listens.
  const watchesScroll = heroOnTop && topInset > 0;
  // The page's own scroll area, where the screen does not scroll.
  const pageArea = useRef<ScrollViewInstance | null>(null);
  const keepArea = useCallback((area: ScrollViewInstance | null) => {
    pageArea.current = area;
    return () => {
      pageArea.current = null;
    };
  }, []);
  const { follows: followsFocus, onFocus } = useFollowsFocus(scroll ? scrollRef : pageArea);
  const scrollProps = useMemo<ScreenScroll>(
    () => ({
      props: {
        scrollsChildToFocus: followsFocus,
        ...(watchesScroll ? { onScroll, scrollEventThrottle: SCROLL_EVENTS_MS } : {}),
      },
      keepArea,
    }),
    [followsFocus, watchesScroll, onScroll, keepArea],
  );
  // The status bar stands on the hero in its colors until the hero has scrolled away.
  const onHero = heroOnTop && !heroGone;
  // The theme's style, or light content on a hero.
  const barStyle = onHero || theme.name === 'dark' ? 'light' : 'dark';
  useStatusBarStyle(barStyle, focused);

  // A screen with no bar keeps the top inset clear in the bar's place, unless a hero takes it.
  const barBox = appBar?.variant === 'screen' ? barBoxFor(frame, layout) : null;
  // A page's sticky action row stands in the page's column, under its content.
  const footerBox = width === 'page' ? barBoxFor(frame, layout) : null;
  const bar =
    appBar === undefined || appBar === null ? (
      heroOnTop ? null : (
        <AppBarInset />
      )
    ) : appBar.variant === 'home' ? (
      <AppBar {...appBar} />
    ) : (
      // The same views at every width: a bar that mounted anew would take the focus to its title.
      <View style={[BAR_GROUND, barBox === null ? null : { backgroundColor: theme.color.bg }]}>
        <View style={barBox}>
          <AppBar {...appBar} />
        </View>
      </View>
    );
  // The bar of Home scrolls away with the page; every other bar stays.
  const barScrolls = appBar?.variant === 'home';

  const offlineLine = offline ? (
    <View style={[frame.line, OFFLINE]}>
      <Notice
        kind="info"
        text={t('ui.offline')}
        {...(onRetry === undefined
          ? {}
          : {
              action: {
                label: t('ui.retry'),
                onPress: onRetry,
                testID: `${testID}-offline-retry`,
              },
            })}
      />
    </View>
  ) : null;
  // The shell's banner stands in its slot: a banner of the screen's own gives way to it (C-Banner).
  const shellBanner =
    shell.banner === null ? null : (
      <BannerSlotContext.Provider value={true}>{shell.banner}</BannerSlotContext.Provider>
    );
  // On a screen that does not scroll, what scrolls away is drawn by the list inside it. The list
  // stands in the screen's box, and the top runs the width of the column as it does above a box.
  const listTop =
    barScrolls && !scroll ? (
      <View style={outOf(frame.box)}>
        {bar}
        {shellBanner}
        {/* The offline line keeps its own room; without it the first item would touch the banner. */}
        {shellBanner === null || offlineLine !== null ? null : <View style={UNDER_BANNER} />}
        {offlineLine}
      </View>
    ) : null;
  // A feed with no bar and no offline line over it, from medium up, starts clear of the window's
  // top edge. The room is the list's to draw, so the first card scrolls up through it and is never
  // cut by a band.
  const feedTop =
    width === 'feed' &&
    !scroll &&
    layout.breakpoint !== 'compact' &&
    (appBar === undefined || appBar === null) &&
    offlineLine === null ? (
      <View style={FEED_TOP} />
    ) : null;

  return (
    <DrawnWidthContext.Provider value={drawnWidth}>
      {/* A touch held anywhere on the screen holds the ambient motion of its gradient surfaces (MO-drift). */}
      <View
        style={[FILL, { backgroundColor: theme.color.bg }]}
        testID={testID}
        onFocus={onFocus}
        {...ambientTouch}
      >
        {/* The same style for whatever reads the app's own status bar, as a layer over the screen does. */}
        <StatusBar style={barStyle} />
        {barScrolls ? null : bar}
        <SideInsetsProvider left={insets.left} right={insets.right}>
          <ScreenFocusScope focused={focused}>
            <EntranceScope visitKey={visit}>
              <HeroTopContext.Provider value={heroTop}>
                <ScreenScrollToContext.Provider value={scroll ? scrollTo : null}>
                  <ScreenScrollContext.Provider value={scrollProps}>
                    <KeyboardAvoidingView behavior="padding" style={FILL}>
                      <View ref={contentRef} style={FILL}>
                        <View style={frame.row}>
                          {scroll ? (
                            <FormScroll
                              ref={scrollRef}
                              style={
                                scrollFocused
                                  ? [
                                      frame.column,
                                      focusRingStyle(theme, radius.none),
                                      { outlineOffset: RING_INSET },
                                    ]
                                  : frame.column
                              }
                              contentContainerStyle={GROW}
                              keyboardShouldPersistTaps="handled"
                              // A keyboard can reach and scroll the area even when it holds only text (WCAG 2.1.1).
                              focusable={true}
                              scrollsChildToFocus={followsFocus}
                              testID={`${testID}-scroll`}
                              onScroll={watchesScroll ? onScroll : undefined}
                              scrollEventThrottle={SCROLL_EVENTS_MS}
                              showsVerticalScrollIndicator={false}
                            >
                              {barScrolls ? bar : null}
                              {shellBanner}
                              {offlineLine}
                              <View style={[frame.box, GROW]}>
                                {/* The panes of a split screen fill their row, so they enter by themselves. */}
                                {width === 'split' ? children : entering(children)}
                              </View>
                            </FormScroll>
                          ) : (
                            <View style={frame.column}>
                              {listTop === null ? shellBanner : null}
                              {listTop === null ? offlineLine : null}
                              <View style={[frame.box, FILL]}>
                                <ScreenTopContext.Provider value={listTop ?? feedTop}>
                                  {children}
                                </ScreenTopContext.Provider>
                              </View>
                            </View>
                          )}
                          {showsAside ? <RightColumn>{aside}</RightColumn> : null}
                        </View>
                        {footer === undefined || footer === null ? null : (
                          <View
                            onLayout={(event) => {
                              setFooterHeight(event.nativeEvent.layout.height);
                            }}
                          >
                            {width === 'page' ? <View style={footerBox}>{footer}</View> : footer}
                          </View>
                        )}
                      </View>
                    </KeyboardAvoidingView>
                  </ScreenScrollContext.Provider>
                </ScreenScrollToContext.Provider>
              </HeroTopContext.Provider>
            </EntranceScope>
          </ScreenFocusScope>
        </SideInsetsProvider>
        {barScrolls || (heroOnTop && heroGone) ? <AppBarInsetCover /> : null}
      </View>
    </DrawnWidthContext.Provider>
  );
}
