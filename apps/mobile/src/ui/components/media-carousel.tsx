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
import { useShortcut } from '@/ui/shortcuts';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';

import { CarouselPagerButtons, useHoverOrFocusWithin } from './carousel-pager';
import { useListItemFocus } from './list';
import { SCROLL_SETTLE_MS } from './list-video';
import { MediaBoxContext, MediaImage, MediaTapLayer } from './media-tap-layer';
import { isSquare } from './photo-shape';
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
/** 4:5, the shape of the shared box. */
const BOX_RATIO = 4 / 5;

// The pager buttons stand outside the box, so the box is not cut to its edges.
const ROOT: ViewStyle = { width: '100%', aspectRatio: BOX_RATIO, overflow: 'visible' };
const FILL: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };
// Typed by what it holds: the same box is the style of a view and of an image.
const COVER = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } as const;
// Where a square photo stands in the box: its whole width, at the middle of its height.
const SQUARE_HOLD: ViewStyle = { ...FILL, justifyContent: 'center' };
const SQUARE_PLACE: ViewStyle = { width: '100%', aspectRatio: 1 };
const COUNTER: ViewStyle = {
  position: 'absolute',
  top: size.mediaControlInset,
  right: size.mediaControlInset,
  paddingVertical: space.x1,
  paddingHorizontal: space.x2,
  borderRadius: radius.small,
};

function clampPage(page: number, count: number): number {
  return Math.min(Math.max(Math.round(page), 0), Math.max(count - 1, 0));
}

/**
 * One page: the photo over its own flat color, inside the box's press target. A 4:5 photo fills the
 * box; a square one stands whole at its middle, with the well above and below it. The flat color is
 * the photo's own, so it waits only where the photo will stand and never frames it.
 */
