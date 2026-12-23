import type { TFunction } from '@citizenrun/shared';
import { useMemo, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { LayoutChangeEvent, ViewStyle } from 'react-native';

import type { OfficeReadyData } from '@/features/office/view-models/office.types';
import { Button } from '@/ui/components/button';
import { MediaGrid, mediaGridLayout } from '@/ui/components/media-grid';
import { SectionHeader } from '@/ui/components/section-header';
import { presentPostCell } from '@/ui/present/post-cell';
import { space } from '@/ui/tokens';
import { noSnippet } from '@/ui/web-attrs';

import { OFFICE_TEST_IDS } from './office-test-ids';

export type OfficePostsProps = {
  /** The posts that tag the office, as far as they are loaded: at least one. */
  posts: NonNullable<OfficeReadyData['posts']>;
  t: TFunction;
};

const COLUMNS = 3;
/** 4:5, the shape of every cell of C-MediaGrid. */
const CELL_RATIO = 4 / 5;

const MORE: ViewStyle = { alignItems: 'flex-start', marginTop: space.x2 };

/**
 * How tall the grid of `count` cells stands in a box `width` wide: whole rows of 4:5 cells, each
 * with the gap under it. The grid scrolls what its box cannot hold, and the page is what scrolls
 * here, so the box is as tall as the cells.
 */
export function postGridHeight(count: number, width: number): number {
  const { cellWidth } = mediaGridLayout({ width, columns: COLUMNS, gap: space.pip });
  const rows = Math.ceil(count / COLUMNS);
  return Math.ceil(rows * (cellWidth / CELL_RATIO + space.pip));
}

/**
 * Block 16: the posts that tag the office. A quiet head, three columns of photo cells with nothing
 * over them, and "Show more" while there are more to load. One view holds all three.
 */
export function OfficePosts({ posts, t }: OfficePostsProps): JSX.Element {
  const [width, setWidth] = useState<number | null>(null);
  const cells = useMemo(
    () => posts.items.map((cell) => presentPostCell(cell, t)),
    [posts.items, t],
  );
  const waiting = posts.status === 'loading' || posts.status === 'loadingMore';
  return (
    <View
      testID={OFFICE_TEST_IDS.posts}
      // What people posted is theirs: search engines are told not to quote it (INV-19).
      {...noSnippet()}
      // The block is as wide as its grid: the grid's box takes its height from this width.
      onLayout={(event: LayoutChangeEvent) => {
        setWidth(event.nativeEvent.layout.width);
      }}
    >
      <SectionHeader label={t('office:section.posts')} />
      {width === null ? null : (
        <View style={{ height: postGridHeight(cells.length, width) }}>
          <MediaGrid
            columns={COLUMNS}
            gap="pip"
            cells={cells}
            // Every cell given is drawn: the button under the grid loads the next ones.
            status="end"
            testID={OFFICE_TEST_IDS.postGrid}
          />
        </View>
      )}
      {posts.status === 'end' ? null : (
        <View style={MORE}>
          <Button
            variant="quiet"
            label={t('office:posts.more')}
            busy={waiting}
            // After a page that failed, the same button asks for it again.
            onPress={posts.status === 'moreFailed' ? posts.onRetryMore : posts.onEndReached}
            testID={OFFICE_TEST_IDS.postsMore}
          />
        </View>
      )}
    </View>
  );
}
