import { useRecyclingState } from '@shopify/flash-list';
import { Suspense, useContext, useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import type {
  LayoutChangeEvent,
  NativeScrollEvent,
  NativeSyntheticEvent,
  ScrollViewInstance,
  ViewStyle,
} from 'react-native';

import { averageColor } from '@/ui/blurhash-color';
import { motion, useCarouselJumpAnimated, useReducedMotion } from '@/ui/motion';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';

import { IconButton } from './icon-button';
import { SCROLL_SETTLE_MS } from './list-video';
import { MediaBoxContext, MediaImage, MediaTapLayer } from './media-tap-layer';
import { Text } from './text';

export type MediaCarouselProps = {
  /** One to ten photos, in order. `alt` is a translated sentence that names the author. */
  items: readonly {
    key: string;
    url: string;
    width: number | null;
    height: number | null;
    blurhash: string | null;
    alt: string;
  }[];
  /** The page to show. When it changes from outside, the carousel goes there. */
  index?: number;
  onIndexChange?: (index: number) => void;
  /** The URLs of photos to fetch ahead, as the list names them. */
  prefetch?: readonly string[];
  testID: string;
};

type Item = MediaCarouselProps['items'][number];
type Box = { width: number; height: number };
/** Where focus is inside the carousel: on a page's press target, on a pager button. */
type FocusInside = { page: boolean; previous: boolean; next: boolean };

const NO_FOCUS: FocusInside = { page: false, previous: false, next: false };

/** 4:5, the shape of the shared box. */
const BOX_RATIO = 4 / 5;
/** How far a photo's sides may differ, as a share of its width, and still be square. */
const SQUARE_TOLERANCE = 0.01;

// The pager buttons stand outside the box, so the box is not cut to its edges.
const ROOT: ViewStyle = { width: '100%', aspectRatio: BOX_RATIO, overflow: 'visible' };
const FILL: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };
// Typed by what it holds: the same box is the style of a view and of an image.
const COVER = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } as const;
const COUNTER: ViewStyle = {
  position: 'absolute',
  top: size.mediaControlInset,
  right: size.mediaControlInset,
  paddingVertical: space.x1,
  paddingHorizontal: space.x2,
  borderRadius: radius.small,
};
/** The room a pager button takes beside the box: the button and the gap between it and the box. */
const PAGER_ROOM = size.buttonSmall + space.x2;
// A strip the height of the box, from its edge outward, so a pointer that goes from the photo to
// the button never leaves the carousel on the way.
const PAGER: ViewStyle = {
  position: 'absolute',
  top: 0,
  bottom: 0,
  width: PAGER_ROOM,
  justifyContent: 'center',
};
const PAGER_PREVIOUS: ViewStyle = { left: -PAGER_ROOM, alignItems: 'flex-start' };
const PAGER_NEXT: ViewStyle = { right: -PAGER_ROOM, alignItems: 'flex-end' };
// Shown and hidden by a cut. A hidden button takes no pointer.
const SHOWN: ViewStyle = { opacity: 1, pointerEvents: 'auto' };
const HIDDEN: ViewStyle = { opacity: 0, pointerEvents: 'none' };

/** True for a square photo: its sides are known and equal within 1%. */
function isSquare(item: Item): boolean {
  if (item.width === null || item.height === null || item.width <= 0) {
    return false;
  }
  return Math.abs(item.width - item.height) / item.width <= SQUARE_TOLERANCE;
}

function clampPage(page: number, count: number): number {
  return Math.min(Math.max(Math.round(page), 0), Math.max(count - 1, 0));
}

/**
 * One page: the photo over its own flat color, inside the box's press target. A 4:5 photo fills the
 * box; a square one stands whole at its middle, with the ground above and below it.
 */
function Page({
  item,
  box,
  testID,
  onFocusChange,
}: {
  item: Item;
  /** The size of a page among others; null for the one page of a box, which fills it. */
  box: Box | null;
  testID: string;
  onFocusChange: (focused: boolean) => void;
}): JSX.Element {
  const theme = useTheme();
  const reduced = useReducedMotion();
  const ground = averageColor(item.blurhash) ?? theme.color.well;
  return (
    <View style={[box ?? FILL, { backgroundColor: ground }]}>
      <MediaTapLayer label={item.alt} testID={testID} onFocusChange={onFocusChange}>
        <Suspense fallback={null}>
          <MediaImage
            source={{ uri: item.url }}
            recyclingKey={item.key}
            contentFit={isSquare(item) ? 'contain' : 'cover'}
            // MO-loading: the photo fades in over its flat color, and under reduced motion too.
            transition={reduced ? motion.duration.fade : motion.duration.photoFade}
            accessible={true}
            accessibilityRole="image"
            accessibilityLabel={item.alt}
            // The web's box round the picture takes the role, so it carries the name as well.
            aria-label={item.alt}
            style={COVER}
          />
        </Suspense>
      </MediaTapLayer>
    </View>
  );
}

