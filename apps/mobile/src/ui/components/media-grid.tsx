import { cloneElement, lazy, Suspense, useLayoutEffect, useState } from 'react';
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
import { mediaGridLayout } from './media-grid-layout';
import { Pressable } from './pressable';
import { SharedItemCard } from './shared-item-card';
import type { SharedItemCardProps } from './shared-item-card';
import { Skeleton } from './skeleton';

/** A cell that holds a canvas: its thumbnail, the card's alt text, and its row card. */
type CanvasCell = {
  kind: 'canvas';
  id: string;
  /** The grid-thumbnail element; the grid gives it the measured cell width. */
  canvas: ReactElement<{ width: number }>;
  altText: string;
  href: string;
  /** The row card drawn in its place where a cell is under size.canvasMinCell. */
  row: SharedItemCardProps;
};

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

export type MediaGridProps = {
  columns: 2 | 3;
  gap: 'pip' | 'x2';
  cells: readonly (CanvasCell | PhotoCell)[];
} & Pick<
  ListProps<unknown>,
  | 'status'
  | 'empty'
  | 'header'
  | 'onEndReached'
  | 'onRetryMore'
  | 'onRefresh'
  | 'refreshing'
  | 'restoreKey'
  | 'testID'
>;

/** One item of the grid's list: a canvas cell, drawn as its canvas or as its row card, or a photo cell. */
type GridItem = { type: 'canvas' | 'row'; cell: CanvasCell } | { type: 'photo'; cell: PhotoCell };

/** The rows of skeletons the grid draws while it loads. */
const LOADING_ROWS = 3;
/** 4:5, the shape of every cell. */
const CELL_RATIO = 4 / 5;
/** The room a focus ring takes outside the control it is drawn round. */
const RING_ROOM = rule.focus + rule.focusGap;

