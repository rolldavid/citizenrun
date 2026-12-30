import { useIsFocused } from 'expo-router';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { MediaGridLoading } from '@/ui/components/media-grid-loading';
import { Screen } from '@/ui/components/screen';
import { Skeleton } from '@/ui/components/skeleton';
import { useShell } from '@/ui/shells/app-shell';
import { useTopFold } from '@/ui/shells/top-fold';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { radius, size, space } from '@/ui/tokens';

import { MapLoading } from '../map/controls/map-loading';

import { useExploreAppBar } from './explore-app-bar';
import { EXPLORE_TEST_IDS } from './explore-test-ids';
import { phoneGrid } from './phone-grid';

/** The chips the loading row stands in for. */
const CHIPS = [0, 1, 2] as const;
/** The width of a chip's stand-in: two targets. */
const CHIP_WIDTH = size.target * 2;
/** The width of the switch's stand-in. */
const SWITCH_WIDTH = 2 * CHIP_WIDTH;

const FILL: ViewStyle = { flex: 1, minHeight: 0 };
// Two tiles and their seam can round a point wider than the screen; the ready grid's list clips it too.
const PHONE_GRID: ViewStyle = { ...FILL, overflow: 'hidden' };
const ROW: ViewStyle = { flexDirection: 'row', alignItems: 'center' };
const SEARCH_ROW: ViewStyle = { ...ROW, gap: space.x2, paddingVertical: space.x2 };
const FIELD: ViewStyle = { flex: 1 };
const CHIP_ROW: ViewStyle = { flexDirection: 'row', gap: space.x2 };
// The heading of the topics on a phone, with the switch between the grid and the map at its end.
const TOPICS_HEAD: ViewStyle = {
  ...ROW,
  justifyContent: 'space-between',
  minHeight: size.target,
  marginBottom: space.x2,
};
const TOPICS_WORD: ViewStyle = { width: CHIP_WIDTH };
const CHIPS_OVER_MAP: ViewStyle = { ...CHIP_ROW, paddingBottom: space.x3 };
// As high as the results' own line, with its words at the middle.
const BAR: ViewStyle = { minHeight: size.target, justifyContent: 'center' };
const SENTENCE: ViewStyle = { width: '60%' };
// As far under a phone's chips as the ready screen's line.
const UNDER_CHIPS: ViewStyle = { paddingTop: space.x2 };
const CONTROL_ROW: ViewStyle = { ...ROW, gap: space.x3, paddingVertical: space.x3 };
const PANES: ViewStyle = { flex: 1, flexDirection: 'row' };
const MAP_BESIDE: ViewStyle = {
  flex: 1,
  minWidth: 0,
  borderTopLeftRadius: radius.card,
  overflow: 'hidden',
};
const MAP_CARD: ViewStyle = { borderRadius: radius.card, overflow: 'hidden' };
const MAP_CARD_SHARE = 0.4;

function Chips(): JSX.Element {
  return (
    <>
      {CHIPS.map((chip) => (
        <Skeleton key={chip} shape="block" width={CHIP_WIDTH} height={size.chip} />
      ))}
    </>
  );
}

function ResultsLine(): JSX.Element {
  return (
    <View style={BAR}>
      <View style={SENTENCE}>
        <Skeleton shape="line" />
      </View>
    </View>
  );
}

/** Cell skeletons in the grid's own layout. */
function Tiles({ columns, gap }: { columns: 2 | 3 | 4; gap: 'pip' | 'x2' }): JSX.Element {
  return <MediaGridLoading columns={columns} gap={gap} testID={EXPLORE_TEST_IDS.grid} />;
}

/** The results line, then its tiles. */
function Results({ columns }: { columns: 2 | 3 | 4 }): JSX.Element {
  return (
    <>
      <ResultsLine />
      <Tiles columns={columns} gap="x2" />
    </>
  );
}

/**
 * SCR-explore while it loads: the frame of the ready screen in skeleton blocks. The controls, the
 * results line and its tiles, and the map's own ground with a flat pulse where the map will stand.
 */
export function ExploreLoading(): JSX.Element {
  const layout = useBreakpoint();
  const appBar = useExploreAppBar();
  const { banner } = useShell();
  // Known at the first drawing already.
  const inFront = useIsFocused();
  const compact = layout.breakpoint === 'compact';
  // On a phone the blocks lie under the bars at the top, as what comes after them does.
  const { room } = useTopFold(compact && inFront && appBar === null && banner === null);

  if (layout.breakpoint === 'expanded') {
    return (
      <Screen width="split" appBar={appBar} scroll={false} testID={EXPLORE_TEST_IDS.screen}>
        <View style={FILL}>
          <View style={[CONTROL_ROW, { paddingHorizontal: layout.gutter }]}>
            <View style={FIELD}>
              <Skeleton shape="block" height={size.input} />
            </View>
            <Skeleton shape="block" width={size.explore.fieldMin} height={size.button} />
            <Skeleton shape="block" width={CHIP_WIDTH} height={size.button} />
          </View>
          <View style={[CHIP_ROW, { paddingHorizontal: layout.gutter, paddingBottom: space.x4 }]}>
            <Chips />
          </View>
          <View style={PANES}>
            <View
              style={{
                width: layout.resultsWidth,
                paddingLeft: layout.gutter,
                paddingRight: space.x4,
              }}
            >
              <Results columns={layout.gridColumns} />
            </View>
            <View style={MAP_BESIDE}>
              <MapLoading pulsing={true} />
            </View>
          </View>
        </View>
      </Screen>
    );
  }

  const tiles = phoneGrid(layout);
  return (
    <Screen width="full" appBar={appBar} scroll={false} testID={EXPLORE_TEST_IDS.screen}>
      {room > 0 ? <View style={{ height: room }} /> : null}
      <View style={SEARCH_ROW}>
        <View style={FIELD}>
          <Skeleton shape="block" height={size.input} />
        </View>
        <Skeleton shape="block" width={size.button} height={size.button} />
        <Skeleton shape="block" width={size.button} height={size.button} />
      </View>
      {compact ? (
        <View style={TOPICS_HEAD}>
          <View style={TOPICS_WORD}>
            <Skeleton shape="line" />
          </View>
          <Skeleton shape="block" width={SWITCH_WIDTH} height={size.segmented} />
        </View>
      ) : null}
      <View style={compact ? CHIP_ROW : CHIPS_OVER_MAP}>
        <Chips />
      </View>
      {compact ? null : (
        <View
          style={[
            MAP_CARD,
            {
              height: Math.min(
                size.explore.mapHeight,
                Math.round(layout.freeHeight * MAP_CARD_SHARE),
              ),
            },
          ]}
        >
          <MapLoading pulsing={true} />
        </View>
      )}
      {compact ? (
        <>
          <View style={UNDER_CHIPS}>
            <ResultsLine />
          </View>
          <View style={[PHONE_GRID, tiles.box]}>
            <Tiles columns={2} gap={tiles.form === 'edge' ? 'pip' : 'x2'} />
          </View>
        </>
      ) : (
        <View style={FILL}>
          <Results columns={3} />
        </View>
      )}
    </Screen>
  );
}
