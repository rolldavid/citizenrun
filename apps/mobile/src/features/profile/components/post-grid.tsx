import type { TFunction } from '@citizenrun/shared';
import { useMemo, useState } from 'react';
import type { JSX, ReactElement } from 'react';
import { ScrollView, View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { Paged } from '@/lib/view-models/common.types';
import { MediaGrid } from '@/ui/components/media-grid';
import { presentPostCell } from '@/ui/present/post-cell';
import { space } from '@/ui/tokens';

import type { PostCell } from '../view-models/user-profile.types';

import { POST_GRID_COLUMNS, PostGridLoading } from './post-grid-loading';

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

const FILL: ViewStyle = { flex: 1, minHeight: 0 };
// The grid's list stands half its gap outside its cells at each side: what the list draws above
// them is set in by as much, so it keeps the place it has outside the list.
const OVER_GRID: ViewStyle = { paddingHorizontal: space.pip / 2 };
const EMPTY_END: ViewStyle = { paddingBottom: space.x6 };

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
  // the box round them is laid out, and from then on the grid draws it. The box and the grid are
  // told their sizes apart, so the one switch moves `top`: it is never drawn in both places.
  const [measured, setMeasured] = useState(false);
  const none = posts.items.length === 0 && posts.status === 'end';
  if (posts.status === 'loading') {
    return (
      <ScrollView
        style={FILL}
        contentContainerStyle={EMPTY_END}
        showsVerticalScrollIndicator={false}
      >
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
        columns={POST_GRID_COLUMNS}
        gap="pip"
        cells={cells}
        // The list draws its empty state only while it is ready: a list that ended with nothing is that.
        status={none ? 'ready' : posts.status}
        header={measured ? <View style={OVER_GRID}>{top}</View> : null}
        empty={
          <ScrollView
            style={FILL}
            contentContainerStyle={[OVER_GRID, EMPTY_END]}
            showsVerticalScrollIndicator={false}
          >
            {measured ? top : null}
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
