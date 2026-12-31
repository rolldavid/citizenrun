import { canvasColorsFrom } from '@citizenrun/cards';
import type { CardContext } from '@citizenrun/cards';
import { assertNever } from '@citizenrun/shared';
import { useContext, useMemo } from 'react';
import type { JSX, ReactElement } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { navigateTo } from '@/lib/navigation';
import { EmptyState } from '@/ui/components/empty-state';
import { Button } from '@/ui/components/button';
import { ListUnderContext } from '@/ui/components/list-under';
import { MediaGrid } from '@/ui/components/media-grid';
import type { MediaGridProps } from '@/ui/components/media-grid';
import { NewPostsPill } from '@/ui/components/new-posts-pill';
import { Notice } from '@/ui/components/notice';
import { Skeleton } from '@/ui/components/skeleton';
import { Text } from '@/ui/components/text';
import { useFontsReady } from '@/ui/fonts';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { color, issue, space, z } from '@/ui/tokens';

import { levelOffices } from '../map/level-words';
import type { ExploreCell, ExploreReadyData } from '../view-models/explore.types';

import { candidateCellPresenter } from './candidate-cell';
import { ExploreResultsLine } from './explore-results-bar';
import { EXPLORE_TEST_IDS } from './explore-test-ids';
import { ExploreVisitorNotice } from './explore-visitor-notice';
import { exploreCellPresenter, presentPhaseHeadings } from './present-explore';
import { useExploreT } from './use-explore-t';

export type ExploreGridProps = {
  data: ExploreReadyData;
  /** The pull's refresh is running. */
  refreshing: boolean;
  ctx: CardContext;
  /** How many tiles stand in a row. */
  columns: 2 | 3 | 4 | 5;
  /** 'edge': from edge to edge with a pip between the tiles, on narrow phones. 'column': a step apart. */
  form: 'edge' | 'column';
};

/** What the id of a part's heading begins with. */
const PHASE_ID = 'phase-';

/** Where the grid keeps its scroll offset, each run its own: a new one opens at its top. */
const RESTORE_KEY = '/explore#grid';

const UNDER_NOTICE: ViewStyle = { paddingBottom: space.x3, gap: space.x3 };
const LIST_END: ViewStyle = { alignItems: 'center', gap: space.x2, paddingVertical: space.x6 };
/** A sentence in the grid's place keeps clear of the grid's sides. */
const NOTHING: ViewStyle = { paddingHorizontal: space.x4 };
// The button over a list that was read before the likes changed, under what covers the list's top.
const UPDATED: ViewStyle = { position: 'absolute', left: 0, right: 0, zIndex: z.sticky };
const LIST_END_BUTTON: ViewStyle = { paddingTop: space.x2 };

/** What stands in a cell until the app's faces have loaded: a canvas is never drawn in a fallback face. */
function CellWait({ width, flush }: { width: number; flush: boolean }): JSX.Element {
  return <Skeleton shape="cell" width={width} flush={flush} />;
}

/** The way in for a person with no account, from a limit they have reached. */
function useSignUp(
  data: ExploreReadyData,
  testID: string,
): { label: string; onPress: () => void; testID: string } | null {
  const { t } = useExploreT();
  const { visitor } = data;
  return visitor === null
    ? null
    : {
        label: t('common:ui.visitor.signUp'),
        onPress: () => {
          navigateTo(visitor.signUpHref);
        },
        testID,
      };
}

/** Why the grid stopped, while what it has read stays: too many requests, or the day's reading is done. */
function LimitNotice({ data }: { data: ExploreReadyData }): JSX.Element {
  const { t } = useExploreT();
  const signUp = useSignUp(data, EXPLORE_TEST_IDS.limitSignUp);
  if (data.grid.errorCode === 'rate_limited') {
    return (
      <Notice kind="warning" text={t('explore:rateLimited')} testID={EXPLORE_TEST_IDS.limit} />
    );
  }
  return (
    <Notice
      kind="info"
      text={
        signUp === null
          ? t('common:ui.dailyLimit.accountBody')
          : t('common:ui.dailyLimit.visitorBody')
      }
      {...(signUp === null ? {} : { action: signUp })}
      testID={EXPLORE_TEST_IDS.limit}
    />
  );
}

/**
 * What stands above the grid's first cell: why the grid stopped, when it did; the notice that says
 * the device cannot draw the map; then a visitor's ZIP code, or for a person with an account and no
 * place, the notice that says the offices are the whole country's.
 */
