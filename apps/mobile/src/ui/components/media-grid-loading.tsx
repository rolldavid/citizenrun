import { useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { space } from '@/ui/tokens';

import { atWindowEdges, mediaGridLayout } from './media-grid-layout';
import { Skeleton } from './skeleton';

/** The rows of skeletons the grid draws while it loads. */
const LOADING_ROWS = 3;
const ROOT: ViewStyle = { flex: 1, alignSelf: 'stretch' };
const SKELETON_CELLS: ViewStyle = { flexDirection: 'row', flexWrap: 'wrap' };

/** What the grid draws while it loads: rows of cell skeletons, or row skeletons where cells are narrow. */
export function GridSkeletons({
  columns,
  cellWidth,
  narrow,
  gap,
  square,
  flush,
}: {
  columns: number;
  cellWidth: number;
  narrow: boolean;
  gap: number;
  square: boolean;
  /** The tiles touch the window's edges, so their corners are square. */
  flush: boolean;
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
          {square ? (
            <Skeleton shape="block" width={cellWidth} height={cellWidth} />
          ) : (
            <Skeleton shape="cell" width={cellWidth} flush={flush} />
          )}
        </View>
      ))}
    </View>
  );
}

/**
 * C-MediaGrid's tiles while they load, box for box as the grid itself draws them. It stands apart
 * from the grid, so a page can wait in the grid's shape before it has loaded the grid.
 */
export function MediaGridLoading({
  columns,
  gap: gapName,
  testID,
}: {
  columns: 2 | 3 | 4 | 5;
  gap: 'pip' | 'x2';
  testID: string;
}): JSX.Element {
  const layout = useBreakpoint();
  const [width, setWidth] = useState<number | null>(null);
  const gap = gapName === 'pip' ? space.pip : space.x2;
  const flush = width !== null && atWindowEdges(layout, width);
  const grid = width === null ? null : mediaGridLayout({ width, columns, gap });
  return (
    <View
      style={ROOT}
      testID={testID}
      onLayout={(event) => {
        const measured = event.nativeEvent.layout.width;
        if (measured > 0) setWidth(measured);
      }}
    >
      {grid === null ? null : (
        <View style={{ flex: 1, marginHorizontal: -gap / 2 }}>
          <GridSkeletons
            columns={columns}
            cellWidth={grid.cellWidth}
            narrow={grid.narrow}
            gap={gap}
            square={false}
            flush={flush}
          />
        </View>
      )}
    </View>
  );
}
