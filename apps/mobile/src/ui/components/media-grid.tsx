import { cloneElement, lazy, Suspense, useEffect, useLayoutEffect, useState } from 'react';
import type { JSX, ReactElement } from 'react';
import { View } from 'react-native';
import type { GestureResponderEvent, LayoutChangeEvent, ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { averageColor } from '@/ui/blurhash-color';
import { motion, usePressMotion, useReducedMotion } from '@/ui/motion';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';
import { HeroSourceView, useHeroSource } from '@/ui/transition';

import { Icon } from './icon';
import { List } from './list';
import type { ListProps } from './list';
import { ListEdgeRoom } from './list-side-room';
import { atWindowEdges, mediaGridLayout, squareCorners } from './media-grid-layout';
import { GridSkeletons } from './media-grid-loading';
import { Pressable } from './pressable';
import { SharedItemCard } from './shared-item-card';
import type { SharedItemCardProps } from './shared-item-card';
import { Text } from './text';

/** A cell that holds a canvas: its thumbnail, the card's alt text, and its row card. */
type CanvasCell = {
  kind: 'canvas';
  id: string;
  /** The grid-thumbnail element; the grid gives it the measured cell width. */
  canvas: ReactElement<{ width: number }>;
  altText: string;
  href: string;
  /** The row card drawn in its place where a tile is under size.canvasMinCell; a square draws none. */
  row: SharedItemCardProps;
};

/** A cell that holds a post's first slide: a canvas with no row card, so it is a cell at every width. */
type SlideCell = Omit<CanvasCell, 'kind' | 'row'> & { kind: 'slide' };

/** A cell that holds a post's photo, or a video's poster: the picture, its alt text and its address. */
type PhotoCell = {
  kind: 'photo';
  id: string;
  image: { key: string; url: string; blurhash: string | null };
  alt: string;
  href: string;
  /** What a mark at the corner says: more than one slide, or a video. */
  mark?: 'slides' | 'video';
};

/** A heading across the whole grid, over the cells that follow it. */
type HeadingCell = { kind: 'heading'; id: string; text: string };

export type MediaGridProps = {
  /**
   * Default 'tiles': 4:5 cells, each by itself, rounded except where the grid runs across a
   * phone's whole window. 'squares': square cells that stand close
   * together as one shape, rounded at its outer corners from medium up and edge to edge on a phone.
   */
  form?: 'tiles' | 'squares';
  /** 'squares' is three unless told otherwise. */
  columns?: 2 | 3 | 4 | 5;
  /** Of 'tiles'. Default 'x2'. */
  gap?: 'pip' | 'x2';
  cells: readonly (CanvasCell | SlideCell | PhotoCell | HeadingCell)[];
  /** Called with a canvas cell's id while the pointer or the focus is on it, and with null after. */
  onCellHover?: (id: string | null) => void;
  /** Told the id of the heading whose part is being read, once the heading has gone up out of view; null before any. */
  onHeadingPassed?: (id: string | null) => void;
  /** The canvas cells drawn as they are under a pointer: what is marked beside the grid. */
  marked?: readonly string[];
} & Pick<
  ListProps<unknown>,
  | 'status'
  | 'empty'
  | 'header'
  | 'end'
  | 'onEndReached'
  | 'onRetryMore'
  | 'onRefresh'
  | 'refreshing'
  | 'restoreKey'
  | 'scrollToTopRequest'
  | 'testID'
>;

/** One item of the grid's list: a canvas cell, drawn as its canvas or as its row card, a photo cell, or a heading. */
type GridItem =
  | { type: 'canvas'; cell: CanvasCell | SlideCell; marked: boolean }
  | { type: 'row'; cell: CanvasCell }
  | { type: 'photo'; cell: PhotoCell }
  | { type: 'heading'; cell: HeadingCell };

/** The lines a row keeps room for, so that one with a line less stands as high as the next. */
const ROW_LINES = 2;

function isHead(item: GridItem): boolean {
  return item.type === 'heading';
}

/** 4:5, the shape of a tile and of every canvas. */
const CELL_RATIO = 4 / 5;
/** The room a focus ring takes outside the control it is drawn round. */
const RING_ROOM = rule.focus + rule.focusGap;

const ROOT: ViewStyle = { flex: 1, alignSelf: 'stretch' };
/** More room over a heading than under it: it belongs to the cells that follow. */
const HEADING: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x1 };
// The line of a cell under a pointer or with the focus. Where the focus ring is drawn inside the
// cell it lies on that ring, over what the cell shows, and is drawn as the ring.
const OUTLINE: ViewStyle = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  borderWidth: rule.tab,
  // The outline never takes a press from the cell under it.
  pointerEvents: 'none',
};
// A canvas is 4:5, so a square shows the middle of it.
const CELL: ViewStyle = { overflow: 'hidden', justifyContent: 'center' };
const MARK: ViewStyle = {
  position: 'absolute',
  top: space.x2,
  right: space.x2,
  width: size.gridBadge,
  height: size.gridBadge,
  borderRadius: radius.small,
  alignItems: 'center',
  justifyContent: 'center',
  pointerEvents: 'none',
};
/** The link's place: over the whole canvas. */
const OVER: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };
/** How one cell is drawn: its shape, its corners, and the corner its focus ring follows. */
type CellShape = {
  box: Pick<ViewStyle, 'width' | 'aspectRatio'>;
  corners: ViewStyle;
  ring: number;
  /** The grid touches the window's edges, which would cut a ring round a cell. */
  ringInside: boolean;
};
// Typed by what it holds: the same box is the style of a view and of an image.
const PHOTO = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } as const;

