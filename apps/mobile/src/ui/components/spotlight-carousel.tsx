import { useRecyclingState } from '@shopify/flash-list';
import { useEffect, useRef, useState } from 'react';
import type { JSX, ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import type {
  GestureResponderEvent,
  NativeScrollEvent,
  NativeSyntheticEvent,
  ScrollViewInstance,
  ViewStyle,
} from 'react-native';

import { useCarouselJumpAnimated } from '@/ui/motion';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useShortcut } from '@/ui/shortcuts';
import { radius, rule, size, space } from '@/ui/tokens';
import { HeroSourceView, useHeroSource } from '@/ui/transition';

import { ActionRow } from './action-row';
import { CardShell } from './card-shell';
import { CarouselPagerButtons, useHoverOrFocusWithin } from './carousel-pager';
import { useListItemFocus } from './list';
import { SCROLL_SETTLE_MS } from './list-video';
import { OfficeMeta } from './office-card';
import type { OfficeCardProps } from './office-card';
import { OfficeTile } from './office-tile';
import { Pressable } from './pressable';
import { SourceLink } from './source-link';
import type { SourceLinkProps } from './source-link';
import { Text } from './text';

export type SpotlightPage = {
  id: string;
  /** The page's own header: the tile, the reason, and the line that starts with the position. */
  header: { illustration: string | null; reason: string; line: string | null };
  /** The page's canvas, built by the caller. */
  canvas: ReactElement;
  altText: string;
  /** An office page: the office's page. The title page: null. */
  href: string | null;
  /** The row and the meta rows of the page's office; null on the title page. */
  office: Pick<
    OfficeCardProps,
    'actions' | 'ease' | 'impact' | 'closingLine' | 'costLine' | 'source'
  > | null;
};

export type SpotlightCarouselProps = {
  /** Page 0 is the title page; the rest are office pages. */
  pages: readonly SpotlightPage[];
  /** The title page's one button, which moves to the first office. */
  titleAction: { label: string };
  /** Where the set's offices are: the title page's line under the row. */
  scopeLine: string;
  /** The title page's source row. */
  source: Omit<SourceLinkProps, 'testID'>;
  onOpenMenu: (() => void) | null;
  /** Called with the page that came into view, once for each change; never for the first page drawn. */
  onPageChange?: (index: number) => void;
  /** Called when an office page's box is activated, before its page is opened. */
  onOpenPage?: (index: number) => void;
  itemKey: string;
  testID: string;
};

/** The box is 4:5: its width over its height. */
const BOX_RATIO = 4 / 5;
/** The room a pager button takes beside the box: the button and the gap between it and the box. */
const PAGER_ROOM = size.buttonSmall + space.x2;
/** How far a focus ring reaches outside the control it is drawn round. */
const RING_REACH = rule.focus + rule.focusGap;

const FILL: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };
// A page's press target stands a focus ring's reach inside the page: the pager cuts what it holds
// to its edges, and the ring round a page the keyboard reached must show.
const TARGET: ViewStyle = { ...FILL, padding: RING_REACH };
// A page is cut to its own edges, so nothing of one canvas shows in the next page.
const CUT: ViewStyle = { overflow: 'hidden' };
// What a page that came into view says is heard, not seen: one point of room, with nothing drawn
// outside it.
const SAID: ViewStyle = {
  position: 'absolute',
  width: rule.hairline,
  height: rule.hairline,
  overflow: 'hidden',
};
/** What keeps a view and everything in it from a screen reader. */
const UNREAD = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

function clampPage(page: number, count: number): number {
  return Math.min(Math.max(Math.round(page), 0), Math.max(count - 1, 0));
}

type PagerPageProps = {
  page: SpotlightPage;
  /** True for the page a screen reader and the Tab key reach: the page in view, and one that holds the focus. */
  exposed: boolean;
  width: number;
  /** What a press does before the page's own address is opened: the carousel pages, or the screen is told. */
  onPress: () => void;
  onFocusChange: (focused: boolean) => void;
  testID: string;
};

/**
 * One page of the pager: its canvas, a still that reaches no screen reader, under a press target
 * that fills the page but for a focus ring's reach, named by the canvas's alt text. An office page is a link to its office;
 * the title page is a button. A page out of view is hidden from screen readers and from the Tab key,
 * unless it holds the focus: what has the focus is never hidden. In a list that marks its cards as
 * sources, an office page's canvas grows into the office's hero (MO-card-to-page): each page is a
 * source of its own, so what flies is the canvas of the page that was pressed.
 */
