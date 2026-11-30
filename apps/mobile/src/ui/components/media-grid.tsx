import { cloneElement, useLayoutEffect, useState } from 'react';
import type { JSX, ReactElement } from 'react';
import { View } from 'react-native';
import type { LayoutChangeEvent, ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { usePressMotion } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';

import { List } from './list';
import type { ListProps } from './list';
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

export type MediaGridProps = {
  columns: 2 | 3;
  gap: 'pip' | 'x2';
  cells: readonly CanvasCell[];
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

/** One item of the grid's list: a cell, drawn as its canvas or as its row card. */
type GridItem = { type: 'canvas' | 'row'; cell: CanvasCell };

/** The rows of skeletons the grid draws while it loads. */
const LOADING_ROWS = 3;
/** 4:5, the shape of every cell. */
const CELL_RATIO = 4 / 5;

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
/** The link's place: over the whole canvas. */
const OVER: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };
/** The link's own box, as wide and as high as the cell. */
const COVER: ViewStyle = { aspectRatio: CELL_RATIO };

/**
 * The width of one cell, `(width - gap * (columns - 1)) / columns`, and whether that is too narrow
 * for a canvas: under size.canvasMinCell. A cell exactly that wide holds its canvas.
 */
export function mediaGridLayout(input: { width: number; columns: 2 | 3; gap: number }): {
  cellWidth: number;
  narrow: boolean;
} {
  const cellWidth = (input.width - input.gap * (input.columns - 1)) / input.columns;
  return { cellWidth, narrow: cellWidth < size.canvasMinCell };
}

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
 * the cell width; a cell 179 points wide or more holds its thumbnail, cloned at that width, and a
 * narrower one is drawn as its row card across the whole grid on a line of its own (D-521). The
 * caller always gives both forms and never measures. Cells sit `gap` apart and the grid's outer
 * edges stay flush. Nothing is ever drawn over a cell but the outline under a pointer and with
 * keyboard focus.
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
  const [width, setWidth] = useState<number | null>(null);
  const gap = gapName === 'pip' ? space.pip : space.x2;
  const onLayout = (event: LayoutChangeEvent): void => {
    setWidth(event.nativeEvent.layout.width);
  };

  // One frame with nothing but the root, until the grid knows its width.
  if (width === null) {
    return <View style={ROOT} testID={testID} onLayout={onLayout} />;
  }

  const { cellWidth, narrow } = mediaGridLayout({ width, columns, gap });
  const bleed: ViewStyle = { flex: 1, marginHorizontal: -gap / 2 };
  const slot: ViewStyle = { paddingHorizontal: gap / 2, paddingBottom: gap };

  if (status === 'loading') {
    return (
      <View style={ROOT} testID={testID} onLayout={onLayout}>
        <View style={bleed}>
          <Loading columns={columns} cellWidth={cellWidth} narrow={narrow} gap={gap} />
        </View>
      </View>
    );
  }

  const items: GridItem[] = cells.map((cell) => ({ type: narrow ? 'row' : 'canvas', cell }));
  return (
    <View style={ROOT} testID={testID} onLayout={onLayout}>
      <View style={bleed}>
        <List<GridItem>
          items={items}
          keyOf={(item) => item.cell.id}
          typeOf={(item) => item.type}
          columns={columns}
          spanOf={(item) => (item.type === 'row' ? columns : 1)}
          separator="none"
          loadingShape={narrow ? 'row' : 'cell'}
          status={status}
          renderItem={(item) => (
            <View style={slot}>
              {item.type === 'row' ? (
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
      </View>
    </View>
  );
}