/**
 * The image library's view. It is loaded when the first photo cell is drawn, so a grid of canvases
 * does not carry it; until it arrives a cell shows its flat color, as it does while a photo loads.
 * The grid holds its own, apart from the media box's: its layout rule is read where no page is.
 */
const PhotoImage = lazy(async () => ({ default: (await import('expo-image')).Image }));

/** Tells the cell whether its link is pressed, before the page is painted. Draws nothing. */
function PressedReport({
  pressed,
  onPressed,
}: {
  pressed: boolean;
  onPressed: (pressed: boolean) => void;
}): null {
  useLayoutEffect(() => {
    onPressed(pressed);
  }, [pressed, onPressed]);
  return null;
}

/** Tells the grid that the pointer or the focus is on this cell. Draws nothing. */
function HoverReport({ id, onHover }: { id: string; onHover: (id: string | null) => void }): null {
  useEffect(() => {
    onHover(id);
    return () => {
      onHover(null);
    };
  }, [id, onHover]);
  return null;
}

/**
 * A cell that holds its canvas. The canvas is hidden from screen readers, and a link with no text
 * of its own is laid over it, named by the card's alt text: a link that held the canvas would hold
 * the canvas's words too, which are not its name. Pressing the link runs MO-press on the whole cell;
 * under a pointer and with focus the cell is outlined, and the focus ring is the link's, round the
 * cell.
 */