/**
 * C-MediaCarousel: one to ten photos in the shared 4:5 box, on the well, with square corners of its
 * own. Pages snap, one a swipe (MO-carousel), and nothing moves inside one. The page counter is the
 * only thing drawn over a photo; from the medium shell up two pager buttons stand outside the box,
 * shown under a pointer or with focus inside the carousel.
 */
export function MediaCarousel({
  items,
  index,
  onIndexChange,
  prefetch,
  testID,
}: MediaCarouselProps): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const { t } = useTranslation('common');
  const jumpAnimated = useCarouselJumpAnimated();
  // In a card each page is a link, which takes focus. Anywhere else nothing inside the pager
  // does, so the pager itself is the stop a keyboard reaches, and the arrow keys page it.
  const pagerIsStop = useContext(MediaBoxContext).href === null;
  const scroller = useRef<ScrollViewInstance>(null);
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastOffset = useRef(0);
  const [box, setBox] = useState<Box | null>(null);
  const [hovered, setHovered] = useState(false);

  const count = items.length;
  const many = count > 1;
  const firstKey = items[0]?.key;
  // Per-item state in a recycled cell (D-178): another post's photos, or a page asked for from
  // outside, starts again from the page the caller names.
  const [page, setPage] = useRecyclingState(clampPage(index ?? 0, count), [firstKey, index]);
  const [focus, setFocus] = useRecyclingState<FocusInside>(NO_FOCUS, [firstKey]);
  const latestPage = useRef(page);
  const width = box?.width ?? null;

  useEffect(() => {
    latestPage.current = page;
  });

  // The pager stands at the page in view: at first, after another post's photos arrive, when the
  // caller names a page, and when the box changes width. Never by animation.
  useEffect(() => {
    if (width === null) return;
    scroller.current?.scrollTo({ x: latestPage.current * width, y: 0, animated: false });
  }, [firstKey, index, width]);

  useEffect(
    () => () => {
      if (settleTimer.current !== null) {
        clearTimeout(settleTimer.current);
      }
    },
    [],
  );

  // The list names the photos that come next; they are fetched before they are drawn.
  const ahead = prefetch === undefined ? '' : prefetch.join('\n');
  useEffect(() => {
    if (ahead === '') return;
    const urls = ahead.split('\n');
    // Fetching ahead is a courtesy: when it fails, the photo loads when it is drawn.
    import('expo-image').then(({ Image }) => Image.prefetch(urls)).catch(() => undefined);
  }, [ahead]);

  const stopTimer = (): void => {
    if (settleTimer.current !== null) {
      clearTimeout(settleTimer.current);
      settleTimer.current = null;
    }
  };

  /** Focus came to, or left, a part of the carousel. Nothing a list lays out depends on it. */
  const focusChanged = (part: keyof FocusInside, focused: boolean): void => {
    setFocus(
      (before) => (before[part] === focused ? before : { ...before, [part]: focused }),
      true,
    );
  };
  const onPageFocusChange = (focused: boolean): void => {
    focusChanged('page', focused);
  };

  /** The page in view is `next`: the counter cuts to it and the caller is told, once. */
  const show = (next: number): void => {
    if (next === latestPage.current) return;
    latestPage.current = next;
    // The page shown changes nothing a list lays out.
    setPage(next, true);
    // A pager button at its end is turned off, and a button turned off while it has focus loses
    // the focus without a word: it is no longer counted.
    if (next <= 0) {
      focusChanged('previous', false);
    }
    if (next >= count - 1) {
      focusChanged('next', false);
    }
    onIndexChange?.(next);
  };

  /** Scrolling has come to rest at `offset`: the nearest page is the page in view. */
  const settle = (offset: number): void => {
    stopTimer();
    if (width === null || width <= 0) return;
    show(clampPage(offset / width, count));
  };

  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>): void => {
    lastOffset.current = event.nativeEvent.contentOffset.x;
    stopTimer();
    // Where no end of a fling is reported, a pause in the scroll events is the rest.
    settleTimer.current = setTimeout(() => {
      settleTimer.current = null;
      settle(lastOffset.current);
    }, SCROLL_SETTLE_MS);
  };

  const onMomentumScrollEnd = (event: NativeSyntheticEvent<NativeScrollEvent>): void => {
    settle(event.nativeEvent.contentOffset.x);
  };

  /** A pager button's jump: one page, by the platform's animation unless motion is reduced. */
  const jump = (by: 1 | -1): void => {
    if (width === null) return;
    const next = clampPage(page + by, count);
    scroller.current?.scrollTo({ x: next * width, y: 0, animated: jumpAnimated });
    if (!jumpAnimated) {
      // Nothing travels, so the page is in view at once.
      stopTimer();
      show(next);
    }
  };

  const onLayout = (event: LayoutChangeEvent): void => {
    const { width: measured } = event.nativeEvent.layout;
    setBox((before) =>
      before !== null && before.width === measured
        ? before
        : { width: measured, height: measured / BOX_RATIO },
    );
  };

  const pagerShown =
    hovered || focus.page || (focus.previous && page > 0) || (focus.next && page < count - 1);
  const pager = many && layout.breakpoint !== 'compact';
  const first = items[0];

  return (
    <View
      style={[ROOT, { backgroundColor: theme.color.well }]}
      testID={testID}
      onLayout={onLayout}
      onPointerEnter={() => {
        setHovered(true);
      }}
      onPointerLeave={() => {
        setHovered(false);
      }}
    >
      {many ? (
        <ScrollView
          ref={scroller}
          // The ring round a stop the keyboard reached takes the focus color. Only while the pager
          // has the focus: a phone draws an outline that has a width whether or not it has focus.
          style={[
            FILL,
            pagerIsStop && focus.page
              ? { outlineColor: theme.color.focusRing, outlineWidth: rule.focus }
              : null,
          ]}
          horizontal={true}
          pagingEnabled={true}
          decelerationRate="fast"
          showsHorizontalScrollIndicator={false}
          scrollEventThrottle={16}
          onScroll={onScroll}
          onMomentumScrollEnd={onMomentumScrollEnd}
          {...(pagerIsStop
            ? {
                tabIndex: 0 as const,
                onFocus: () => {
                  onPageFocusChange(true);
                },
                onBlur: () => {
                  onPageFocusChange(false);
                },
              }
            : {})}
        >
          {items.map((item, at) => (
            <Page
              key={item.key}
              item={item}
              // Before the box is measured a page has no size, and the well shows.
              box={box ?? { width: 0, height: 0 }}
              testID={`${testID}-page-${String(at)}`}
              onFocusChange={onPageFocusChange}
            />
          ))}
        </ScrollView>
      ) : first === undefined ? null : (
        <Page
          item={first}
          box={null}
          testID={`${testID}-page-0`}
          onFocusChange={onPageFocusChange}
        />
      )}
      {many ? (
        // `accessible` makes the counter one element for the phone's screen reader.
        <View
          style={[COUNTER, { backgroundColor: theme.color.mediaControlBg }]}
          pointerEvents="none"
          accessible={true}
          role="img"
          aria-label={t('ui.media.photoOf', { current: page + 1, total: count })}
          testID={`${testID}-counter`}
        >
          <Text role="meta" tone="onMedia" tabular={true}>
            {t('ui.media.counter', { current: page + 1, total: count })}
          </Text>
        </View>
      ) : null}
      {pager ? (
        <>
          <View style={[PAGER, PAGER_PREVIOUS, pagerShown ? SHOWN : HIDDEN]}>
            <IconButton
              icon="back"
              variant="framed"
              size="sm"
              label={t('ui.carousel.previous')}
              disabled={page <= 0}
              onPress={() => {
                jump(-1);
              }}
              onFocusChange={(focused) => {
                focusChanged('previous', focused);
              }}
              testID={`${testID}-previous`}
            />
          </View>
          <View style={[PAGER, PAGER_NEXT, pagerShown ? SHOWN : HIDDEN]}>
            <IconButton
              icon="chevronRight"
              variant="framed"
              size="sm"
              label={t('ui.carousel.next')}
              disabled={page >= count - 1}
              onPress={() => {
                jump(1);
              }}
              onFocusChange={(focused) => {
                focusChanged('next', focused);
              }}
              testID={`${testID}-next`}
            />
          </View>
        </>
      ) : null}
    </View>
  );
}