const ROOT: ViewStyle = { flex: 1, alignSelf: 'stretch' };
const SKELETON_CELLS: ViewStyle = { flexDirection: 'row', flexWrap: 'wrap' };
const OUTLINE: ViewStyle = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  borderWidth: rule.tab,
  borderRadius: radius.row,
  // The outline never takes a press from the cell under it.
  pointerEvents: 'none',
};
const CELL: ViewStyle = { aspectRatio: CELL_RATIO, borderRadius: radius.row, overflow: 'hidden' };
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
/** The link's own box, as wide and as high as the cell. */
const COVER: ViewStyle = { aspectRatio: CELL_RATIO };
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
  testID,
}: {
  cell: CanvasCell;
  width: number;
  testID: string;
}): JSX.Element {
  const theme = useTheme();
  const [pressed, setPressed] = useState(false);
  const press = usePressMotion('control', pressed);
  return (
    <Animated.View style={[{ width }, press.style]}>
      {/* The canvas reaches no screen reader: the link over it says its alt text. */}
      <View
        style={[CELL, { width }]}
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
          radius={radius.row}
          testID={testID}
        >
          {({ pressed: down, hovered, focused }) => (
            <View style={[COVER, { width }]}>
              <PressedReport pressed={down} onPressed={setPressed} />
              {hovered || focused ? (
                <View style={[OUTLINE, { borderColor: theme.color.rule }]} />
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
  width,
  testID,
}: {
  cell: PhotoCell;
  width: number;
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
      radius={radius.row}
      testID={testID}
    >
      {({ hovered, focused }) => (
        // The view the transition measures holds the cell's box and nothing else: it is as large
        // as the photo.
        <HeroSourceView binding={hero}>
          <View style={[CELL, { width, backgroundColor: ground }]}>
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
            {hovered || focused ? (
              <View style={[OUTLINE, { borderColor: theme.color.rule }]} />
            ) : null}
          </View>
        </HeroSourceView>
      )}
    </Pressable>
  );
}

/** What the grid draws while it loads: rows of cell skeletons, or row skeletons where cells are narrow. */
function Loading({
  columns,
  cellWidth,
  narrow,
  gap,
}: {
  columns: 2 | 3;
  cellWidth: number;
  narrow: boolean;
  gap: number;
}): JSX.Element {
  const slot: ViewStyle = { paddingHorizontal: gap / 2, paddingBottom: gap };
  if (narrow) {
    return (
      <View>
        {Array.from({ length: LOADING_ROWS }, (_, index) => (
          <View key={index} style={slot}>
            <Skeleton shape="row" />
          </View>
        ))}
      </View>
    );
  }
  return (
    <View style={SKELETON_CELLS}>
      {Array.from({ length: columns * LOADING_ROWS }, (_, index) => (
        <View key={index} style={slot}>
          <Skeleton shape="cell" width={cellWidth} />
        </View>
      ))}
    </View>
  );
}

/**
 * C-MediaGrid: the 4:5 grid of Explore and of a profile. It measures its own width and works out
 * the cell width; a canvas cell 179 points wide or more holds its thumbnail, cloned at that width,
 * and a narrower one is drawn as its row card across the whole grid on a line of its own (D-521).
 * The caller always gives both forms and never measures. A photo cell is a cell at every width.
 * Cells sit `gap` apart and the grid's outer edges stay flush. Nothing is ever drawn over a cell
 * but a photo's one mark, and the outline under a pointer and with keyboard focus. A photo cell opens its post by
 * MO-grid-to-post; a canvas cell and a row card open theirs as any link does.
 */
export function MediaGrid({
  columns,
  gap: gapName,
  cells,
  status,
  empty,
  header,
  onEndReached,
  onRetryMore,
  onRefresh,
  refreshing,
  restoreKey,
  testID,
}: MediaGridProps): JSX.Element {
  const layout = useBreakpoint();
  const [width, setWidth] = useState<number | null>(null);
  const gap = gapName === 'pip' ? space.pip : space.x2;
  // The grid's list is flush with the column's edges and cuts what leaves it: the ring round a
  // control of the header, or round a cell, at either edge. Beside a column there is the gutter
  // to draw it in, so the list keeps a ring's room at each side; a phone's grid runs to the
  // window's edges, where there is none.
  const ringRoom = layout.breakpoint === 'compact' ? 0 : RING_ROOM;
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

  const { cellWidth, narrow } = mediaGridLayout({ width, columns, gap });
  // Where cells are narrow a canvas is drawn as its row card and a photo keeps its cell: a grid
  // that is given photos alone waits, and loads more, in the shape of cells.
  const rows = narrow && (cells.length === 0 || cells.some((cell) => cell.kind === 'canvas'));
  const bleed: ViewStyle = { flex: 1, marginHorizontal: -gap / 2 };
  const slot: ViewStyle = { paddingHorizontal: gap / 2, paddingBottom: gap };

  if (status === 'loading') {
    return (
      <View style={ROOT} testID={testID} onLayout={onLayout}>
        <View style={bleed}>
          <Loading columns={columns} cellWidth={cellWidth} narrow={rows} gap={gap} />
        </View>
      </View>
    );
  }

  const items: GridItem[] = cells.map((cell) =>
    cell.kind === 'photo' ? { type: 'photo', cell } : { type: narrow ? 'row' : 'canvas', cell },
  );
  return (
    <View style={ROOT} testID={testID} onLayout={onLayout}>
      <View style={bleed}>
        <ListEdgeRoom room={ringRoom}>
          <List<GridItem>
            items={items}
            keyOf={(item) => item.cell.id}
            typeOf={(item) => item.type}
            columns={columns}
            spanOf={(item) => (item.type === 'row' ? columns : 1)}
            separator="none"
            loadingShape={rows ? 'row' : 'cell'}
            status={status}
            renderItem={(item) => (
              <View style={slot}>
                {item.type === 'photo' ? (
                  <PhotoCellView
                    cell={item.cell}
                    width={cellWidth}
                    testID={`${testID}-${item.cell.id}`}
                  />
                ) : item.type === 'row' ? (
                  <SharedItemCard {...item.cell.row} testID={`${testID}-${item.cell.id}`} />
                ) : (
                  <CanvasCellView
                    cell={item.cell}
                    width={cellWidth}
                    testID={`${testID}-${item.cell.id}`}
                  />
                )}
              </View>
            )}
            {...(empty === undefined ? {} : { empty })}
            {...(header === undefined ? {} : { header })}
            {...(onEndReached === undefined ? {} : { onEndReached })}
            {...(onRetryMore === undefined ? {} : { onRetryMore })}
            {...(onRefresh === undefined ? {} : { onRefresh })}
            {...(refreshing === undefined ? {} : { refreshing })}
            {...(restoreKey === undefined ? {} : { restoreKey })}
            testID={`${testID}-list`}
          />
        </ListEdgeRoom>
      </View>
    </View>
  );
}

// The layout rule has its own module, so loading blocks in the grid's shape do not carry the grid.
export { mediaGridLayout } from './media-grid-layout';