function CanvasCellView({
  cell,
  width,
  shape,
  onHover,
  marked,
  testID,
}: {
  cell: CanvasCell | SlideCell;
  width: number;
  shape: CellShape;
  onHover: ((id: string | null) => void) | undefined;
  marked: boolean;
  testID: string;
}): JSX.Element {
  const theme = useTheme();
  const [pressed, setPressed] = useState(false);
  const press = usePressMotion('control', pressed);
  return (
    <Animated.View style={[{ width }, press.style]}>
      {/* The canvas reaches no screen reader: the link over it says its alt text. */}
      <View
        style={[CELL, shape.box, shape.corners]}
        aria-hidden={true}
        accessibilityElementsHidden={true}
        importantForAccessibility="no-hide-descendants"
      >
        {/* The width is the grid's, never rounded: the 4:5 box is sized from it. */}
        {cloneElement(cell.canvas, { width })}
      </View>
      <View style={OVER}>
        <Pressable
          role="link"
          href={cell.href}
          label={cell.altText}
          hover="none"
          // MO-press moves the whole cell, above; the link's own box stays still over it.
          feedback="none"
          radius={shape.ring}
          ringInside={shape.ringInside}
          testID={testID}
        >
          {({ pressed: down, hovered, focused }) => (
            <View style={shape.box}>
              <PressedReport pressed={down} onPressed={setPressed} />
              {(hovered || focused) && onHover !== undefined ? (
                <HoverReport id={cell.id} onHover={onHover} />
              ) : null}
              {(hovered || focused || marked) && !(focused && shape.ringInside) ? (
                <View style={[OUTLINE, shape.corners, { borderColor: theme.color.text }]} />
              ) : null}
            </View>
          )}
        </Pressable>
      </View>
    </Animated.View>
  );
}

/**
 * A cell that holds a photo: a link named by the photo's alt text, with the photo, cropped to the
 * cell, over its own flat color. The photo itself reaches no screen reader. Pressing the cell runs
 * MO-press on its content; under a pointer and with focus the cell is outlined inside its own box,
 * so nothing moves. Over the photo stands one small mark at most: more slides, or a video. The cell is a
 * source of MO-grid-to-post: under the transition's provider a press grows the photo, cropped as
 * the cell crops it, into the post's media box, and the transition takes the press; any other
 * press is the link's own.
 */
function PhotoCellView({
  cell,
  shape,
  testID,
}: {
  cell: PhotoCell;
  shape: CellShape;
  testID: string;
}): JSX.Element {
  const theme = useTheme();
  const reduced = useReducedMotion();
  const ground = averageColor(cell.image.blurhash) ?? theme.color.well;
  // What flies is the photo alone, from the same address the cell shows: it is drawn from memory
  // in its first frame, with no flat color under it and no fade of its own.
  const hero = useHeroSource({
    kind: 'gridToPost',
    href: cell.href,
    content: (
      <Suspense fallback={null}>
        <PhotoImage
          source={{ uri: cell.image.url }}
          recyclingKey={cell.image.key}
          contentFit="cover"
          alt=""
          accessibilityLabel=""
          style={PHOTO}
        />
      </Suspense>
    ),
    testID: `${testID}-hero`,
  });
  // A transition that takes the press opens the post itself, so the link is kept from following
  // its address as well.
  const open = (event: GestureResponderEvent): void => {
    if (hero.open(event)) event.preventDefault();
  };
  return (
    <Pressable
      role="link"
      href={cell.href}
      {...(hero.enabled ? { onPressEvent: open } : {})}
      label={cell.alt}
      hover="none"
      feedback="move"
      radius={shape.ring}
      ringInside={shape.ringInside}
      testID={testID}
    >
      {({ hovered, focused }) => (
        // The view the transition measures holds the cell's box and nothing else: it is as large
        // as the photo.
        <HeroSourceView binding={hero}>
          <View style={[CELL, shape.box, shape.corners, { backgroundColor: ground }]}>
            {/* The photo reaches no screen reader: the cell says its alt text. */}
            <View
              style={PHOTO}
              aria-hidden={true}
              accessibilityElementsHidden={true}
              importantForAccessibility="no-hide-descendants"
            >
              <Suspense fallback={null}>
                <PhotoImage
                  source={{ uri: cell.image.url }}
                  recyclingKey={cell.image.key}
                  contentFit="cover"
                  // MO-loading: the photo fades in over its flat color, and under reduced motion too.
                  transition={reduced ? motion.duration.fade : motion.duration.photoFade}
                  alt=""
                  accessibilityLabel=""
                  style={PHOTO}
                />
              </Suspense>
            </View>
            {cell.mark === undefined ? null : (
              <View
                style={[MARK, { backgroundColor: theme.color.mediaControlBg }]}
                testID={`${testID}-mark`}
              >
                <Icon
                  name={cell.mark === 'video' ? 'playFilled' : 'slides'}
                  size="small"
                  tone="onMedia"
                />
              </View>
            )}
            {(hovered || focused) && !(focused && shape.ringInside) ? (
              <View style={[OUTLINE, shape.corners, { borderColor: theme.color.rule }]} />
            ) : null}
          </View>
        </HeroSourceView>
      )}
    </Pressable>
  );
}