function Page({
  item,
  box,
  testID,
  onFocusChange,
}: {
  item: Item;
  /** The size of a page among others; null for the one page of a box, which fills it and is cut to its corners. */
  box: Box | null;
  testID: string;
  onFocusChange: (focused: boolean) => void;
}): JSX.Element {
  const theme = useTheme();
  const reduced = useReducedMotion();
  const flat = averageColor(item.blurhash) ?? theme.color.well;
  const { corner = radius.none, ratio = BOX_RATIO } = useContext(MediaBoxContext);
  // In a square box a square photo fills it as any other photo fills its own.
  const square = isSquare(item) && ratio !== 1;
  const cut = box === null && corner > 0 ? { borderRadius: corner } : null;
  return (
    <View style={[box ?? FILL, { backgroundColor: square ? theme.color.well : flat }, cut]}>
      <MediaTapLayer label={item.alt} testID={testID} onFocusChange={onFocusChange}>
        {square ? (
          <View style={SQUARE_HOLD} pointerEvents="none">
            <View style={[SQUARE_PLACE, { backgroundColor: flat }]} testID={`${testID}-place`} />
          </View>
        ) : null}
        <Suspense fallback={null}>
          <MediaImage
            source={{ uri: item.url }}
            recyclingKey={item.key}
            contentFit={square ? 'contain' : 'cover'}
            // MO-loading: the photo fades in over its flat color, and under reduced motion too.
            transition={reduced ? motion.duration.fade : motion.duration.photoFade}
            accessible={true}
            accessibilityRole="image"
            accessibilityLabel={item.alt}
            // The web's box round the picture takes the role, so it carries the name as well.
            aria-label={item.alt}
            style={cut === null ? COVER : [COVER, cut]}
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
 * shown under a pointer or with focus inside the carousel. Where the box has no room beside it, the
 * box asks for them on its own edges, and there they always show.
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
  const {
    href,
    corner = radius.none,
    pagers = 'outside',
    ratio = BOX_RATIO,
    onPage,
  } = useContext(MediaBoxContext);
  const pagerIsStop = href === null;
  const scroller = useRef<ScrollViewInstance>(null);
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastOffset = useRef(0);
  const [box, setBox] = useState<Box | null>(null);

  const count = items.length;
  const many = count > 1;
  const firstKey = items[0]?.key;
  // Per-item state in a recycled cell (D-178): another post's photos, or a page asked for from
  // outside, starts again from the page the caller names.
  const [page, setPage] = useRecyclingState(clampPage(index ?? 0, count), [firstKey, index]);
  // The pager buttons show under a pointer and with focus inside the carousel: on the page in view
  // or on either button.
  const within = useHoverOrFocusWithin(firstKey);
  const [pageFocused, setPageFocused] = useRecyclingState(false, [firstKey]);
  // Whether the focus is on anything the carousel holds: the arrow keys page it then.
  const [focusWithin, setFocusWithin] = useRecyclingState(false, [firstKey]);
  const cellFocus = useListItemFocus();
  // In a list cell the list holds the focus in one place, and that alone is asked.
  const [inCell, setInCell] = useState(false);
  if (cellFocus !== null && !inCell) {
    setInCell(true);
  }
  const latestPage = useRef(page);
  // Another post in a recycled cell may stand in a box of another shape and the same width.
  if (box !== null && box.height !== box.width / ratio) {
    setBox({ width: box.width, height: box.width / ratio });
  }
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

  /** Focus came to, or left, the page in view. Nothing a list lays out depends on it. */
  const onPageFocusChange = (focused: boolean): void => {
    setPageFocused(focused, true);
    within.onFocusChange(focused);
  };

  /** The page in view is `next`: the counter cuts to it and the caller is told, once. */
  const show = (next: number): void => {
    if (next === latestPage.current) return;
    latestPage.current = next;
    // The page shown changes nothing a list lays out.
    setPage(next, true);
    onIndexChange?.(next);
    onPage?.(next);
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
  const jump = (to: number): void => {
    if (width === null) return;
    const next = clampPage(to, count);
    scroller.current?.scrollTo({ x: next * width, y: 0, animated: jumpAnimated });
    if (!jumpAnimated) {
      // Nothing travels, so the page is in view at once.
      stopTimer();
      show(next);
    }
  };

  // Left and Right page the carousel while its cell has the focus or the focus is inside it, as
  // the pager buttons do. At either end the key changes nothing.
  const paged = (cellFocus !== null || (focusWithin && !inCell)) && many;
  useShortcut(
    {
      key: 'ArrowLeft',
      description: t('ui.carousel.previous'),
      handler: () => {
        if (page > 0) jump(page - 1);
      },
    },
    paged,
  );
  useShortcut(
    {
      key: 'ArrowRight',
      description: t('ui.carousel.next'),
      handler: () => {
        if (page < count - 1) jump(page + 1);
      },
    },
    paged,
  );

  const onLayout = (event: LayoutChangeEvent): void => {
    const { width: measured } = event.nativeEvent.layout;
    setBox((before) =>
      before !== null && before.width === measured
        ? before
        : { width: measured, height: measured / ratio },
    );
  };

  const pager = many && layout.breakpoint !== 'compact';
  const first = items[0];

  return (
    <View
      style={[
        ROOT,
        { aspectRatio: ratio, backgroundColor: theme.color.well },
        corner > 0 ? { borderRadius: corner } : null,
      ]}
      testID={testID}
      onLayout={onLayout}
      {...within.rootProps}
      // Focus that comes to, or leaves, anything the carousel holds. Nothing a list lays out
      // depends on it.
      onFocus={() => {
        setFocusWithin(true, true);
      }}
      onBlur={() => {
        setFocusWithin(false, true);
      }}
    >
      {many ? (
        <ScrollView
          ref={scroller}
          // The ring round a stop the keyboard reached takes the focus color. Only while the pager
          // has the focus: a phone draws an outline that has a width whether or not it has focus.
          style={[
            FILL,
            corner > 0 ? { borderRadius: corner } : null,
            pagerIsStop && pageFocused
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
                // A stop a screen reader lands on says what it is: the photos, and which one shows.
                role: 'group' as const,
                'aria-label': t('ui.media.photoOf', { current: page + 1, total: count }),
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
        <CarouselPagerButtons
          index={page}
          count={count}
          onMove={jump}
          visible={within.visible}
          place={pagers}
          onFocusChange={within.onFocusChange}
          testID={testID}
        />
      ) : null}
    </View>
  );
}
