import type { TFunction } from '@citizenrun/shared';
import { useMemo, useState } from 'react';
import type { JSX, ReactElement } from 'react';
import { ScrollView, View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { Paged } from '@/lib/view-models/common.types';
import { MediaGrid, mediaGridLayout } from '@/ui/components/media-grid';
import { Skeleton } from '@/ui/components/skeleton';
import { presentPostCell } from '@/ui/present/post-cell';
import { space } from '@/ui/tokens';

import type { PostCell } from '../view-models/user-profile.types';

export type PostGridProps = {
  posts: Paged<PostCell>;
  /** What stands over the cells and scrolls away with them: a header, a section's label. */
  top: ReactElement;
  /** Drawn under `top` where there is no post: a C-EmptyState. */
  empty: ReactElement;
  t: TFunction;
  onRefresh?: () => void;
  refreshing?: boolean;
  /** The route's path and the grid's name: where the grid keeps its scroll offset. */
  restoreKey: string;
  testID: string;
};

const COLUMNS = 3;

const FILL: ViewStyle = { flex: 1, minHeight: 0 };
// The grid's list stands half its gap outside its cells at each side: what the list draws above
// them is set in by as much, so it keeps the place it has outside the list.
const OVER_GRID: ViewStyle = { paddingHorizontal: space.pip / 2 };
const EMPTY_END: ViewStyle = { paddingBottom: space.x6 };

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
    width === null ? null : mediaGridLayout({ width, columns: COLUMNS, gap: space.pip }).cellWidth;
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

/**
 * The posts of a profile or of a person's page as C-MediaGrid: three columns at every width, a pip
 * apart, each cell a post's first photo or its video's poster and a link to the post. Nothing is
 * drawn over a cell. The grid scrolls the page: what stands above it is its first item.
 */
export function PostGrid({
  posts,
  top,
  empty,
  t,
  onRefresh,
  refreshing,
  restoreKey,
  testID,
}: PostGridProps): JSX.Element {
  const cells = useMemo(
    () => posts.items.map((cell) => presentPostCell(cell, t)),
    [posts.items, t],
  );
  // The grid draws nothing in the frame it takes to learn its width: `top` stands above it until
  // the grid draws it itself.
  const [measured, setMeasured] = useState(false);
  const none = posts.items.length === 0 && posts.status === 'end';
  if (posts.status === 'loading') {
    return (
      <ScrollView style={FILL} contentContainerStyle={EMPTY_END}>
        {top}
        <PostGridLoading testID={testID} />
      </ScrollView>
    );
  }
  return (
    <View
      style={FILL}
      // The box and the grid in it are laid out together.
      onLayout={() => {
        setMeasured(true);
      }}
    >
      {measured ? null : top}
      <MediaGrid
        columns={COLUMNS}
        gap="pip"
        cells={cells}
        // The list draws its empty state only while it is ready: a list that ended with nothing is that.
        status={none ? 'ready' : posts.status}
        header={<View style={OVER_GRID}>{top}</View>}
        empty={
          <ScrollView style={FILL} contentContainerStyle={[OVER_GRID, EMPTY_END]}>
            {top}
            {empty}
          </ScrollView>
        }
        onEndReached={posts.onEndReached}
        onRetryMore={posts.onRetryMore}
        {...(onRefresh === undefined ? {} : { onRefresh })}
        {...(refreshing === undefined ? {} : { refreshing })}
        restoreKey={restoreKey}
        testID={testID}
      />
    </View>
  );
}
