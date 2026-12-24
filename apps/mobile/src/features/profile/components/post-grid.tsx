import type { TFunction } from '@citizenrun/shared';
import { useMemo, useState } from 'react';
import type { JSX, ReactElement } from 'react';
import { ScrollView, View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { Paged } from '@/lib/view-models/common.types';
import { MediaGrid } from '@/ui/components/media-grid';
import { presentPostCell } from '@/ui/present/post-cell';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';

import type { PostCell } from '../view-models/user-profile.types';

import { PostGridLoading } from './post-grid-loading';

export type PostGridProps = {
  posts: Paged<PostCell>;
  /** What stands over the cells and scrolls away with them: a header, a section's label. */
  top: ReactElement;
  /** Drawn under `top` where there is no post: a C-EmptyState. */
  empty: ReactElement;
  /** What the page still holds under its last post. */
  end?: ReactElement | null;
  t: TFunction;
  onRefresh?: () => void;
  refreshing?: boolean;
  /** The route's path and the grid's name: where the grid keeps its scroll offset. */
  restoreKey: string;
  testID: string;
};

const FILL: ViewStyle = { flex: 1, minHeight: 0 };
const EMPTY_END: ViewStyle = { paddingBottom: space.x6 };
const END_ROOM: ViewStyle = { height: space.x6 };

/**
 * The posts of a profile or of a person's page as C-MediaGrid's squares: three columns that make one
 * shape, to the window's edges on a phone, each cell a post's first photo or its video's poster and
 * a link to the post. Nothing is drawn over a cell. The grid scrolls the page: what stands above it
 * is its first item, and what the page holds after it is its last.
 */
export function PostGrid({
  posts,
  top,
  empty,
  end = null,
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
  const layout = useBreakpoint();
  // On a phone the squares reach the window's edges and what stands over them keeps the gutter.
  const compact = layout.breakpoint === 'compact';
  const gutter = compact ? layout.gutter : 0;
  // The half gap at each side is cut at the window's edge, so the page is never wider than it.
  const bleed: ViewStyle = compact ? { marginHorizontal: -gutter, overflow: 'hidden' } : {};
  // The grid's list stands half its gap outside its cells at each side: what the list draws above
  // them is set in by as much, so it keeps the place it has outside the list.
  const inList: ViewStyle = { paddingHorizontal: gutter + size.gridGap / 2 };
  const none = posts.items.length === 0 && posts.status === 'end';
  if (posts.status === 'loading') {
    return (
      <ScrollView
        style={[FILL, bleed]}
        contentContainerStyle={[{ paddingHorizontal: gutter }, EMPTY_END]}
        showsVerticalScrollIndicator={false}
      >
        {top}
        <PostGridLoading testID={testID} />
        {end}
      </ScrollView>
    );
  }
  return (
    <View
      style={[FILL, bleed]}
      // The box and the grid in it are laid out together.
      onLayout={() => {
        setMeasured(true);
      }}
    >
      {measured ? null : <View style={{ paddingHorizontal: gutter }}>{top}</View>}
      <MediaGrid
        form="squares"
        cells={cells}
        // The list draws its empty state only while it is ready: a list that ended with nothing is that.
        status={none ? 'ready' : posts.status}
        header={measured ? <View style={inList}>{top}</View> : null}
        empty={
          <ScrollView
            style={FILL}
            contentContainerStyle={[inList, EMPTY_END]}
            showsVerticalScrollIndicator={false}
          >
            {measured ? top : null}
            {empty}
            {end}
          </ScrollView>
        }
        end={
          <View style={inList}>
            {end}
            <View style={END_ROOM} />
          </View>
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