function PagerPage({
  page,
  exposed,
  width,
  onPress,
  onFocusChange,
  testID,
}: PagerPageProps): JSX.Element {
  // The title page has no address, so it is never a source.
  const hero = useHeroSource({
    kind: 'cardToPage',
    href: page.href ?? undefined,
    content: page.canvas,
  });
  // The carousel's own part first. A transition that takes the press opens the office itself, so
  // the link is kept from following its address as well.
  const press = (event: GestureResponderEvent): void => {
    onPress();
    if (hero.open(event)) event.preventDefault();
  };
  const height = width / BOX_RATIO;
  const box: ViewStyle = { width, height };
  const inside: ViewStyle = {
    width: Math.max(0, width - 2 * RING_REACH),
    height: Math.max(0, height - 2 * RING_REACH),
  };
  // A page navigates, or pages, without a press scale (MO-press).
  const target = {
    label: page.altText,
    feedback: 'none',
    hover: 'none',
    radius: radius.none,
    focusable: exposed,
    onPressEvent: press,
    onFocusChange,
    testID,
  } as const;
  return (
    <View style={[box, CUT]} {...(exposed ? {} : UNREAD)}>
      <View {...UNREAD}>
        <HeroSourceView binding={hero}>{page.canvas}</HeroSourceView>
      </View>
      <View style={TARGET}>
        {page.href === null ? (
          <Pressable role="button" {...target}>
            <View style={inside} />
          </Pressable>
        ) : (
          <Pressable role="link" href={page.href} {...target}>
            <View style={inside} />
          </Pressable>
        )}
      </View>
    </View>
  );
}

/**
 * C-SpotlightCarousel: a set of offices under one title page, in one card whose box pages
 * sideways. Pages snap, one a swipe, and nothing moves inside a canvas (MO-carousel). The header,
 * the action row and the meta rows are the page in view's, and cut to it when a page settles: the
 * title page has the one button that moves to the first office, the scope line and the set's
 * source row; an office page has that office's row and meta rows. The box is a group named by the
 * position, the page in view is its one element, and a page that comes into view by a swipe or a
 * press is said once. A page's press target stands just inside the page, so the ring round the one
 * a keyboard reached shows inside the pager. From the medium shell up, where there is room beside the box, two pager
 * buttons stand outside its edges, shown under a pointer or with focus inside the box. The card
 * never pages by itself and draws no dots: the title page's marks are on its canvas.
 */
