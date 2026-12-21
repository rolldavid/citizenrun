import { useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { mediaGridLayout } from '@/ui/components/media-grid-layout';
import { Skeleton } from '@/ui/components/skeleton';
import { space } from '@/ui/tokens';

/** The columns of a grid of posts, at every width. */
export const POST_GRID_COLUMNS = 3;

/** The rows and the cells of the grid while its first posts load. */
const WAITING_ROWS = [0, 1] as const;
const WAITING_CELLS = [0, 1, 2] as const;
const WAITING: ViewStyle = { alignSelf: 'stretch', gap: space.pip };
const WAITING_ROW: ViewStyle = { flexDirection: 'row', gap: space.pip };

/** Out of a screen reader's way: a loading block that says nothing new. */
const QUIET = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

/**
 * The grid before its first posts: two rows of cells in the shape of the posts to come, at every
 * width. C-MediaGrid cannot know that an empty grid will hold photos alone, and waits in the shape
 * of rows where cells are narrow. With `quiet` a block above has said that the page is loading.
 */
export function PostGridLoading({
  quiet = false,
  testID,
}: {
  quiet?: boolean;
  testID: string;
}): JSX.Element {
  const [width, setWidth] = useState<number | null>(null);
  const cell =
    width === null
      ? null
      : mediaGridLayout({ width, columns: POST_GRID_COLUMNS, gap: space.pip }).cellWidth;
  return (
    <View
      style={WAITING}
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
                <View key={column} {...(!quiet && row === 0 && column === 0 ? {} : QUIET)}>
                  <Skeleton shape="cell" width={cell} />
                </View>
              ))}
            </View>
          ))}
    </View>
  );
}
