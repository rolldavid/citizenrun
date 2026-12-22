import { canvasColorsFrom } from '@citizenrun/cards';
import type { CardContext } from '@citizenrun/cards';
import { assertNever } from '@citizenrun/shared';
import { useMemo } from 'react';
import type { JSX, ReactElement } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { navigateTo } from '@/lib/navigation';
import { EmptyState } from '@/ui/components/empty-state';
import { MediaGrid } from '@/ui/components/media-grid';
import type { MediaGridProps } from '@/ui/components/media-grid';
import { Notice } from '@/ui/components/notice';
import { Skeleton } from '@/ui/components/skeleton';
import { useFontsReady } from '@/ui/fonts';
import { presentPostCell } from '@/ui/present/post-cell';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { color, issue, space } from '@/ui/tokens';

import type { ExploreCell, ExploreReadyData } from '../view-models/explore.types';

import { EXPLORE_TEST_IDS } from './explore-test-ids';
import { exploreCellPresenter } from './present-explore';
import { useExploreT } from './use-explore-t';

export type ExploreGridProps = {
  data: ExploreReadyData;
  /** The pull's refresh is running. */
  refreshing: boolean;
  ctx: CardContext;
  /** 'edge': a phone's grid, from edge to edge with a pip between cells. 'column': cells a step apart. */
  form: 'edge' | 'column';
};

/** Where the grid keeps its scroll offset. */
const RESTORE_KEY = '/explore#grid';

const UNDER_NOTICE: ViewStyle = { paddingBottom: space.x3, gap: space.x3 };

/** What stands in a cell until the app's faces have loaded: a canvas is never drawn in a fallback face. */
function CellWait({ width }: { width: number }): JSX.Element {
  return <Skeleton shape="cell" width={width} />;
}

/**
 * What stands above the grid's first cell: the notice that says the device cannot draw the map,
 * then the notice that says the offices are the whole country's.
 */
function GridHeader({ data, edge }: { data: ExploreReadyData; edge: boolean }): JSX.Element | null {
  const { t } = useExploreT();
  const { gutter } = useBreakpoint();
  const noMap = data.map.status === 'unsupported';
  if (data.hasLocation && !noMap) {
    return null;
  }
  return (
    // A phone's grid runs to the screen's edges; what stands above it keeps to the gutter.
    <View style={[UNDER_NOTICE, edge ? { paddingHorizontal: gutter } : null]}>
      {noMap ? (
        <Notice
          kind="info"
          text={t('common:device.map.unavailable')}
          testID={EXPLORE_TEST_IDS.mapUnsupported}
        />
      ) : null}
      {data.hasLocation ? null : (
        <Notice
          kind="info"
          text={t('explore:locationOff')}
          action={{
            label: t('feed:offices.setLocation'),
            onPress: () => {
              navigateTo(data.setLocationHref);
            },
            testID: EXPLORE_TEST_IDS.locationOffSet,
          }}
          testID={EXPLORE_TEST_IDS.locationOff}
        />
      )}
    </View>
  );
}

/**
 * The grid of office thumbnails and posts. An office's cell carries its thumbnail and its row card,
 * and the grid decides which one it draws (D-521); a post's cell is its first photo, or its video's
 * poster, with nothing over it. A candidate has no cell yet: its thumbnail is not among what the
 * cards package hands the app (D-1052), and nothing else is drawn in its place. With nothing to
 * show it says so and offers to clear the filters.
 */
export function ExploreGrid({ data, refreshing, ctx, form }: ExploreGridProps): JSX.Element {
  const { t } = useExploreT();
  const theme = useTheme();
  const fontsReady = useFontsReady();
  const { grid } = data;
  const edge = form === 'edge';

  // One presenter for a language, a day and a theme: it keeps each office's cell (D-178).
  const present = useMemo(
    // A poster's white tiles take the light theme's text in both themes.
    () =>
      exploreCellPresenter(t, ctx, canvasColorsFrom(theme.name, theme.color, issue, color.light)),
    [t, ctx, theme],
  );
  const cells = useMemo(() => {
    const wait: ReactElement<{ width: number }> = <CellWait width={0} />;
    return grid.items.flatMap((cell: ExploreCell): MediaGridProps['cells'][number][] => {
      switch (cell.kind) {
        case 'office': {
          const drawn = present(cell.office);
          // A canvas waits for the app's faces; a photo waits for nothing.
          return [fontsReady ? drawn : { ...drawn, canvas: wait }];
        }
        case 'post':
          return [presentPostCell(cell, t)];
        case 'candidate':
          // Left out until the filing's thumbnail can be drawn (D-1052): never an office's canvas
          // in its place, and never a cell that waits for good.
          return [];
        default:
          return assertNever(cell);
      }
    });
  }, [grid.items, present, t, fontsReady]);

  const header = <GridHeader data={data} edge={edge} />;
  // What is drawn, not what was sent: a grid whose every item has no cell has nothing to show.
  const none = cells.length === 0 && grid.status === 'end';

  return (
    <MediaGrid
      columns={2}
      gap={edge ? 'pip' : 'x2'}
      cells={cells}
      // The list draws its empty state only while it is ready: a list that ended with nothing is that.
      status={none ? 'ready' : grid.status}
      header={header}
      empty={
        <View>
          {header}
          <EmptyState
            kind="empty"
            art="chair"
            title={t('explore:empty.title')}
            body={t('explore:empty.body')}
            action={{
              label: t('explore:empty.clear'),
              onPress: data.onClearFilters,
              variant: 'secondary',
              testID: EXPLORE_TEST_IDS.emptyClear,
            }}
          />
        </View>
      }
      onEndReached={grid.onEndReached}
      onRetryMore={grid.onRetryMore}
      onRefresh={data.onRefresh}
      refreshing={refreshing}
      restoreKey={RESTORE_KEY}
      testID={EXPLORE_TEST_IDS.grid}
    />
  );
}