function GridNotices({ data }: { data: ExploreReadyData }): JSX.Element | null {
  const { t } = useExploreT();
  const { visitor } = data;
  const noMap = data.map.status === 'unsupported';
  const limited =
    data.grid.errorCode === 'rate_limited' ||
    (data.grid.errorCode === 'daily_limit_reached' && data.grid.items.length > 0);
  if (visitor === null && data.hasLocation && !noMap && !limited) {
    return null;
  }
  return (
    <View style={UNDER_NOTICE}>
      {limited ? <LimitNotice data={data} /> : null}
      {noMap ? (
        <Notice
          kind="info"
          text={t('common:device.map.unavailable')}
          testID={EXPLORE_TEST_IDS.mapUnsupported}
        />
      ) : null}
      {visitor !== null ? (
        <ExploreVisitorNotice visitor={visitor} />
      ) : data.hasLocation ? null : (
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

/** The end of a visitor's list that stops at the most they read: there is more, with an account. */
function VisitorListEnd({ data }: { data: ExploreReadyData }): JSX.Element | null {
  const { t } = useExploreT();
  const signUp = useSignUp(data, EXPLORE_TEST_IDS.listEndSignUp);
  if (signUp === null) return null;
  return (
    <View style={LIST_END} testID={EXPLORE_TEST_IDS.listEnd}>
      <Text role="bodyStrong" align="center">
        {t('explore:visitor.listEnd')}
      </Text>
      <View style={LIST_END_BUTTON}>
        <Button variant="primary" {...signUp} />
      </View>
    </View>
  );
}

/** The grid with nothing in it: the day's reading is done, or nothing matches. */
function NothingHere({ data }: { data: ExploreReadyData }): JSX.Element {
  const { t } = useExploreT();
  const signUp = useSignUp(data, EXPLORE_TEST_IDS.limitSignUp);
  if (data.grid.errorCode === 'daily_limit_reached') {
    return (
      <EmptyState
        title={
          signUp === null
            ? t('common:ui.dailyLimit.accountTitle')
            : t('common:ui.dailyLimit.visitorTitle')
        }
        body={
          signUp === null
            ? t('common:ui.dailyLimit.accountBody')
            : t('common:ui.dailyLimit.visitorBody')
        }
        {...(signUp === null ? {} : { action: signUp })}
        testID={EXPLORE_TEST_IDS.limit}
      />
    );
  }
  if (data.selectedIssueId !== null) {
    // The other filters stay: only the topic goes.
    return (
      <EmptyState
        kind="empty"
        art="chair"
        title={t('explore:topics.emptyTitle')}
        action={{
          label: t('explore:topics.clear'),
          onPress: () => {
            data.onSelectIssue(null);
          },
          variant: 'secondary',
          testID: EXPLORE_TEST_IDS.emptyClearIssue,
        }}
      />
    );
  }
  const { level, voteWithin } = data.filters;
  // Among the votes to come, no office found says nothing of the open seats.
  const openSeat = data.filters.openSeat && voteWithin === null;
  if (level !== null) {
    return (
      <EmptyState
        kind="empty"
        art="chair"
        title={
          openSeat
            ? t('explore:empty.openSeat')
            : t('explore:levelEmpty.title', { offices: levelOffices(level, t) })
        }
        action={{
          label: t('explore:map.showAllLevels'),
          onPress: () => {
            data.onSelectLevel(null);
          },
          variant: 'secondary',
          testID: EXPLORE_TEST_IDS.emptyAllLevels,
        }}
      />
    );
  }
  const offices = data.grid.source === 'offices' || data.filters.show.office;
  const title = offices ? t('explore:empty.title') : t('explore:search.empty');
  return (
    <EmptyState
      kind="empty"
      art="chair"
      title={openSeat ? t('explore:empty.openSeat') : title}
      action={{
        label: t('explore:empty.clear'),
        onPress: data.onClearFilters,
        variant: 'secondary',
        testID: EXPLORE_TEST_IDS.emptyClear,
      }}
    />
  );
}

/**
 * The grid of office thumbnails, candidates and posts. An office's cell carries its thumbnail and
 * its row card, and a candidate's carries its filing's statement thumbnail and its row card; the
 * grid decides which one it draws (D-521, D-572). A post's cell is its first photo, or its video's
 * poster, with nothing over it. With nothing to show it says so and offers to clear the filters.
 */
export function ExploreGrid({
  data,
  refreshing,
  ctx,
  columns,
  form,
}: ExploreGridProps): JSX.Element {
  const { t } = useExploreT();
  const theme = useTheme();
  const { gutter } = useBreakpoint();
  const fontsReady = useFontsReady();
  const { grid } = data;
  const edge = form === 'edge';

  // A poster's white tiles take the light theme's text in both themes.
  const colors = useMemo(
    () => canvasColorsFrom(theme.name, theme.color, issue, color.light),
    [theme],
  );
  // One presenter for a language, a day, a theme and an order: it keeps each office's cell (D-178).
  const { sort, voteWithin } = data.filters;
  const byVote = voteWithin !== null;
  const present = useMemo(
    () => exploreCellPresenter(t, ctx, colors, sort, byVote),
    [t, ctx, colors, sort, byVote],
  );
  // And one that keeps each candidate's cell.
  const presentCandidate = useMemo(() => candidateCellPresenter(t, ctx, colors), [t, ctx, colors]);
  const drawnCells = useMemo(() => {
    const wait: ReactElement<{ width: number }> = <CellWait width={0} flush={edge} />;
    return grid.items.map((cell: ExploreCell): MediaGridProps['cells'][number] => {
      switch (cell.kind) {
        case 'office': {
          const drawn = present(cell.office);
          // A canvas waits for the app's faces; a photo waits for nothing.
          return fontsReady ? drawn : { ...drawn, canvas: wait };
        }
        case 'candidate': {
          const drawn = presentCandidate(cell);
          return fontsReady ? drawn : { ...drawn, canvas: wait };
        }
        default:
          return assertNever(cell);
      }
    });
  }, [grid.items, present, presentCandidate, fontsReady, edge]);
  // The part of the list that begins at a cell is named over it.
  const cells = useMemo(() => {
    const headings = presentPhaseHeadings(data, t);
    return drawnCells.flatMap((cell, index): MediaGridProps['cells'][number][] => {
      const text = headings[index] ?? null;
      const phase = grid.items[index]?.phase;
      return text === null || phase === undefined
        ? [cell]
        : [{ kind: 'heading', id: `${PHASE_ID}${phase}`, text }, cell];
    });
  }, [drawnCells, grid.items, data, t]);

  // An edge to edge grid runs to the screen's edges; what stands above it keeps to the gutter. Else it
  // is as wide as the row of tiles, whose list reaches half a gap past them at both sides.
  const headerRoom = edge ? gutter : space.x1;
  const reach = (edge ? space.pip : space.x2) / 2;
  const header = (
    <View style={{ paddingHorizontal: headerRoom }}>
      <ExploreResultsLine data={data} />
      <GridNotices data={data} />
    </View>
  );
  // The day's reading is done: trying again helps no one, so the grid ends where it stands.
  const usedUp = grid.errorCode === 'daily_limit_reached';
  const status = usedUp ? 'end' : grid.status;
  // A grid that ended with no cell has nothing to show.
  const none = cells.length === 0 && status === 'end';

  const above = useContext(ListUnderContext);
  const { onScrolled } = grid;
  const under = useMemo(
    () => ({
      room: above?.room ?? 0,
      away: above?.away ?? 0,
      onScroll: (offset: number, most: number) => {
        onScrolled(offset);
        above?.onScroll(offset, most);
      },
    }),
    [above, onScrolled],
  );
  return (
    <ListUnderContext.Provider value={under}>
      {/* While its tiles are on their way, what the list begins with stands where the list has it:
          under what covers the list's top, as far as that has not slid away. */}
      {status === 'loading' ? (
        <View
          style={{
            paddingHorizontal: headerRoom - reach,
            paddingTop: above === null ? 0 : above.room - (above.away ?? 0),
          }}
        >
          <ExploreResultsLine data={data} />
          <GridNotices data={data} />
        </View>
      ) : null}
      <MediaGrid
        columns={columns}
        gap={edge ? 'pip' : 'x2'}
        cells={cells}
        onCellHover={data.onHoverCell}
        marked={data.markedCells}
        // The list draws its empty state only while it is ready: a list that ended with nothing is that.
        status={none ? 'ready' : status}
        header={header}
        empty={
          <View>
            {header}
            <View style={NOTHING}>
              <NothingHere data={data} />
            </View>
          </View>
        }
        {...(data.visitor?.reachedLimit === true ? { end: <VisitorListEnd data={data} /> } : {})}
        onEndReached={grid.onEndReached}
        onRetryMore={grid.onRetryMore}
        onRefresh={data.onRefresh}
        refreshing={refreshing}
        restoreKey={`${RESTORE_KEY}-${String(grid.run)}`}
        scrollToTopRequest={grid.run}
        testID={EXPLORE_TEST_IDS.grid}
      />
      <View style={[UPDATED, { top: under.room }]} pointerEvents="box-none">
        <NewPostsPill
          visible={grid.updatesReady}
          label={t('explore:topics.showUpdated')}
          onPress={grid.onShowUpdated}
          testID={EXPLORE_TEST_IDS.showUpdated}
        />
      </View>
    </ListUnderContext.Provider>
  );
}