/**
 * C-MediaGrid: the grid of Explore and of a profile, as rounded 4:5 tiles or as squares that make
 * one shape. It measures its own width and works out the cell width; a canvas tile 179 points wide
 * or more holds its thumbnail, cloned at that width, and a narrower one is drawn as its row card,
 * across the whole grid on a line of its own (D-521). The caller always gives an office or a person
 * both forms and never measures. A photo, a slide and every square are cells at every width.
 * Cells sit `gap` apart and the grid's outer edges stay flush. Nothing is ever drawn over a cell
 * but a photo's one mark, and the outline under a pointer and with keyboard focus. A photo cell opens its post by
 * MO-grid-to-post; a canvas cell and a row card open theirs as any link does.
 */
export function MediaGrid({
  form = 'tiles',
  columns: asked,
  gap: gapName = 'x2',
  cells,
  onCellHover,
  onHeadingPassed,
  marked,
  status,
  empty,
  header,
  end,
  onEndReached,
  onRetryMore,
  onRefresh,
  refreshing,
  restoreKey,
  scrollToTopRequest,
  testID,
}: MediaGridProps): JSX.Element {
  const layout = useBreakpoint();
  const [width, setWidth] = useState<number | null>(null);
  const square = form === 'squares';
  const columns = asked ?? (square ? 3 : 2);
  const gap = square ? size.gridGap : gapName === 'pip' ? space.pip : space.x2;
  // The shape's corners: a phone's grid runs to the window's edges and has none.
  const outer = layout.breakpoint === 'compact' ? radius.none : radius.card;
  // The grid's list is flush with the column's edges and cuts what leaves it: the ring round a
  // control of the header, or round a cell, at either edge. Beside a column there is the gutter
  // to draw it in, so the list keeps a ring's room at each side; a phone's grid runs to the
  // window's edges, where there is none.
  const ringRoom = layout.breakpoint === 'compact' ? 0 : RING_ROOM;
  // Only a grid at the window's edges keeps the gutter for its failed line: any other stands inside
  // the page's, and its row skeletons and that line are as wide as its cells.
  const atEdges = layout.breakpoint === 'compact' && (square || gapName === 'pip');
  const inset = atEdges ? layout.gutter : gap / 2;
  const onLayout = (event: LayoutChangeEvent): void => {
    const measured = event.nativeEvent.layout.width;
    // A grid hidden under a pushed screen measures nothing: it keeps its width, so it comes back
    // as it was left instead of as row cards.
    if (measured > 0) setWidth(measured);
  };

  // One frame with nothing but the root, until the grid knows its width.
  if (width === null) {
    return <View style={ROOT} testID={testID} onLayout={onLayout} />;
  }

  const { cellWidth, narrow: tight } = mediaGridLayout({ width, columns, gap });
  const narrow = tight && !square;
  // Tiles that touch the window's edges have square corners, as a phone's squares have.
  const touches = atWindowEdges(layout, width);
  const flush = !square && touches;
  const corner = flush ? radius.none : radius.row;
  // Where cells are narrow a canvas is drawn as its row card and a photo keeps its cell: a grid
  // that is given photos alone waits, and loads more, in the shape of cells.
  const rows = narrow && (cells.length === 0 || cells.some((cell) => cell.kind === 'canvas'));
  const bleed: ViewStyle = { flex: 1, marginHorizontal: -gap / 2 };
  const slot: ViewStyle = { paddingHorizontal: gap / 2, paddingBottom: gap };

  if (status === 'loading') {
    return (
      <View style={ROOT} testID={testID} onLayout={onLayout}>
        <View style={bleed}>
          <GridSkeletons
            columns={columns}
            cellWidth={cellWidth}
            narrow={rows}
            gap={gap}
            square={square}
            flush={flush}
          />
        </View>
      </View>
    );
  }

  const items: GridItem[] = cells.map((cell) =>
    cell.kind === 'heading'
      ? { type: 'heading', cell }
      : cell.kind === 'photo'
        ? { type: 'photo', cell }
        : narrow && cell.kind === 'canvas'
          ? { type: 'row', cell }
          : { type: 'canvas', cell, marked: marked?.includes(cell.id) ?? false },
  );
  const shapeAt = (index: number): CellShape =>
    square
      ? {
          box: { width: cellWidth, aspectRatio: 1 },
          corners: squareCorners({ index, count: items.length, columns, radius: outer }),
          ring: radius.small,
          ringInside: touches,
        }
      : {
          box: { width: cellWidth, aspectRatio: CELL_RATIO },
          corners: { borderRadius: corner },
          ring: Math.max(corner, radius.small),
          ringInside: touches,
        };
  return (
    <View style={ROOT} testID={testID} onLayout={onLayout}>
      <View style={bleed}>
        <ListEdgeRoom room={ringRoom}>
          <List<GridItem>
            items={items}
            keyOf={(item) => item.cell.id}
            typeOf={(item) => item.type}
            columns={columns}
            spanOf={(item) => (item.type === 'row' || item.type === 'heading' ? columns : 1)}
            separator="none"
            loadingShape={rows ? 'row' : 'cell'}
            inset={inset}
            status={status}
            renderItem={(item, index) => (
              <View style={slot}>
                {item.type === 'heading' ? (
                  // Over tiles that touch the window's edges it keeps to the gutter, as the grid's header does.
                  <View style={[HEADING, flush ? { paddingHorizontal: layout.gutter } : null]}>
                    <Text role="label" heading={2} testID={`${testID}-${item.cell.id}`}>
                      {item.cell.text}
                    </Text>
                  </View>
                ) : item.type === 'photo' ? (
                  <PhotoCellView
                    cell={item.cell}
                    shape={shapeAt(index)}
                    testID={`${testID}-${item.cell.id}`}
                  />
                ) : item.type === 'row' ? (
                  <SharedItemCard
                    {...item.cell.row}
                    roomFor={ROW_LINES}
                    testID={`${testID}-${item.cell.id}`}
                  />
                ) : (
                  <CanvasCellView
                    cell={item.cell}
                    width={cellWidth}
                    shape={shapeAt(index)}
                    onHover={onCellHover}
                    marked={item.marked}
                    testID={`${testID}-${item.cell.id}`}
                  />
                )}
              </View>
            )}
            {...(onHeadingPassed === undefined ? {} : { isHead, onHeadPassed: onHeadingPassed })}
            {...(empty === undefined ? {} : { empty })}
            {...(header === undefined ? {} : { header })}
            {...(end === undefined ? {} : { end })}
            {...(onEndReached === undefined ? {} : { onEndReached })}
            {...(onRetryMore === undefined ? {} : { onRetryMore })}
            {...(onRefresh === undefined ? {} : { onRefresh })}
            {...(refreshing === undefined ? {} : { refreshing })}
            {...(restoreKey === undefined ? {} : { restoreKey })}
            {...(scrollToTopRequest === undefined ? {} : { scrollToTopRequest })}
            testID={`${testID}-list`}
          />
        </ListEdgeRoom>
      </View>
    </View>
  );
}

// The layout rule has its own module, so loading blocks in the grid's shape do not carry the grid.
export { mediaGridLayout } from './media-grid-layout';
