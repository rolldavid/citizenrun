import { useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { mediaGridLayout } from '@/ui/components/media-grid-layout';
import { Skeleton } from '@/ui/components/skeleton';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { radius, size } from '@/ui/tokens';

import { QUIET_BLOCK } from './header-loading';

/** The columns of a grid of posts, at every width. */
export const POST_GRID_COLUMNS = 3;

/** The rows and the cells of the grid while its first posts load. */
const WAITING_ROWS = [0, 1, 2] as const;
const WAITING_CELLS = [0, 1, 2] as const;
const WAITING: ViewStyle = { alignSelf: 'stretch', gap: size.gridGap, overflow: 'hidden' };
// Three rows of three squares with one gap both ways make a square: the grid keeps its place from the
// first frame, before it knows its width, so nothing under it moves when the squares come.
const UNMEASURED: ViewStyle = { aspectRatio: 1 };
const WAITING_ROW: ViewStyle = { flexDirection: 'row', gap: size.gridGap };

/**
 * The grid before its first posts: nine squares in the shape of the posts to come, at every width.
 * It stands apart from C-MediaGrid so a page can wait in the grid's shape before it has loaded the
 * grid. With `quiet` a block above has said that the page is loading.
 */
export function PostGridLoading({
  quiet = false,
  testID,
}: {
  quiet?: boolean;
  testID: string;
}): JSX.Element {
  const layout = useBreakpoint();
  const compact = layout.breakpoint === 'compact';
  const [width, setWidth] = useState<number | null>(null);
  const cell =
    width === null
      ? null
      : mediaGridLayout({ width, columns: POST_GRID_COLUMNS, gap: size.gridGap }).cellWidth;
  return (
    <View
      style={[
        WAITING,
        // As the grid itself: to the window's edges on a phone, one rounded shape above it.
        compact ? { marginHorizontal: -layout.gutter } : { borderRadius: radius.card },
        cell === null ? UNMEASURED : {},
      ]}
      onLayout={(event) => {
        setWidth(event.nativeEvent.layout.width);
      }}
      testID={testID}
    >
      {cell === null
        ? null
        : WAITING_ROWS.map((row) => (
            <View key={row} style={WAITING_ROW}>
              {WAITING_CELLS.map((column) => (
                <View key={column} {...(!quiet && row === 0 && column === 0 ? {} : QUIET_BLOCK)}>
                  <Skeleton shape="block" width={cell} height={cell} />
                </View>
              ))}
            </View>
          ))}
    </View>
  );
}