export function SpotlightCarousel({
  pages,
  titleAction,
  scopeLine,
  source,
  onOpenMenu,
  onPageChange,
  onOpenPage,
  itemKey,
  testID,
}: SpotlightCarouselProps): JSX.Element | null {
  const layout = useBreakpoint();
  const { t } = useTranslation('common');
  const jumpAnimated = useCarouselJumpAnimated();
  const scroller = useRef<ScrollViewInstance>(null);
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastOffset = useRef(0);
  // Per-item state in a recycled cell (D-178): another set starts on its title page, with nothing
  // said and no focus counted.
  const [stored, setIndex] = useRecyclingState(0, [itemKey]);
  const [said, setSaid] = useRecyclingState<string | null>(null, [itemKey]);
  // The page that holds the focus, which stays within reach when another page comes into view.
  const [focusedPage, setFocusedPage] = useRecyclingState<number | null>(null, [itemKey]);
  const within = useHoverOrFocusWithin(itemKey);
  // Whether the focus is on anything the card holds: the arrow keys page it then.
  const [focusWithin, setFocusWithin] = useRecyclingState(false, [itemKey]);
  const cellFocus = useListItemFocus();
  // In a list cell the list holds the focus in one place, and that alone is asked: a control that
  // leaves the card while it has the focus, as the title page's button does, says nothing of it.
  const [inCell, setInCell] = useState(false);
  if (cellFocus !== null && !inCell) {
    setInCell(true);
  }

  const count = pages.length;
  const index = clampPage(stored, count);
  const width = layout.canvasWidth;
  const latest = useRef(index);

  useEffect(() => {
    latest.current = index;
  });

  // The pager stands at the page in view: at first, when another set arrives in the cell, which
  // starts on its title page, and when the box changes width. Never by animation. A rest that was
  // still awaited belongs to what the pager showed before.
  useEffect(() => {
    if (settleTimer.current !== null) {
      clearTimeout(settleTimer.current);
      settleTimer.current = null;
    }
    scroller.current?.scrollTo({ x: latest.current * width, y: 0, animated: false });
  }, [itemKey, width]);

  useEffect(
    () => () => {
      if (settleTimer.current !== null) {
        clearTimeout(settleTimer.current);
      }
    },
    [],
  );

  const stopTimer = (): void => {
    if (settleTimer.current !== null) {
      clearTimeout(settleTimer.current);
      settleTimer.current = null;
    }
  };

  /** The page in view is `next`: the card cuts to it, the page is said and the caller is told, once. */
  const show = (next: number): void => {
    if (next === latest.current) return;
    latest.current = next;
    // An office page has more meta rows than the title page: the list lays the card out again.
    setIndex(next);
    // What is said takes no room.
    setSaid(pages[next]?.altText ?? null, true);
    onPageChange?.(next);
  };

  /** Scrolling has come to rest at `offset`: the nearest page is the page in view. */
  const settle = (offset: number): void => {
    stopTimer();
    if (width <= 0) return;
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

  /** Focus came to, or left, the page at `at`. Nothing a list lays out depends on it. */
  const onPageFocusChange = (at: number, focused: boolean): void => {
    setFocusedPage((held) => (focused ? at : held === at ? null : held), true);
    within.onFocusChange(focused);
  };

  /** A press that pages: to `to`, by the platform's animation unless motion is reduced. */
  const move = (to: number): void => {
    const next = clampPage(to, count);
    scroller.current?.scrollTo({ x: next * width, y: 0, animated: jumpAnimated });
    if (!jumpAnimated) {
      // Nothing travels, so the page is in view at once.
      stopTimer();
      show(next);
    }
  };

  // Left and Right page the card while its cell has the focus or the focus is inside it, as the
  // pager buttons do. At either end the key changes nothing.
  const paged = (cellFocus !== null || (focusWithin && !inCell)) && count > 1;
  useShortcut(
    {
      key: 'ArrowLeft',
      description: t('ui.carousel.previous'),
      handler: () => {
        if (index > 0) move(index - 1);
      },
    },
    paged,
  );
  useShortcut(
    {
      key: 'ArrowRight',
      description: t('ui.carousel.next'),
      handler: () => {
        if (index < count - 1) move(index + 1);
      },
    },
    paged,
  );

  const page = pages[index];
  if (page === undefined) {
    // A set with no page draws nothing.
    return null;
  }

  // The buttons stand in the room beside the feed column. The expanded shell always has it; the
  // medium shell has it only where the column is narrower than the room right of the rail.
  const sideRoom = (layout.mainWidth - layout.feedColumnWidth) / 2;
  const pagerButtons =
    layout.breakpoint === 'expanded' || (layout.breakpoint === 'medium' && sideRoom >= PAGER_ROOM);

  const pager = (
    <>
      <ScrollView
        ref={scroller}
        style={FILL}
        horizontal={true}
        pagingEnabled={true}
        decelerationRate="fast"
        showsHorizontalScrollIndicator={false}
        scrollEventThrottle={16}
        onScroll={onScroll}
        onMomentumScrollEnd={onMomentumScrollEnd}
      >
        {pages.map((each, at) => (
          <PagerPage
            // By its place, never by the page's id: a key that changes with the item would build
            // the page again each time the cell takes another set.
            key={at}
            page={each}
            exposed={at === index || at === focusedPage}
            width={width}
            onPress={() => {
              if (each.href === null) {
                // The title page's box does what its button does.
                move(1);
              } else {
                onOpenPage?.(at);
              }
            }}
            onFocusChange={(focused) => {
              onPageFocusChange(at, focused);
            }}
            testID={`${testID}-page-${String(at)}`}
          />
        ))}
      </ScrollView>
      {pagerButtons ? (
        <CarouselPagerButtons
          index={index}
          count={count}
          onMove={move}
          visible={within.visible}
          onFocusChange={within.onFocusChange}
          testID={testID}
        />
      ) : null}
    </>
  );

  const { office } = page;
  return (
    // The root hears the pointer. From the medium shell up it is as wide as the card, so a parent
    // that centers the card centers this.
    <View
      style={layout.breakpoint === 'compact' ? null : { width }}
      {...within.rootProps}
      // Focus that comes to, or leaves, anything the card holds. Nothing a list lays out depends on it.
      onFocus={() => {
        setFocusWithin(true, true);
      }}
      onBlur={() => {
        setFocusWithin(false, true);
      }}
    >
      <CardShell
        header={{
          leading: <OfficeTile illustration={page.header.illustration} size="md" />,
          title: page.header.reason,
          subtitle:
            page.header.line === null ? null : (
              <Text role="caption" tone="secondary" numberOfLines={1}>
                {page.header.line}
              </Text>
            ),
          onOpenMenu,
        }}
        box={{
          kind: 'pager',
          pager,
          label: t('ui.carousel.position', { current: index + 1, total: count }),
        }}
        // Each page has a row of its own, keyed by its place: one page's row is never another's.
        actions={
          office === null ? (
            <ActionRow
              key={index}
              kind="single"
              label={titleAction.label}
              onPress={() => {
                move(1);
              }}
              testID={`${testID}-action`}
            />
          ) : (
            <ActionRow key={index} {...office.actions} />
          )
        }
        meta={
          office === null ? (
            <>
              <Text role="caption" testID={`${testID}-scope`}>
                {scopeLine}
              </Text>
              <SourceLink {...source} testID={`${testID}-source`} />
            </>
          ) : (
            <OfficeMeta
              key={index}
              ease={office.ease}
              impact={office.impact}
              closingLine={office.closingLine}
              costLine={office.costLine}
              source={office.source}
              itemKey={`${itemKey}:${page.id}`}
              testID={testID}
            />
          )
        }
        testID={testID}
      />
      {/* A page that came into view is said to a screen reader as a toast is: a status that waits
          its turn. */}
      <View style={SAID} role="status" aria-live="polite" pointerEvents="none">
        {said === null ? null : <Text role="caption">{said}</Text>}
      </View>
    </View>
  );
}
